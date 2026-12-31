import { isDeepStrictEqual } from 'node:util';
import { dataSchemas, validateItems } from './data-schema.mjs';

const kinds = Object.keys(dataSchemas);
const maxBytes = 1024 * 1024;
const maxRows = 5000;
const maxNodes = 100000;
const maxDepth = 24;
const forbiddenKeys = new Set(['__proto__', 'constructor', 'prototype']);

function fail(message, status = 400) {
  throw Object.assign(new Error(message), { status });
}

export function dataPath(kind) {
  if (!kinds.includes(kind)) fail('不支持的数据类型。');
  return `data/${kind}.ts`;
}

export const dataPaths = Object.freeze(kinds.map(dataPath));

function plain(value) {
  return value !== null && typeof value === 'object' && Object.getPrototypeOf(value) === Object.prototype;
}

function validNumber(value) {
  return Number.isFinite(value) && (!Number.isInteger(value) || Number.isSafeInteger(value));
}

// Refuse incompatible nested structures before the form tries to render or coerce them.
function checkShape(item, fields, path) {
  if (!plain(item)) fail(`${path} 应为对象。`);
  for (const field of fields) {
    const value = item[field.key];
    if (value === undefined) continue;
    const label = `${path} / ${field.label}`;
    if (field.type === 'group') checkShape(value, field.fields, label);
    else if (field.type === 'list') {
      if (!Array.isArray(value)) fail(`${label} 应为列表。`);
      value.forEach((entry, i) => checkShape(entry, field.fields, `${label} ${i + 1}`));
    } else if (field.type === 'tags' || field.type === 'lines') {
      if (!Array.isArray(value) || !value.every(v => typeof v === 'string')) fail(`${label} 应为文本列表。`);
    } else if (typeof value !== (['number', 'boolean'].includes(field.type) ? field.type : 'string')) {
      fail(`${label} 与当前 Shirone 数据格式不符，请检查文件。`);
    }
  }
}

// Type annotations and parentheses around the exported array don't belong to the editable range.
function findArray(ts, file, name) {
  let array;
  for (const statement of file.statements) {
    if (!ts.isVariableStatement(statement)) continue;
    const list = statement.declarationList;
    for (const decl of list.declarations) {
      if (!ts.isIdentifier(decl.name) || decl.name.text !== name) continue;
      if (array || !(list.flags & ts.NodeFlags.Const) || !decl.initializer ||
          !statement.modifiers?.some(m => m.kind === ts.SyntaxKind.ExportKeyword)) {
        fail(`请仅保留一项 export const ${name} 静态数组声明。`);
      }
      array = decl.initializer;
      while (ts.isParenthesizedExpression(array) || ts.isAsExpression(array) || ts.isSatisfiesExpression(array)) {
        array = array.expression;
      }
    }
  }
  if (!array || !ts.isArrayLiteralExpression(array)) fail(`找不到可编辑的 ${name} 静态数组。`);
  if (array.elements.length > maxRows) fail(`每个数据文件最多 ${maxRows} 项。`, 413);
  return array;
}

async function inspect(kind, source) {
  const path = dataPath(kind);
  if (typeof source !== 'string' || !source.isWellFormed()) fail('数据文件必须是有效文本。');
  if (Buffer.byteLength(source) > maxBytes) fail('单份数据文件最多 1 MiB。', 413);
  const { default: ts } = await import('typescript');
  let file;
  try {
    file = ts.createSourceFile(path, source, ts.ScriptTarget.Latest, false, ts.ScriptKind.TS);
  } catch {
    fail('数据文件过于复杂或存在语法错误。');
  }
  const line = pos => file.getLineAndCharacterOfPosition(pos).line + 1;
  const diagnostic = file.parseDiagnostics[0];
  if (diagnostic) fail(`第 ${line(diagnostic.start ?? 0)} 行存在 TypeScript 语法错误。`);
  const array = findArray(ts, file, kind === 'music' ? 'musicTracks' : `${kind}Data`);

  // Walk only literal syntax. Never load a module, resolve an identifier, or evaluate an expression.
  let count = 0;
  function read(node, depth) {
    if (++count > maxNodes || depth > maxDepth) fail('数据层级或字段数量超出限制。', 413);
    if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) return node.text;
    if (node.kind === ts.SyntaxKind.TrueKeyword) return true;
    if (node.kind === ts.SyntaxKind.FalseKeyword) return false;
    if (node.kind === ts.SyntaxKind.NullKeyword) return null;
    if (ts.isNumericLiteral(node) && validNumber(Number(node.text))) return Number(node.text);
    if (ts.isPrefixUnaryExpression(node) && node.operator === ts.SyntaxKind.MinusToken && ts.isNumericLiteral(node.operand)) {
      return -read(node.operand, depth + 1);
    }
    if (ts.isArrayLiteralExpression(node)) return node.elements.map(child => read(child, depth + 1));
    if (ts.isObjectLiteralExpression(node)) {
      const result = {};
      for (const prop of node.properties) {
        if (!ts.isPropertyAssignment(prop) || !(ts.isIdentifier(prop.name) || ts.isStringLiteral(prop.name))) {
          fail(`第 ${line(prop.getStart(file))} 行只能使用静态字段名和字面量。`);
        }
        const key = prop.name.text;
        if (forbiddenKeys.has(key) || Object.hasOwn(result, key)) fail(`第 ${line(prop.getStart(file))} 行存在重复或不安全字段。`);
        result[key] = read(prop.initializer, depth + 1);
      }
      return result;
    }
    fail(`第 ${line(node.getStart(file))} 行包含动态表达式或非安全字面量，请手动编辑。`);
  }
  const items = read(array, 0);
  items.forEach((item, i) => checkShape(item, dataSchemas[kind].fields, `第 ${i + 1} 项`));
  return { items, file, array };
}

export async function parseData(kind, source) {
  return (await inspect(kind, source)).items;
}

function checkRows(rows, previous) {
  if (!Array.isArray(rows)) fail('请提交数据行数组。');
  if (rows.length > maxRows) fail(`最多提交 ${maxRows} 行。`, 413);
  let count = 0;
  let bytes = 0;
  function check(value, depth) {
    if (++count > maxNodes || depth > maxDepth + 2) fail('数据层级或字段数量超出限制。', 413);
    if (typeof value === 'string') {
      bytes += Buffer.byteLength(value);
      if (bytes > maxBytes) fail('提交的文本过大。', 413);
      if (!value.isWellFormed()) fail('字段包含无效字符。');
    } else if (Array.isArray(value) || plain(value)) {
      const array = Array.isArray(value);
      const keys = Object.keys(value);
      if (array && keys.length !== value.length) fail('数据数组不能有空缺。');
      for (const [i, key] of keys.entries()) {
        const prop = Object.getOwnPropertyDescriptor(value, key);
        if (forbiddenKeys.has(key) || (array && key !== String(i)) || !Object.hasOwn(prop, 'value')) fail('无效的数据字段。');
        check(prop.value, depth + 1);
      }
    } else if (value !== null && typeof value !== 'boolean' && !validNumber(value)) {
      fail('数据只能包含文本、布尔值、有限数字、空值、数组和普通对象。');
    }
  }
  check(rows, 0);
  const used = new Set();
  return rows.map(row => {
    if (!plain(row) || !plain(row.value) || Object.keys(row).length !== 2) fail('数据行格式不正确。');
    const { index } = row;
    if (index === null) return null;
    if (!Number.isInteger(index) || index < 0 || index >= previous.length || used.has(index)) fail('原始行号重复或超出范围，请刷新。');
    used.add(index);
    return previous[index];
  });
}

function literal(value) {
  if (Object.is(value, -0)) return '-0';
  return JSON.stringify(value).replaceAll('\u2028', '\\u2028').replaceAll('\u2029', '\\u2029');
}

// Reconstruct changed containers only. Each old member owns its leading comments, its
// spelling through the comma, and any same-line comment immediately after that comma.
function rewrite(file, array, previous, items, indices) {
  const source = file.text;
  const eol = source.match(/\r\n|\n|\r/)?.[0] ?? '\n';
  const unit = source.match(/\n([ \t]{1,8})\{/)?.[1] ?? '\t';
  function render(node, old, value, indent, order) {
    if (node && !order && isDeepStrictEqual(old, value)) return source.slice(node.getStart(file), node.end);
    const list = Array.isArray(value);
    if (!list && !plain(value)) return literal(value);
    const members = list ? node?.elements : node?.properties;
    const childIndent = indent + unit;
    const block = members?.length ? /[\r\n]/.test(source.slice(members.pos, node.end)) : !!order || !list || value.some(plain);
    const pad = block ? eol + childIndent : ' ';
    const before = [];
    const after = [];
    const fields = new Map();
    let tail = members ? source.slice(members.end, node.end - 1) : '';
    if (members) {
      for (const [i, member] of members.entries()) {
        before.push(source.slice(member.pos, member.getStart(file)));
        if (!list) fields.set(member.name.text, i);
      }
      before.push(tail);
      for (let i = 0; i < members.length; i++) {
        const comment = before[i + 1].match(/^[ \t]*(?:\/\/[^\r\n]*|\/\*[^\r\n]*?\*\/)(?=[ \t]*(?:\r|\n))/)?.[0] ?? '';
        after.push(comment);
        before[i + 1] = before[i + 1].slice(comment.length);
      }
      tail = before.pop();
    }
    const keys = list ? value.map((_, i) => i) : [
      ...[...fields.keys()].filter(k => Object.hasOwn(value, k)),
      ...Object.keys(value).filter(k => !fields.has(k)),
    ];
    const trailing = members?.length ? members.hasTrailingComma : block;
    // Reordering can bring an inline member (or closing bracket) after a // comment.
    let needBreak = false;
    const separate = (trivia, space) => needBreak && !/^[ \t]*[\r\n]/.test(trivia) ? eol + space + trivia.trimStart() : trivia;
    const output = keys.map((key, position) => {
      const i = list ? (order ? order[key] : key) : fields.get(key);
      const member = members?.[i];
      const comma = position + 1 < keys.length || trailing ? ',' : '';
      const prefix = separate(member ? before[i] : (block || position || !list ? pad : ''), childIndent);
      needBreak = !!member && after[i].trimStart().startsWith('//');
      if (!member) {
        const name = list ? '' : `${/^[a-zA-Z_$][\w$]*$/.test(key) ? key : literal(key)}: `;
        return prefix + name + render(null, null, value[key], childIndent) + comma;
      }
      const child = list ? member : member.initializer;
      const name = source.slice(member.getStart(file), child.getStart(file));
      const next = members[i + 1]?.pos ?? members.end;
      const suffix = source.slice(member.end, next - (i + 1 < members.length || members.hasTrailingComma ? 1 : 0));
      const text = render(child, old[list ? i : key], value[key], childIndent);
      return prefix + name + text + suffix + comma + after[i];
    });
    if (!members?.length && !tail && output.length && block) tail = eol + indent;
    if (!members && !block && !list) tail = ' ';
    return (list ? '[' : '{') + output.join('') + separate(tail, indent) + (list ? ']' : '}');
  }
  return source.slice(0, array.getStart(file)) + render(array, previous, items, '', indices) + source.slice(array.end);
}

export async function editData(kind, source, rows) {
  const { items: previous, file, array } = await inspect(kind, source);
  const originals = checkRows(rows, previous);
  const items = rows.map(row => row.value);
  validateItems(kind, items, originals);
  const indices = rows.map(row => row.index);
  if (indices.every((v, i) => v === i) && isDeepStrictEqual(previous, items)) return { text: source, items };
  const text = rewrite(file, array, previous, items, indices);
  const parsed = await parseData(kind, text);
  if (!isDeepStrictEqual(parsed, items)) fail('更改后数据与输入不一致，已取消写入。');
  return { text, items: parsed };
}
