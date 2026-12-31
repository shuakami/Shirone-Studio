import { isUtf8 } from 'node:buffer';
import { createHash, randomUUID } from 'node:crypto';
import { link, lstat, mkdir, open, readFile, readdir, rename, unlink } from 'node:fs/promises';
import { basename, dirname, join, resolve } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { isMap, parseDocument } from 'yaml';

const sections = ['posts', 'moments', 'series', 'spec'];
const conflict = '文件已被修改、移动或删除，请先重新载入。';
const digest = text => createHash('sha256').update(text).digest('hex');

function fail(message, status = 400) {
  throw Object.assign(new Error(message), { status });
}

export function section(path) {
  if (typeof path !== 'string') fail('请指定 Markdown 文件路径。');
  const parts = path.split('/');
  if (parts[0] !== 'content' || !sections.includes(parts[1]) || !/\.mdx?$/.test(parts.at(-1))) {
    fail('仅支持 content 下的文章、说说、系列和独立页面。');
  }
  for (const part of parts) {
    if (!part || /^[. ]|[. ]$|[\x00-\x1f<>:"\\|?*]/.test(part) || /^(con|prn|aux|nul|com[1-9¹²³]|lpt[1-9¹²³])(?:\.|$)/i.test(part)) {
      fail('文件路径包含不安全的目录或文件名。');
    }
  }
  return parts[1];
}

async function inspect(file) {
  let stat;
  try { stat = await lstat(file); } catch (error) {
    if (error.code === 'ENOENT') return undefined;
    throw error;
  }
  if (stat?.isSymbolicLink()) fail('不能操作符号链接或目录联接。');
  return stat;
}

// Check each component before descending. Recursive mkdir could otherwise follow a junction.
async function directory(root, relative, create = false) {
  let current = root;
  for (const part of ['', ...relative.split('/')]) {
    current = join(current, part);
    let stat = await inspect(current);
    if (!stat && part && create) {
      try { await mkdir(current); } catch (error) { if (error.code !== 'EEXIST') throw error; }
      stat = await inspect(current);
    }
    if (!stat) return null;
    if (!stat.isDirectory()) fail('路径中的目录已被普通文件占用。', 409);
  }
  return current;
}

async function load(root, path) {
  const parent = await directory(root, path.slice(0, path.lastIndexOf('/')));
  if (!parent) return null;
  const file = join(root, path);
  const stat = await inspect(file);
  if (!stat) return null;
  if (!stat.isFile()) fail('仅可读取普通文件。');
  let bytes;
  try { bytes = await readFile(file); } catch (error) {
    if (error.code === 'ENOENT') return null;
    throw error;
  }
  if (!isUtf8(bytes)) fail('文件不是有效的 UTF-8，请先检查编码。');
  return { text: bytes.toString('utf8'), mode: stat.mode };
}

function yamlMap(text) {
  const doc = parseDocument(text, { prettyErrors: false });
  if (doc.errors.length || (doc.contents && !isMap(doc.contents))) fail('YAML 格式错误，请检查字段、缩进或重复的键。');
  if (!doc.contents) doc.contents = doc.createNode({});
  try {
    const meta = doc.toJS({ maxAliasCount: 100, json: true });
    JSON.stringify(meta); // reject circular aliases before returning a record to the server
    return { doc, meta };
  } catch {
    fail('YAML 中包含无法安全解析的引用。');
  }
}

export function decode(path, text) {
  const bom = text.startsWith('\uFEFF') ? '\uFEFF' : '';
  const source = text.slice(bom.length);
  const start = /^---[ \t]*(\r?\n)/.exec(source);
  const rest = start ? source.slice(start[0].length) : source;
  const end = start && /^---[ \t]*(?:\r?\n|$)/m.exec(rest);
  if (start && !end) fail('文章开头的 YAML 缺少结束行 ---。');
  const { doc, meta } = yamlMap(end ? rest.slice(0, end.index) : '');
  const body = end ? rest.slice(end.index + end[0].length) : rest;
  const header = text.slice(0, text.length - body.length);
  return { doc, bom, header, eol: start?.[1] ?? (body.includes('\r\n') ? '\r\n' : '\n'),
    record: { path, meta, body, revision: digest(text) } };
}

function encode(original, patch, body) {
  const { doc, header, bom, eol, record } = original;
  let changed = false;
  for (const [key, value] of Object.entries(patch)) {
    if (['__proto__', 'prototype', 'constructor'].includes(key)) fail('不支持该元数据字段名。');
    if (value === null) {
      changed = doc.delete(key) || changed;
    } else if (!isDeepStrictEqual(record.meta[key], value)) {
      const before = doc.get(key, true);
      doc.set(key, doc.createNode(value));
      const after = doc.get(key, true);
      if (before && before !== after) {
        after.comment = before.comment;
        after.commentBefore = before.commentBefore;
        after.spaceBefore = before.spaceBefore;
        if ('flow' in before) after.flow = before.flow;
      }
      changed = true;
    }
  }
  // Preserve the original YAML byte-for-byte for body-only edits.
  if (!changed) return header + (header !== bom && !header.endsWith('\n') && body ? eol : '') + body;
  const yaml = doc.toString({ lineWidth: 0 }).replace(/\r?\n/g, eol);
  return `${bom}---${eol}${yaml}---${eol}${body}`;
}

function validDay(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(value);
  return Number.isFinite(+date) && date.toISOString().slice(0, 10) === value;
}

async function validate(loadSite, type, meta) {
  if (type === 'spec') return;
  if (type !== 'moments' && (typeof meta.title !== 'string' || !meta.title.trim())) fail('请填写标题。');
  if (type === 'series') {
    if (meta.status !== undefined && !['ongoing', 'completed'].includes(meta.status)) fail('请选择系列状态：连载中或已完结。');
    return;
  }
  if (meta.encrypted && !String(meta.password ?? '').trim()) fail('加密内容必须设置密码。');
  if (meta.tags !== undefined && (!Array.isArray(meta.tags) || meta.tags.some(tag => typeof tag !== 'string'))) fail('标签必须为文本列表。');
  if (type === 'moments') {
    if (meta.images !== undefined && (!Array.isArray(meta.images) || meta.images.some(image =>
      !image || typeof image.src !== 'string' || !image.src.trim() ||
      (image.alt !== undefined && typeof image.alt !== 'string')))) fail('动态配图需要图片地址，可选填文字说明。');
    if (typeof meta.published !== 'string' || !/^\d{4}-\d{2}-\d{2} (?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d$/.test(meta.published) || !validDay(meta.published.slice(0, 10))) {
      fail('说说发布时间须为 YYYY-MM-DD HH:mm:ss。');
    }
    return;
  }
  if (meta.seriesOrder !== undefined && !Number.isInteger(meta.seriesOrder)) fail('系列序号必须为整数。');
  let calendar;
  for (const field of ['published', 'updated']) {
    const day = meta[field];
    const time = meta[field + 'At'];
    if (field === 'updated' && day === undefined && time === undefined) continue;
    if (!validDay(day)) fail(`${field} 必须是有效日期（YYYY-MM-DD）。`);
    if (time === undefined) continue;
    if (typeof time !== 'string' || !/^\d{4}-\d{2}-\d{2}T(?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d(?:\.\d+)?)?(?:Z|[+-]\d{2}:\d{2})$/.test(time) || !validDay(time.slice(0, 10)) || !Number.isFinite(Date.parse(time))) {
      fail(`${field}At 必须是带时区的完整 ISO 时间。`);
    }
    if (!calendar) {
      const config = await loadSite();
      const timeZone = config ? yamlMap(config).meta.timeZone ?? 'Asia/Shanghai' : 'Asia/Shanghai';
      try { calendar = new Intl.DateTimeFormat('sv-SE', { timeZone }); }
      catch { fail('config/site.yaml 中的 timeZone 时区无效。'); }
    }
    if (calendar.format(new Date(time)) !== day) fail(`${field}At 在站点时区下的日期与 ${field} 不一致。`);
  }
}

export async function prepareContent(path, source, meta, body, loadSite) {
  if (path.startsWith('content/series/') && !/^content\/series\/[^/]+\.md$/.test(path)) {
    fail('Shirone 系列请直接保存在 content/series 下，使用 .md 文件，不支持子目录。');
  }
  if (path.startsWith('content/moments/') && !path.endsWith('.md')) fail('Shirone 动态只支持 .md 文件。');
  const text = encode(decode(path, source), meta, body);
  const record = decode(path, text).record;
  if (record.body !== body) fail('正文起始内容与 YAML 分隔符冲突。');
  await validate(loadSite, section(path), record.meta);
  return { text, record };
}

async function checkRevision(root, path, revision) {
  const current = await load(root, path);
  if ((current ? digest(current.text) : null) !== revision) fail(current && revision === null ? '同名文件已存在，请更换路径。' : conflict, 409);
  return current;
}

// Serialize mutations so simultaneous editor tabs cannot both commit the same revision.
let pending = Promise.resolve();
function mutate(action) {
  const result = pending.then(action);
  pending = result.catch(() => {});
  return result;
}

export function createContent(root, trashRoot) {
  root = resolve(root);

  async function read(path) {
    section(path);
    const current = await load(root, path);
    if (!current) fail('找不到该文件。', 404);
    return decode(path, current.text).record;
  }

  async function list() {
    const records = [];
    async function walk(relative) {
      const dir = await directory(root, relative);
      if (!dir) return;
      for (const entry of await readdir(dir, { withFileTypes: true })) {
        if (entry.isSymbolicLink() || entry.name.startsWith('.')) continue;
        const path = `${relative}/${entry.name}`;
        if (entry.isDirectory()) await walk(path);
        else if (entry.isFile() && /\.mdx?$/.test(entry.name)) {
          try { records.push(await read(path)); }
          catch (error) { records.push({ path, error: error.status ? error.message : '文件读取失败。', meta: {}, body: '', revision: '' }); }
        }
      }
    }
    for (const type of sections) await walk(`content/${type}`);
    return records;
  }

  async function save({ path, meta, body, revision }) {
    const type = section(path);
    if (type === 'spec' && revision === null) fail('独立页面仅支持编辑已有文件。');
    if (!meta || typeof meta !== 'object' || Array.isArray(meta) || typeof body !== 'string') fail('元数据或正文格式错误。');
    const current = await checkRevision(root, path, revision);
    const { text, record } = await prepareContent(path, current?.text ?? '', meta, body,
      async () => (await load(root, 'config/site.yaml'))?.text);
    if (current?.text === text) return record;
    const file = join(root, path);
    if (!current && !await directory(root, path.slice(0, path.lastIndexOf('/')), true)) fail('找不到内容仓库。', 404);
    const temp = join(dirname(file), `.shirone-${randomUUID()}.tmp`);
    const handle = await open(temp, 'wx', current?.mode ?? 0o600);
    try {
      try { await handle.writeFile(text); await handle.sync(); } finally { await handle.close(); }
      await checkRevision(root, path, revision);
      if (current) await rename(temp, file);
      else await link(temp, file); // atomic, unlike rename, refuses to overwrite a racing create
    } catch (error) {
      if (error.code === 'EEXIST') fail(conflict, 409);
      throw error;
    } finally {
      await unlink(temp).catch(error => { if (error.code !== 'ENOENT') throw error; });
    }
    return record;
  }

  async function archive({ path, revision }) {
    if (section(path) === 'spec') fail('独立页面仅支持编辑。');
    if (!revision) fail(conflict, 409);
    await checkRevision(root, path, revision);
    if (!trashRoot) fail('请先指定归档目录。');
    const trash = resolve(trashRoot);
    const stamp = new Date().toISOString().replaceAll(':', '-');
    const parent = await directory(dirname(trash), `${basename(trash)}/${stamp}/${path.slice(0, path.lastIndexOf('/'))}`, true);
    if (!parent) fail('找不到归档目录。', 404);
    const backup = join(parent, basename(path));
    if (await inspect(backup)) fail('归档路径已存在，请重试。', 409);
    await checkRevision(root, path, revision);
    try { await rename(join(root, path), backup); } catch (error) {
      if (error.code === 'EXDEV') fail('归档目录必须与内容仓库位于同一磁盘。');
      throw error;
    }
    return { backup };
  }

  return { read, list, save: input => mutate(() => save(input)), archive: input => mutate(() => archive(input)) };
}
