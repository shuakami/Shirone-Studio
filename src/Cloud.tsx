import { createContext, useContext, useEffect, useState, type ReactNode } from 'react'
import { ArrowLeft, ArrowRight, BookMarked, Check, CircleAlert, Cloud, ExternalLink, GitBranch, HardDrive, LockKeyhole, LogIn, LogOut, Moon, RefreshCw, Search, Smartphone, Sun } from 'lucide-react'
import { api, post, setSource, setWorkspaceId, writing, type GitHubSession, type LanRole, type LaunchSession, type Session, type Source, type Workspace } from './api'
import { HostPair, PhonePair } from './Lan'
import './cloud.css'

type Repo = {fullName:string; defaultBranch:string; private:boolean; writable:boolean}
type Account = {workspace:Workspace; login:string; choose:()=>void; logout:()=>void; leaving:boolean; expired:number}
const LanContext = createContext<LanRole|undefined>(undefined)
export const useLan = () => useContext(LanContext)
export function LanLink() {
  const lan = useLan()
  return (lan==='host' || lan==='admin') && <a className="icon-button lan-link" title="手机访问" aria-label="手机访问"
    href="/lan" target="_blank" rel="noopener noreferrer"><Smartphone size={18}/></a>
}
const SourceContext = createContext<(()=>void)|null>(null)
export const useSourceSwitch = () => useContext(SourceContext)
const CloudContext = createContext<Account|null>(null)
export const useCloud = () => useContext(CloudContext)
const message = (error:unknown) => error instanceof Error ? error.message : '请求失败，请重试。'
const authErrors = new Map([
  ['expired','登录已过期，请重新登录。'], ['denied','已取消 GitHub 授权，可以重新登录。'],
  ['failed','GitHub 登录失败，请稍后重试。'], ['forbidden','当前 GitHub 账号没有访问权限，请联系站点管理员。'],
  ['scope','GitHub 授权范围不足，请重新授权。'],
])

function Failure({text,retry}:{text:string;retry?:()=>void}) {
  return <div className="error" role="alert"><CircleAlert size={17}/><span>{text}</span>
    {retry && <button className="btn" onClick={retry}>重试</button>}
  </div>
}

function Brand() {
  return <div className="brand"><img src="/mark.svg" alt=""/><span>Shirone <b>Studio</b></span></div>
}

function BackToModes({disabled=false}:{disabled?:boolean}) {
  const back = useSourceSwitch()
  return back && <button className="cloud-link" disabled={disabled} onClick={back}><ArrowLeft size={15}/>返回模式选择</button>
}

function SourcePicker({github,select}:{github:boolean;select:(source:Source)=>void}) {
  const [setup,setSetup] = useState(false)
  const [dark,setDark] = useState(document.documentElement.dataset.theme==='dark')
  function toggleTheme() {
    const next = dark ? 'light' : 'dark'
    document.documentElement.dataset.theme = next
    localStorage.setItem('studio-theme',next)
    setDark(!dark)
  }
  return <main className="source-picker">
    <div className="source-body">
      <header><Brand/><div className="spacer"/><LanLink/><button className="icon-button" aria-label={dark?'切换到浅色':'切换到深色'} onClick={toggleTheme}>{dark?<Sun size={18}/>:<Moon size={18}/>}</button></header>
      <section className="source-landscape">
        <h1>选择工作模式</h1>
        <p>从哪里开始写作？</p>
      </section>
      <div className="source-options">
        <button className="source-option" aria-label="本地内容库" onClick={()=>select('local')}>
          <span className="source-icon"><HardDrive size={23}/></span>
          <strong>本地内容库</strong>
          <span>编辑这台电脑上的文件，保存到本地。需要发布时，再通过 Git 提交和推送。</span>
          <span className="source-enter">打开本地工作台<ArrowRight size={16}/></span>
        </button>
        <button className="source-option" aria-label="GitHub 仓库" aria-expanded={github?undefined:setup}
          aria-controls={github?undefined:'source-setup'} onClick={()=>github?select('github'):setSetup(!setup)}>
          <span className="source-icon"><GitBranch size={23}/></span>
          <strong>GitHub 仓库</strong>
          <span>登录 GitHub 并选择仓库与分支。保存、上传和删除会直接提交到该分支。</span>
          <span className="source-enter">{github?'连接 GitHub':setup?'收起配置说明':'未配置 · 查看开启方式'}<ArrowRight size={16}/></span>
        </button>
      </div>
      {!github && <section className="source-setup" id="source-setup" hidden={!setup}>
        <h2>启用 GitHub 仓库</h2>
        <ol>
          <li>打开工作台目录下的 <code>.env</code>，保留 <code>STUDIO_MODE=hybrid</code>。若文件不存在，先复制 <code>.env.example</code>。</li>
          <li>将 <code>PUBLIC_URL</code> 设为 <code>{location.origin}</code>，在 GitHub App 中填写回调地址 <code>{location.origin}/auth/callback</code>。</li>
          <li>填写 <code>GITHUB_CLIENT_ID</code>、<code>GITHUB_CLIENT_SECRET</code> 和 <code>GITHUB_APP_SLUG</code>，重启工作台并刷新此页。</li>
        </ol>
      </section>}
      <p className="source-foot">此选择仅对当前标签页生效，进入后可在侧栏切换模式。</p>
    </div>
  </main>
}

function SignIn({scope,error}:{scope:GitHubSession['scope'];error:string}) {
  return <main className="cloud-login">
    <section className="cloud-card">
      <div className="cloud-cover"><Brand/></div>
      <div className="cloud-login-body">
        <BackToModes/>
        <h1 className="page-title">登录写作工作台</h1>
        <p>使用 GitHub 账号连接 Shirone 内容仓库，管理文章、图片和站点设置。</p>
        {error && <Failure text={error}/>}
        <a className="btn primary" href="/auth/github"><LogIn size={18}/>{error?'重新使用 GitHub 登录':'使用 GitHub 登录'}</a>
        <small><LockKeyhole size={14}/>{scope==='app'?'仅列出已授权给 GitHub App 的仓库。':scope==='public_repo'?'需要 GitHub 公开仓库的访问权限。':'需要 GitHub 公开和私有仓库的访问权限。'}</small>
      </div>
    </section>
  </main>
}

function WorkspacePicker({session,connect,cancel,logout,leaving}:{
  session:GitHubSession; connect:(workspace:Workspace)=>void; cancel?:()=>void; logout:()=>void; leaving:boolean
}) {
  const [input,setInput] = useState('')
  const [query,setQuery] = useState('')
  const [repos,setRepos] = useState<Repo[]>([])
  const [page,setPage] = useState(1)
  const [more,setMore] = useState(false)
  const [repo,setRepo] = useState<Repo>()
  const [branches,setBranches] = useState<string[]>([])
  const [branchPage,setBranchPage] = useState(1)
  const [moreBranches,setMoreBranches] = useState(false)
  const [branch,setBranch] = useState('')
  const [reading,setReading] = useState(true)
  const [loading,setLoading] = useState(false)
  const [opening,setOpening] = useState(false)
  const [repoError,setRepoError] = useState('')
  const [branchError,setBranchError] = useState('')
  const [error,setError] = useState('')
  const [refresh,setRefresh] = useState(0)
  const [retry,setRetry] = useState(0)
  const locked = opening || leaving
  const installUrl = session.installUrl && /^https:\/\/github\.com\//i.test(session.installUrl) ? session.installUrl : ''

  function search(text:string) {
    setQuery(text.trim()); setPage(1); setRefresh(n=>n+1)
    setRepos([]); setRepo(undefined); setRepoError(''); setError(''); setMore(false)
  }
  function choose(item:Repo) {
    if (item===repo) return
    setRepo(item); setBranchPage(1); setBranches([]); setBranch(''); setError(''); setBranchError(''); setMoreBranches(false)
  }
  useEffect(()=>{
    const controller = new AbortController()
    const {signal} = controller
    setReading(true); setRepoError('')
    api<{repos:Repo[];hasMore:boolean}>(`/api/repos?page=${page}&q=${encodeURIComponent(query)}`,{signal})
      .then(data=>{
        if (signal.aborted) return
        setRepos(old=>page===1?data.repos:old.concat(data.repos.filter(item=>!old.some(r=>r.fullName===item.fullName))))
        setMore(data.hasMore)
      }).catch(error=>{if (!signal.aborted) setRepoError(message(error))})
      .finally(()=>{if (!signal.aborted) setReading(false)})
    return ()=>controller.abort()
  },[query,page,refresh])
  useEffect(()=>{
    if (!repo) return
    const controller = new AbortController()
    const {signal} = controller
    setLoading(true); setBranchError('')
    api<{branches:string[];hasMore:boolean}>(`/api/branches?repo=${encodeURIComponent(repo.fullName)}&page=${branchPage}`,{signal})
      .then(data=>{
        if (signal.aborted) return
        setBranches(old=>[...new Set(branchPage===1?data.branches:old.concat(data.branches))])
        setMoreBranches(data.hasMore)
        if (branchPage===1) setBranch(data.branches.includes(repo.defaultBranch)?repo.defaultBranch:'')
      }).catch(error=>{if (!signal.aborted) setBranchError(message(error))})
      .finally(()=>{if (!signal.aborted) setLoading(false)})
    return ()=>controller.abort()
  },[repo,branchPage,retry])
  async function open() {
    if (!repo || !branch || locked || loading) return
    setOpening(true); setError('')
    try { connect(await post<Workspace>('/api/connect',{fullName:repo.fullName,branch})) }
    catch (error) {setError(message(error))}
    finally {setOpening(false)}
  }
  return <main className="cloud-pick">
    <header><Brand/><div className="spacer"/><span className="cloud-user">@{session.user?.login}</span>
      <button className="btn" disabled={locked} onClick={logout}><LogOut size={15}/>退出登录</button></header>
    <div className="cloud-backs"><BackToModes disabled={locked}/>
      {cancel && <button disabled={locked} className="cloud-link" onClick={cancel}><ArrowLeft size={15}/>返回当前仓库</button>}
    </div>
    <div className="cloud-intro"><h1 className="page-title">选择内容仓库</h1><p>请选择包含 shirone.content.json 的仓库，再打开要编辑的分支。</p></div>
    <div className="cloud-columns">
      <section className="cloud-card cloud-repos">
        <form onSubmit={event=>{event.preventDefault(); if(!locked) search(input)}}>
          <label><Search size={16}/><input type="search" maxLength={200} aria-label="搜索仓库" disabled={locked} placeholder="搜索仓库名称" value={input}
            onChange={e=>{setInput(e.target.value); if(!e.target.value && query) search('')}}/></label>
          <button className="btn" disabled={locked}>搜索</button>
          <button type="button" className="icon-button" disabled={locked||reading} title="刷新仓库" aria-label="刷新仓库" onClick={()=>{setInput(''); search('')}}><RefreshCw size={16} className={reading?'spin':''}/></button>
        </form>
        <div className="cloud-results">
          {repos.map(item=><button key={item.fullName} disabled={locked} aria-pressed={repo===item} className="cloud-repo" onClick={()=>choose(item)}>
            <BookMarked size={19}/><span><strong>{item.fullName}</strong><small>{item.private?'私有':'公开'} · {item.writable?'可写':'只读'}</small></span>
            {repo===item && <Check size={18}/>}
          </button>)}
          {!reading && !repoError && !repos.length && <p className="cloud-empty">{query?'没有匹配的仓库，试试其他名称。':'没有可访问的仓库，请检查 GitHub 授权后刷新。'}</p>}
          {repoError && <Failure text={repoError} retry={()=>setRefresh(n=>n+1)}/>}
          {reading ? <p className="cloud-empty" role="status">正在读取仓库…</p> : more && !repoError && <button disabled={locked} className="cloud-link" onClick={()=>setPage(n=>n+1)}>加载更多仓库</button>}
        </div>
        {installUrl && <a href={installUrl} className="cloud-link" target="_blank" rel="noopener noreferrer">在 GitHub 选择授权仓库<ExternalLink size={14}/></a>}
      </section>
      <section className="cloud-card cloud-branch">
        <h2><GitBranch size={18}/>选择分支</h2>
        {!repo ? <p>选中仓库后，将在这里显示可用的分支。</p> : <>
          <strong>{repo.fullName}</strong>
          <select disabled={locked||loading} aria-label="选择分支" value={branch} onChange={e=>{setBranch(e.target.value);setError('')}}>
            <option value="" disabled>{loading?'正在读取分支…':branches.length?'请选择分支':'没有可用的分支'}</option>
            {branches.map(name=><option key={name} value={name}>{name}{name===repo.defaultBranch?'（默认）':''}</option>)}
          </select>
          {moreBranches && !branchError && <button className="cloud-link" disabled={locked||loading} onClick={()=>setBranchPage(n=>n+1)}>加载更多分支</button>}
          {branchError && <Failure text={branchError} retry={()=>setRetry(n=>n+1)}/>}
          <p>{repo.writable?'保存、上传和删除都会直接提交到所选分支。':'当前仓库只有读取权限，可以查看内容和预览文章。'}</p>
          {error && <Failure text={error}/>}
        </>}
        <button className="btn primary" onClick={open} disabled={!repo||!branch||loading||locked}>{opening?'正在连接…':'打开工作台'}<ArrowRight size={16}/></button>
      </section>
    </div>
  </main>
}

const sourceKey = 'shirone-source'
function saveSource(source:Source|null) {
  if (source) sessionStorage.setItem(sourceKey,source)
  else sessionStorage.removeItem(sourceKey)
  setSource(source)
}

export function CloudGate({children}:{children:ReactNode}) {
  const [launch,setLaunch] = useState<LaunchSession>()
  const [source,setSelected] = useState<Source|null>(null)
  const [error,setError] = useState('')
  const [attempt,setAttempt] = useState(0)
  const [authError,setAuthError] = useState(()=>authErrors.get(new URLSearchParams(location.search).get('error')||'')||'')
  useEffect(()=>{
    document.documentElement.dataset.theme=localStorage.getItem('studio-theme')==='dark'?'dark':'light'
    const controller = new AbortController()
    const {signal} = controller
    setError('')
    api<LaunchSession>('/api/session',{signal}).then(data=>{
      if (signal.aborted) return
      if (data.mode==='pair' || location.pathname==='/lan') {
        // Pairing is independent of the active repository and always uses the root API.
        setLaunch(data)
        return
      }
      if (data.mode==='hybrid') {
        const url = new URL(location.href)
        const callback = url.searchParams.get('source')==='github'
        const saved = callback ? 'github' : sessionStorage.getItem(sourceKey)
        const target = saved==='local' || (saved==='github' && data.github) ? saved : null
        if (callback) {
          url.searchParams.delete('source'); url.searchParams.delete('error')
          history.replaceState(history.state,'',url)
        }
        saveSource(target); setSelected(target)
      } else {
        sessionStorage.removeItem(sourceKey)
        setWorkspaceId(data.mode==='github' && data.user ? data.workspace?.id||'' : '')
      }
      setLaunch(data)
    }).catch(error=>{if(!signal.aborted) setError(message(error))})
    return ()=>controller.abort()
  },[attempt])
  function select(next:Source|null) {
    if (writing()) return
    saveSource(next); setSelected(next); setAuthError(''); window.scrollTo(0,0)
  }
  if (!launch) return <main className="cloud-login">{error?<Failure text={error} retry={()=>setAttempt(n=>n+1)}/>:<p role="status">正在连接工作台…</p>}</main>
  const lan = 'lan' in launch ? launch.lan : undefined
  if (launch.mode==='pair' || location.pathname==='/lan') {
    return <main className="cloud-login lan-login"><section className="cloud-card">
      <div className="cloud-cover"><Brand/></div>
      {launch.mode==='pair' ? <PhonePair/> : lan==='host' || lan==='admin' ? <HostPair/> :
        <div className="cloud-login-body"><p>请在开启手机访问的电脑上查看配对码。</p><a className="cloud-link" href="/">返回工作台</a></div>}
    </section></main>
  }
  return <LanContext.Provider value={lan}>
    {launch.mode!=='hybrid' ? <SessionGate initial={launch} initialError={authError}>{children}</SessionGate> :
      !source ? <SourcePicker github={launch.github} select={select}/> :
      <SourceContext.Provider value={()=>select(null)}>
        <SessionGate key={source} source={source} initialError={authError}>{children}</SessionGate>
      </SourceContext.Provider>}
  </LanContext.Provider>
}

function SessionGate({children,initial,initialError,source}:{children:ReactNode;initial?:Session;initialError:string;source?:Source}) {
  const [session,setSession] = useState<Session|undefined>(initial)
  const [selecting,setSelecting] = useState(false)
  const [attempt,setAttempt] = useState(0)
  const [error,setError] = useState('')
  const [expired,setExpired] = useState(0)
  const [leaving,setLeaving] = useState(false)
  const [authError,setAuthError] = useState(initialError)
  useEffect(()=>{
    if (session) return
    const controller = new AbortController()
    const {signal} = controller
    setError('')
    api<Session>('/api/session',{signal}).then(data=>{
      if (signal.aborted) return
      if (data.mode!==(source||initial?.mode)) throw new Error('工作模式已改变，请刷新页面重新连接。')
      if (data.mode==='github') setWorkspaceId(data.user ? data.workspace?.id||'' : '')
      setSession(data)
    }).catch(error=>{if(!signal.aborted) setError(message(error))})
    return ()=>controller.abort()
  },[session,source,initial,attempt])
  useEffect(()=>{
    const expire = (event:Event)=>setExpired((event as CustomEvent<number>).detail)
    window.addEventListener('studio-expired',expire)
    return ()=>window.removeEventListener('studio-expired',expire)
  },[])
  if (!session) return <main className="cloud-login"><section className="cloud-loading">{error?<Failure text={error} retry={()=>setAttempt(n=>n+1)}/>:<p role="status">正在连接工作台…</p>}<BackToModes/></section></main>
  if (session.mode==='local') return children
  if (!session.user) return <SignIn scope={session.scope} error={authError}/>
  const workspace = session.workspace
  function choose() {
    if (expired) {
      if (expired===401) setAuthError(authErrors.get('expired')||'')
      setWorkspaceId(''); setExpired(0); setSession(undefined); setAttempt(n=>n+1)
    }
    setSelecting(true); setError(''); window.scrollTo(0,0)
  }
  async function logout() {
    if (leaving || session?.mode!=='github') return
    setLeaving(true); setError('')
    try {
      await post('/api/logout',{})
      setWorkspaceId(''); setAuthError(''); setExpired(0); setSelecting(false)
      setSession({...session,user:null,workspace:null})
    } catch (error) {setError(message(error))}
    finally {setLeaving(false)}
  }
  return <>
    {error && <div className="cloud-failure error" role="alert"><span>{error}</span><button className="btn" onClick={()=>setError('')}>关闭</button></div>}
    {!workspace || selecting ? <>
      {!!expired && <div className="cloud-failure"><Failure text={expired===401?'登录已过期，请重新登录。':'工作区已失效，请重新选择。'} retry={choose}/></div>}
      <WorkspacePicker session={session} logout={logout} leaving={leaving} cancel={workspace && !expired ? ()=>setSelecting(false) : undefined}
        connect={next=>{
          setWorkspaceId(next.id); setSession({...session,workspace:next}); setSelecting(false); setExpired(0); setError(''); window.scrollTo(0,0)
        }}/>
    </> : <CloudContext.Provider key={workspace.id} value={{workspace,login:session.user.login,choose,logout,leaving,expired}}>{children}</CloudContext.Provider>}
  </>
}

export function CloudNotice() {
  const cloud = useCloud()
  if (!cloud) return null
  const {workspace} = cloud
  return <div className="cloud-notice">
    <Cloud size={16}/><span><bdi>{workspace.fullName}</bdi> / <strong><bdi>{workspace.branch}</bdi></strong></span>
    <span>{workspace.writable?'保存、上传和删除将直接提交到此分支。':'只读模式 · 当前分支不可修改。'}</span>
  </div>
}
