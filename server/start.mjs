import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { access } from 'node:fs/promises';
import { request } from 'node:http';
import { resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { cloud, cloudRoutes } from './cloud.mjs';
import { studio } from './index.mjs';
import { createLan } from './lan.mjs';

const base = fileURLToPath(new URL('../', import.meta.url));
const loopback = '127.0.0.1';

function deployment(env) {
  const mode = env.STUDIO_MODE || 'local';
  if (!['local', 'github', 'hybrid'].includes(mode)) throw new Error('STUDIO_MODE 只支持 local、github 或 hybrid。');
  const remote = mode === 'github';
  const port = Number(env.PORT || (remote ? 3000 : 4319));
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('PORT 必须是 1 到 65535 的整数。');
  const lan = !remote && env.STUDIO_LAN === '1';
  const host = remote ? env.LISTEN_HOST || loopback : lan ? '0.0.0.0' : loopback;
  const folder = env.SHIRONE_CONTENT_DIR || resolve(base, '../shirone-content');
  const github = remote || (mode === 'hybrid' && !!(env.GITHUB_CLIENT_ID?.trim() || env.GITHUB_CLIENT_SECRET?.trim()));
  const localURL = new URL(`http://${loopback}:${port}`);
  if (mode === 'hybrid' && github && (!URL.canParse(env.PUBLIC_URL) || new URL(env.PUBLIC_URL).href !== localURL.href)) {
    throw new Error(`混合模式的 PUBLIC_URL 必须是 ${localURL.origin}，并使用对应的 GitHub 回调地址。`);
  }
  return { mode, port, host, folder, github, localURL, lan };
}

// Bind only after validating the selected mode. GitHub mode never opens a local content directory.
export async function createStudio(env = process.env, options = {}) {
  const { mode, folder, github, lan } = deployment(env);
  if (mode === 'github') return cloud(env, options);
  const hybrid = mode === 'hybrid' ? { github: github ? cloudRoutes(env, options, true) : null } : null;
  const network = lan ? createLan(env.STUDIO_LAN_DIRECT?.trim(), env.STUDIO_LAN_ADMIN === '1') : null;
  return studio(folder, options.trash, hybrid, network);
}

// On a second desktop launch probe loopback only, without cookies, credentials or following redirects.
export function sameStudio(env) {
  const { port, mode, github, localURL, lan } = deployment(env);
  const host = mode === 'github' ? new URL(env.PUBLIC_URL).host : localURL.host;
  return new Promise(done => {
    const req = request({ hostname: loopback, port, path: '/api/session', agent: false,
      signal: AbortSignal.timeout(2000), headers: { host, 'x-shirone-studio': 'local' } }, res => {
      if (res.statusCode !== 200 || !res.headers['content-type']?.startsWith('application/json')) {
        res.destroy();
        return done(false);
      }
      let data = '';
      res.setEncoding('utf8');
      res.on('data', chunk => {
        data += chunk;
        if (data.length > 8192) { res.destroy(); done(false); }
      });
      res.on('error', () => done(false));
      res.on('end', () => {
        try {
          const session = JSON.parse(data);
          done(session.mode === mode && (mode !== 'hybrid' || session.github === github) &&
            (session.lan === 'host') === lan);
        } catch { done(false); }
      });
    });
    req.on('error', () => done(false));
    req.end();
  });
}

function openBrowser(url) {
  const command = process.platform === 'win32' ? 'explorer.exe' : process.platform === 'darwin' ? 'open' : 'xdg-open';
  const child = spawn(command, [url], { stdio: 'ignore', windowsHide: true });
  child.on('error', () => console.log('请手动打开上面的地址。'));
  child.unref();
}

export async function main(env = process.env) {
  try {
    const { mode, port, host, folder, localURL, lan } = deployment(env);
    const shouldOpen = process.argv.includes('--open');
    await access(resolve(base, 'dist/index.html')).catch(() => { throw new Error('请先执行 npm run build。'); });
    const app = await createStudio(env);
    const url = mode === 'github' ? new URL(env.PUBLIC_URL).href : localURL.href;
    try {
      app.listen(port, host);
      await once(app, 'listening');
    } catch (error) {
      app.close();
      if (error.code !== 'EADDRINUSE') throw error;
      if (!shouldOpen || !await sameStudio(env)) {
        throw new Error(`端口 ${port} 已被占用，请停止旧进程或修改 PORT 后重试。`);
      }
      console.log(`Shirone Studio 已在运行：${url}`);
      openBrowser(url);
      return;
    }
    console.log(`Shirone Studio · ${mode}  ${url}`);
    if (lan) console.log(env.STUDIO_LAN_DIRECT?.trim()
      ? `局域网免配对访问：http://${env.STUDIO_LAN_DIRECT.trim()}:${port}/`
      : `手机访问：在电脑上打开 ${localURL.origin}/lan 获取配对码。`);
    if (mode !== 'github') console.log(`内容目录：${folder}`);
    console.log('按 Ctrl+C 关闭。');
    if (shouldOpen) openBrowser(url);
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await main();
