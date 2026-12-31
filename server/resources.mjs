import { isUtf8 } from 'node:buffer';
import { isDeepStrictEqual } from 'node:util';
import { createHash, randomUUID } from 'node:crypto';
import { lstat, mkdir, open, readFile, readdir, rename, unlink, writeFile } from 'node:fs/promises';
import { extname, join, resolve } from 'node:path';
import { isMap, isScalar, isSeq, parseDocument } from 'yaml';
import { dataPath, editData, parseData } from './data.mjs';

const categoryKinds = new Set(['projects', 'devices', 'games', 'skills', 'timeline']);
const pageConfigs = new Map([...categoryKinds, 'anime', 'series', 'music', 'moments'].map(kind => [kind, `config/${kind}.yaml`]));
export const pagePaths = Object.freeze([...pageConfigs.values()]);
const maxDataBytes = 1024 * 1024;

export const momentSettings = 'config/moments.yaml';
const momentDefaults = { title: '$t:moments', description: '$t:momentsBanner' };
const navSettings = 'config/nav-bar.yaml';
const presets = { moments: 'Moments', series: 'Series' };
const schemas = new Map([
  ['config/site.yaml', ['title', 'subtitle', 'site', 'lang', 'favicon']],
  ['config/profile.yaml', ['name', 'bio', 'avatar']],
  ['config/announcement.yaml', ['title', 'content', 'closable']],
  [momentSettings, ['title', 'description']],
  [navSettings, Object.keys(presets)],
]);
export const settingPaths = [...schemas.keys()];
const images = new Map([
  ['.png', 'image/png'], ['.jpg', 'image/jpeg'], ['.jpeg', 'image/jpeg'],
  ['.webp', 'image/webp'], ['.gif', 'image/gif'], ['.avif', 'image/avif'],
  ['.ico', 'image/x-icon'],
]);
export const imageType = path => images.get(extname(path).toLowerCase());
const revision = text => createHash('sha256').update(text).digest('hex');

function fail(message, status = 400) {
  throw Object.assign(new Error(message), { status });
}

export function validPart(part) {
  // Also exclude Windows device names, alternate data streams and normalized dot segments.
  return typeof part === 'string' && part.length > 0 && !/[\\/:*?"<>|\x00-\x1f]|[. ]$/u.test(part)
    && !/^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(part);
}

async function inspect(path) {
  try {
    return await lstat(path);
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }
}

// Walk each component before accessing it. Recursive mkdir would follow linked parents.
async function directory(root, parts, create = false) {
  let current = root;
  for (const part of ['', ...parts]) {
    if (part) current = join(current, part);
    let stat = await inspect(current);
    if (!stat && part && create) {
      try {
        await mkdir(current);
      } catch (error) {
        if (error.code !== 'EEXIST') throw error;
      }
      stat = await inspect(current);
    }
    if (!stat) fail('目录不存在', 404);
    if (!stat.isDirectory()) fail('禁止访问链接或非目录路径');
  }
  return current;
}

async function file(root, path) {
  const parts = path.split('/');
  if (!parts.every(validPart)) fail('文件路径无效');
  const name = parts.pop();
  const target = join(await directory(root, parts), name);
  const stat = await inspect(target);
  if (!stat) fail('文件不存在', 404);
  if (!stat.isFile()) fail('禁止访问链接或非普通文件');
  return { target, stat };
}

function imageAddress(value) {
  if (typeof value !== 'string' || !value || value.length > 2048 || /[\s\\\x00-\x1f]/u.test(value) ||
      !/^(?:\/(?!\/)|https?:\/\/[^/])/i.test(value)) fail('图片地址须为 / 开头的站内路径或 HTTP(S) 网址。');
  let parsed;
  try { parsed = new URL(value, 'https://studio.invalid'); } catch { fail('图片地址格式不正确。'); }
  if (parsed.username || parsed.password) fail('图片地址不能包含账号或密码。');
}

function validate(path, key, value) {
  if (path === navSettings) {
    if (typeof value !== 'boolean') fail('导航显示状态必须为布尔值。');
    return;
  }
  if (key === 'favicon') {
    if (!Array.isArray(value) || value.length > 64) fail('最多可设置 64 个站点图标。');
    for (const icon of value) {
      if (!icon || typeof icon !== 'object' || Object.keys(icon).some(k => !['src', 'theme', 'sizes'].includes(k))) fail('站点图标字段无效。');
      imageAddress(icon.src);
      if (icon.theme !== undefined && !['light', 'dark'].includes(icon.theme)) fail('图标主题应为浅色或深色。');
      if (icon.sizes !== undefined && (typeof icon.sizes !== 'string' || !/^(?:any|[1-9]\d*x[1-9]\d*(?: [1-9]\d*x[1-9]\d*)*)$/i.test(icon.sizes))) {
        fail('图标尺寸应为 32x32、多个空格分隔的尺寸或 any。');
      }
    }
    return;
  }
  if (key === 'closable') {
    if (typeof value !== 'boolean') fail('允许关闭公告必须为布尔值');
    return;
  }
  if (typeof value !== 'string') fail('设置内容必须是文本');
  if ((key === 'name' || key === 'lang' || (key === 'title' && path === 'config/site.yaml')) && !value.trim()) {
    fail('站点标题、语言和昵称不能为空');
  }
  if (key === 'site' || (key === 'avatar' && value)) {
    if (/[\x00-\x1f\\]/.test(value) || value !== value.trim() || value.startsWith('//')) fail('地址格式不正确');
    if (key === 'avatar' && !value.includes(':')) return;
    if (!/^https?:\/\/[^/\s]/i.test(value) || !URL.canParse(value) || /\s/u.test(value)) {
      fail('请填写有效的 HTTP 或 HTTPS 地址');
    }
    const url = new URL(value);
    if (url.username || url.password) fail('地址不能包含账号或密码');
  }
}

// Recognise both presets and existing custom links, including dropdown entries.
function navMatches(list, kind, matches = []) {
  if (!isSeq(list)) fail('导航 links 必须是列表。');
  for (const item of list.items) {
    if (!isMap(item) || item.anchor) fail('导航存在无法安全编辑的条目。');
    const url = item.get('url');
    if (item.has('children')) navMatches(item.get('children'), kind, matches);
    else if (url === undefined ? item.get('preset') === presets[kind] : [ `/${kind}`, `/${kind}/` ].includes(url)) {
      matches.push({ list, item });
    }
  }
  return matches;
}

function editNav(doc, kind, show) {
  const links = doc.get('links');
  if (show) {
    links.add(doc.createNode({ preset: presets[kind] }));
    return;
  }
  for (const {list, item} of navMatches(links, kind)) {
    if (item.items.length !== 1 || item.get('preset') !== presets[kind] || (list !== links && list.items.length === 1)) {
      fail('此入口有自定义内容或是分组中的最后一项，请在 config/nav-bar.yaml 中手动调整。');
    }
    list.delete(list.items.indexOf(item));
  }
}

export function parseSettings(path, source) {
  const doc = pageDocument(source);
  if (!doc) fail(`${path} 的 YAML 格式有误`);
  const fields = {};
  for (const key of schemas.get(path)) {
    if (path === navSettings) {
      fields[key] = navMatches(doc.get('links'), key).length > 0;
      continue;
    }
    if (key === 'favicon') {
      if (!doc.has(key)) continue;
      const list = doc.get(key);
      if (!isSeq(list)) fail('favicon 必须为列表。');
      fields[key] = list.toJS(doc, {maxAliasCount:100});
      validate(path, key, fields[key]);
      continue;
    }
    const value = doc.get(key) ?? (key === 'closable' ? false : '');
    if (typeof value !== (key === 'closable' ? 'boolean' : 'string')) fail(`${path} 的 ${key} 类型不正确`);
    fields[key] = path === momentSettings && value === momentDefaults[key] ? '' : value;
  }
  return { doc, data: { path, revision: revision(source), fields } };
}

export function validateSettings(path, fields) {
  const keys = schemas.get(path);
  if (!keys || !fields || typeof fields !== 'object' || Array.isArray(fields)) fail('无效的设置项');
  for (const [key, value] of Object.entries(fields)) {
    if (!keys.includes(key)) fail(`不支持修改字段 ${key}`);
    validate(path, key, value);
  }
}

export function editSettings(path, fields, source) {
  const { doc, data } = parseSettings(path, source);
  const changes = Object.entries(fields).filter(([key, value]) => !isDeepStrictEqual(data.fields[key], value));
  if (!changes.length) return { text: source, updated: data };
  for (const [key, value] of changes) {
    if (path === navSettings) editNav(doc, key, value);
    else if (path === momentSettings && !value) doc.delete(key);
    else if (key === 'favicon') {
      const before = doc.get(key, true);
      const next = doc.createNode(value);
      if (before) {
        next.commentBefore = before.commentBefore;
        next.comment = before.comment;
        next.spaceBefore = before.spaceBefore;
      }
      doc.set(key, next);
    } else doc.set(key, value);
  }
  const text = formatConfig(doc, source);
  return { text, updated: parseSettings(path, text).data };
}

function formatConfig(doc, source) {
  let text = doc.toString({ lineWidth: 0 });
  if (source.startsWith('\uFEFF')) text = '\uFEFF' + text;
  // YAML may retain CRLF inside multiline comments while emitting LF between nodes.
  if (source.includes('\r\n')) text = text.replace(/\r?\n/g, '\r\n');
  if (Buffer.byteLength(text) > maxDataBytes) fail('站点设置文件最多 1 MiB。', 413);
  return text;
}

export async function readSettings(loadConfig) {
  const rows = await Promise.all(settingPaths.map(async path => {
    try {
      const config = await loadConfig(path);
      if (!config) {
        if (path === momentSettings && !await loadConfig('config/moments.yml')) {
          return {path, fields:{title:'', description:''}, revision:null};
        }
        return;
      }
      const {data} = parseSettings(path, config.source);
      if (config.revision) data.revision = config.revision;
      return data;
    } catch (error) {
      if (![400, 403, 404, 413].includes(error.status)) throw error;
      return {path, error:error.message};
    }
  }));
  return rows.filter(Boolean);
}

function pageDocument(source) {
  try {
    const doc = parseDocument(source, { prettyErrors: false });
    if (doc.errors.length || doc.warnings.length || !isMap(doc.contents)) return;
    // Resolve references with the YAML alias limit before accepting a document for editing.
    doc.toJS({ mapAsMap: true, maxAliasCount: 100 });
    return doc;
  } catch { /* Unresolved aliases or excessive nesting make this optional configuration unusable. */ }
}

// Expose only the display choices the editor needs, never the full site configuration.
export function libraryConfig(siteSource, seriesSource) {
  const site = siteSource ? pageDocument(siteSource) : undefined;
  const series = seriesSource ? pageDocument(seriesSource) : undefined;
  const result = { zone: 'Asia/Shanghai' };
  const timeZone = site?.get('timeZone');
  if (typeof timeZone === 'string' && timeZone) {
    try { result.zone = new Intl.DateTimeFormat('en', {timeZone}).resolvedOptions().timeZone; } catch {}
  }
  const color = site?.get('themeColor');
  if (isMap(color)) {
    const hue = color.get('hue'), style = color.get('style');
    result.themeColor = {
      hue: Number.isFinite(hue) && hue >= 0 && hue <= 360 ? hue : 315,
      style: typeof style === 'string' && /^[a-zA-Z]{1,24}$/.test(style) ? style : 'tonalSpot',
      spec: color.get('spec') === '2021' ? '2021' : '2025',
    };
  }
  if (series) result.seriesCard = series.get('enable') === false ? 'hidden' : series.get('cardPosition') === 'top' ? 'top' : 'bottom';
  return result;
}

function pageScalar(doc) {
  const node = doc?.get('enable', true);
  // An anchored value could also control unrelated fields through aliases.
  if (isScalar(node) && typeof node.value === 'boolean' && node.type === 'PLAIN' && !node.anchor) return node;
}

async function readPage(kind, loadConfig) {
  const path = pageConfigs.get(kind);
  if (!path) return;
  try {
    const config = await loadConfig(path);
    if (!config) return;
    const doc = pageDocument(config.source);
    if (!doc) return;
    const node = pageScalar(doc);
    const implicit = path === momentSettings && !doc.has('enable');
    const page = (node || implicit) ? { kind, enabled: node?.value ?? true, revision: config.revision ?? revision(config.source) } : undefined;
    return { doc, page };
  } catch (error) {
    if ([400, 404, 413].includes(error.status) || ['ENOENT', 'EACCES', 'EPERM'].includes(error.code)) return;
    throw error;
  }
}

export async function readPageSwitches(loadConfig) {
  const pages = await Promise.all([...pageConfigs.keys()].map(async kind => (await readPage(kind, loadConfig))?.page));
  return pages.filter(Boolean);
}

export function pageSwitchPath(input) {
  const path = pageConfigs.get(input?.kind);
  if (!path || typeof input.enabled !== 'boolean' || Object.keys(input).some(k => !['kind', 'enabled', 'revision'].includes(k))) {
    fail('页面开关无效，仅可修改指定页面的启用状态。');
  }
  if (path === momentSettings && input.revision === null) return path;
  if (typeof input.revision !== 'string' || !input.revision) fail('缺少配置版本，请刷新后重试。', 409);
  return path;
}

export function editPageSwitch(source, enabled, kind) {
  const doc = pageDocument(source);
  if (kind === 'moments' && doc && !doc.has('enable')) {
    if (enabled) return source;
    doc.set('enable', false);
    return formatConfig(doc, source);
  }
  const node = pageScalar(doc);
  if (!node) fail('配置文件无效或缺少可编辑的顶层 enable 布尔值。');
  if (node.value === enabled) return source;
  // YAML ranges are UTF-16 offsets into the original source, excluding surrounding spaces and comments.
  const [start, end] = node.range;
  const old = source.slice(start, end);
  let next = String(enabled);
  if (old === old.toUpperCase()) next = next.toUpperCase();
  else if (/^[A-Z]/.test(old)) next = next[0].toUpperCase() + next.slice(1);
  const text = source.slice(0, start) + next + source.slice(end);
  if (Buffer.byteLength(text) > maxDataBytes) fail('单份页面配置最多 1 MiB。', 413);
  if (pageScalar(pageDocument(text))?.value !== enabled) fail('无法安全修改页面开关。');
  return text;
}

// Only expose category suggestions and the switch from the same configuration snapshot.
export async function readData(kind, source, version, loadConfig) {
  const result = { kind, revision: version, items: await parseData(kind, source) };
  const config = await readPage(kind, loadConfig);
  if (!config) return result;
  if (config.page) {
    result.pageEnabled = config.page.enabled;
    result.pageRevision = config.page.revision;
  }
  if (!categoryKinds.has(kind)) return result;
  const list = config.doc.get('categories');
  if (isSeq(list)) {
    result.categories = [];
    for (const item of list.items) {
      if (!isMap(item)) continue;
      const key = item.get('key'), label = item.get('label');
      if (typeof key === 'string' && key.trim() && typeof label === 'string' && label.trim()) {
        result.categories.push({ key, label });
      }
    }
  }
  return result;
}

export async function prepareData(kind, source, rows) {
  const result = await editData(kind, source, rows);
  if (Buffer.byteLength(result.text) > maxDataBytes) fail('单份数据文件最多 1 MiB。', 413);
  return result;
}

async function readExisting(root, path, bounded = false) {
  const { target, stat } = await file(root, path);
  if (bounded && stat.nlink !== 1) fail('不允许读取链接文件。');
  if (bounded && stat.size > maxDataBytes) fail('单份数据文件最多 1 MiB。', 413);
  const buffer = await readFile(target);
  if (bounded && buffer.length > maxDataBytes) fail('单份数据文件最多 1 MiB。', 413);
  if (!isUtf8(buffer)) fail('文件必须使用 UTF-8 编码。');
  return { target, stat, source: buffer.toString('utf8') };
}

// Existing files only: recheck the path and version immediately before the atomic replacement.
async function replaceExisting(root, path, expected, bounded, transform) {
  const { target, stat, source } = await readExisting(root, path, bounded);
  const conflict = () => fail('文件已被其他操作修改，请刷新后重试。', 409);
  if (expected !== revision(source)) conflict();
  if (!(stat.mode & 0o222)) fail('该文件为只读，无法保存。', 403);
  const { text, updated } = await transform(source);
  if (source === text) return updated;
  const temp = `${target}.${randomUUID()}.tmp`;
  try {
    await writeFile(temp, text, { flag: 'wx', mode: stat.mode });
    const latest = await readExisting(root, path, bounded);
    if (latest.source !== source || latest.stat.ino !== stat.ino) conflict();
    await rename(temp, target);
  } finally {
    await unlink(temp).catch(() => {});
  }
  return updated;
}

function matchesSignature(buffer, type) {
  const ascii = (start, end) => buffer.toString('latin1', start, end);
  switch (type) {
    case 'image/x-icon': {
      if (buffer.length < 22 || buffer.readUInt32LE(0) !== 65536) return false;
      const count = buffer.readUInt16LE(4);
      if (!count || 6 + count * 16 > buffer.length) return false;
      for (let i = 6; i < 6 + count * 16; i += 16) {
        const length = buffer.readUInt32LE(i + 8), offset = buffer.readUInt32LE(i + 12);
        if (!length || offset < 6 + count * 16 || offset + length > buffer.length) return false;
      }
      return true;
    }
    case 'image/png': return buffer.subarray(0, 8).toString('hex') === '89504e470d0a1a0a';
    case 'image/jpeg': return buffer.subarray(0, 3).toString('hex') === 'ffd8ff';
    case 'image/gif': return ['GIF87a', 'GIF89a'].includes(ascii(0, 6));
    case 'image/webp': return ascii(0, 4) === 'RIFF' && ascii(8, 12) === 'WEBP';
    case 'image/avif': {
      if (ascii(4, 8) !== 'ftyp') return false;
      const end = Math.min(buffer.readUInt32BE(0), buffer.length);
      for (let i = 8; i + 4 <= end; i += 4) {
        if (i !== 12 && ['avif', 'avis'].includes(ascii(i, i + 4))) return true;
      }
      return false;
    }
    default: return false;
  }
}

export function metadata(path, stat) {
  const url = '/' + path.split('/').slice(1).map(encodeURIComponent).join('/');
  return { path, url, size: stat.size, mtime: stat.mtimeMs };
}

async function listMedia(root) {
  const found = [];
  async function walk(folder) {
    const current = join(root, folder);
    const stat = await inspect(current);
    if (!stat?.isDirectory()) return;
    for (const entry of await readdir(current, { withFileTypes: true })) {
      if (!validPart(entry.name)) continue;
      const path = `${folder}/${entry.name}`;
      if (entry.isDirectory()) await walk(path);
      else if (entry.isFile() && imageType(path)) {
        const info = await inspect(join(root, path));
        if (info?.isFile()) found.push(metadata(path, info));
      }
    }
  }
  await directory(root, []);
  await walk('public');
  return found.sort((a, b) => b.mtime - a.mtime || a.path.localeCompare(b.path));
}

export function validateUpload(name, buffer) {
  if (!validPart(name) || Buffer.byteLength(name) > 230 || !imageType(name)) fail('图片文件名或格式不支持');
  if (!Buffer.isBuffer(buffer) || !buffer.length || buffer.length > 10 * 1024 * 1024) fail('图片不能为空且不能超过 10 MiB');
  if (!matchesSignature(buffer, imageType(name))) fail('图片签名与扩展名不符');
}

async function upload(root, name, buffer) {
  validateUpload(name, buffer);
  const folder = 'public/images/uploads';
  const dir = await directory(root, folder.split('/'), true);
  const ext = extname(name);
  for (let n = 0; ; n++) {
    const filename = n ? `${name.slice(0, -ext.length)}-${n}${ext}` : name;
    const target = join(dir, filename);
    let handle;
    try {
      handle = await open(target, 'wx');
    } catch (error) {
      if (error.code === 'EEXIST') continue;
      throw error;
    }
    try {
      await handle.writeFile(buffer);
      return metadata(`${folder}/${filename}`, await handle.stat());
    } catch (error) {
      await unlink(target).catch(() => {});
      throw error;
    } finally {
      await handle.close();
    }
  }
}

export function createResources(root) {
  const base = resolve(root);
  const loadConfig = path => readExisting(base, path, true);
  async function createMoments(text) {
    const dir = await directory(base, ['config'], true);
    if (await inspect(join(dir, 'moments.yml'))) fail('已有 moments.yml，不能创建重复配置。', 409);
    try {
      await writeFile(join(base, momentSettings), text, {flag:'wx'});
    } catch (error) {
      if (error.code === 'EEXIST') fail('动态页配置已存在，请刷新。', 409);
      throw error;
    }
  }
  // Serialize the revision check and replacement within this service instance.
  let pending = Promise.resolve();
  function serialize(operation) {
    const next = pending.then(operation);
    pending = next.catch(() => {});
    return next;
  }
  return {
    settings: () => readSettings(async path => {
      try { return await loadConfig(path); }
      catch (error) { if (error.status !== 404) throw error; }
    }),
    updateSettings(input) {
      return serialize(async () => {
        const { path, fields, revision: expected } = input ?? {};
        validateSettings(path, fields);
        if (path === momentSettings && expected === null) {
          const {text, updated} = editSettings(path, fields, 'enable: true\n');
          await createMoments(text);
          return updated;
        }
        return replaceExisting(base, path, expected, true, source => editSettings(path, fields, source));
      });
    },
    pageSwitches: () => readPageSwitches(loadConfig),
    updatePageSwitch(input) {
      return serialize(async () => {
        const path = pageSwitchPath(input);
        const { kind, enabled, revision: expected } = input;
        if (path === momentSettings && expected === null) {
          const text = `enable: ${enabled}\n`;
          await createMoments(text);
          return { kind, enabled, revision: revision(text) };
        }
        return replaceExisting(base, path, expected, true, source => {
          const text = editPageSwitch(source, enabled, kind);
          return { text, updated: { kind, enabled, revision: revision(text) } };
        });
      });
    },
    async data(kind) {
      const { source } = await readExisting(base, dataPath(kind), true);
      return readData(kind, source, revision(source), loadConfig);
    },
    updateData(input) {
      return serialize(() => {
        const { kind, revision: expected, rows } = input ?? {};
        return replaceExisting(base, dataPath(kind), expected, true, async source => {
          const { text, items } = await prepareData(kind, source, rows);
          return { text, updated: { kind, revision: revision(text), items } };
        });
      });
    },
    media: () => listMedia(base),
    upload: (name, buffer) => upload(base, name, buffer),
    async image(path) {
      if (typeof path !== 'string' || !/^(public|content)\//.test(path) || !imageType(path)) fail('图片路径无效');
      const { target } = await file(base, path);
      return { buffer: await readFile(target), type: imageType(path) };
    },
  };
}
