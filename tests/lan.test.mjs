import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { request } from 'node:http';
import os from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { test } from 'node:test';
import { createStudio } from '../server/start.mjs';

const loopback = '127.0.0.1', wifi = '192.168.8.1', phone = '192.168.8.7';

async function fixture(t) {
  t.mock.method(os, 'networkInterfaces', () => ({ wifi: [{ family: 'IPv4', address: wifi,
    cidr: `${wifi}/24`, internal: false, netmask: '255.255.255.0' }] }));
  const base = resolve(os.tmpdir());
  const temp = await mkdtemp(join(base, 'shirone-lan-'));
  const dir = join(temp, 'repo');
  let server;
  t.after(async () => {
    if (server?.listening) await new Promise(done => server.close(done));
    assert.equal(dirname(resolve(temp)), base);
    assert.ok(basename(temp).startsWith('shirone-lan-'));
    await rm(temp, { recursive: true, force: true });
  });
  await mkdir(join(dir, 'public'), { recursive: true });
  await writeFile(join(dir, 'shirone.content.json'), '{"theme":"shirone"}');
  await writeFile(join(dir, 'public/test.png'), Buffer.from('89504e470d0a1a0a', 'hex'));
  server = await createStudio({ STUDIO_MODE: 'hybrid', STUDIO_LAN: '1', SHIRONE_CONTENT_DIR: dir },
    { trash: join(temp, 'trash') });
  // Requests are sequential, each with a fresh socket. The listener never binds to a real LAN address.
  let remote;
  server.prependListener('request', req => {
    if (!remote) return;
    Object.defineProperty(req.socket, 'localAddress', { value: wifi });
    Object.defineProperty(req.socket, 'remoteAddress', { value: remote });
  });
  server.listen(0, loopback);
  await once(server, 'listening');
  const port = server.address().port;
  function send(path, { address = phone, headers, body } = {}) {
    remote = address;
    const host = `${address ? wifi : loopback}:${port}`;
    return new Promise((resolve, reject) => {
      const req = request({ hostname: loopback, port, path, agent: false, method: body ? 'POST' : 'GET',
        headers: { host, origin: `http://${host}`, 'x-shirone-studio': 'local',
          ...(body && { 'content-type': 'application/json' }), ...headers },
      }, res => {
        const parts = [];
        res.on('data', chunk => parts.push(chunk));
        res.on('end', () => {
          const text = Buffer.concat(parts).toString();
          resolve({ status: res.statusCode, cookie: res.headers['set-cookie']?.[0]?.split(';')[0],
            data: text && res.headers['content-type']?.includes('json') ? JSON.parse(text) : undefined });
        });
      });
      req.on('error', reject);
      req.end(JSON.stringify(body));
    });
  }
  return { send, port };
}

const desktop = { address: null };
const image = '/api/image?path=public/test.png';
const post = { path: 'content/posts/test.md', revision: null, meta: { title: '手机草稿', published: '2026-01-01' }, body: '编辑测试' };

test('电脑发放一次性配对码；手机配对后才能查看图片、读写本地文章，不能登录、取码或操作 Git', async t => {
  const { send, port } = await fixture(t);
  assert.deepEqual((await send('/api/session', desktop)).data, { mode: 'hybrid', github: false, lan: 'host' });
  assert.deepEqual((await send('/api/session')).data, { mode: 'pair' });
  for (const path of ['/api/library', '/api/local/library', '/api/media', image, '/api/lan', '/api/save']) {
    const result = await send(path, { body: path === '/api/save' ? post : undefined });
    assert.ok([401, 403, 404].includes(result.status), `${path}: ${result.status}`);
  }
  const { code, urls, expires } = (await send('/api/lan', desktop)).data;
  assert.match(code, /^\d{8}$/);
  assert.ok(expires && urls.some(url => new URL(url).origin === `http://${wifi}:${port}`));
  const paired = await send('/api/pair', { body: { code } });
  assert.equal(paired.status, 200);
  assert.ok(paired.cookie);
  const headers = { cookie: paired.cookie };
  const replay = await send('/api/pair', { body: { code } });
  assert.ok(replay.status >= 400 && replay.status < 500 && !replay.cookie);
  assert.deepEqual((await send('/api/session', { headers })).data, { mode: 'local', lan: 'phone' });
  assert.equal((await send(image, { headers })).status, 200);
  assert.deepEqual((await send('/api/library', { headers })).data.entries, []);
  assert.equal((await send('/api/save', { headers, body: post })).status, 200);
  assert.equal((await send('/api/local/library', desktop)).data.entries[0].body, post.body);
  for (const path of ['/api/git', '/api/git/push', '/api/local/git', '/api/lan', '/auth/github', '/api/github/session']) {
    const result = await send(path, { headers, body: path.endsWith('/push') ? {} : undefined });
    assert.ok([401, 403, 404].includes(result.status), `${path}: ${result.status}`);
  }
});

test('即使已配对，错误 Host、代理、跨站请求和其他网段也不能访问内容', async t => {
  const { send, port } = await fixture(t);
  const { code } = (await send('/api/lan', desktop)).data;
  const { cookie } = await send('/api/pair', { body: { code } });
  assert.ok(cookie);
  assert.equal((await send('/api/library', { headers: { cookie } })).status, 200);
  for (const extra of [{ host: `${loopback}:${port}` }, { host: `other.invalid:${port}` },
    { 'x-forwarded-for': loopback }, { forwarded: 'by=proxy' }, { origin: 'https://other.invalid' },
    { 'sec-fetch-site': 'cross-site' }, { 'x-shirone-studio': '' }]) {
    const response = await send('/api/save', { headers: { cookie, ...extra }, body: post });
    assert.equal(response.status, 403, Object.keys(extra)[0]);
  }
  assert.equal((await send('/api/library', { address: '192.168.9.7', headers: { cookie } })).status, 403);
  assert.deepEqual((await send('/api/local/library', desktop)).data.entries, []);
});
