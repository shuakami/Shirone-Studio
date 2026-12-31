import assert from 'node:assert/strict';
import { test } from 'node:test';
import { github } from '../server/github.mjs';

const fullName = 'test/content';
const branch = 'draft/中文';
const post = 'content/posts/新文章.md';
const origin = '/repos/test/content';
const token = 'fixture-token';
const png = Buffer.from('89504e470d0a1a0a', 'hex');
const json = (data, status = 200) => Response.json(data, { status });

// Fully in-memory GitHub API fixture: no credentials, filesystem or network access.
function mock({ write = true, push = true, scope = 'app', privateRepo = true } = {}) {
  const files = new Map();
  const writes = [], requests = [];
  let serial = 0;
  const sha = () => (++serial).toString(16).padStart(40, '0');
  let head, tree;
  function put(path, source, mode = '100644') {
    const data = Buffer.from(source);
    files.set(path, { data, entry: { path, type: 'blob', mode, size: data.length, sha: sha() } });
    head = sha();
    tree = sha();
  }
  put('shirone.content.json', '{"theme":"shirone"}');
  put('config/site.yaml', 'title: 我的站点 # 站名\nsite: https://example.org/\nlang: zh-CN\ntimeZone: Asia/Tokyo\n');
  put('config/profile.yaml', 'name: 作者\n');
  put('config/announcement.yaml', 'closable: true\n');
  put('public/图.png', png);
  const repo = { full_name: fullName, private: privateRepo, default_branch: 'main' };
  const fetchImpl = async (url, init) => {
    const parsed = new URL(url);
    const route = decodeURIComponent(parsed.pathname);
    requests.push({ url: parsed, init, route });
    if (route === '/user') return json({ login: 'test', id: 23, extra: 'not returned' });
    if (route === '/user/installations') return json({ installations: [{ id: 17, permissions: { contents: write ? 'write' : 'read' } }] });
    if (route === '/user/installations/17/repositories') return json({ repositories: [repo], total_count: 1 });
    if (route === '/user/repos') return json([repo]);
    if (route === origin) return json({ ...repo, permissions: { push } });
    if (route === `${origin}/branches`) return json([{ name: branch }]);
    if (route === `${origin}/branches/${branch}`) return json({ name: branch, commit: { sha: head, commit: { tree: { sha: tree } } } });
    if (route === `${origin}/git/trees/${tree}`) return json({ truncated: false, tree: [...files.values()].map(f => f.entry) });
    if (route.startsWith(`${origin}/git/blobs/`)) {
      const file = [...files.values()].find(f => f.entry.sha === route.split('/').pop());
      if (file) return new Response(file.data);
    }
    if (route.startsWith(`${origin}/contents/`)) {
      const path = route.slice(`${origin}/contents/`.length);
      const body = JSON.parse(init.body);
      writes.push({ path, body, method: init.method });
      if (files.get(path)?.entry.sha !== body.sha || body.branch !== branch) return json({}, 409);
      if (init.method === 'PUT') {
        put(path, Buffer.from(body.content, 'base64'));
        return json({ content: files.get(path).entry }, 201);
      }
      if (init.method === 'DELETE') {
        files.delete(path);
        head = sha();
        tree = sha();
        return json({ content: null });
      }
    }
    return json({ message: `invalid request ${route}` }, 404);
  };
  const api = github(token, fetchImpl, scope);
  return { api, files, put, writes, requests, connect: () => api.connect(fullName, branch) };
}

test('App 仓库与用户权限取交集，名单以外和仅公开授权均不可访问私库', async () => {
  const { api, requests } = mock();
  assert.deepEqual(await api.profile(), { login: 'test', id: 23 });
  assert.deepEqual(await api.repos(1, 'CONTENT'), { repos: [{ fullName, defaultBranch: 'main', private: true, writable: true }], hasMore: false });
  assert.deepEqual(await api.branches(fullName, 1), { branches: [branch], hasMore: false });
  await assert.rejects(api.connect('test/outside', branch), { status: 403 });
  await assert.rejects(api.connect('test/..', branch), { status: 400 });
  await assert.rejects(api.connect(fullName, 'feature/../main'), { status: 400 });
  for (const { url, init } of requests) {
    assert.equal(url.origin, 'https://api.github.com');
    assert.equal(init.redirect, 'error');
    assert.equal(init.headers.Authorization, `Bearer ${token}`);
  }
  for (const options of [{ write: false }, { push: false }]) {
    const app = await mock(options).connect();
    assert.equal(app.writable, false);
    await assert.rejects(app.archive({ path: post }), { status: 403 });
  }
  const restricted = mock({ scope: 'public_repo' });
  assert.deepEqual((await restricted.api.repos(1)).repos, []);
  await assert.rejects(restricted.connect(), { status: 403 });
  assert.equal((await mock({ scope: 'repo' }).connect()).writable, true);
});

test('读取所选分支，创建、更新和归档使用对应文件 SHA；并发变更不会被覆盖', async () => {
  const { connect, files, writes, put } = mock();
  const app = await connect();
  const meta = { title: '第一版', published: '2026-05-20', publishedAt: '2026-05-19T15:30:00Z', draft: true };
  const created = await app.save({ path: post, meta, body: '正文', revision: null });
  assert.equal(created.revision, files.get(post).entry.sha);
  assert.equal(writes[0].body.sha, undefined);
  assert.deepEqual(await app.library(), { repo: 'content', branch, zone: 'Asia/Tokyo', entries: [created] });
  const saved = await app.save({ ...created, meta: { draft: false } });
  assert.equal(saved.meta.title, '第一版');
  assert.equal(writes[1].body.sha, created.revision);
  assert.notEqual(saved.revision, created.revision);
  await assert.rejects(app.archive(created), { status: 409 });
  put(post, '---\ntitle: 其他人修改\npublished: 2026-05-20\n---\n新内容');
  await assert.rejects(app.save(saved), { status: 409 });
  assert.equal(writes.length, 2);
  const [latest] = (await app.library()).entries;
  const archived = await app.archive(latest);
  assert.match(archived.backup, /^https:\/\/github\.com\/test\/content\/blob\//);
  assert.equal(writes[2].method, 'DELETE');
  assert.equal(writes[2].body.sha, latest.revision);
  assert.equal(files.has(post), false);
});

test('GitHub 动态页首次保存、开关和导航更新使用各自文件 SHA', async () => {
  const { connect, put, files, writes } = mock();
  put('config/nav-bar.yaml', 'links: [{preset: Home}]\n');
  const app = await connect();
  const settings = await app.settings();
  const moment = settings.find(item => item.path === 'config/moments.yaml');
  const nav = settings.find(item => item.path === 'config/nav-bar.yaml');
  const saved = await app.updateSettings({...moment, fields:{title:'随想'}});
  assert.equal(writes[0].body.sha, undefined);
  assert.equal(saved.revision, files.get(moment.path).entry.sha);
  await assert.rejects(app.updatePageSwitch({kind:'moments',revision:null,enabled:false}), {status:409});
  const [page] = await app.pageSwitches();
  assert.equal(page.enabled,true);
  await app.updatePageSwitch({...page,enabled:false});
  assert.equal(writes[1].body.sha, saved.revision);
  assert.match(files.get(moment.path).data.toString(), /title: 随想/);
  const next = await app.updateSettings({...nav,fields:{series:true,moments:true}});
  assert.equal(writes[2].body.sha,nav.revision);
  assert.deepEqual(next.fields,{series:true,moments:true});
});

test('配置修改保留注释及其他键；媒体上传去重，读取不跟随符号链接', async () => {
  const { connect, files, put, writes } = mock();
  put('public/链接.png', 'hello', '120000');
  put('content/posts/相对引用.png', png);
  const app = await connect();
  const [site] = await app.settings();
  const saved = await app.updateSettings({ ...site, fields: { title: '新标题' } });
  assert.equal(writes[0].body.sha, site.revision);
  assert.equal(saved.revision, files.get(site.path).entry.sha);
  assert.match(files.get(site.path).data.toString(), /新标题 # 站名[\s\S]*timeZone: Asia\/Tokyo/);
  await assert.rejects(app.updateSettings(site), { status: 409 });
  const [picture] = await app.media();
  assert.equal(picture.path, 'public/图.png');
  assert.deepEqual(await app.image('content/posts/相对引用.png'), { data: png, type: 'image/png' });
  await assert.rejects(app.image('public/链接.png'), { status: 400 });
  await assert.rejects(app.upload('伪装.jpg', png), { status: 400 });
  assert.equal((await app.upload('图.png', png)).path, 'public/images/uploads/图.png');
  assert.equal((await app.upload('图.png', png)).path, 'public/images/uploads/图-1.png');
});

test('错误内容仓、非白名单文件、链接和会超出容量的变更均不提交', async () => {
  const { connect, put, writes, files } = mock();
  put('shirone.content.json', '{}');
  await assert.rejects(connect(), { status: 400 });
  put('shirone.content.json', '{"theme":"shirone"}');
  put('content/posts/link', '../other', '120000');
  const app = await connect();
  const input = { revision: null, meta: { title: '标题', published: '2026-01-01' }, body: '测试' };
  for (const path of ['.github/workflows/ci.yml', 'content/posts/../spec/about.md', 'content/posts/link/test.md', 'content/posts/.github/a.md']) {
    await assert.rejects(app.save({ ...input, path }), { status: 400 });
  }
  await assert.rejects(app.updateSettings({ path: '.github/workflows/ci.yml', fields: {} }), { status: 400 });
  await assert.rejects(app.image('public/../private/key.png'), { status: 400 });
  for (let i = 0; i < 300; i++) put(`content/posts/${i}.md`, 'x');
  await assert.rejects(app.save({ ...input, path: post }), { status: 413 });
  files.delete('content/posts/299.md');
  put('content/posts/0.md', 'x');
  for (let i = 0; i < 8; i++) files.get(`content/posts/${i}.md`).entry.size = 1024 * 1024;
  await assert.rejects(app.save({ ...input, path: post }), { status: 413 });
  assert.deepEqual(writes, []);
});

test('不向客户端透出网络异常、令牌或 GitHub 错误正文', async () => {
  for (const [status, handler] of [[502, () => { throw new Error(token); }], [401, () => json({ message: token }, 401)],
    [429, () => json({ message: token }, 429)], [409, () => json({ message: token }, 409)]]) {
    await assert.rejects(github(token, handler).profile(), error => error.status === status && !error.message.includes(token));
  }
});

test('GitHub 数据接口读取白名单分类和页面开关，编辑使用原文件 SHA，拒绝过期版本', async () => {
  const { connect, files, put, writes } = mock();
  const skill = { name: 'Node.js', category: 'backend', level: 'advanced' };
  const path = 'data/skills.ts';
  put(path, `export const skillsData: SkillItem[] = [${JSON.stringify(skill)}];\n`);
  put('config/skills.yaml', 'enable: true\nsecret: hidden\ncategories: [{key: backend, label: 后端, description: hidden}]\n');
  const app = await connect();
  const initial = await app.data('skills');
  assert.deepEqual(initial, { kind: 'skills', revision: files.get(path).entry.sha, items: [skill],
    categories: [{ key: 'backend', label: '后端' }], pageEnabled: true, pageRevision: files.get('config/skills.yaml').entry.sha });
  const updated = { ...skill, level: 'expert' };
  const save = { kind: 'skills', revision: initial.revision, rows: [{ index: 0, value: updated }] };
  const saved = await app.updateData(save);
  assert.deepEqual(saved, { kind: 'skills', revision: files.get(path).entry.sha, items: [updated] });
  assert.equal(writes.length, 1);
  assert.equal(writes[0].path, path);
  assert.equal(writes[0].body.sha, initial.revision);
  assert.equal(writes[0].body.branch, branch);
  await assert.rejects(app.updateData(save), { status: 409 });
  await assert.rejects(app.updateData({ ...save, kind: 'friends', revision: null }), { status: 409 });
  assert.equal(writes.length, 1);
});

test('GitHub 只读授权、数据文件名、链接、大小和编码校验在提交前生效', async () => {
  const view = mock({ push: false });
  view.put('data/friends.ts', 'export const friendsData: FriendItem[] = [];');
  const reader = await view.connect();
  const initial = await reader.data('friends');
  await assert.rejects(reader.updateData({ ...initial, rows: [] }), { status: 403 });
  assert.deepEqual(view.writes, []);
  const { connect, put, writes } = mock();
  put('data/other.ts', 'not permitted');
  put('data/friends.ts', 'link', '120000');
  put('data/skills.ts', Buffer.from([0xff]));
  put('data/games.ts', Buffer.alloc(1024 * 1024 + 1));
  const app = await connect();
  for (const kind of ['.github/workflows', 'other', 'friends', 'skills']) {
    await assert.rejects(app.data(kind), { status: 400 });
  }
  await assert.rejects(app.updateData({ kind: 'other', revision: 'invalid', rows: [] }), { status: 400 });
  await assert.rejects(app.data('games'), { status: 413 });
  await assert.rejects(app.data('compass'), { status: 404 });
  assert.deepEqual(writes, []);
});

test('GitHub 页面开关返回配置 SHA，修改仅提交指定分支上的单一文件，不重复提交相同状态', async () => {
  const { connect, put, files, writes } = mock();
  const path = 'config/anime.yaml';
  const source = '\uFEFF# 页面\r\nenable: true  # 开关\r\nprivate: secret\r\nnested: {enable: true}\r\n';
  put(path, source);
  put('config/music.yaml', 'enable: false\n');
  put('config/series.yaml', 'enable: true\n');
  put('config/friends.yaml', 'enable: true\n');
  put('data/anime.ts', 'export const animeData = [];');
  const app = await connect();
  const data = await app.data('anime');
  assert.equal(data.pageEnabled, true);
  assert.equal(data.pageRevision, files.get(path).entry.sha);
  assert.notEqual(data.pageRevision, data.revision);
  const pages = await app.pageSwitches();
  assert.deepEqual(pages, ['anime', 'series', 'music'].map(kind => ({ kind, enabled: kind !== 'music',
    revision: files.get(`config/${kind}.yaml`).entry.sha })));
  const update = { kind: 'anime', enabled: false, revision: data.pageRevision };
  await assert.rejects(app.updatePageSwitch({ ...update, revision: data.revision }), { status: 409 });
  const saved = await app.updatePageSwitch(update);
  assert.deepEqual(saved, { ...update, revision: files.get(path).entry.sha });
  assert.notEqual(saved.revision, update.revision);
  assert.equal(files.get(path).data.toString(), source.replace('true', 'false'));
  assert.deepEqual(await app.data('anime'), { ...data, pageEnabled: false, pageRevision: saved.revision });
  assert.deepEqual(await app.updatePageSwitch(saved), saved);
  await assert.rejects(app.updatePageSwitch(update), { status: 409 });
  put(path, source + '# 外部修改\r\n');
  await assert.rejects(app.updatePageSwitch({ ...saved, enabled: true }), { status: 409 });
  assert.equal(writes.length, 1);
  assert.equal(writes[0].path, path);
  assert.equal(writes[0].method, 'PUT');
  assert.equal(writes[0].body.sha, data.pageRevision);
  assert.equal(writes[0].body.branch, branch);
});

test('GitHub 隔离无效配置，拒绝只读、任意路径、非布尔、缺失、链接及超大开关文件', async () => {
  const reader = mock({ write: false });
  reader.put('config/music.yaml', 'enable: false\n');
  const readonly = await reader.connect();
  const [music] = await readonly.pageSwitches();
  await assert.rejects(readonly.updatePageSwitch({ ...music, enabled: true }), { status: 403 });
  assert.deepEqual(reader.writes, []);
  const { connect, put, writes, files } = mock();
  put('data/skills.ts', 'export const skillsData = [];');
  put('config/skills.yaml', 'enable: true\ninvalid: [\n');
  put('config/devices.yaml', 'enable: true\n', '120000');
  put('config/music.yaml', 'enable: "false"\n');
  put('config/anime.yaml', Buffer.from([0xff]));
  put('config/series.yaml', Buffer.alloc(1024 * 1024 + 1));
  put('config/games.yaml', 'enable: true\n');
  const app = await connect();
  const pages = await app.pageSwitches();
  assert.deepEqual(pages.map(p => p.kind), ['games']);
  assert.deepEqual(await app.data('skills'), { kind: 'skills', revision: files.get('data/skills.ts').entry.sha, items: [] });
  for (const kind of ['skills', 'devices', 'music', 'anime', 'series']) {
    const revision = files.get(`config/${kind}.yaml`).entry.sha;
    await assert.rejects(app.updatePageSwitch({ kind, enabled: true, revision }), { status: kind === 'series' ? 413 : 400 });
  }
  const [page] = pages;
  await assert.rejects(app.updatePageSwitch({ ...page, kind: 'projects' }), { status: 409 });
  await assert.rejects(app.updatePageSwitch({ ...page, revision: null }), { status: 409 });
  await assert.rejects(app.updatePageSwitch({ ...page, enabled: 1 }), { status: 400 });
  await assert.rejects(app.updatePageSwitch({ ...page, kind: '../site' }), { status: 400 });
  assert.deepEqual(writes, []);
});
