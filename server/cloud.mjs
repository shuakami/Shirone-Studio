import { createServer } from 'node:http';
import { randomUUID } from 'node:crypto';
import { pathToFileURL } from 'node:url';
import { authentication, configuration } from './auth.mjs';
import { payload, reject, requestURL, response } from './http.mjs';

function describe(id, workspace) {
  if (!workspace) return null;
  const { fullName, branch, writable } = workspace;
  return { id, fullName, branch, writable };
}

// This entry point deliberately has no local repository, arbitrary proxy, or Git subprocess routes.
export function cloudRoutes(env, options, hybrid = false) {
  const config = configuration(env);
  const auth = authentication(config, options);
  const { host, origin, scope, installUrl } = config;
  let active = 0;
  async function handle(req, res, routedURL) {
    const { json, send, redirect, asset } = response(res);
    let running;
    try {
      if (!hybrid && req.method === 'GET' && req.url === '/healthz') return json({ ok: true });
      if (req.headers.host !== host) reject(403, '请使用配置的站点地址。');
      const url = routedURL || requestURL(req, origin);
      const { pathname, searchParams: query } = url;
      const route = `${req.method} ${pathname}`;
      if (!hybrid && req.method === 'GET' && await asset(pathname)) return;
      if (route === 'GET /auth/callback') {
        const destination = await auth.finish(req, res, query);
        if (!hybrid) return redirect(destination);
        const error = new URL(destination, origin).searchParams.get('error');
        return redirect('/?source=github' + (error ? '&error=' + encodeURIComponent(error) : ''));
      }
      const requestOrigin = req.headers.origin;
      if ((requestOrigin && requestOrigin !== origin) || (req.method === 'POST' && requestOrigin !== origin) ||
          ![undefined, 'same-origin', 'none'].includes(req.headers['sec-fetch-site'])) {
        reject(403, '请在本站管理界面中操作。');
      }
      if (route === 'GET /auth/github') return redirect(auth.begin(req, res));
      const image = route === 'GET /api/image';
      if (!image && req.headers['x-shirone-studio'] !== 'local') reject(403, '缺少工作台请求标记。');
      const session = auth.lookup(req);
      const id = image ? query.get('workspace') : req.headers['x-shirone-workspace'];
      const space = session?.spaces.get(id);
      if (route === 'GET /api/session') return json({
        mode: 'github', user: session?.user ?? null, scope, installUrl, workspace: describe(id, space),
      });
      if (route === 'POST /api/logout') {
        auth.logout(req, res);
        return json({ ok: true });
      }
      if (!session) reject(401, '登录已过期，请重新登录。');
      if (session.active >= 12 || active >= 48) reject(429, '请求过多，请稍后重试。');
      running = session;
      active++;
      session.active++;
      const page = Number(query.get('page') ?? 1);
      if (route === 'GET /api/repos') return json(await session.api.repos(page, query.get('q') || ''));
      if (route === 'GET /api/branches') return json(await session.api.branches(query.get('repo'), page));
      if (route === 'POST /api/connect') {
        const { fullName, branch } = await payload(req);
        const workspace = await session.api.connect(fullName, branch);
        // Each tab keeps its own immutable target. Never apply a save to a fallback repository.
        const key = randomUUID();
        if (session.spaces.size >= 4) session.spaces.delete(session.spaces.keys().next().value);
        session.spaces.set(key, workspace);
        return json(describe(key, workspace));
      }
      if (!space) reject(410, '工作区已过期，请重新选择仓库和分支。');
      if (req.method === 'POST' && !space.writable) reject(403, '当前仓库仅允许读取。');
      switch (route) {
        case 'GET /api/library': return json(await space.library());
        case 'POST /api/save': return json(await space.save(await payload(req)));
        case 'POST /api/archive': return json(await space.archive(await payload(req)));
        case 'GET /api/data': return json(await space.data(query.get('kind')));
        case 'POST /api/data': return json(await space.updateData(await payload(req)));
        case 'GET /api/page-switches': return json(await space.pageSwitches());
        case 'POST /api/page-switches': return json(await space.updatePageSwitch(await payload(req)));
        case 'GET /api/settings': return json(await space.settings());
        case 'POST /api/settings': return json(await space.updateSettings(await payload(req)));
        case 'GET /api/media': return json(await space.media());
        case 'POST /api/media': return json(await space.upload(query.get('name'), await payload(req, true)));
        case 'GET /api/image': {
          const { data, type } = await space.image(query.get('path'));
          return send(type, data);
        }
        default: reject(404, '地址不存在。');
      }
    } catch (error) {
      if (running && error.status === 401) auth.logout(req, res);
      const known = Number.isInteger(error.status) && error.status >= 400 && error.status < 600;
      json({ error: known ? error.message : '操作失败，请稍后重试。' }, known ? error.status : 500);
    } finally {
      if (running) { running.active--; active--; }
    }
  }
  function attach(server) {
    const timer = setInterval(auth.prune, 60000).unref();
    server.once('close', () => clearInterval(timer));
    return server;
  }
  return { handle, attach, origin };
}

export function cloud(env = process.env, options) {
  const routes = cloudRoutes(env, options);
  return routes.attach(createServer({ requestTimeout: 60000, headersTimeout: 15000 }, routes.handle));
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const port = Number(process.env.PORT || 3000);
  const server = cloud();
  server.listen(port, process.env.LISTEN_HOST || '127.0.0.1', () => {
    console.log(`Shirone Studio · GitHub  ${new URL(process.env.PUBLIC_URL).origin}`);
  });
}
