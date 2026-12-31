import { isUtf8 } from 'node:buffer';
import { extname } from 'node:path';
import { dataPath, dataPaths } from './data.mjs';
import { decode, prepareContent, section } from './content.mjs';
import {
  editPageSwitch, editSettings, imageType, libraryConfig, metadata, momentSettings, pagePaths, pageSwitchPath, readSettings,
  prepareData, readData, readPageSwitches, settingPaths, validateSettings, validateUpload, validPart,
} from './resources.mjs';

const MiB = 1024 * 1024;
const maxText = MiB, maxImage = 10 * MiB, maxDocs = 300, maxTotal = 8 * MiB;
const marker = 'shirone.content.json';
const resourcePaths = new Set([marker, ...settingPaths, ...dataPaths, ...pagePaths, 'config/moments.yml', 'config']);
const paths = path => path.split('/').map(encodeURIComponent).join('/');
const plainFile = entry => entry?.type === 'blob' && ['100644', '100755'].includes(entry.mode);
const safePath = path => typeof path === 'string' && path.isWellFormed() && path.length <= 1024 &&
  path.split('/').every(part => validPart(part) && !part.startsWith('.') && Buffer.byteLength(part) <= 255);
class ApiError extends Error {}
function fail(message, status = 400) { throw Object.assign(new ApiError(message), { status }); }
function invalid() { fail('GitHub 返回了无法识别的数据，请稍后重试。', 502); }
function conflict() { fail('文件已变更或同名文件已存在，请刷新后重试。', 409); }
function checkPage(page) {
  if (!Number.isSafeInteger(page) || page < 1 || page > 1000) fail('无效页码。');
}
function checkRepo(name) {
  if (typeof name !== 'string' || !/^[a-zA-Z0-9-]{1,100}\/[\w.-]{1,100}$/.test(name) || /\/\.{1,2}$/.test(name)) {
    fail('仓库名应为“所有者/仓库名”。');
  }
}
function checkBranch(name) {
  if (typeof name !== 'string' || !name || !name.isWellFormed() || name.length > 255 || name.startsWith('-') ||
    /[\x00-\x20\x7f~^:?*\[\\]|\.\.|@\{|\.$/.test(name) || name.split('/').some(p => !p || p.startsWith('.') || p.endsWith('.lock'))) {
    fail('无效的分支名称。');
  }
}
function checkSha(value) {
  if (typeof value !== 'string' || !/^[a-f0-9]{40}$/.test(value)) invalid();
  return value;
}

// Never follow download_url, Link or redirects. Bound the actual decoded response, not just Content-Length.
function client(token, fetchImpl) {
  return async function request(endpoint, { method = 'GET', payload, raw = false, limit = 3 * MiB } = {}) {
    const headers = {
      Accept: raw ? 'application/vnd.github.raw+json' : 'application/vnd.github+json',
      Authorization: `Bearer ${token}`, 'X-GitHub-Api-Version': '2026-03-10', 'User-Agent': 'Shirone-Studio',
    };
    if (payload) headers['Content-Type'] = 'application/json';
    const signal = AbortSignal.timeout(20000);
    try {
      const response = await fetchImpl(`https://api.github.com${endpoint}`, {
        method, headers, signal, redirect: 'error', body: payload && JSON.stringify(payload),
      });
      if (!response.ok) {
        await response.body?.cancel().catch(() => {});
        const code = response.status;
        if (code === 401) fail('GitHub 授权失效，请重新登录。', 401);
        if (code === 429 || response.headers.get('x-ratelimit-remaining') === '0' || response.headers.has('retry-after')) {
          fail('GitHub 请求频率已达限制，请稍后重试。', 429);
        }
        if (code === 403) fail('GitHub 拒绝访问，请检查仓库权限或分支保护规则。', 403);
        if (code === 404) fail('未找到仓库、分支或文件，请检查授权。', 404);
        if (code === 409 || code === 422) conflict();
        if (code === 413) fail('文件超出 GitHub 限制。', 413);
        fail('GitHub 服务暂不可用，请稍后重试。', 502);
      }
      const chunks = [];
      let size = 0;
      for await (const chunk of response.body) {
        size += chunk.length;
        if (size > limit) fail('GitHub 响应过大，请缩小内容仓库或文件大小。', 413);
        chunks.push(chunk);
      }
      const buffer = Buffer.concat(chunks, size);
      if (raw) return buffer;
      return JSON.parse(buffer.toString('utf8'));
    } catch (error) {
      if (error instanceof ApiError) throw error;
      fail(signal.aborted ? '连接 GitHub 超时，请稍后重试。' : '无法连接 GitHub 或返回数据异常，请稍后重试。', 502);
    }
  };
}

function item(repo, canWrite = true, appList = false) {
  return {
    fullName: repo.full_name, defaultBranch: repo.default_branch, private: !!repo.private,
    writable: canWrite && !repo.archived && !repo.disabled && (repo.permissions?.push ?? appList) === true,
  };
}

export function github(token, fetchImpl = globalThis.fetch, scope = 'app') {
  if (typeof token !== 'string' || !token || /\s/.test(token)) fail('请先登录 GitHub。', 401);
  if (!['app', 'repo', 'public_repo'].includes(scope)) fail('不支持的 GitHub 授权范围。');
  const request = client(token, fetchImpl);
  const publicOnly = scope === 'public_repo';
  // An app user token may see public repositories outside the installation. Limit selection
  // to the repositories the GitHub App and the signed-in user can both access.
  async function catalogue() {
    const result = [];
    let budget = 20;
    async function pages(endpoint, key, mayWrite) {
      for (let page = 1; ; page++) {
        if (--budget < 0) fail('授权仓库过多，请缩小安装范围后重试。', 413);
        const data = await request(`${endpoint}page=${page}&per_page=100`);
        const list = key ? data?.[key] : data;
        if (!Array.isArray(list)) invalid();
        for (const repo of list) {
          if (!publicOnly || repo.private === false) result.push({ ...item(repo, mayWrite, scope === 'app'), installWrite: mayWrite });
        }
        if (list.length < 100 || data.total_count <= page * 100) return;
      }
    }
    if (scope === 'app') {
      const data = await request('/user/installations?per_page=100');
      if (!Array.isArray(data?.installations)) invalid();
      for (const install of data.installations) {
        if (install.suspended_at || !Number.isSafeInteger(install.id) || !['read', 'write'].includes(install.permissions?.contents)) continue;
        await pages(`/user/installations/${install.id}/repositories?`, 'repositories', install.permissions.contents === 'write');
      }
    } else {
      await pages(`/user/repos?sort=updated&visibility=${publicOnly ? 'public' : 'all'}&`, null, true);
    }
    return result;
  }
  let cache, expires = 0;
  function index(refresh = false) {
    if (refresh || !cache || Date.now() > expires) {
      expires = Date.now() + 30000;
      cache = catalogue().catch(error => { expires = 0; throw error; });
    }
    return cache;
  }
  async function authorize(fullName) {
    checkRepo(fullName);
    const name = fullName.toLowerCase();
    const allowed = scope !== 'app' || (await index()).find(repo => repo.fullName.toLowerCase() === name);
    if (!allowed) fail('请先将此仓库添加到 GitHub App 的授权范围。', 403);
    const info = await request(`/repos/${fullName}`);
    if (info?.full_name?.toLowerCase() !== name) invalid();
    if (publicOnly && info.private !== false) fail('当前授权仅可访问公开仓库。', 403);
    return item(info, scope !== 'app' || allowed.installWrite);
  }
  return {
    async profile() {
      const user = await request('/user');
      if (!user?.login || !Number.isSafeInteger(user.id)) invalid();
      return { login: user.login, id: user.id };
    },
    async repos(page = 1, search = '') {
      checkPage(page);
      if (typeof search !== 'string' || search.length > 200) fail('搜索词无效。');
      const query = search.trim().toLowerCase();
      const filtered = (await index(page === 1 && !query)).filter(repo => repo.fullName.toLowerCase().includes(query));
      return { repos: filtered.slice((page - 1) * 30, page * 30).map(({ installWrite, ...repo }) => repo), hasMore: filtered.length > page * 30 };
    },
    async branches(fullName, page = 1) {
      checkPage(page);
      await authorize(fullName);
      const data = await request(`/repos/${fullName}/branches?page=${page}&per_page=30`);
      if (!Array.isArray(data)) invalid();
      return { branches: data.map(entry => entry.name), hasMore: data.length === 30 };
    },
    async connect(fullName, branch) {
      checkBranch(branch);
      const info = await authorize(fullName);
      return workspace(request, info, branch, publicOnly);
    },
  };
}

async function workspace(request, { fullName, writable }, branch, publicOnly) {
  const repo = `/repos/${fullName}`;
  // Retain only a small set of immutable blobs for this selected repository.
  const blobs = new Map();
  let bytes = 0;
  function remember(sha, data) {
    if (blobs.has(sha) || data.length > MiB) return;
    while (blobs.size >= 320 || bytes + data.length > 6 * MiB) {
      const oldest = blobs.keys().next().value;
      bytes -= blobs.get(oldest).length;
      blobs.delete(oldest);
    }
    blobs.set(sha, data);
    bytes += data.length;
  }
  async function blob(entry, limit) {
    if (!entry) fail('文件不存在。', 404);
    if (!plainFile(entry)) fail('不能访问目录、符号链接或子模块。');
    if (!Number.isSafeInteger(entry.size) || entry.size < 0 || entry.size > limit) fail('此文件超出在线编辑限制。', 413);
    const sha = checkSha(entry.sha);
    const data = blobs.get(sha) ?? await request(`${repo}/git/blobs/${sha}`, { raw: true, limit });
    if (data.length !== entry.size) invalid();
    remember(sha, data);
    return data;
  }
  async function text(entry, limit = maxText) {
    const data = await blob(entry, limit);
    if (!isUtf8(data)) fail('内容必须使用 UTF-8 编码。');
    return data.toString('utf8');
  }

  let snapshot, pending;
  async function refresh() {
    if (publicOnly && (await request(repo)).private !== false) fail('当前授权仅可访问公开仓库。', 403);
    const info = await request(`${repo}/branches/${encodeURIComponent(branch)}`);
    if (info?.name !== branch) fail('分支不存在或已改名，请重新选择。', 404);
    const commit = checkSha(info.commit?.sha);
    if (snapshot?.commit === commit) return snapshot;
    const tree = checkSha(info.commit?.commit?.tree?.sha);
    const result = await request(`${repo}/git/trees/${tree}?recursive=1`, { limit: 6 * MiB });
    if (!Array.isArray(result?.tree)) invalid();
    if (result.truncated || result.tree.length > 12000) fail('仓库目录过大，请选择独立的 Shirone 内容仓库。', 413);
    const files = new Map();
    for (const entry of result.tree) {
      if (resourcePaths.has(entry.path) || /^(content|public)\//.test(entry.path) || ['content', 'public'].includes(entry.path)) {
        files.set(entry.path, entry);
      }
    }
    if (!plainFile(files.get(marker))) fail('所选分支缺少 shirone.content.json，请选择 Shirone 内容仓库。');
    const source = await text(files.get(marker), 64 * 1024);
    let config;
    try { config = JSON.parse(source.replace(/^\uFEFF/, '')); } catch {}
    if (config?.theme !== 'shirone') fail('所选分支不是有效的 Shirone 内容仓库。');
    snapshot = { files, commit, loaded: Date.now() };
    return snapshot;
  }
  function current(allowBriefCache = false) {
    if (allowBriefCache && snapshot && Date.now() - snapshot.loaded < 5000) return snapshot;
    pending ??= refresh().finally(() => { pending = undefined; });
    return pending;
  }
  await current();

  async function site(files) {
    const entry = files.get('config/site.yaml');
    return entry ? text(entry) : undefined;
  }
  function documents(files, replacing, bytes = 0) {
    const docs = [...files.values()].filter(entry => plainFile(entry) && safePath(entry.path) &&
      /^content\/(posts|moments|series|spec)\/.+\.mdx?$/.test(entry.path));
    const total = docs.reduce((sum, entry) => sum + (entry.path === replacing ? 0 : entry.size), bytes);
    if (docs.length + (replacing && !files.has(replacing) ? 1 : 0) > maxDocs || total > maxTotal) {
      fail('在线模式支持最多 300 篇内容，合计不超过 8 MiB。', 413);
    }
    return docs;
  }
  async function library() {
    const { files } = await current();
    const docs = documents(files);
    const [config, series] = await Promise.all([site(files), loadConfig(files)('config/series.yaml').catch(() => undefined)]);
    const entries = [];
    for (let index = 0; index < docs.length; index += 5) {
      const chunk = await Promise.all(docs.slice(index, index + 5).map(async entry => {
        const path = entry.path;
        try {
          const source = await text(entry);
          return { ...decode(path, source).record, revision: entry.sha };
        } catch (error) {
          if (error.status !== 400 && error.status !== 413) throw error;
          return { path, error: error.message, meta: {}, body: '', revision: '' };
        }
      }));
      entries.push(...chunk);
    }
    return { repo: fullName.split('/')[1], branch, ...libraryConfig(config,series?.source), entries };
  }
  function verify(files, path, expected) {
    const entry = files.get(path);
    if (entry && !plainFile(entry)) fail('只允许编辑普通文件。');
    if ((entry?.sha ?? null) !== expected) conflict();
    const parts = path.split('/');
    for (let i = 1; i < parts.length; i++) {
      const parent = files.get(parts.slice(0, i).join('/'));
      if (parent && parent.type !== 'tree') fail('不能在文件或链接下创建内容。');
    }
    return entry;
  }
  async function commit(path, revision, data, message) {
    const payload = { message: `${message} ${path}`, branch };
    if (revision) payload.sha = checkSha(revision);
    if (data) payload.content = data.toString('base64');
    const result = await request(`${repo}/contents/${paths(path)}`, { method: data ? 'PUT' : 'DELETE', payload });
    snapshot = undefined;
    if (data) {
      const sha = checkSha(result?.content?.sha);
      remember(sha, data);
      return sha;
    }
  }
  async function save({ path, revision, meta, body }) {
    if (!safePath(path)) fail('无效的内容路径。');
    if (section(path) === 'spec' && revision === null) fail('独立页面仅支持编辑已有文件。');
    if (!meta || typeof meta !== 'object' || Array.isArray(meta) || typeof body !== 'string') fail('元数据或正文格式错误。');
    const { files } = await current();
    const entry = verify(files, path, revision);
    const source = entry ? await text(entry) : '';
    const result = await prepareContent(path, source, meta, body, () => site(files));
    if (Buffer.byteLength(result.text) > maxText) fail('单篇文章最多 1 MiB。', 413);
    documents(files, path, Buffer.byteLength(result.text));
    const sha = entry && result.text === source ? revision : await commit(path, revision, Buffer.from(result.text), entry ? '更新' : '新增');
    return { ...result.record, revision: sha };
  }
  async function archive({ path, revision }) {
    if (!safePath(path) || section(path) === 'spec') fail('仅可归档文章、说说与系列。');
    if (!revision) conflict();
    const state = await current();
    verify(state.files, path, revision);
    await commit(path, revision, null, '归档');
    return { backup: `https://github.com/${fullName}/blob/${state.commit}/${paths(path)}` };
  }
  async function settings() {
    const { files } = await current();
    return readSettings(loadConfig(files));
  }
  async function updateSettings({ path, revision, fields }) {
    validateSettings(path, fields);
    const creating = path === momentSettings && revision === null;
    if (!revision && !creating) conflict();
    const { files } = await current();
    if (creating && files.has('config/moments.yml')) conflict();
    const entry = verify(files, path, revision);
    const source = creating ? 'enable: true\n' : await text(entry);
    const result = editSettings(path, fields, source);
    if (Buffer.byteLength(result.text) > maxText) fail('站点设置文件最多 1 MiB。', 413);
    const sha = !creating && source === result.text ? revision : await commit(path, revision, Buffer.from(result.text), '修改配置');
    return { ...result.updated, revision: sha };
  }
  function loadConfig(files) {
    return async path => {
      const entry = files.get(path);
      if (entry) return { source: await text(entry), revision: entry.sha };
    };
  }
  async function pageSwitches() {
    const { files } = await current();
    return readPageSwitches(loadConfig(files));
  }
  async function updatePageSwitch(input) {
    const path = pageSwitchPath(input);
    const { kind, enabled, revision } = input;
    const { files } = await current();
    const entry = verify(files, path, revision);
    if (path === momentSettings && revision === null) {
      if (files.has('config/moments.yml')) conflict();
      const sha = await commit(path, null, Buffer.from(`enable: ${enabled}\n`), '创建动态页配置');
      return { kind, enabled, revision: sha };
    }
    const source = await text(entry);
    const updated = editPageSwitch(source, enabled, kind);
    const sha = source === updated ? revision : await commit(path, revision, Buffer.from(updated), '修改页面开关');
    return { kind, enabled, revision: sha };
  }
  async function data(kind) {
    const path = dataPath(kind);
    const { files } = await current();
    const entry = files.get(path);
    const source = await text(entry);
    return readData(kind, source, entry.sha, loadConfig(files));
  }
  async function updateData({ kind, revision, rows }) {
    const path = dataPath(kind);
    if (!revision) conflict();
    const { files } = await current();
    const source = await text(verify(files, path, revision));
    const result = await prepareData(kind, source, rows);
    const sha = source === result.text ? revision : await commit(path, revision, Buffer.from(result.text), '更新数据');
    return { kind, revision: sha, items: result.items };
  }
  async function media() {
    const { files } = await current();
    // Git trees contain no per-file timestamps. Preserve deterministic path order without N extra commits requests.
    return [...files.values()].filter(entry => plainFile(entry) && entry.path.startsWith('public/') && safePath(entry.path) && imageType(entry.path))
      .map(entry => metadata(entry.path, { size: entry.size, mtimeMs: 0 }));
  }
  async function upload(name, buffer) {
    validateUpload(name, buffer);
    if (!safePath(name)) fail('无效的图片文件名。');
    const { files } = await current();
    const ext = extname(name);
    let path = `public/images/uploads/${name}`;
    for (let n = 1; files.has(path); n++) path = `public/images/uploads/${name.slice(0, -ext.length)}-${n}${ext}`;
    verify(files, path, null);
    await commit(path, null, buffer, '上传图片');
    return metadata(path, { size: buffer.length, mtimeMs: Date.now() });
  }
  async function image(path) {
    if (!safePath(path) || !/^(public|content)\//.test(path) || !imageType(path)) fail('图片路径无效。');
    const { files } = await current(true);
    return { data: await blob(files.get(path), maxImage), type: imageType(path) };
  }
  let writing = false;
  function write(operation) {
    return async (...args) => {
      if (!writable) fail('当前仓库仅允许读取。', 403);
      if (writing) fail('另一笔提交尚未完成，请稍后重试。', 409);
      writing = true;
      try { return await operation(...args); } finally { writing = false; }
    };
  }
  return {
    fullName, branch, writable, library, settings, pageSwitches, data, media, image,
    save: write(save), archive: write(archive), updateSettings: write(updateSettings),
    updatePageSwitch: write(updatePageSwitch), updateData: write(updateData), upload: write(upload),
  };
}
