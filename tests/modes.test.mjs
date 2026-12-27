import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { createServer, request } from 'node:http';
import { tmpdir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { test } from 'node:test';
import { createStudio, sameStudio } from '../server/start.mjs';

const host = '127.0.0.1';
const credentials = { GITHUB_CLIENT_ID: 'test-client', GITHUB_CLIENT_SECRET: 'test-secret', GITHUB_APP_SLUG: 'test-app' };

async function fixture(t, mode = '', configured = false) {
  const base = resolve(tmpdir());
  const temp = await mkdtemp(join(base, 'shirone-modes-'));
  const dir = join(temp, 'local-repo');
  let server;
  t.after(async () => {
    if (server?.listening) await new Promise(done => server.close(done));
    assert.equal(dirname(resolve(temp)), base);
    assert.ok(basename(temp).startsWith('shirone-modes-'));
    await rm(temp, { recursive: true, force: true });
  });
  if (mode !== 'github') {
    await mkdir(dir);
    await writeFile(join(dir, 'shirone.content.json'), '{"theme":"shirone"}');
  }
  const reservation = createServer().listen(0, host);
  await once(reservation, 'listening');
  const port = reservation.address().port;
  const origin = `http://${host}:${port}`;
  const env = { STUDIO_MODE: mode, PORT: String(port), SHIRONE_CONTENT_DIR: dir,
    ...(configured && { ...credentials, PUBLIC_URL: origin }) };
  const writes = [];
  try {
    server = await createStudio(env, {
      trash: join(temp, 'trash'),
      fetchImpl: async () => Response.json({ access_token: 'mock-token' }),
      client: () => ({
        profile: async () => ({ login: 'tester', id: 1 }),
        connect: async (fullName, branch) => ({ fullName, branch, writable: true,
          library: async () => ({ repo: fullName, branch, entries: [] }),
          save: async value => { writes.push(value); return { saved: true }; },
        }),
      }),
    });
  } finally { await new Promise(done => reservation.close(done)); }
  server.listen(port, host);
  await once(server, 'listening');
  function send(path, headers = {}, payload) {
    return new Promise((resolve, reject) => {
      const post = payload !== undefined;
      const req = request({ hostname: host, port, path, method: post ? 'POST' : 'GET',
        headers: { 'x-shirone-studio': 'local', ...(post && { origin, 'content-type': 'application/json' }), ...headers },
      }, response => {
        const parts = [];
        response.on('data', chunk => parts.push(chunk));
        response.on('end', () => {
          const text = Buffer.concat(parts).toString();
          resolve({ status: response.statusCode, location: response.headers.location, cookies: response.headers['set-cookie'],
            data: text && JSON.parse(text) });
        });
      });
      req.on('error', reject);
      req.end(JSON.stringify(payload));
    });
  }
  return { env, send, writes };
}

test('默认本地模式只接受直连，重复启动探测不匹配其他模式', async t => {
  const { env, send } = await fixture(t);
  assert.deepEqual((await send('/api/session')).data, { mode: 'local' });
  assert.equal(await sameStudio(env), true);
  assert.equal(await sameStudio({ ...env, STUDIO_MODE: 'hybrid' }), false);
  for (const headers of [{ host: 'studio.invalid' }, { origin: 'https://example.org' }, { forwarded: 'by=proxy' },
    { 'x-forwarded-port': '443' }, { 'x-real-ip': '192.0.2.1' }, { via: 'proxy' }]) {
    assert.equal((await send('/api/library', headers)).status, 403);
  }
  assert.equal((await send('/api/github/session')).status, 404);
});

test('独立 GitHub 模式不读取本地仓库，保持原始接口与回调', async t => {
  const { env, send } = await fixture(t, 'github', true);
  assert.equal((await send('/api/session')).data.mode, 'github');
  assert.equal((await send('/api/library')).status, 401);
  assert.equal((await send('/auth/callback')).location, '/?error=expired');
  assert.equal(await sameStudio(env), true);
});

test('混合模式无凭据仍可用本地仓，拒绝无前缀、路径歧义和代理转发', async t => {
  const { env, send } = await fixture(t, 'hybrid');
  assert.deepEqual((await send('/api/session')).data, { mode: 'hybrid', github: false });
  assert.equal(await sameStudio(env), true);
  assert.equal(await sameStudio({ ...env, ...credentials, PUBLIC_URL: `http://${host}:${env.PORT}` }), false);
  assert.equal((await send('/api/session', { 'x-shirone-studio': '' })).status, 403);
  assert.deepEqual((await send('/api/local/session')).data, { mode: 'local' });
  assert.equal((await send('/api/local/library')).data.repo, 'local-repo');
  assert.equal((await send('/api/local/library', { 'x-forwarded-for': host })).status, 403);
  assert.equal((await send('/api/github/session')).status, 503);
  assert.equal((await send('/auth/github')).status, 503);
  assert.equal((await send('/api/library')).status, 404);
  assert.equal((await send('/api/save', {}, {})).status, 404);
  for (const path of ['/api/github/../local/library', '/api/github/%2e%2e/local/library', '/api//local/library', '/api/local%2flibrary']) {
    assert.equal((await send(path)).status, 400);
  }
});

test('混合模式固定回调来源，云端写入只发送至登录时选定的工作区', async t => {
  const { env, send, writes } = await fixture(t, 'hybrid', true);
  assert.deepEqual((await send('/api/session')).data, { mode: 'hybrid', github: true });
  assert.equal((await send('/api/github/session')).data.mode, 'github');
  assert.equal((await send('/api/github/library')).status, 401);
  assert.equal((await send('/auth/callback')).location, '/?source=github&error=expired');
  const login = await send('/auth/github');
  const auth = new URL(login.location);
  assert.equal(auth.searchParams.get('redirect_uri'), env.PUBLIC_URL + '/auth/callback');
  const finish = await send(`/auth/callback?code=mock&state=${auth.searchParams.get('state')}`,
    { cookie: login.cookies[0].split(';')[0], 'sec-fetch-site': 'cross-site' });
  assert.equal(finish.location, '/?source=github');
  const cookie = finish.cookies.find(item => item.startsWith('shirone_sid=')).split(';')[0];
  const workspace = await send('/api/github/connect', { cookie }, { fullName: 'tester/blog', branch: 'main' });
  const headers = { cookie, 'x-shirone-workspace': workspace.data.id };
  assert.equal((await send('/api/github/library', headers)).data.repo, 'tester/blog');
  assert.equal((await send('/api/local/library', headers)).data.repo, 'local-repo');
  assert.equal((await send('/api/github/git', headers)).status, 404);
  assert.equal((await send('/api/github/save', { ...headers, 'x-forwarded-host': 'public.invalid' }, {})).status, 403);
  assert.equal((await send('/api/github/save', headers, { body: '线上' })).status, 200);
  assert.equal((await send('/api/local/save', headers, { path: 'content/posts/test.md', revision: null,
    meta: { title: '本地', published: '2026-01-01' }, body: '仅本地' })).status, 200);
  assert.equal((await send('/api/local/library')).data.entries[0].body, '仅本地');
  assert.deepEqual(writes, [{ body: '线上' }]);
});

test('启动前拒绝无效模式、缺少凭据和与本地端口不一致的回调', async () => {
  await assert.rejects(createStudio({ STUDIO_MODE: 'other' }), /STUDIO_MODE/);
  await assert.rejects(createStudio({ STUDIO_MODE: 'github' }), /PUBLIC_URL/);
  await assert.rejects(createStudio({ STUDIO_MODE: 'hybrid', ...credentials, PUBLIC_URL: 'http://127.0.0.1:3000' }), /4319/);
  await assert.rejects(createStudio({ STUDIO_MODE: 'hybrid', ...credentials, PUBLIC_URL: 'https://example.org' }), /4319/);
  await assert.rejects(createStudio({ STUDIO_MODE: 'hybrid', ...credentials, GITHUB_CLIENT_SECRET: '', PUBLIC_URL: 'http://127.0.0.1:4319' }), /GITHUB_CLIENT_SECRET/);
});
