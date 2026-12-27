import assert from 'node:assert/strict';
import test from 'node:test';
import { dataPath, dataPaths, editData, parseData } from '../server/data.mjs';

const friend = {
  id: 1, title: 'Shirone', imgurl: 'https://example.com/img.png',
  desc: 'A', siteurl: 'https://example.com', tags: ['测试'],
};
const header = '\uFEFFinterface Friend { title: string }\r\n// 列表\r\nexport const friendsData: Friend[] = ';
const footer = ';\r\nexport function titles() { return friendsData.map(f => f.title) }\r\nthrow Error("不要执行此模块");\r\n';
const friends = header + [
  '[',
  '\t// 首项',
  '\t{',
  '\t\tid: 1, title: /* 保留 */ \'Shirone\',',
  '\t\timgurl: "https://example.com/img.png", desc: "A",',
  '\t\tsiteurl: "https://example.com",',
  '\t\ttags: ["测试"],',
  '\t\tcustom: { enabled: true, data: [null, -3.5, `文本`] },',
  '\t}, // 首项备注',
  '\t// 第二项',
  `\t${JSON.stringify({ ...friend, id: 2 })}, // 第二项备注`,
  ']',
].join('\r\n') + footer;
const asRows = items => items.map((value, index) => ({ index, value }));

test('only accepts the nine static array exports and does not execute surrounding code', async () => {
  const names = ['friends', 'projects', 'devices', 'games', 'skills', 'timeline', 'compass', 'anime', 'music'];
  assert.deepEqual([...dataPaths].sort(), names.map(kind => `data/${kind}.ts`).sort());
  for (const kind of names) {
    assert.equal(dataPath(kind), `data/${kind}.ts`);
    const identifier = kind === 'music' ? 'musicTracks' : `${kind}Data`;
    const source = `export const ${identifier}: readonly Item[] = ([{ ok: false }] as const) satisfies readonly Item[];`;
    assert.deepEqual(await parseData(kind, source), [{ ok: false }]);
  }
  for (const kind of ['../friends', 'friends.ts', 'Friends', 'constructor', '__proto__', ['music'], null]) {
    assert.throws(() => dataPath(kind), { status: 400 });
  }
  const items = await parseData('friends', friends);
  assert.deepEqual(items[0], { ...friend, custom: { enabled: true, data: [null, -3.5, '文本'] } });
  assert.equal((await editData('friends', friends, asRows(items))).text, friends);
});

test('one changed string only replaces its literal and cannot escape into executable code', async () => {
  const rows = asRows(await parseData('friends', friends));
  const hostile = '"}]; throw Error(`文本 ${42}`); // \\ \r\n\u2028\u2029';
  rows[0].value.title = hostile;
  const { text, items } = await editData('friends', friends, rows);
  assert.equal(items[0].title, hostile);
  const escaped = JSON.stringify(hostile).replaceAll('\u2028', '\\u2028').replaceAll('\u2029', '\\u2029');
  assert.equal(text, friends.replace("'Shirone'", () => escaped));
});

test('reorders existing records with their comments, supports deletion and addition, retains BOM and CRLF', async () => {
  const rows = asRows(await parseData('friends', friends));
  const third = { index: null, value: { ...friend, id: 3, title: '新增' } };
  const { text, items } = await editData('friends', friends, [rows[1], third, rows[0]]);
  assert.deepEqual(items.map(item => item.id), [2, 3, 1]);
  assert.ok(text.startsWith(header) && text.endsWith(footer));
  assert.doesNotMatch(text, /(?<!\r)\n/);
  assert.ok(text.includes(`// 第二项\r\n\t${JSON.stringify(rows[1].value)}, // 第二项备注`));
  assert.ok(text.includes('\t}, // 首项备注\r\n]'));
  const removed = await editData('friends', text, [asRows(items)[1]]);
  assert.deepEqual(removed.items, [third.value]);
  assert.doesNotMatch(removed.text, /首项|第二项/);
  const empty = await editData('friends', removed.text, []);
  assert.deepEqual(empty.items, []);
  assert.deepEqual((await editData('friends', empty.text, [third])).items, [third.value]);
});

test('nested fields can change independently; missing optional fields are removed, custom fields protected', async () => {
  const source = `export const compassData = [
  {
    key: "dev", name: "开发常用",
    entries: [
      { label: 'GitHub', href: "https://github.com", note: "可选", extra: { color: 'red' } }, // 自定义
    ],
  },
];`;
  const rows = asRows(await parseData('compass', source));
  const entry = rows[0].value.entries[0];
  entry.label = '代码';
  assert.equal((await editData('compass', source, rows)).text, source.replace("'GitHub'", '"代码"'));
  delete entry.note;
  rows[0].value.entries.push({ label: '文档', href: '/docs' });
  const result = await editData('compass', source, rows);
  assert.match(result.text, /extra: \{ color: 'red' \} \}, \/\/ 自定义/);
  assert.deepEqual(result.items[0], rows[0].value);
  entry.extra.color = 'blue';
  await assert.rejects(editData('compass', source, rows), { status: 400 });
  delete entry.extra;
  await assert.rejects(editData('compass', source, rows), { status: 400 });
});

test('rejects incorrect declarations, dynamic expressions, spread, accessors and duplicate or dangerous keys', async () => {
  for (const code of [
    'export const other = [];', 'const friendsData = [];', 'export let friendsData = [];',
    'export const friendsData = []; export const friendsData = [];', 'export const friendsData = [;',
    ...['load()', '[1]', '[,]', '[...rows]', '[{...row}]', '[{ call: load() }]', '[{x}]', '[{x: `a${b}`}]',
      '[{["id"]: 1}]', '[{get x() { return 1 }}]', '[{id:1,"id":2}]', '[{x:{id:1,\\u0069d:2}}]',
      '[{__proto__:{}}]', '[{"constructor":null}]', '[{x:1e999}]', '[{x:9007199254740993}]',
    ].map(value => `export const friendsData = ${value};`),
  ]) await assert.rejects(parseData('friends', code), { status: 400 }, code);
  await assert.rejects(parseData('friends', ' '.repeat(1024 * 1024 + 1)), { status: 413 });
  await assert.rejects(parseData('friends', `export const friendsData = [{ a:${'['.repeat(30)}1${']'.repeat(30)} }];`), { status: 413 });
});

test('rejects malformed, duplicate and invalid indices, unexpected fields and oversized submissions', async () => {
  const [row] = asRows(await parseData('friends', friends));
  const add = value => ({ index: null, value });
  const cycle = {};
  cycle.self = cycle;
  for (const rows of [
    null, {}, [null], [row, row], [{ value: friend }], [add(null)], [add([])], [add(cycle)],
    [add({ ...friend, id: Infinity })], [add({ ...friend, title: '' })], [add({ ...friend, extra: true })],
    [add({ ...friend, siteurl: 'javascript:alert(1)' })], [{ index: 0, value: friend }],
    ...[-1, 2, 0.5, '0'].map(index => [{ ...row, index }]),
  ]) await assert.rejects(editData('friends', friends, rows), error => [400, 413].includes(error.status));
  await assert.rejects(editData('friends', friends, [add({ ...friend, title: '大'.repeat(400000) })]), { status: 413 });
});

test('edits compact arrays in place and terminates line comments moved next to a closing bracket', async () => {
  const source = 'export const musicTracks = [{source:"a"}];';
  const rows = asRows(await parseData('music', source));
  rows[0].value.source = 'demo.mp3';
  assert.equal((await editData('music', source, rows)).text, source.replace('"a"', '"demo.mp3"'));
  const mixed = 'export const musicTracks = [ {source:"a"}, // 行尾\n {source:"b"} ];';
  const order = asRows(await parseData('music', mixed)).toReversed();
  const moved = await editData('music', mixed, order);
  assert.match(moved.text, /\{source:"a"\} \/\/ 行尾\n\];$/);
  assert.deepEqual(moved.items, order.map(row => row.value));
});

test('validates identifiers, status options, score steps and nested progress before writing', async () => {
  const create = (kind, ...values) => editData(kind, `export const ${kind}Data = [];`, values.map(value => ({ index: null, value })));
  await assert.rejects(create('friends', friend, friend), /已存在/);
  const game = { id: 'lake', name: '湖', developer: 'Studio', status: 'playing', category: 'sandbox', description: '在湖边搭建小屋', rating: 4.5 };
  for (const patch of [{ rating: 6 }, { rating: 4.3 }, { status: 'watching' }, { hours: -1 }]) {
    await assert.rejects(create('games', { ...game, ...patch }), { status: 400 });
  }
  const anime = { title: '雨', year: '2024', rating: 9.4, genres: [], status: 'onHold', progress: { watched: 3, total: 12 } };
  assert.deepEqual((await create('anime', anime)).items, [anime]);
  await assert.rejects(create('anime', { ...anime, progress: { watched: 13, total: 12 } }), /总集数/);
  await assert.rejects(create('anime', { ...anime, progress: { watched: 4 } }), /总集数/);
  await assert.rejects(parseData('compass', 'export const compassData = [{entries:[null]}];'), /导航列表/);
});
