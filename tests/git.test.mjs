import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { once } from 'node:events';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { test } from 'node:test';
import { promisify } from 'node:util';
import { studio } from '../server/index.mjs';

const run = promisify(execFile);
async function git(cwd, ...args) {
  const { stdout } = await run('git', args, { cwd, windowsHide: true });
  return stdout.trim();
}

async function fixture(t) {
  const base = resolve(tmpdir());
  const temp = await mkdtemp(join(base, 'shirone-git-test-'));
  const bare = join(temp, 'origin.git');
  const root = join(temp, 'studio');
  const peer = join(temp, 'peer');
  let server;
  // Restrict both the fixture and Git spawned by the HTTP service to local transports.
  const originalEnv = process.env;
  process.env = { ...originalEnv, GIT_ALLOW_PROTOCOL: 'file', GIT_TERMINAL_PROMPT: '0',
    GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: join(temp, 'empty.gitconfig') };
  for (const key of ['GIT_DIR', 'GIT_WORK_TREE', 'GIT_INDEX_FILE', 'GIT_COMMON_DIR', 'GIT_OBJECT_DIRECTORY']) delete process.env[key];
  t.after(async () => {
    if (server?.listening) await new Promise(done => server.close(done));
    process.env = originalEnv;
    assert.equal(dirname(resolve(temp)), base);
    assert.ok(basename(temp).startsWith('shirone-git-test-'));
    await rm(temp, { recursive: true, force: true, maxRetries: 3 });
  });
  await writeFile(process.env.GIT_CONFIG_GLOBAL, '');
  await git(temp, 'init', '--bare', '--initial-branch=main', bare);
  async function clone(dest) {
    await git(temp, 'clone', bare, dest);
    await git(dest, 'config', '--local', 'user.name', 'Studio Test');
    await git(dest, 'config', '--local', 'user.email', 'studio@example.invalid');
    await git(dest, 'config', '--local', 'core.autocrlf', 'false');
  }
  await clone(root);
  await mkdir(join(root, 'content/posts'), { recursive: true });
  await writeFile(join(root, 'shirone.content.json'), JSON.stringify({ theme: 'shirone' }));
  await writeFile(join(root, 'content/posts/文章.md'), '原稿\n');
  await writeFile(join(root, 'content/posts/other.md'), 'unchanged\n');
  await git(root, 'add', '--', 'shirone.content.json', 'content/posts');
  await git(root, 'commit', '-m', 'Initial content');
  await git(root, 'push', '-u', 'origin', 'main');
  await clone(peer);

  server = await studio(root, join(temp, 'trash'));
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const origin = `http://127.0.0.1:${server.address().port}`;
  async function api(route = '', input, statuses = [200]) {
    const response = await fetch(`${origin}/api/git${route}`, {
      method: input === undefined ? 'GET' : 'POST',
      headers: { origin, 'X-Shirone-Studio': 'local', 'Content-Type': 'application/json' },
      body: JSON.stringify(input),
    });
    const data = await response.json();
    assert.ok(statuses.includes(response.status), `${route}: ${response.status} ${JSON.stringify(data)}`);
    if (!response.ok) assert.ok(data.error);
    return data;
  }
  return { api, root, bare, peer };
}

const article = 'content/posts/文章.md';
const other = 'content/posts/other.md';

test('仅提交所选的中文和新增文章，拒绝过期请求与 .env，显式推送才更新远端', async t => {
  const { api, root, bare } = await fixture(t);
  const original = await git(bare, 'rev-parse', 'main');
  const added = 'content/posts/随笔 01.md';
  await writeFile(join(root, article), '修订后的正文\n');
  const stale = await api();
  assert.equal(stale.branch, 'main');
  assert.equal(stale.remote, 'origin');
  const { diff } = await api(`/diff?path=${encodeURIComponent(article)}`);
  assert.match(diff, /修订后的正文/);
  await writeFile(join(root, other), '未勾选\n');
  await writeFile(join(root, added), '新文章\n');
  await writeFile(join(root, '.env'), 'TEST_ONLY=1\n');
  const state = await api();
  assert.equal(state.changes.find(c => c.path === '.env')?.allowed, false);
  assert.equal(state.changes.find(c => c.path === added)?.allowed, true);
  const message = '修订文章并加入随笔';
  await api('/commit', { version: stale.version, paths: [article], message }, [409]);
  await api('/commit', { version: state.version, paths: ['.env'], message }, [400, 403, 409]);
  assert.equal(await git(root, 'rev-parse', 'HEAD'), original);
  const committed = await api('/commit', { version: state.version, paths: [article, added], message });
  assert.equal(committed.ahead, 1);
  assert.deepEqual(committed.outgoing.map(c => c.subject), [message]);
  assert.equal(await git(bare, 'rev-parse', 'main'), original);
  const files = await git(root, '-c', 'core.quotepath=false', 'diff', '--name-only', original, 'HEAD');
  assert.deepEqual(files.split(/\r?\n/).sort(), [article, added].sort());
  assert.deepEqual(committed.changes.map(c => c.path).sort(), ['.env', other]);
  const pushed = await api('/push', { version: committed.version });
  assert.equal(pushed.ahead, 0);
  assert.equal(await git(bare, 'rev-parse', 'main'), await git(root, 'rev-parse', 'HEAD'));
});

test('获取协作者更新不修改工作区；有本地修改时拒绝拉取，清理后快进', async t => {
  const { api, root, peer } = await fixture(t);
  await writeFile(join(peer, article), '协作者的新稿\n');
  await git(peer, 'commit', '-m', 'Peer update', '--', article);
  await git(peer, 'push', 'origin', 'main');
  const current = await api();
  const fetched = await api('/fetch', { version: current.version });
  assert.equal(fetched.behind, 1);
  assert.equal(await readFile(join(root, article), 'utf8'), '原稿\n');
  await writeFile(join(root, other), '未提交的修改\n');
  const dirty = await api();
  await api('/pull', { version: dirty.version }, [409]);
  assert.equal(await readFile(join(root, other), 'utf8'), '未提交的修改\n');
  assert.equal(await readFile(join(root, article), 'utf8'), '原稿\n');
  await writeFile(join(root, other), 'unchanged\n');
  const clean = await api();
  const pulled = await api('/pull', { version: clean.version });
  assert.equal(pulled.behind, 0);
  assert.equal(await git(root, 'rev-parse', 'HEAD'), await git(peer, 'rev-parse', 'HEAD'));
  assert.equal(await readFile(join(root, article), 'utf8'), '协作者的新稿\n');
});
