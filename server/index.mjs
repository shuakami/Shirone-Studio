import {createServer} from 'node:http';
import {readFile, realpath, lstat} from 'node:fs/promises';
import {fileURLToPath, pathToFileURL} from 'node:url';
import {resolve, basename} from 'node:path';
import {createContent} from './content.mjs';
import {createResources,libraryConfig} from './resources.mjs';
import {createGit} from './git.mjs';
import {payload,reject,requestURL,response} from './http.mjs';

const base = fileURLToPath(new URL('../',import.meta.url));

async function info(root) {
  let branch = '';
  const safeRead = async (dir,name) => {
    if (!(await lstat(resolve(root,dir))).isDirectory() || !(await lstat(resolve(root,dir,name))).isFile()) return '';
    return readFile(resolve(root,dir,name),'utf8');
  };
  try { branch = (await safeRead('.git','HEAD')).trim().match(/^ref: refs\/heads\/(.+)$/)?.[1] || ''; } catch {}
  const [site,series] = await Promise.all(['site.yaml','series.yaml'].map(name=>safeRead('config',name).catch(()=>undefined)));
  return {repo:basename(root), branch, ...libraryConfig(site,series)};
}

export async function studio(folder, trash = resolve(base,'trash'), hybrid = null, lan = null) {
  const root = await realpath(folder);
  if (JSON.parse(await readFile(resolve(root,'shirone.content.json'),'utf8')).theme !== 'shirone') {
    throw new Error('请选择包含 shirone.content.json 的 Shirone 内容仓库。');
  }
  const content = createContent(root,trash);
  const resources = createResources(root);
  const git = createGit(root);
  let writing = false;
  async function change(operation) {
    if (writing) reject(409,'另一个操作正在写入内容库，请稍后重试。');
    writing = true;
    try { return await operation(); } finally { writing=false; }
  }
  const server = createServer({requestTimeout:60000, headersTimeout:15000}, async (req,res) => {
    const {send,json,asset} = response(res);
    try {
      const {port} = server.address();
      const loopback = ip => ip === '127.0.0.1' || ip === '::ffff:127.0.0.1';
      const desktop = loopback(req.socket.localAddress) && loopback(req.socket.remoteAddress);
      const forwarded = Object.keys(req.headers).some(key => /^(forwarded$|via$|x-forwarded(?:-|$)|x-real-ip$|cf-connecting-ip$|true-client-ip$|x-original-)/.test(key));
      if (forwarded || (!desktop && !lan)) {
        reject(403,'请直接打开本机管理地址，不支持代理转发。');
      }
      const origin = desktop ? new URL(`http://127.0.0.1:${port}`).origin : lan.origin(req.socket,port);
      if (req.headers.host !== new URL(origin).host) reject(403,'请使用工作台显示的访问地址。');
      const url = requestURL(req,origin);
      const {searchParams} = url;
      let {pathname} = url;
      if (lan && (desktop || lan.admin) && req.method==='GET' && pathname==='/lan') return await asset('/');
      if (req.method==='GET' && await asset(pathname)) return;
      if (desktop && hybrid && !(lan && pathname==='/api/lan')) {
        if (pathname.startsWith('/api/github/') || pathname==='/auth/github' || pathname==='/auth/callback') {
          if (!hybrid.github) reject(503,'尚未配置 GitHub 登录，请先填写配置并重新启动。');
          if (hybrid.github.origin !== origin) reject(403,'GitHub 回调地址与本机端口不一致。');
          url.pathname = pathname.replace(/^\/api\/github\//, '/api/');
          return hybrid.github.handle(req,res,url);
        }
        if (pathname.startsWith('/api/local/')) pathname = '/api' + pathname.slice('/api/local'.length);
        else if (req.method!=='GET' || pathname!=='/api/session') reject(404,'请指定本地或 GitHub 内容来源。');
      }
      if ((req.headers.origin !== undefined && req.headers.origin !== origin) ||
        (req.method==='POST' && req.headers.origin !== origin) ||
        !['none','same-origin',undefined].includes(req.headers['sec-fetch-site'])) reject(403,'请直接打开工作台地址。');
      const image = pathname==='/api/image' && req.method==='GET';
      if (!image && req.headers['x-shirone-studio']!=='local') reject(403,'请在管理界面中操作。');
      if (!desktop) {
        if (pathname==='/api/pair' && req.method==='POST') {
          lan.pair(req,res,(await payload(req)).code);
          return json({ok:true});
        }
        const authorized = lan.authorized(req);
        if (pathname==='/api/session' && req.method==='GET') {
          return json(authorized ? {mode:'local',lan:lan.admin?'admin':'phone'} : {mode:'pair'});
        }
        if (!authorized) reject(401,'请在新标签页重新配对手机，再回来继续编辑。');
        // LAN admins use the bound local repository, never a desktop OAuth session.
        if (/^\/(?:auth|api\/github)(?:\/|$)/.test(pathname) ||
          (!lan.admin && /^\/api\/(?:git|lan)(?:\/|$)/.test(pathname))) reject(403,'此操作仅限电脑使用。');
      }
      if (lan && (desktop || lan.admin) && req.method==='GET' && pathname==='/api/lan') return json(lan.issue(port));
      if (image) {
        const {buffer,type} = await resources.image(searchParams.get('path') || '');
        return send(type,buffer);
      }
      switch (`${req.method} ${pathname}`) {
        case 'GET /api/session': {
          const session = hybrid && url.pathname==='/api/session'
            ? {mode:'hybrid',github:!!hybrid.github} : {mode:'local'};
          if (lan) session.lan = 'host';
          return json(session);
        }
        case 'GET /api/library': return json({...await info(root),entries:await content.list()});
        case 'POST /api/save': return json(await change(async()=>content.save(await payload(req))));
        case 'POST /api/archive': return json(await change(async()=>content.archive(await payload(req))));
        case 'GET /api/data': return json(await resources.data(searchParams.get('kind')));
        case 'POST /api/data': return json(await change(async()=>resources.updateData(await payload(req))));
        case 'GET /api/page-switches': return json(await resources.pageSwitches());
        case 'POST /api/page-switches': return json(await change(async()=>resources.updatePageSwitch(await payload(req))));
        case 'GET /api/settings': return json(await resources.settings());
        case 'POST /api/settings': return json(await change(async()=>resources.updateSettings(await payload(req))));
        case 'GET /api/media': return json(await resources.media());
        case 'POST /api/media': return json(await change(async()=>resources.upload(searchParams.get('name') || '',await payload(req,true))));
        case 'GET /api/git': return json(await git.state());
        case 'GET /api/git/diff': return json(await git.diff(searchParams.get('path')));
        case 'POST /api/git/fetch':
        case 'POST /api/git/pull':
        case 'POST /api/git/commit':
        case 'POST /api/git/push':
          return json(await change(async()=>git.action(pathname.slice('/api/git/'.length),await payload(req))));
        default: reject(404,'地址不存在。');
      }
    } catch (error) {
      if (!error.status) console.error(error);
      json({error:error.status ? error.message : '操作失败，请检查本地服务和目录权限。'},error.status || 500);
    }
  });
  return hybrid?.github ? hybrid.github.attach(server) : server;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  // Backward-compatible local entry point for existing launchers.
  import('./start.mjs').then(({ main }) => main({ ...process.env, STUDIO_MODE: 'local' }));
}
