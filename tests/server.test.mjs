import { test } from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { createStudio } from '../server/start.mjs';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, dirname, join, resolve, sep } from 'node:path';
import { studio } from '../server/index.mjs';

async function fixture(t, hybrid) {
  const base = resolve(tmpdir());
  const temp = await mkdtemp(join(base, 'shirone-api-test-'));
  const root = join(temp, 'repo');
  const trash = join(temp, 'trash');
  let server;
  t.after(async () => {
    if (server?.listening) await new Promise(done => server.close(done));
    assert.equal(dirname(resolve(temp)), base);
    assert.ok(basename(temp).startsWith('shirone-api-test-'));
    await rm(temp, { recursive: true, force: true });
  });
  await mkdir(join(root, 'config'), { recursive: true });
  await writeFile(join(root, 'shirone.content.json'), JSON.stringify({ theme: 'shirone' }));
  await writeFile(join(root, 'config/site.yaml'), 'title: 测试站\nsite: https://example.org/\nlang: zh-CN\ntimeZone: Asia/Tokyo\n');
  await writeFile(join(root, 'config/profile.yaml'), 'name: 作者\n');
  await writeFile(join(root, 'config/announcement.yaml'), 'title: 公告\nclosable: true\n');
  let port = 0;
  if (hybrid) {
    const reservation = createServer().listen(0, '127.0.0.1');
    await once(reservation, 'listening');
    port = reservation.address().port;
    await new Promise(done => reservation.close(done));
    server = await createStudio({ STUDIO_MODE: 'hybrid', SHIRONE_CONTENT_DIR: root, PORT: String(port),
      PUBLIC_URL: `http://127.0.0.1:${port}`, GITHUB_APP_SLUG: 'fixture', GITHUB_CLIENT_ID: 'mock', GITHUB_CLIENT_SECRET: 'dummy' },
    { ...hybrid, trash });
  } else server = await studio(root, trash);
  server.listen(port, '127.0.0.1');
  await once(server, 'listening');
  const origin = `http://127.0.0.1:${server.address().port}`;

  async function api(route, input, status = 200, headers = {}) {
    const response = await fetch(`${origin}/api/${route}`, {
      method: input === undefined ? 'GET' : 'POST',
      headers: { origin, 'x-shirone-studio': 'local', 'content-type': 'application/json', ...headers },
      body: JSON.stringify(input),
    });
    const data = await response.json();
    assert.equal(response.status, status, `${route}: ${JSON.stringify(data)}`);
    if (status >= 400) assert.ok(data.error);
    return data;
  }
  return { api, root, trash, origin };
}

const post = {
  path: 'content/posts/随记/index.md', revision: null,
  meta: { title: '随记', published: '2026-05-20', publishedAt: '2026-05-19T15:30:00Z', tags: ['测试'], draft: true },
  body: '## 你好\n\n第一版。\n',
};

test('HTTP 新建、读回、更新、拒绝过期写入并归档当前版本', async t => {
  const { api, root, trash } = await fixture(t);
  const initial = await api('library');
  assert.equal(initial.zone, 'Asia/Tokyo');
  assert.deepEqual(initial.entries, []);
  const created = await api('save', post);
  assert.ok(created.revision);
  assert.deepEqual(created, { ...post, revision: created.revision });
  assert.deepEqual((await api('library')).entries, [created]);
  const edited = await api('save', { ...created, meta: { draft: false }, body: '正式发布。\n' });
  assert.notEqual(edited.revision, created.revision);
  assert.deepEqual(edited.meta, { ...post.meta, draft: false });
  await api('save', { ...created, body: '过期内容' }, 409);
  await api('archive', created, 409);
  assert.deepEqual((await api('library')).entries, [edited]);
  const filename = join(root, post.path);
  const current = await readFile(filename, 'utf8');
  assert.ok(current.endsWith('正式发布。\n'));
  const { backup } = await api('archive', { path: edited.path, revision: edited.revision });
  assert.ok(resolve(backup).startsWith(trash + sep));
  assert.equal(await readFile(backup, 'utf8'), current);
  await assert.rejects(readFile(filename), { code: 'ENOENT' });
  assert.deepEqual((await api('library')).entries, []);
});

test('HTTP 拒绝跨站写入和无效客户端标记，仓库不产生文章', async t => {
  const { api } = await fixture(t);
  await api('save', post, 403, { origin: 'https://other.example.org' });
  await api('save', post, 403, { 'sec-fetch-site': 'cross-site' });
  await api('save', post, 403, { 'x-shirone-studio': '' });
  assert.deepEqual((await api('library')).entries, []);
});

test('HTTP 设置修改保留时区，旧版本无法覆盖新标题', async t => {
  const { api } = await fixture(t);
  const site = (await api('settings')).find(entry => entry.path === 'config/site.yaml');
  const changed = await api('settings', { ...site, fields: { title: '更新标题' } });
  assert.notEqual(changed.revision, site.revision);
  await api('settings', site, 409);
  const latest = (await api('settings')).find(entry => entry.path === site.path);
  assert.equal(latest.fields.title, '更新标题');
  assert.equal((await api('library')).zone, 'Asia/Tokyo');
});

test('HTTP 友链按类别读取和保存，不能指定文件路径或覆盖外部编辑', async t => {
  const { api, root } = await fixture(t);
  await mkdir(join(root, 'data'));
  const filename = join(root, 'data/friends.ts');
  await writeFile(filename, 'export const friendsData: FriendItem[] = [];\n');
  await writeFile(join(root, 'config/friends.yaml'), 'enable: true\ncategories: [{key: a, label: b}]\n');
  const initial = await api('data?kind=friends');
  assert.deepEqual(initial, { kind: 'friends', revision: initial.revision, items: [] });
  const value = { id: 1, title: '示例', imgurl: 'https://example.org/logo.png', desc: '示例说明', siteurl: 'https://example.org', tags: ['示例'] };
  const saved = await api('data', { kind: 'friends', revision: initial.revision, rows: [{ index: null, value }] });
  assert.deepEqual(saved.items, [value]);
  assert.notEqual(saved.revision, initial.revision);
  assert.deepEqual(await api('data?kind=friends'), saved);
  const external = 'export const friendsData: FriendItem[] = []; // external edit\n';
  await writeFile(filename, external);
  await api('data', { kind: 'friends', revision: saved.revision, rows: [] }, 409);
  await api('data?kind=..%2Fconfig%2Fsite', undefined, 400);
  await api('data', { kind: 'data/friends.ts', revision: saved.revision, rows: [] }, 400);
  assert.equal(await readFile(filename, 'utf8'), external);
});

test('混合模式同名数据只写选定来源，GitHub 只读工作区不能保存', async t => {
  const writes = [];
  const { root, origin, api } = await fixture(t, {
    fetchImpl: async () => Response.json({ access_token: 'mock-token' }),
    client: () => ({
      profile: async () => ({ login: 'test', id: 1 }),
      connect: async (fullName, branch) => ({ fullName, branch, writable: branch === 'main',
        data: async kind => ({ kind, revision: 'remote', items: [] }),
        updateData: async payload => { writes.push(payload); return { ...payload, revision: 'edited', items: [] }; },
      }),
    }),
  });
  await mkdir(join(root, 'data'));
  const source = 'export const friendsData: FriendItem[] = [];\n';
  const path = join(root, 'data/friends.ts');
  await writeFile(path, source);
  const begin = await fetch(`${origin}/auth/github`, { redirect: 'manual' });
  const state = new URL(begin.headers.get('location')).searchParams.get('state');
  const flow = begin.headers.get('set-cookie').split(';')[0];
  const finish = await fetch(`${origin}/auth/callback?state=${state}&code=test`, { redirect: 'manual', headers: { cookie: flow } });
  const cookie = finish.headers.getSetCookie().find(c => c.startsWith('shirone_sid=')).split(';')[0];
  async function select(branch) {
    const { id } = await api('github/connect', { fullName: 'test/content', branch }, 200, { cookie });
    return { cookie, 'x-shirone-workspace': id };
  }
  const headers = await select('main');
  const remote = await api('github/data?kind=friends', undefined, 200, headers);
  const local = await api('local/data?kind=friends', undefined, 200, headers);
  assert.notEqual(remote.revision, local.revision);
  const payload = { kind: 'friends', revision: remote.revision, rows: [] };
  await api('github/data', payload, 403, await select('protected'));
  await api('github/data', payload, 200, headers);
  assert.deepEqual(writes, [payload]);
  assert.equal(await readFile(path, 'utf8'), source);
});
