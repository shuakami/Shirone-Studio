import { lazy, Suspense, useState, useEffect, useRef, useCallback } from 'react'
import { createRoot } from 'react-dom/client'
import { BookOpenText, CircleAlert, FileText, Files, GitBranch, Images, MessagesSquare, Moon, Sun, Menu, LayoutDashboard, FolderGit2,
  Cloud, LogOut, ArrowLeftRight, PanelsTopLeft, Settings2, RefreshCw, ChevronRight, CheckCircle2, X, HardDrive, PanelLeftClose, PanelLeftOpen, Database } from 'lucide-react'
import { CloudGate, CloudNotice, LanLink, useCloud, useLan, useSourceSwitch } from './Cloud'
import { ConfirmProvider, useConfirm } from './Confirm'
import { api, dateInZone, names, writing, type Library, type Entry, type Page, type Kind } from './api'
import { Overview } from './Overview'
import { MediaPanel, SettingsPanel } from './Resources'
import { Collection } from './Collection'
import { Editor } from './Editor'
import { SyncPanel } from './Sync'
import '@fontsource-variable/inter'
import './style.css'

const DataPanel = lazy(()=>import('./DataPanel'))
const menu = [
  {page:'overview',icon:LayoutDashboard},
  {page:'posts',icon:FileText},{page:'moments',icon:MessagesSquare},
  {page:'series',icon:BookOpenText},{page:'spec',icon:PanelsTopLeft},
  {page:'data',icon:Database},{page:'media',icon:Images},{page:'settings',icon:Settings2},{page:'sync',icon:GitBranch}
] as const

function App() {
  const cloud = useCloud()
  const lan = useLan()
  const canSync = !cloud && lan!=='phone'
  const confirm = useConfirm()
  const switchSource = useSourceSwitch()
  const hosted = !!cloud
  const readOnly = !!cloud && (!cloud.workspace.writable || !!cloud.expired || cloud.leaving)
  const [page,setPage] = useState<Page>('overview')
  const [dataKind,setDataKind] = useState('friends')
  const [library,setLibrary] = useState<Library>()
  const [editing,setEditing] = useState<Entry>()
  const [fromOverview,setFromOverview] = useState(false)
  const [error,setError] = useState('')
  const [toast,setToast] = useState('')
  const [loading,setLoading] = useState(true)
  const [dirty,setDirty] = useState(false)
  const [mobile,setMobile] = useState(false)
  const [collapsed,setCollapsed] = useState(false)
  const [dark,setDark] = useState(localStorage.getItem('studio-theme')==='dark')
  const timeout = useRef(0)
  const reading = useRef<AbortController | null>(null)
  const notify = useCallback((message:string) => {
    setToast(message)
    window.clearTimeout(timeout.current)
    timeout.current = window.setTimeout(()=>setToast(''),4200)
  },[])
  useEffect(()=>{
    document.documentElement.dataset.theme = dark?'dark':'light'
    localStorage.setItem('studio-theme',dark?'dark':'light')
  },[dark])
  const reload = useCallback(async (manual=false) => {
    reading.current?.abort()
    const controller = new AbortController()
    reading.current = controller
    setLoading(true)
    try {
      const data = await api<Library>('/api/library',{signal:controller.signal})
      if (controller.signal.aborted) return
      setLibrary(data)
      setError('')
      if(manual) notify(hosted?'已重新读取仓库内容':'已重新读取本地内容')
    } catch(e){if(!controller.signal.aborted) setError((e as Error).message)}
    finally{if(!controller.signal.aborted) setLoading(false)}
  },[notify,hosted])
  useEffect(()=>{
    void reload()
    return ()=>{reading.current?.abort();window.clearTimeout(timeout.current)}
  },[reload])
  useEffect(()=>{
    if(!mobile) return
    const close=(e:KeyboardEvent)=>{if(e.key==='Escape') setMobile(false)}
    window.addEventListener('keydown',close)
    return ()=>window.removeEventListener('keydown',close)
  },[mobile])
  useEffect(()=>{
    const guard = (e:BeforeUnloadEvent)=>{ if (dirty || writing()) {e.preventDefault(); e.returnValue = true} }
    window.addEventListener('beforeunload',guard)
    return ()=>window.removeEventListener('beforeunload',guard)
  },[dirty])
  async function canLeave(action:string) {
    if (cloud?.leaving || writing()) {notify('操作正在进行，请稍候。');return false}
    return !dirty || confirm({
      tone:'warning', title:'放弃未保存的修改？',
      message:`${action}后，未保存的内容将丢失。`,
      cancel:'继续编辑', accept:'放弃修改',
    })
  }
  async function navigate(next:Page,initialKind='friends') {
    if(next===page&&!editing){ setMobile(false); return }
    if(!await canLeave(next===page?'返回列表':`前往「${names[next]}」`)) return
    if(next==='data') setDataKind(initialKind)
    setDirty(false);setEditing(undefined);setPage(next);setMobile(false)
    window.scrollTo(0,0)
  }
  async function openEntry(entry:Entry) {
    if (!library || entry.error || !await canLeave('打开其他内容')) return
    const kind=entry.path.split('/')[1]
    if(kind!=='posts' && kind!=='moments' && kind!=='series' && kind!=='spec') return
    reading.current?.abort()
    setLoading(false)
    setFromOverview(page==='overview')
    setPage(kind)
    setEditing(entry)
    window.scrollTo(0,0)
  }
  function createEntry(kind:Kind) {
    if(!library || readOnly || kind==='spec') return
    const time=dateInZone(library.zone)
    const meta=kind==='posts'?{title:'',published:time.slice(0,10),draft:true}:
      kind==='series'?{title:'',status:'ongoing'}:{published:time,draft:true}
    openEntry({path:`content/${kind}/`,meta,body:'',revision:null})
  }
  const count = (key:string) => library?.entries.filter(item=>item.path.startsWith(`content/${key}/`)).length
  const toggle = () => window.matchMedia('(max-width: 840px)').matches?setMobile(!mobile):setCollapsed(!collapsed)
  return <div className={`shell${collapsed?' compact':''}${mobile?' drawer':''}`}>
    <button aria-label="关闭导航" className="scrim" tabIndex={-1} onClick={()=>setMobile(false)}/>
    <aside className="sidebar" id="studio-nav">
      <div className="brand"><img src="/mark.svg" alt=""/><span>Shirone <b>Studio</b></span></div>
      <nav aria-label="工作台导航">
        {menu.filter(item=>item.page!=='sync' || canSync).map(({page:key,icon:Icon})=><div key={key}>
          {key==='posts' && <div className="group-label">内容管理</div>}
          {key==='settings' && <div className="group-label">站点</div>}
          <button title={names[key]} className={'nav-item '+(page===key?'picked':'')} aria-current={page===key?'page':undefined}
            onClick={()=>navigate(key)}>
            <Icon size={18}/><span>{key==='moments'?'动态（说说）':names[key]}</span>
            {['posts','moments','series','spec'].includes(key) && library && <small>{count(key)}</small>}
          </button>
        </div>)}
      </nav>
      <section className="studio-account">
        {cloud ? <div className="workspace"><Cloud size={18}/><div><strong title={cloud.workspace.fullName}>{cloud.workspace.fullName}</strong>
          <small title={cloud.workspace.branch}><GitBranch size={12}/><span>{cloud.workspace.branch}</span></small></div></div>
        : <div className="workspace"><HardDrive size={19}/><div><strong title={library?.repo}>{library?.repo||'内容仓库'}</strong>
          <small><GitBranch size={12}/><span>{library?.branch||'本地目录'}</span></small></div></div>}
        {switchSource && <button className="nav-item" title="切换模式" disabled={cloud?.leaving} onClick={async()=>{if(await canLeave('切换模式')) switchSource()}}><ArrowLeftRight size={17}/><span>切换模式</span></button>}
        {cloud && <>
          <button className="nav-item" title="切换仓库" disabled={cloud.leaving} onClick={async()=>{if(await canLeave('切换仓库')) cloud.choose()}}><FolderGit2 size={17}/><span>切换仓库</span></button>
          <button className="nav-item" title="退出登录" disabled={cloud.leaving} onClick={async()=>{if(await canLeave('退出登录')) cloud.logout()}}><LogOut size={17}/><span>退出登录</span></button>
        </>}
      </section>
    </aside>
    <div className="main">
      <header className="bar">
        <button className="icon-button" aria-label="切换侧栏" aria-controls="studio-nav" onClick={toggle}>
          <Menu className="mobile-icon" size={19}/>{collapsed?<PanelLeftOpen className="desktop-icon" size={18}/>:<PanelLeftClose className="desktop-icon" size={18}/>}
        </button>
        <span className="crumb">{page==='overview'?'工作台':page==='settings'||page==='sync'?'站点':'内容管理'}</span><ChevronRight className="crumb" size={14}/>
        <button className="current" onClick={()=>navigate(page)}>{names[page]}</button>
        {editing && <><ChevronRight size={14}/><span>{cloud && !cloud.workspace.writable?'查看':editing.revision?'编辑':'新建'}</span></>}
        <div className="spacer"/>
        <span className={`connection${cloud?' cloud-online':''}`} title={cloud?.login}><i className={error||cloud?.expired?'offline':''}/>{error?'读取失败':cloud?.expired?'连接失效':cloud?'@'+cloud.login:lan==='admin'?'局域网管理':lan==='phone'?'手机访问':'本地模式'}</span>
        <LanLink/>
        {!editing && !['settings','media','sync','data'].includes(page) && <button className="icon-button" disabled={loading} title={cloud?'重新读取仓库内容':'重新读取本地内容'} onClick={()=>reload(true)}><RefreshCw className={loading?'spin':''} size={17}/></button>}
        <button className="icon-button" title={dark?'切换到浅色':'切换到深色'} onClick={()=>setDark(!dark)}>{dark?<Sun size={19}/>:<Moon size={18}/>}</button>
      </header>
      <main key={page} className="studio-view">
        {cloud && (!!cloud.expired ? <div className="error cloud-expired" role="alert"><CircleAlert size={16}/>
          <span>{cloud.expired===401?'GitHub 登录已过期。':'工作区已失效。'}{dirty?'请先复制未保存的内容，再重新连接。':''}</span>
          <button className="btn" onClick={async()=>{if(await canLeave(cloud.expired===401?'重新登录':'重新选择仓库')) cloud.choose()}}>{cloud.expired===401?'重新登录':'重新选择仓库'}</button>
        </div> : <CloudNotice/>)}
        {error && <div role="alert" className="error"><CircleAlert size={17}/>{error}<button className="btn" onClick={()=>reload()}>重试</button></div>}
        {page==='overview' ? (library || !error) && <Overview library={library} readOnly={readOnly} loading={loading}
          refresh={()=>void reload(true)} open={openEntry} create={createEntry} navigate={navigate}/> :
          page==='data'?<Suspense fallback={<p role="status">正在打开页面数据…</p>}><DataPanel notify={notify} onDirty={setDirty} initialKind={dataKind}/></Suspense>:
          page==='sync'?<SyncPanel notify={notify} onSynced={()=>void reload()}/>:page==='media'?<MediaPanel notify={notify}/>:
          page==='settings'?<SettingsPanel notify={notify} onDirty={setDirty} openPage={kind=>navigate(kind==='series'||kind==='moments'?kind:'data',kind)}/>:
          !library? !error && <div className="empty"><Files/>正在读取内容…</div> :
          <>
            <div hidden={!!editing} className="studio-list">
              <Collection library={library} kind={page} open={openEntry} create={createEntry}/>
            </div>
            {editing && <Editor entry={editing} library={library} kind={page} fromOverview={fromOverview}
              close={()=>navigate(fromOverview?'overview':page)}
              onDirty={setDirty} notify={notify} onSaved={(item)=>{
                setEditing(item)
                setLibrary({...library,entries:[item,...library.entries.filter(e=>e.path!==item.path)]})
              }} onArchived={()=>{
                setLibrary({...library,entries:library.entries.filter(e=>e.path!==editing.path)})
                setDirty(false);setEditing(undefined)
                if(fromOverview) setPage('overview')
              }}/>}
          </>}
      </main>
    </div>
    {toast && <div role="status" className="toast"><CheckCircle2 size={18}/>{toast}<button aria-label="关闭" onClick={()=>setToast('')}><X size={16}/></button></div>}
  </div>
}
createRoot(document.getElementById('root')!).render(<CloudGate><ConfirmProvider><App/></ConfirmProvider></CloudGate>)
