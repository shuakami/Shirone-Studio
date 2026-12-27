import { createHash, randomBytes } from 'node:crypto';
import { github } from './github.mjs';
import { reject } from './http.mjs';

const random = () => randomBytes(32).toString('base64url');
const loginLifetime = 600;
const sessionLifetime = 8 * 3600;

export function configuration(env) {
  const { PUBLIC_URL, GITHUB_CLIENT_ID: clientId, GITHUB_CLIENT_SECRET: secret } = env;
  const scope = env.GITHUB_SCOPE || 'app';
  const slug = env.GITHUB_APP_SLUG;
  if (!PUBLIC_URL || !clientId?.trim() || !secret?.trim()) {
    throw new Error('请设置 PUBLIC_URL、GITHUB_CLIENT_ID 和 GITHUB_CLIENT_SECRET。');
  }
  if (!URL.canParse(PUBLIC_URL)) throw new Error('PUBLIC_URL 不是有效的网址。');
  const url = new URL(PUBLIC_URL);
  const secure = url.protocol === 'https:';
  if ((!secure && !(url.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname))) ||
    url.href !== `${url.origin}/`) {
    throw new Error('PUBLIC_URL 必须为站点根地址，非本机地址必须使用 HTTPS。');
  }
  if (!['app', 'public_repo', 'repo'].includes(scope)) throw new Error('GITHUB_SCOPE 仅支持 app、public_repo 或 repo。');
  if (scope === 'app' && !/^[a-z0-9-]{1,100}$/i.test(slug || '')) throw new Error('请填写 GitHub App 的 GITHUB_APP_SLUG。');
  const allowed = new Set((env.GITHUB_ALLOWED_IDS || '').split(',').map(x => x.trim()).filter(Boolean));
  if ([...allowed].some(value => !/^[1-9]\d*$/.test(value))) throw new Error('GITHUB_ALLOWED_IDS 应为逗号分隔的 GitHub 数字用户 ID。');
  const installUrl = scope === 'app' ? `https://github.com/apps/${slug}/installations/new` : null;
  return { origin: url.origin, host: url.host, secure, clientId, secret, scope, allowed, installUrl };
}

export function authentication(config, { fetchImpl = globalThis.fetch, now = Date.now, client = github } = {}) {
  const { origin, secure, clientId, secret, scope, allowed } = config;
  const callback = `${origin}/auth/callback`;
  const prefix = `${secure ? '__Host-' : ''}shirone_`;
  const pending = new Map(), sessions = new Map();

  function cookie(req, name) {
    const key = `${prefix}${name}=`;
    return req.headers.cookie?.split(';').map(x => x.trim()).find(x => x.startsWith(key))?.slice(key.length);
  }
  function set(res, name, value, seconds) {
    res.appendHeader('Set-Cookie', `${prefix}${name}=${value}; HttpOnly; SameSite=Lax; Path=/; Max-Age=${seconds}${secure ? '; Secure' : ''}`);
  }
  function prune() {
    const time = now();
    for (const records of [pending, sessions]) {
      for (const [id, data] of records) if (data.expires <= time) records.delete(id);
    }
  }
  function begin(req, res) {
    prune();
    pending.delete(cookie(req, 'flow'));
    if (pending.size >= 1024) reject(429, '当前登录人数较多，请稍后重试。');
    const id = random(), state = random(), verifier = random();
    pending.set(id, { state, verifier, expires: now() + loginLifetime * 1000 });
    set(res, 'flow', id, loginLifetime);
    const query = new URLSearchParams({
      client_id: clientId, redirect_uri: callback, state,
      code_challenge: createHash('sha256').update(verifier).digest('base64url'),
      code_challenge_method: 'S256',
    });
    if (scope !== 'app') query.set('scope', scope);
    return `https://github.com/login/oauth/authorize?${query}`;
  }
  function logout(req, res) {
    sessions.delete(cookie(req, 'sid'));
    pending.delete(cookie(req, 'flow'));
    set(res, 'sid', '', 0);
    set(res, 'flow', '', 0);
  }
  async function finish(req, res, params) {
    const key = cookie(req, 'flow');
    const flow = pending.get(key);
    if (!flow || flow.expires <= now() || flow.state !== params.get('state')) return '/?error=expired';
    pending.delete(key); // One use only, including a failed or cancelled exchange.
    set(res, 'flow', '', 0);
    const code = params.get('code');
    if (!code || code.length > 512 || params.has('error')) return '/?error=denied';
    try {
      const response = await fetchImpl('https://github.com/login/oauth/access_token', {
        method: 'POST', redirect: 'error', signal: AbortSignal.timeout(15000),
        headers: { Accept: 'application/json', 'User-Agent': 'Shirone-Studio' },
        body: new URLSearchParams({ client_id: clientId, client_secret: secret,
          code, redirect_uri: callback, code_verifier: flow.verifier }),
      });
      if (!response.ok) return '/?error=failed';
      const grant = await response.json();
      if (!grant.access_token) return '/?error=failed';
      const granted = new Set(String(grant.scope || '').split(/[,\s]+/).filter(Boolean));
      // Do not silently accept an OAuth App when administrators selected GitHub App mode.
      if (scope === 'app' ? granted.size > 0 || grant.access_token.startsWith('gho_')
                          : granted.size !== 1 || !granted.has(scope)) return '/?error=scope';
      const api = client(grant.access_token, fetchImpl, scope);
      const { login, id } = await api.profile();
      if (allowed.size && !allowed.has(String(id))) return '/?error=forbidden';
      const seconds = Math.min(sessionLifetime, Number(grant.expires_in ?? sessionLifetime));
      if (!Number.isSafeInteger(seconds) || seconds <= 0) return '/?error=expired';
      prune();
      sessions.delete(cookie(req, 'sid'));
      if (sessions.size >= 128) return '/?error=failed';
      const sid = random();
      sessions.set(sid, { user: { login, id }, api, spaces: new Map(), expires: now() + seconds * 1000, active: 0 });
      set(res, 'sid', sid, seconds);
      return '/';
    } catch {
      // Do not log the authorization code, token, raw upstream response or fetch options.
      return '/?error=failed';
    }
  }
  function lookup(req) {
    const key = cookie(req, 'sid');
    const value = sessions.get(key);
    if (value?.expires > now()) return value;
    sessions.delete(key);
  }
  return { begin, finish, lookup, logout, prune };
}
