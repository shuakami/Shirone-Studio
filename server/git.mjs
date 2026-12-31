import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { lstat, readFile, realpath } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { promisify } from 'node:util';

const run = promisify(execFile);
async function statIfExists(path) {
  try { return await lstat(path); }
  catch (error) { if (error.code !== 'ENOENT') throw error; }
}
function fail(message, status = 409) {
  throw Object.assign(new Error(message), { status });
}

// Git diagnostics can contain a credential embedded in a URL. Never send them to the UI or logs.
function explain(error) {
  const diagnostic = error.stderr || '';
  if (error.code === 'ENOENT') return '没有找到 Git，请安装 Git 并重启后台。';
  if (error.killed) return 'Git 操作超时，请检查网络后重新检查远程状态。';
  if (/unable to auto-detect|identity unknown|user\.email/i.test(diagnostic)) return '请先在内容库中配置 Git 的 user.name 和 user.email。';
  if (/authentication|authorization|credential|could not read|permission denied|publickey|username|403|repository not found/i.test(diagnostic)) return '无法访问远程库。请在内容库终端检查 Git 登录状态和仓库权限。';
  if (/rejected|non-fast-forward|fetch first/i.test(diagnostic)) return '远程未接受推送，请先检查远程更新和分支权限。';
  if (/not possible to fast-forward|divergent/i.test(diagnostic)) return '本地与远端已分叉，无法快进。请在 Git 中合并后再刷新。';
  if (/connect|resolve host|ssl|connection|timed out/i.test(diagnostic)) return '无法连接远程 Git，请检查网络和代理设置。';
  if (/index\.lock/i.test(diagnostic)) return 'Git 正在执行另一个操作，请稍后重试。';
  if (/ownership|safe.directory/i.test(diagnostic)) return 'Git 未信任此目录的所有者，请在终端检查内容库权限。';
  return 'Git 操作失败，请在内容库终端检查 Git 状态后刷新。';
}

async function git(root,args,allowExitOne=false) {
  const env={...process.env, GIT_TERMINAL_PROMPT:'0', GCM_INTERACTIVE:'never', GIT_OPTIONAL_LOCKS:'0',
    GIT_ALLOW_PROTOCOL:process.env.GIT_ALLOW_PROTOCOL?.split(':').filter(p=>['https','ssh','file'].includes(p)).join(':') ?? 'https:ssh:file', LC_ALL:'C'};
  for (const key of ['GIT_DIR','GIT_WORK_TREE','GIT_INDEX_FILE','GIT_COMMON_DIR','GIT_NAMESPACE']) delete env[key];
  try {
    const {stdout}=await run('git',['--literal-pathspecs','-c','credential.interactive=false',
      '-c','core.quotePath=false','-c','color.ui=false',...args],{
      cwd:root, env, windowsHide:true, encoding:'utf8', timeout:45000, maxBuffer:12*1024*1024
    });
    return stdout;
  } catch (error) {
    if (allowExitOne && error.code===1) return error.stdout;
    fail(explain(error));
  }
}

function displayRemote(raw) {
  if (/^[a-z]+:\/\//i.test(raw)) {
    try {
      const url=new URL(raw);
      if (url.protocol==='file:') return '本地 Git 仓库';
      return `${url.protocol}//${url.host}${url.pathname}`;
    } catch { return '未识别的仓库地址'; }
  }
  return /^[^/\\:]+@[^/\\:]+:/.test(raw) ? raw.slice(raw.indexOf('@')+1).split(/[?#]/)[0] : '本地 Git 仓库';
}

const contentPath = /^(?:content\/(?:posts|spec|series|moments)\/.+\.(?:mdx?|webp|png|gif|avif|jpe?g)|config\/[\w-]+\.(?:yaml|html)|public\/.+\.(?:webp|png|gif|avif|jpe?g|ico|json)|assets\/images\/.+\.(?:webp|png|gif|avif|jpe?g)|data\/[\w-]+\.ts)$/i;
async function inspect(root,item) {
  const parts = item.path.split('/');
  if (!contentPath.test(item.path) || parts.some(p=>!p || p.startsWith('.') || /[\\:\x00-\x1f]|[. ]$/.test(p))) return;
  let target=root;
  for (const part of parts) {
    target=join(target,part);
    const stat=await statIfExists(target);
    if (!stat) return item.status==='D' ? {id:'deleted'} : undefined;
    if (stat.isSymbolicLink()) return;
    if (target===join(root,item.path)) {
      if (!stat.isFile() || stat.size>25*1024*1024) return;
      const bytes=await readFile(target);
      return {id:createHash('sha256').update(bytes).digest('hex'),bytes};
    }
    if (!stat.isDirectory()) return;
  }
}

function parseChanges(text) {
  const changes=[];
  for (const record of text.split('\0').filter(Boolean)) {
    if (record.startsWith('? ')) {
      changes.push({path:record.slice(2),status:'?',staged:false});
      continue;
    }
    const match=/^1 (.)(.) (?:\S+ ){6}([\s\S]+)$/.exec(record);
    if (!match || !/^[.AMD]{2}$/.test(match[1]+match[2])) fail('仓库有冲突或特殊文件状态，请先在 Git 中处理。');
    const [,index,worktree,path]=match;
    changes.push({path,status:worktree==='.'?index:worktree,staged:index!=='.'});
  }
  return changes;
}

export function createGit(root) {
  const cmd=(...args)=>git(root,args);
  async function state() {
    const dotGit=join(root,'.git');
    const empty={remote:'',url:'',branch:'',head:'',ahead:0,behind:0,outgoing:[],changes:[],version:''};
    if (!(await statIfExists(dotGit))?.isDirectory()) return {...empty,blocked:'请选择已克隆到本机的 Git 内容库。'};
    const [worktree,refs,remotes,raw] = await Promise.all([
      cmd('rev-parse','--show-toplevel'),cmd('status','--porcelain=v2','--branch','--untracked-files=no'),
      cmd('remote'),cmd('status','--porcelain=v2','--no-renames','-z','--untracked-files=all')
    ]);
    if (await realpath(resolve(worktree.trim()))!==root) fail('内容库必须是 Git 工作区根目录。');
    const branch=refs.match(/^# branch.head (.+)$/m)?.[1] || '';
    const head=refs.match(/^# branch.oid ([a-f0-9]+)$/m)?.[1] || '';
    const upstream=refs.match(/^# branch.upstream (.+)$/m)?.[1];
    if (!head || !branch || branch.startsWith('(') || branch.startsWith('-')) return {...empty,blocked:'请切换到已有提交的本地分支。'};
    const remote=remotes.split(/\r?\n/).includes('origin')?'origin':'';
    let blocked='', url='', remoteId='', ahead=0, behind=0, outgoing=[], remoteKey='';
    if (remote) {
      const [fetchUrl,pushUrl,mirror,remoteRefs]=await Promise.all([
        cmd('remote','get-url','--all','origin'),cmd('remote','get-url','--push','--all','origin'),
        git(root,['config','--bool','--get','remote.origin.mirror'],true),
        cmd('for-each-ref','--format=%(refname) %(objectname)',`refs/remotes/origin/${branch}`)
      ]);
      remoteKey=fetchUrl+pushUrl+mirror;
      url=displayRemote(fetchUrl.trim().split('\n')[0]);
      remoteId=remoteRefs.split('\n').find(line=>line.startsWith(`refs/remotes/origin/${branch} `))?.split(' ')[1]||'';
      if (fetchUrl!==pushUrl || fetchUrl.trim().includes('\n') || mirror.trim()==='true' || upstream && upstream!==`origin/${branch}`) {
        blocked='仅支持同一读写地址、非镜像的 origin 同名分支。请先在 Git 中检查远程配置。';
      } else if (remoteId) {
        const range=`${remoteId}...${head}`;
        const counts=(await cmd('rev-list','--left-right','--count',range)).trim().split(/\s+/);
        [behind,ahead]=counts.map(Number);
        if (ahead) outgoing=(await cmd('log','--format=%h %s','--max-count=100',`${remoteId}..${head}`))
          .trimEnd().split('\n').map(line=>({hash:line.split(' ')[0],subject:line.slice(line.indexOf(' ')+1)}));
      }
    }
    const changes=parseChanges(raw);
    const stamp=createHash('sha256').update(JSON.stringify([head,branch,remoteKey,remoteId,raw]));
    for (const item of changes) {
      const snapshot=await inspect(root,item);
      item.allowed=Boolean(snapshot);
      stamp.update(snapshot?.id||'-');
    }
    if (changes.some(c=>c.staged)) blocked='存在已暂存的更改，请在 Git 中处理后刷新，以免夹带其他文件。';
    for (const file of ['MERGE_HEAD','CHERRY_PICK_HEAD','REVERT_HEAD','rebase-merge','rebase-apply','index.lock']) {
      if (await statIfExists(join(dotGit,file))) blocked='Git 正在执行其他操作，请先完成后再刷新。';
    }
    return {branch,remote,url,head,ahead,behind,changes,outgoing,blocked,version:stamp.digest('hex')};
  }

  async function diff(path) {
    const item=(await state()).changes.find(c=>c.path===path);
    if (!item?.allowed) fail('文件未修改或不属于可查看的内容。',400);
    const file=await inspect(root,item);
    if (!file) fail('文件已变化，请刷新状态。');
    if (/\.(?:webp|png|gif|avif|jpe?g)$/i.test(path) || file.bytes?.includes(0)) return {diff:'图片或二进制文件不展示文本差异。'};
    const limit=100000;
    if (file.bytes?.length>limit*5) return {diff:'文件较大，请在本地编辑器中查看。'};
    const text=item.status==='?' ? file.bytes.toString('utf8').split('\n').map(s=>'+'+s).join('\n')
      : await cmd('diff','--no-ext-diff','--no-textconv','--no-color','HEAD','--',path);
    return {diff:text.length>limit?text.slice(0,limit)+'\n… 仅显示部分内容':text||'没有可显示的文本差异。'};
  }

  async function action(name,{version,paths,message}) {
    const current=await state();
    const {branch,head,changes,blocked,remote,ahead,behind}=current;
    if (blocked) fail(blocked);
    if (!version || version!==current.version) fail('内容或分支已改变，请刷新状态并重新选择文件。');
    if (name==='commit') {
      if (!Array.isArray(paths) || !paths.length || paths.length>250 || paths.some(p=>typeof p!=='string') ||
          paths.join('').length>21000 || new Set(paths).size!==paths.length) fail('请选择 1–250 个不同的文件，数量较多请分批提交。',400);
      if (typeof message!=='string' || !message.trim() || message.length>1500 || message.includes('\0')) fail('请填写提交说明，最长 1500 字。',400);
      const chosen=paths.map(path=>changes.find(c=>c.path===path && c.allowed));
      if (chosen.some(c=>!c)) fail('只允许提交已列出的文章、媒体和站点配置。',400);
      const added=chosen.filter(c=>c.status==='?').map(c=>c.path);
      // Mark new files as tracked without staging their contents. --only excludes unrelated index entries.
      if (added.length) await cmd('add','--intent-to-add','--',...added);
      await cmd('commit','--only','-m',message.trim(),'--',...paths);
      return state();
    }
    if (!remote) fail('当前仓库未配置 origin。');
    const target=`refs/heads/${branch}`;
    const tracking=`refs/remotes/origin/${branch}`;
    if (name==='fetch' || name==='pull') {
      if (name==='pull' && changes.length) fail('本地有未提交的更改，请处理后再拉取。');
      await cmd('fetch','--no-tags','--no-recurse-submodules','origin',`${target}:${tracking}`);
      if (name==='pull') {
        const latest=await state();
        if (latest.changes.length || latest.head!==head || latest.branch!==branch || latest.blocked) fail('拉取期间本地仓库状态已改变，请刷新。');
        if (latest.ahead && latest.behind) fail('本地与远程都已有提交，请在 Git 中合并。');
        if (latest.behind) await cmd('merge','--ff-only','--no-autostash','--no-overwrite-ignore',tracking);
      }
    } else if (name==='push') {
      if (!ahead || behind || current.outgoing.length!==ahead) fail('当前没有可直接推送的提交，请检查远程状态。');
      // Pin the source to the exact commit the user reviewed; never force a non-fast-forward update.
      await cmd('push','--no-follow-tags','--recurse-submodules=no','origin',`${head}:${target}`);
    } else fail('未知操作。',400);
    return state();
  }
  return {state,diff,action};
}
