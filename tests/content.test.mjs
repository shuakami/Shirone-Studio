import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, readdir, rm, symlink, writeFile } from 'node:fs/promises';
import { basename, dirname, isAbsolute, join, resolve, sep } from 'node:path';
import { tmpdir } from 'node:os';
import { createContent } from '../server/content.mjs';

async function workspace(t) {
  const base = resolve(tmpdir());
  const dir = await mkdtemp(join(base, 'shirone-content-test-'));
  t.after(async () => {
    assert.equal(dirname(resolve(dir)), base);
    assert.ok(basename(dir).startsWith('shirone-content-test-'));
    await rm(dir, { force: true, recursive: true });
  });
  const root = join(dir, 'repo');
  const trash = join(dir, 'trash');
  const put = async (path, text) => {
    await mkdir(dirname(join(root, path)), { recursive: true });
    await writeFile(join(root, path), text);
  };
  await mkdir(root);
  return { root, trash, put, ...createContent(root, trash) };
}

const post = { path: 'content/posts/随记/index.mdx', revision: null,
  meta: { title: '随记', published: '2026-12-27', publishedAt: '2026-12-26T17:00:00Z', tags: ['新年'] }, body: '# 你好\n\n---\n' };

test('preserves BOM, comments, unknown metadata, Markdown and date strings across partial edits', async t => {
  const { put, read, save, root } = await workspace(t);
  const header = '\uFEFF---\r\n# 保留我\r\ntitle: "旧标题" # 行内注释\r\npublished: 2026-12-27\r\ncustom: { x: 1 } # 插件\r\ntags: [y] # 分类\r\nimage: cover.jpg\r\n---\r\n';
  const body = '\r\n# 新段落\r\n\r\n---\r\n:::note\r\n正文\r\n:::';
  await put(post.path, header + '旧文');
  const original = await read(post.path);
  assert.equal(original.meta.published, '2026-12-27');
  const edited = await save({ ...original, body });
  const file = join(root, post.path);
  assert.equal(await readFile(file, 'utf8'), header + body);
  const updated = await save({ ...edited, meta: { title: '新标题', tags: ['A', 'B'], image: null } });
  assert.deepEqual(updated.meta, { title: '新标题', published: '2026-12-27', tags: ['A', 'B'], custom: { x: 1 } });
  assert.equal(updated.body, body);
  const text = await readFile(file, 'utf8');
  for (const expected of ['\uFEFF---\r\n', '# 行内注释', '# 保留我', '# 插件', '# 分类']) assert.ok(text.includes(expected), expected);
  assert.deepEqual(await read(post.path), updated);
});

test('creating and editing enforce site time zone, real calendar dates and matching updatedAt', async t => {
  const { save, put, read } = await workspace(t);
  const current = await save(post);
  await put('config/site.yaml', 'timeZone: America/New_York\n');
  await assert.rejects(save(current), /publishedAt/);
  const adjusted = await save({ ...current, meta: { publishedAt: '2026-12-27T15:00:00Z' } });
  for (const meta of [{ updated: '2026-02-30' }, { published: null }, { title: '' }, { updated: '2026-12-28', updatedAt: '2026-12-28T01:00:00Z' }, { publishedAt: '2026-12-27T15:00:00' }, { encrypted: true }]) {
    await assert.rejects(save({ ...adjusted, meta }), { status: 400 });
  }
  assert.deepEqual(await read(post.path), adjusted);
});

test('rejects stale revisions, racing writes and creation over an existing document; archive outside repo', async t => {
  const { save, archive, read, root, trash } = await workspace(t);
  const first = await save(post);
  await assert.rejects(save(post), { status: 409 });
  const races = await Promise.allSettled(['甲', '乙'].map(body => save({ ...first, body })));
  assert.equal(races.filter(r => r.status === 'fulfilled').length, 1);
  assert.equal(races.find(r => r.status === 'rejected').reason.status, 409);
  await assert.rejects(archive(first), { status: 409 });
  const current = await read(post.path);
  const file = join(root, post.path);
  assert.deepEqual(await readdir(dirname(file)), ['index.mdx']);
  const bytes = await readFile(file);
  const { backup } = await archive(current);
  assert.ok(isAbsolute(backup) && backup.startsWith(trash + sep));
  assert.deepEqual(await readFile(backup), bytes);
  await assert.rejects(read(post.path), { status: 404 });
  await assert.rejects(save(current), { status: 409 });
});

test('list isolates malformed YAML, supports plain spec files, series and moments', async t => {
  const { put, save, read, list, archive, root } = await workspace(t);
  const path = 'content/spec/about.md';
  await put(path, '无头页面');
  await put('content/posts/bad.md', '---\ntitle: [\n---\n');
  const page = await read(path);
  assert.deepEqual(page.meta, {});
  await save({ ...page, body: '新正文' });
  assert.equal(await readFile(join(root, path), 'utf8'), '新正文');
  await assert.rejects(save({ ...post, path: 'content/spec/new.md' }), { status: 400 });
  await assert.rejects(archive(page), { status: 400 });
  const series = { ...post, path: 'content/series/test.md', meta: { title: '系列', status: 'ongoing' } };
  const moment = { ...post, path: 'content/moments/hi.md', meta: { published: '2026-12-27 21:45:41' } };
  await assert.rejects(save({ ...series, meta: { title: '系列', status: 'bad' } }), { status: 400 });
  await assert.rejects(save({ ...moment, meta: { published: '2026-12-27' } }), { status: 400 });
  await save(series);
  await save(moment);
  const all = await list();
  assert.equal(all.length, 4);
  assert.equal(all.find(p => p.error).path, 'content/posts/bad.md');
});

test('rejects traversal, Windows device names, NTFS streams, junctions and linked archive destinations', async t => {
  const { save, read, root, trash, list, archive } = await workspace(t);
  const current = await save(post);
  for (const path of ['../escape.md', 'content/posts/../spec/about.md', 'content/posts/.git/a.md', 'content/posts/dir\\bad.md', 'content/posts/foo:stream.md', 'content/posts/CON.md', 'content/posts/a.json', '/content/posts/a.md']) {
    await assert.rejects(save({ ...post, path }), { status: 400 });
  }
  const outside = join(dirname(root), 'other');
  await mkdir(outside);
  await symlink(outside, join(root, 'content/posts/link'), 'junction');
  await symlink(outside, trash, 'junction');
  await assert.rejects(save({ ...post, path: 'content/posts/link/new.md' }), { status: 400 });
  await assert.rejects(archive(current), { status: 400 });
  assert.equal((await list()).length, 1);
  assert.deepEqual(await read(current.path), current);
  assert.deepEqual(await readdir(outside), []);
});
