import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { chmod, link, mkdtemp, mkdir, readFile, readdir, rm, symlink, utimes, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { parse } from 'yaml';
import { createResources } from '../server/resources.mjs';

const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=', 'base64');

async function fixture(t) {
  const temp = await mkdtemp(join(tmpdir(), 'shirone-resources-'));
  t.after(() => rm(temp, { recursive: true, force: true }));
  const root = join(temp, 'site');
  await mkdir(join(root, 'config'), { recursive: true });
  await writeFile(join(root, 'config/site.yaml'), '\uFEFF# 网站\r\ntitle: 示例 # 标题\r\nsubtitle: 欢迎\r\nsite: https://blog.example/\r\nlang: zh-CN\r\nnav:\r\n  - name: 关于\r\n');
  await writeFile(join(root, 'config/profile.yaml'), 'name: 站长\nbio: 个人简介\navatar: /images/me.png\n');
  await writeFile(join(root, 'config/announcement.yaml'), 'title: 公告\ncontent: |\n  内容\nclosable: true\n');
  return { root, temp, api: createResources(root) };
}

test('设置只更新白名单字段，保留注释、其他配置、BOM 和换行格式', async t => {
  const { api, root } = await fixture(t);
  const [site, profile, announcement] = await api.settings();
  assert.deepEqual(site.fields, { title: '示例', subtitle: '欢迎', site: 'https://blog.example/', lang: 'zh-CN' });
  const update = await api.updateSettings({ ...site, fields: { title: '我的博客: 你好' } });
  const yaml = await readFile(join(root, site.path), 'utf8');
  assert.ok(yaml.startsWith('\uFEFF# 网站\r\n'));
  assert.match(yaml, /# 标题/);
  assert.deepEqual(parse(yaml).nav, [{ name: '关于' }]);
  assert.deepEqual(update.fields, { ...site.fields, title: '我的博客: 你好' });
  assert.notEqual(update.revision, site.revision);
  assert.deepEqual((await api.settings())[0], update);
  await api.updateSettings({ ...profile, fields: { avatar: '', bio: '' } });
  await api.updateSettings({ ...announcement, fields: { title: '', content: '', closable: false } });
  const [, p, a] = await api.settings();
  assert.deepEqual(p.fields, { name: '站长', avatar: '', bio: '' });
  assert.deepEqual(a.fields, { title: '', content: '', closable: false });
  assert.equal((await readdir(join(root, 'config'))).length, 3);
});

test('只使用 Shirone 原生 favicon 配置保存明暗图标，保留注释和自定义菜单', async t => {
  const { api, root } = await fixture(t);
  const navPath = 'config/nav-bar.yaml';
  await writeFile(join(root, navPath), '# 菜单\r\n# 第二行\r\nlinks:\r\n  - preset: Home\r\n  - name: 更多\r\n    children:\r\n      - { name: 日常, url: /moments/ }\r\n');
  const settings = await api.settings();
  const nav = settings.find(s => s.path === navPath);
  assert.deepEqual(nav.fields, { moments:true, series:false });
  const saved = await api.updateSettings({...nav, fields:{series:true}});
  const source = await readFile(join(root, navPath), 'utf8');
  assert.ok(source.startsWith('# 菜单\r\n# 第二行\r\n'));
  assert.deepEqual(parse(source).links.at(-1), {preset:'Series'});
  await assert.rejects(api.updateSettings({...saved, fields:{moments:false}}), {status:400});
  assert.deepEqual((await api.updateSettings({...saved, fields:{series:false}})).fields, nav.fields);
  const fields = { favicon:[{src:'/light.ico', theme:'light', sizes:'16x16 32x32'}, {src:'https://example.org/dark.png',theme:'dark'}] };
  const site = await api.updateSettings({...settings[0], fields});
  assert.deepEqual(site.fields, {...settings[0].fields,...fields});
  for (const invalid of [{logo:'/images/site.webp'}, {favicon:[{src:'javascript:evil'}]}, {favicon:[{src:'//example.org/a.ico'}]}, {favicon:[{src:'/a.png',theme:'high'}]}]) {
    await assert.rejects(api.updateSettings({...site,fields:invalid}), {status:400});
  }
  const cleared = await api.updateSettings({...site,fields:{favicon:[]}});
  assert.deepEqual(cleared.fields, {...settings[0].fields,favicon:[]});
});

test('动态配置按需创建、与开关共用版本，未声明 enable 时沿用主题默认值', async t => {
  const { api, root } = await fixture(t);
  const path = 'config/moments.yaml';
  const row = (await api.settings()).find(item => item.path === path);
  assert.equal(row.revision, null);
  await assert.rejects(readFile(join(root,path)), {code:'ENOENT'});
  const page = await api.updatePageSwitch({kind:'moments',revision:null,enabled:false});
  await assert.rejects(api.updateSettings({...row,fields:{title:'旧版'}}), {status:409});
  const saved = await api.updateSettings({path,revision:page.revision,fields:{title:'最近',description:'日常'}});
  assert.deepEqual(await api.pageSwitches(), [{...page,revision:saved.revision}]);
  await assert.rejects(api.updatePageSwitch({...page,enabled:true}), {status:409});
  await writeFile(join(root,path),'title: "$t:moments"\nother: 42\n');
  const [initial] = await api.pageSwitches();
  assert.equal(initial.enabled,true);
  await api.updatePageSwitch({...initial,enabled:false});
  assert.deepEqual(parse(await readFile(join(root,path),'utf8')), {title:'$t:moments',other:42,enable:false});
});

test('同一版本的并发写入只接受一次，拒绝过期版本及非法字段', async t => {
  const { api } = await fixture(t);
  const [site, profile, announcement] = await api.settings();
  for (const update of [
    { ...site, path: 'config/../config/site.yaml' },
    { ...site, fields: { nav: [] } },
    { ...site, fields: { site: 'javascript:alert(1)' } },
    { ...site, fields: { site: 'https://' } },
    { ...profile, fields: { avatar: '//example.org/bad' } },
    { ...profile, fields: { avatar: 'data:text/html,x' } },
    { ...announcement, fields: { closable: 'true' } },
  ]) await assert.rejects(api.updateSettings(update), { status: 400 });
  const [first, second] = await Promise.allSettled(['新标题', '并发标题'].map(title => api.updateSettings({ ...site, fields: { title } })));
  assert.equal(first.status, 'fulfilled');
  assert.equal(second.reason.status, 409);
  await assert.rejects(api.updateSettings(site), { status: 409 });
  assert.equal((await api.settings())[0].fields.title, '新标题');
});

test('并发上传不覆盖，媒体库仅递归列出公开图片，文章内图片可读取', async t => {
  const { root, api } = await fixture(t);
  assert.deepEqual(await api.media(), []);
  const uploads = await Promise.all([1, 2].map(() => api.upload('Photo 1.PNG', png)));
  assert.deepEqual(uploads.map(i => i.url).sort(), ['/images/uploads/Photo%201-1.PNG', '/images/uploads/Photo%201.PNG']);
  for (const item of uploads) {
    assert.equal(item.size, png.length);
    assert.deepEqual(await api.image(item.path), { buffer: png, type: 'image/png' });
  }
  await mkdir(join(root, 'content/posts'), { recursive: true });
  await writeFile(join(root, 'content/posts/photo.png'), png);
  assert.deepEqual(await api.image('content/posts/photo.png'), { buffer: png, type: 'image/png' });
  await writeFile(join(root, 'public/a.svg'), '<svg/>');
  await writeFile(join(root, 'public/old.png'), png);
  await utimes(join(root, 'public/old.png'), 0, 1);
  const media = await api.media();
  assert.equal(media.length, 3);
  assert.equal(media.at(-1).path, 'public/old.png');
  assert.ok(media[0].mtime >= media[1].mtime);
});

test('拒绝伪装的图片、超限文件、目录穿越和非公开目录', async t => {
  const { api } = await fixture(t);
  for (const name of ['../x.png', 'a\\x.png', 'a:b.png', 'x.svg', 'x.jpg', 'x.avif', 'NUL.png']) {
    await assert.rejects(api.upload(name, png), { status: 400 });
  }
  await assert.rejects(api.upload('x.png', Buffer.alloc(10 * 1024 * 1024 + 1)), { status: 400 });
  await assert.rejects(api.upload('x.png', Buffer.from('<svg/>')), { status: 400 });
  for (const path of ['public/../private/x.png', 'config/x.png', 'public/..\\x.png', 'public/x.txt', '/public/x.png']) {
    await assert.rejects(api.image(path), { status: 400 });
  }
  await assert.rejects(api.image('public/missing.png'), { status: 404 });
});

test('指向仓库外的链接目录不能列出、读取或上传', async t => {
  const { root, temp, api } = await fixture(t);
  const outside = join(temp, 'outside');
  await mkdir(outside);
  await mkdir(join(root, 'public'));
  await writeFile(join(outside, 'secret.png'), png);
  await symlink(outside, join(root, 'public/images'), process.platform === 'win32' ? 'junction' : 'dir');
  assert.deepEqual(await api.media(), []);
  await assert.rejects(api.image('public/images/secret.png'), { status: 400 });
  await assert.rejects(api.upload('test.png', png), { status: 400 });
  assert.deepEqual(await readdir(outside), ['secret.png']);
});

const skill = { name: 'TypeScript', category: 'frontend', level: 'advanced' };
const skillsFile = `export const skillsData: SkillItem[] = [${JSON.stringify(skill)}];\n`;

test('数据文件仅读取分类名称与页面开关，同版本并发更新只写入一次', async t => {
  const { api, root } = await fixture(t);
  await mkdir(join(root, 'data'));
  await writeFile(join(root, 'data/skills.ts'), skillsFile);
  await writeFile(join(root, 'config/skills.yaml'), 'enable: false\nprivate: hidden\ncategories:\n  - {key: frontend, label: 前端, icon: logo}\n  - {key: 2, label: 错误}\n');
  const initial = await api.data('skills');
  const [page] = await api.pageSwitches();
  assert.deepEqual(initial, { kind: 'skills', revision: initial.revision, items: [skill], pageEnabled: false, pageRevision: page.revision,
    categories: [{ key: 'frontend', label: '前端' }] });
  const changes = ['expert', 'beginner'].map(level => api.updateData({ kind: 'skills', revision: initial.revision,
    rows: [{ index: 0, value: { ...skill, level } }] }));
  const [first, second] = await Promise.allSettled(changes);
  assert.equal(first.status, 'fulfilled');
  assert.equal(second.reason.status, 409);
  assert.notEqual(initial.revision, first.value.revision);
  await writeFile(join(root, 'config/skills.yaml'), 'enable: "true"\ncategories: false\n');
  const latest = await api.data('skills');
  assert.deepEqual(latest, { kind: 'skills', revision: first.value.revision, items: [{ ...skill, level: 'expert' }] });
  assert.deepEqual(await readdir(join(root, 'data')), ['skills.ts']);
});

test('不创建缺失的数据文件，拒绝任意路径、非法编码、过大文件和只读修改', async t => {
  const { api, root } = await fixture(t);
  for (const kind of ['../config/site', 'friends.ts', 'toString', 'other', null]) {
    await assert.rejects(api.data(kind), { status: 400 });
    await assert.rejects(api.updateData({ kind, revision: null, rows: [] }), { status: 400 });
  }
  await assert.rejects(api.updateData({ kind: 'skills', revision: null, rows: [] }), { status: 404 });
  await mkdir(join(root, 'data'));
  const target = join(root, 'data/skills.ts');
  await writeFile(target, Buffer.from([0xff, 0xfe, 0x01]));
  await assert.rejects(api.data('skills'), { status: 400 });
  await writeFile(target, Buffer.alloc(1024 * 1024 + 1));
  await assert.rejects(api.data('skills'), { status: 413 });
  await writeFile(target, skillsFile);
  const { revision } = await api.data('skills');
  await chmod(target, 0o444);
  try {
    await assert.rejects(api.updateData({ kind: 'skills', revision, rows: [] }), { status: 403 });
    assert.equal(await readFile(target, 'utf8'), skillsFile);
  } finally { await chmod(target, 0o644); }
});

test('数据读写拒绝指向内容库外的链接目录及硬链接', async t => {
  const { api, root, temp } = await fixture(t);
  const outside = join(temp, 'outside');
  await mkdir(outside);
  await writeFile(join(outside, 'skills.ts'), skillsFile);
  await symlink(outside, join(root, 'data'), process.platform === 'win32' ? 'junction' : 'dir');
  await assert.rejects(api.data('skills'), { status: 400 });
  await assert.rejects(api.updateData({ kind: 'skills', revision: 'anything', rows: [] }), { status: 400 });
  const other = await fixture(t);
  await mkdir(join(other.root, 'data'));
  await link(join(outside, 'skills.ts'), join(other.root, 'data/skills.ts'));
  await assert.rejects(other.api.data('skills'), { status: 400 });
  assert.equal(await readFile(join(outside, 'skills.ts'), 'utf8'), skillsFile);
});

test('开关仅列出现有页面，与对应数据共享配置版本；仅原位替换顶层值', async t => {
  const { api, root } = await fixture(t);
  const kinds = ['projects', 'devices', 'games', 'skills', 'timeline', 'anime', 'series', 'music', 'moments'];
  const source = '\uFEFF# 🎧 开关\r\nother: { enable: true }\r\nenable:  TRUE   # 说明\r\nsecret: hidden\r\n';
  const config = kind => join(root, `config/${kind}.yaml`);
  for (const kind of [...kinds, 'friends', 'compass', 'custom']) await writeFile(config(kind), source);
  const original = createHash('sha256').update(source).digest('hex');
  assert.deepEqual(await api.pageSwitches(), kinds.map(kind => ({ kind, enabled: true, revision: original })));
  await mkdir(join(root, 'data'));
  await writeFile(join(root, 'data/music.ts'), 'export const musicTracks: readonly Track[] = [];');
  const music = await api.data('music');
  assert.equal(music.pageRevision, original);
  assert.equal(music.pageEnabled, true);
  const update = { kind: 'music', enabled: false, revision: music.pageRevision };
  const attempts = await Promise.allSettled([api.updatePageSwitch(update), api.updatePageSwitch(update)]);
  assert.equal(attempts[0].status, 'fulfilled');
  assert.equal(attempts[1].reason.status, 409);
  const saved = attempts[0].value;
  const changed = source.replace('TRUE', 'FALSE');
  assert.equal(await readFile(config('music'), 'utf8'), changed);
  assert.deepEqual(saved, { ...update, revision: createHash('sha256').update(changed).digest('hex') });
  assert.deepEqual(await api.updatePageSwitch(saved), saved);
  assert.deepEqual(await api.data('music'), { ...music, pageEnabled: false, pageRevision: saved.revision });
  assert.equal(await readFile(config('series'), 'utf8'), source);
  assert.equal((await api.pageSwitches()).filter(page => !page.enabled).length, 1);
});

test('坏配置、缺失、链接和超限开关单独跳过，不能创建或覆盖，数据编辑仍可用', async t => {
  const { api, root, temp } = await fixture(t);
  const config = kind => join(root, `config/${kind}.yaml`);
  const games = 'enable: false\n';
  await writeFile(config('games'), games);
  const bad = new Map([
    ['projects', 'enable: "true"\n'], ['skills', 'enable: false\nbad: [\n'],
    ['devices', 'enable: false\nenable: true\n'], ['timeline', 'nested: { enable: true }\n'],
    ['music', 'enable: &flag true\nother: *flag\n'], ['anime', 'enable: true\n#' + 'x'.repeat(1024 * 1024)],
  ]);
  for (const [kind, source] of bad) {
    await writeFile(config(kind), source);
    const revision = createHash('sha256').update(source).digest('hex');
    await assert.rejects(api.updatePageSwitch({ kind, revision, enabled: false }), { status: kind === 'anime' ? 413 : 400 });
    assert.equal(await readFile(config(kind), 'utf8'), source);
  }
  const switches = await api.pageSwitches();
  assert.deepEqual(switches.map(page => page.kind), ['games']);
  const [page] = switches;
  await assert.rejects(api.updatePageSwitch({ ...page, kind: 'series' }), { status: 404 });
  const outside = join(temp, 'series.yaml');
  await writeFile(outside, games);
  await link(outside, config('series'));
  assert.deepEqual(await api.pageSwitches(), switches);
  await assert.rejects(api.updatePageSwitch({ ...page, kind: 'series', enabled: true }), { status: 400 });
  assert.equal(await readFile(outside, 'utf8'), games);
  await mkdir(join(root, 'data'));
  await writeFile(join(root, 'data/skills.ts'), skillsFile);
  const data = await api.data('skills');
  assert.deepEqual(data, { kind: 'skills', revision: data.revision, items: [skill] });
  assert.deepEqual((await api.updateData({ ...data, rows: [] })).items, []);
});

test('页面开关拒绝非法输入、文件只读及任意外部配置变动，写入后仍受容量限制', async t => {
  const { api, root } = await fixture(t);
  const path = join(root, 'config/series.yaml');
  const source = 'enable: true\n#';
  await writeFile(path, source);
  const [page] = await api.pageSwitches();
  const update = { ...page, enabled: false };
  for (const invalid of [null, { ...update, enabled: 'false' }, { ...update, enabled: 0 },
    { ...update, path: 'config/site.yaml' }, ...['site', 'friends', '../series', 'constructor'].map(kind => ({ ...update, kind }))]) {
    await assert.rejects(api.updatePageSwitch(invalid), { status: 400 });
  }
  await assert.rejects(api.updatePageSwitch({ ...update, revision: null }), { status: 409 });
  await chmod(path, 0o444);
  try { await assert.rejects(api.updatePageSwitch(update), { status: 403 }); }
  finally { await chmod(path, 0o644); }
  const full = source.padEnd(1024 * 1024, 'x');
  await writeFile(path, full);
  await assert.rejects(api.updatePageSwitch(update), { status: 409 });
  const [latest] = await api.pageSwitches();
  await assert.rejects(api.updatePageSwitch({ ...latest, enabled: false }), { status: 413 });
  assert.equal(await readFile(path, 'utf8'), full);
});
