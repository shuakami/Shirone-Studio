import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { once } from 'node:events';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { request } from 'node:http';
import os from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { test } from 'node:test';
import { promisify } from 'node:util';
import { createStudio } from '../server/start.mjs';

const loopback = '127.0.0.1', wifi = '192.168.8.1', phone = '192.168.8.7';

async function fixture(t, env = {}) {
  t.mock.method(os, 'networkInterfaces', () => ({ wifi: [{ family: 'IPv4', address: wifi,
    cidr: `${wifi}/24`, internal: false, netmask: '255.255.255.0' }],
    bridge: [{ family: 'IPv4', address: '172.17.0.1', cidr: '172.17.0.1/16', internal: false }] }));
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
  server = await createStudio({ STUDIO_MODE: 'hybrid', STUDIO_LAN: '1', SHIRONE_CONTENT_DIR: dir, ...env },
    { trash: join(temp, 'trash') });
  // Requests are sequential, each with a fresh socket. The listener never binds to a real LAN address.
  let remote, local;
  server.prependListener('request', req => {
    if (!remote) return;
    Object.defineProperty(req.socket, 'localAddress', { value: local });
    Object.defineProperty(req.socket, 'remoteAddress', { value: remote });
  });
  server.listen(0, loopback);
  await once(server, 'listening');
  const port = server.address().port;
  function send(path, { address = phone, network = wifi, headers, body } = {}) {
    remote = address;
    local = network;
    const host = `${address ? network : loopback}:${port}`;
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
  return { send, port, dir, temp };
}

const desktop = { address: null };
const image = '/api/image?path=public/test.png';
const post = { path: 'content/posts/test.md', revision: null, meta: { title: '手机草稿', published: '2026-01-01' }, body: '编辑测试' };

test('指定局域网免配对读写，无需 cookie，其他接口、跨网段、代理和 Git 仍被拒绝', async t => {
  const { send, port } = await fixture(t, { STUDIO_LAN_DIRECT: wifi });
  assert.deepEqual((await send('/api/lan', desktop)).data, {direct: true, urls: [`http://${wifi}:${port}/`]});
  const session = await send('/api/session');
  assert.deepEqual(session.data, {mode: 'local', lan: 'phone'});
  assert.equal(session.cookie, undefined);
  assert.equal((await send(image)).status, 200);
  assert.equal((await send('/api/save', {body: post})).status, 200);
  assert.equal((await send('/api/library', {address: '192.168.8.10'})).data.entries[0].body, post.body);
  for (const path of ['/api/git', '/api/git/push', '/api/lan', '/api/github/session', '/auth/github', '/api/pair']) {
    assert.equal((await send(path, {body: /push|pair/.test(path) ? {} : undefined})).status, 403, path);
  }
  for (const input of [{address: '192.168.9.1'}, {address:'172.17.0.2',network:'172.17.0.1'},
    {headers: {'x-forwarded-for': phone}}, {headers: {origin: 'https://other.invalid'}},
    {headers: {host: `${loopback}:${port}`}}, {headers: {'sec-fetch-site': 'cross-site'}}]) {
    assert.equal((await send('/api/library', input)).status, 403);
  }
});

test('免配对只接受本机的局域网地址，配置错误不会开放全部网卡', async t => {
  await assert.rejects(fixture(t, {STUDIO_LAN_DIRECT: '0.0.0.0'}), /STUDIO_LAN_DIRECT/);
});

test('局域网管理权限必须指定直连网卡', async t => {
  await assert.rejects(fixture(t, {STUDIO_LAN_ADMIN: '1'}), /STUDIO_LAN_DIRECT/);
});

test('直连管理端可提交、推送、检查和拉取绑定库，仍隔离网卡、代理和 GitHub 登录', async t => {
  const {send, dir, temp} = await fixture(t, {STUDIO_LAN_DIRECT: wifi, STUDIO_LAN_ADMIN: '1'});
  const bare = join(temp, 'origin.git'), peer = join(temp,'peer');
  const run = promisify(execFile);
  const original = process.env;
  process.env = {...original, GIT_ALLOW_PROTOCOL:'file', GIT_CONFIG_GLOBAL:join(temp,'empty.gitconfig'),
    GIT_CONFIG_NOSYSTEM:'1', GIT_TERMINAL_PROMPT:'0', GIT_AUTHOR_NAME:'Test', GIT_COMMITTER_NAME:'Test',
    GIT_AUTHOR_EMAIL:'test@example.invalid', GIT_COMMITTER_EMAIL:'test@example.invalid'};
  for (const key of ['GIT_DIR','GIT_WORK_TREE','GIT_INDEX_FILE','GIT_COMMON_DIR','GIT_OBJECT_DIRECTORY']) delete process.env[key];
  t.after(()=>{ process.env=original; });
  const git = async (cwd,...args)=>(await run('git',args,{cwd,windowsHide:true})).stdout.trim();
  await git(temp,'init','--bare','--initial-branch=main',bare);
  await git(dir,'init','--initial-branch=main');
  await git(dir,'add','.');
  await git(dir,'commit','-m','Initial');
  await git(dir,'remote','add','origin',bare);
  await git(dir,'push','-u','origin','main');
  assert.deepEqual((await send('/api/session')).data,{mode:'local',lan:'admin'});
  assert.equal((await send('/api/lan')).data.admin,true);
  assert.equal((await send('/api/lan',desktop)).data.admin,true);
  for (const path of ['/api/github/session','/auth/github']) assert.equal((await send(path)).status,403);
  for (const opts of [{address:'192.168.9.6'}, {network:'172.17.0.1',address:'172.17.0.2'},
    {headers:{'x-forwarded-for':phone}}, {headers:{origin:'https://other.invalid'}}]) {
    assert.equal((await send('/api/git/push',{...opts,body:{}})).status,403);
  }
  const action = async (path='', body)=>{
    const res=await send('/api/git'+path,{body});
    assert.equal(res.status,200,res.data.error);
    return res.data;
  };
  assert.equal((await send('/api/save',{body:post})).status,200);
  const state=await action();
  assert.match((await action('/diff?path='+encodeURIComponent(post.path))).diff,/编辑测试/);
  const commit=await action('/commit',{version:state.version,paths:[post.path],message:'手机提交'});
  assert.equal(commit.ahead,1);
  assert.equal(await git(bare,'rev-parse','main'),state.head);
  const pushed=await action('/push',{version:commit.version});
  assert.equal(await git(bare,'rev-parse','main'),commit.head);
  await git(temp,'clone',bare,peer);
  await writeFile(join(peer,post.path),'Peer edit\n');
  await git(peer,'commit','-am','Remote update');
  await git(peer,'push','origin','main');
  const fetched=await action('/fetch',{version:pushed.version});
  assert.equal(fetched.behind,1);
  const pulled=await action('/pull',{version:fetched.version});
  assert.equal(pulled.head,await git(peer,'rev-parse','HEAD'));
});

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
