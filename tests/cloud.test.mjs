import { test } from 'node:test';
import assert from 'node:assert/strict';
import { request } from 'node:http';
import { once } from 'node:events';
import { createHash } from 'node:crypto';
import { cloud } from '../server/cloud.mjs';

const config = {
  PUBLIC_URL: 'https://studio.example.com', GITHUB_CLIENT_ID: 'test-client',
  GITHUB_CLIENT_SECRET: 'test-only-secret', GITHUB_APP_SLUG: 'example-studio',
};

async function fixture(t, overrides = {}) {
  let now = 0;
  const exchanges = [], writes = [];
  const env = { ...config, ...overrides };
  const server = cloud(env, {
    now: () => now,
    async fetchImpl(url, options) {
      assert.equal(url, 'https://github.com/login/oauth/access_token');
      assert.equal(options.redirect, 'error');
      exchanges.push(Object.fromEntries(options.body));
      const code = options.body.get('code');
      if (code === 'timeout') throw new Error('test-only-secret');
      return Response.json({ access_token: `private-token-${code}`, expires_in: 3600,
        scope: code === 'wrong-scope' ? 'repo' : env.GITHUB_SCOPE || '' });
    },
    client(token) {
      return {
        profile: async () => token.endsWith('-alice') ? { login: 'alice', id: 1 } : { login: 'bob', id: 2 },
        async connect(fullName, branch) {
          return {
            fullName, branch, writable: branch !== 'protected',
            library: async () => ({ repo: fullName, branch, entries: [] }),
            image: async () => ({ type: 'image/png', data: Buffer.from('image') }),
            async save(data) { writes.push([fullName, branch, data]); return { saved: true }; },
          };
        },
      };
    },
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => server.close());
  function send(path, cookie = '', body, headers = {}) {
    const post = body !== undefined;
    return new Promise((resolve, reject) => {
      const req = request({ hostname: '127.0.0.1', port: server.address().port, path,
        method: post ? 'POST' : 'GET',
        headers: { host: 'studio.example.com', cookie, 'x-shirone-studio': 'local',
          ...(post && { origin: config.PUBLIC_URL, 'content-type': 'application/json' }), ...headers },
      }, res => {
        const chunks = [];
        res.on('data', chunk => chunks.push(chunk)).on('end', () => {
          const text = Buffer.concat(chunks).toString();
          resolve({ status: res.statusCode, cookies: res.headers['set-cookie'] || [], location: res.headers.location,
            data: res.headers['content-type']?.includes('json') ? JSON.parse(text) : text });
        });
      });
      req.on('error', reject);
      req.end(post ? JSON.stringify(body) : undefined);
    });
  }
  async function flow(code) {
    const response = await send('/auth/github');
    const url = new URL(response.location);
    const cookie = response.cookies[0].split(';')[0];
    const path = `/auth/callback?state=${url.searchParams.get('state')}&code=${code}`;
    return { url, cookie, path, finish: () => send(path, cookie, undefined, { 'sec-fetch-site': 'cross-site' }) };
  }
  async function login(code) {
    const result = await (await flow(code)).finish();
    assert.equal(result.location, '/');
    return result.cookies.find(value => value.includes('shirone_sid=')).split(';')[0];
  }
  return { send, flow, login, exchanges, writes, advance: ms => now += ms };
}

test('部署配置拒绝不完整凭据、非本机明文地址和错误的授权模式', () => {
  for (const invalid of [{ PUBLIC_URL: 'http://insecure.example.com' }, { PUBLIC_URL: 'https://x.example/sub' },
    { GITHUB_CLIENT_SECRET: '' }, { GITHUB_SCOPE: 'admin' }, { GITHUB_APP_SLUG: '' }, { GITHUB_ALLOWED_IDS: 'me' }]) {
    assert.throws(() => cloud({ ...config, ...invalid }));
  }
});

test('GitHub App 登录绑定发起浏览器、单次 state、PKCE 与固定回调；凭据不返回客户端', async t => {
  const { send, flow, exchanges, advance } = await fixture(t);
  const first = await flow('alice');
  assert.equal(first.url.origin, 'https://github.com');
  assert.equal(first.url.searchParams.get('redirect_uri'), config.PUBLIC_URL + '/auth/callback');
  assert.equal(first.url.searchParams.has('scope'), false);
  const second = await flow('bob');
  assert.equal((await send(first.path, second.cookie)).location, '/?error=expired');
  assert.equal(exchanges.length, 0);
  const result = await first.finish();
  assert.equal(result.location, '/');
  const [exchange] = exchanges;
  assert.equal(exchange.client_secret, config.GITHUB_CLIENT_SECRET);
  assert.equal(createHash('sha256').update(exchange.code_verifier).digest('base64url'), first.url.searchParams.get('code_challenge'));
  assert.equal((await first.finish()).location, '/?error=expired');
  const sid = result.cookies.find(value => value.startsWith('__Host-shirone_sid='));
  assert.match(sid, /HttpOnly; SameSite=Lax; Path=\/; Max-Age=3600; Secure/);
  const session = await send('/api/session', sid.split(';')[0]);
  assert.doesNotMatch(JSON.stringify([first.url.href, result, session]), /private-token|test-only-secret|code_verifier/);
  assert.deepEqual(session.data.user, { login: 'alice', id: 1 });
  advance(3600 * 1000);
  assert.equal((await second.finish()).location, '/?error=expired');
  assert.equal((await send('/api/repos', sid.split(';')[0])).status, 401);
});

test('OAuth App 范围与用户 ID 白名单均在服务端校验；上游错误不会泄露密钥', async t => {
  const { flow } = await fixture(t, { GITHUB_SCOPE: 'public_repo', GITHUB_ALLOWED_IDS: '1' });
  const first = await flow('alice');
  assert.equal(first.url.searchParams.get('scope'), 'public_repo');
  assert.equal((await first.finish()).location, '/');
  for (const [code, error] of [['bob', 'forbidden'], ['wrong-scope', 'scope'], ['timeout', 'failed']]) {
    const result = await (await flow(code)).finish();
    assert.equal(result.location, '/?error=' + error);
    assert.doesNotMatch(JSON.stringify(result), /test-only-secret|shirone_sid/);
  }
});

test('仓库按会话和标签隔离；禁止跨站提交、失效工作区、只读分支和本地 Git 接口', async t => {
  const { send, login, writes } = await fixture(t);
  assert.equal((await send('/api/session')).data.user, null);
  assert.equal((await send('/api/library')).status, 401);
  const alice = await login('alice'), bob = await login('bob');
  const select = async branch => {
    const result = await send('/api/connect', alice, { fullName: 'alice/blog', branch });
    assert.equal(result.status, 200);
    return { 'x-shirone-workspace': result.data.id };
  };
  const main = await select('main');
  const draft = await select('draft');
  const locked = await select('protected');
  const image = '/api/image?path=public/photo.png&workspace=' + main['x-shirone-workspace'];
  assert.equal((await send(image, alice)).data, 'image');
  assert.equal((await send(image, bob)).status, 410);
  assert.equal((await send('/api/session', bob, undefined, main)).data.workspace, null);
  assert.equal((await send('/api/save', bob, {}, main)).status, 410);
  assert.equal((await send('/api/save', alice, {})).status, 410);
  assert.equal((await send('/api/save', alice, {}, locked)).status, 403);
  assert.equal((await send('/api/git', alice, undefined, main)).status, 404);
  for (const headers of [{ origin: 'https://elsewhere.example.com' }, { origin: '' }, { host: 'other.example.com' },
    { 'sec-fetch-site': 'cross-site' }, { 'x-shirone-studio': '' }]) {
    assert.equal((await send('/api/save', alice, {}, { ...main, ...headers })).status, 403);
  }
  assert.deepEqual(writes, []);
  assert.equal((await send('/api/save', alice, { title: 'A' }, main)).status, 200);
  assert.equal((await send('/api/save', alice, { title: 'B' }, draft)).status, 200);
  assert.deepEqual(writes, [['alice/blog', 'main', { title: 'A' }], ['alice/blog', 'draft', { title: 'B' }]]);
  await select('extra');
  await select('new');
  assert.equal((await send('/api/save', alice, {}, main)).status, 410);
  assert.equal((await send('/api/logout', alice, {})).status, 200);
  assert.equal((await send('/api/library', alice, undefined, draft)).status, 401);
  assert.equal((await send('/api/session', bob)).data.user.login, 'bob');
});
