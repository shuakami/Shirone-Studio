import { isUtf8 } from 'node:buffer';
import { createHash, randomUUID } from 'node:crypto';
import { lstat, mkdir, open, readFile, readdir, rename, unlink, writeFile } from 'node:fs/promises';
import { extname, join, resolve } from 'node:path';
import { isMap, isScalar, isSeq, parseDocument } from 'yaml';
import { dataPath, editData, parseData } from './data.mjs';

const categoryKinds = new Set(['projects', 'devices', 'games', 'skills', 'timeline']);
const pageConfigs = new Map([...categoryKinds, 'anime', 'series', 'music'].map(kind => [kind, `config/${kind}.yaml`]));
export const pagePaths = Object.freeze([...pageConfigs.values()]);
const maxDataBytes = 1024 * 1024;

const schemas = new Map([
  ['config/site.yaml', ['title', 'subtitle', 'site', 'lang']],
  ['config/profile.yaml', ['name', 'bio', 'avatar']],
  ['config/announcement.yaml', ['title', 'content', 'closable']],
]);
export const settingPaths = [...schemas.keys()];
const images = new Map([
  ['.png', 'image/png'], ['.jpg', 'image/jpeg'], ['.jpeg', 'image/jpeg'],
  ['.webp', 'image/webp'], ['.gif', 'image/gif'], ['.avif', 'image/avif'],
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

function validate(path, key, value) {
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

export function parseSettings(path, source) {
  const doc = parseDocument(source);
  if (doc.errors.length || !isMap(doc.contents)) fail(`${path} 的 YAML 格式有误`);
  const fields = {};
  for (const key of schemas.get(path)) {
    const value = doc.get(key) ?? (key === 'closable' ? false : '');
    if (typeof value !== (key === 'closable' ? 'boolean' : 'string')) fail(`${path} 的 ${key} 类型不正确`);
    fields[key] = value;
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
  const changes = Object.entries(fields).filter(([key, value]) => data.fields[key] !== value);
  if (!changes.length) return { text: source, updated: data };
  for (const [key, value] of changes) doc.set(key, value);
  let text = doc.toString({ lineWidth: 0 });
  if (source.startsWith('\uFEFF')) text = '\uFEFF' + text;
  if (source.includes('\r\n')) text = text.replaceAll('\n', '\r\n');
  return { text, updated: parseSettings(path, text).data };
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
    const page = node && { kind, enabled: node.value, revision: config.revision ?? revision(config.source) };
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
  if (typeof input.revision !== 'string' || !input.revision) fail('缺少配置版本，请刷新后重试。', 409);
  return path;
}

export function editPageSwitch(source, enabled) {
  const node = pageScalar(pageDocument(source));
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
  // Serialize the revision check and replacement within this service instance.
  let pending = Promise.resolve();
  function serialize(operation) {
    const next = pending.then(operation);
    pending = next.catch(() => {});
    return next;
  }
  return {
    settings() {
      return Promise.all([...schemas.keys()].map(async path => {
        const { target } = await file(base, path);
        return parseSettings(path, await readFile(target, 'utf8')).data;
      }));
    },
    updateSettings(input) {
      return serialize(() => {
        const { path, fields, revision: expected } = input ?? {};
        validateSettings(path, fields);
        return replaceExisting(base, path, expected, false, source => editSettings(path, fields, source));
      });
    },
    pageSwitches: () => readPageSwitches(loadConfig),
    updatePageSwitch(input) {
      return serialize(() => {
        const path = pageSwitchPath(input);
        const { kind, enabled, revision: expected } = input;
        return replaceExisting(base, path, expected, true, source => {
          const text = editPageSwitch(source, enabled);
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
