import { readFile } from 'node:fs/promises';
import { extname } from 'node:path';

const types = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css',
  '.svg': 'image/svg+xml', '.woff2': 'font/woff2', '.woff': 'font/woff', '.ttf': 'font/ttf',
};

export function reject(status, message) {
  throw Object.assign(new Error(message), { status });
}

export async function payload(req, binary = false) {
  const parts = [];
  let length = 0;
  if (!binary && req.headers['content-type']?.split(';')[0] !== 'application/json') reject(415, '请使用 JSON。');
  for await (const chunk of req) {
    length += chunk.length;
    if (length > (binary ? 10 : 6) * 1024 * 1024) reject(413, '文件过大。');
    parts.push(chunk);
  }
  const data = Buffer.concat(parts);
  if (binary) return data;
  let input;
  try { input = JSON.parse(data.toString()); } catch { reject(400, '数据格式错误。'); }
  if (!input || typeof input !== 'object' || Array.isArray(input)) reject(400, '需要对象。');
  return input;
}

export function response(res) {
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
  res.setHeader('Content-Security-Policy', "default-src 'self'; img-src 'self' https: http: blob: data:; font-src 'self' data:; style-src 'self' 'unsafe-inline'; object-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'");
  const send = (type, data, status = 200) => {
    res.writeHead(status, { 'Content-Type': type });
    res.end(data);
  };
  const json = (data, status) => send('application/json; charset=utf-8', JSON.stringify(data), status);
  const redirect = location => {
    res.writeHead(303, { Location: location });
    res.end();
  };
  async function asset(path) {
    if (path === '/') path = '/index.html';
    if (!/^\/(?:index\.html|(?:mark|ridge)\.svg|diagram\.html|(?:diagram|mermaid\.min)\.js|assets\/[\w.-]+)$/.test(path)) return false;
    const type = types[extname(path)];
    if (!type) return false;
    // The diagram renderer has an opaque origin and never receives session data.
    if (path === '/diagram.html') res.setHeader('Content-Security-Policy',
      "default-src 'none'; sandbox allow-scripts; script-src 'self'; style-src 'unsafe-inline'; img-src data:; frame-ancestors 'self'; base-uri 'none'; form-action 'none'");
    if (path === '/diagram.js' || path === '/mermaid.min.js') {
      res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
      res.setHeader('Cache-Control', 'public, max-age=3600');
    }
    try { send(type, await readFile(new URL(`../dist${path}`, import.meta.url))); }
    catch (error) {
      if (error.code === 'ENOENT') reject(404, '资源不存在，请重新构建前端。');
      throw error;
    }
    return true;
  }
  return { send, json, redirect, asset };
}

// API actions and build asset names are ASCII. Validate before URL normalizes dot segments
// so a malformed source prefix can never select another workspace.
export function requestURL(req, origin) {
  const raw = req.url.split('?', 1)[0];
  if (!/^\/[\w./-]*$/.test(raw) || raw.includes('//') || req.url.includes('#')) reject(400, '请求地址无效。');
  const url = new URL(req.url, origin);
  if (url.origin !== origin || url.pathname !== raw) reject(400, '请求地址无效。');
  return url;
}
