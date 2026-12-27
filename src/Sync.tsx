import { useEffect, useRef, useState } from 'react'
import { ArrowDownToLine, ArrowUpFromLine, CheckCircle2, CircleAlert, Cloud, FileDiff, Folder, GitBranch, GitCommitHorizontal, RefreshCw } from 'lucide-react'
import { api, post } from './api'
import { useConfirm } from './Confirm'
import './sync.css'

type Change = {path:string; status:'A'|'M'|'D'|'?'; allowed:boolean; staged:boolean}
type State = {
  branch:string; remote:string; url:string; head:string; version:string; ahead:number; behind:number
  changes:Change[]; outgoing:{hash:string; subject:string}[]; blocked:string
}
type Action = 'fetch'|'pull'|'commit'|'push'
const progress = {fetch:'正在检查远程…', pull:'正在拉取…', commit:'正在提交…', push:'正在推送…'}
const success = {fetch:'已更新远程记录', pull:'已拉取远程更改', commit:'已提交到本地，尚未推送', push:'已推送到远程仓库'}
const labels = {A:'新增', M:'修改', D:'删除', '?':'未跟踪'}
const reason = (error:unknown) => error instanceof Error ? error.message : '操作失败，请刷新后重试。'

function groupFiles(changes:Change[]) {
  const groups = new Map<string, Change[]>()
  for (const change of changes) {
    const parts = change.path.split('/')
    parts.pop()
    const dir = parts.slice(0, parts[0]==='content' ? 2 : 1).join('/') || '根目录'
    if (!groups.has(dir)) groups.set(dir, [])
    groups.get(dir)!.push(change)
  }
  return [...groups]
}

function CommitList({items}:{items:State['outgoing']}) {
  return <ol className="sync-commits">
    {items.map(item=><li key={item.hash}><code>{item.hash.slice(0,7)}</code><bdi>{item.subject || '无标题'}</bdi></li>)}
  </ol>
}

function Difference({path}:{path:string}) {
  const [error,setError] = useState('')
  const [text,setText] = useState<string>()
  const [attempt,setAttempt] = useState(0)
  useEffect(()=>{
    const controller = new AbortController()
    const {signal} = controller
    api<{diff:string}>(`/api/git/diff?path=${encodeURIComponent(path)}`,{signal})
      .then(data=>{ if (!signal.aborted) setText(data.diff) })
      .catch(error=>{ if (!signal.aborted) setError(reason(error)) })
    return ()=>controller.abort()
  },[path,attempt])
  if (error) return <div className="error" role="alert">{error}<button className="btn" onClick={()=>{setError(''); setAttempt(n=>n+1)}}>重试</button></div>
  if (!text) return <p className="sync-note">{text===undefined ? '正在读取差异…' : '没有可显示的文本差异。'}</p>
  return <pre className="sync-diff" tabIndex={0}>{text.split('\n').map((line,i)=>
    <span key={i} className={line.startsWith('+')?'sync-add':line.startsWith('-')?'sync-remove':line.startsWith('@@')?'sync-hunk':''}>{line}{'\n'}</span>
  )}</pre>
}

export function SyncPanel({notify,onSynced}:{notify:(msg:string)=>void; onSynced:()=>void}) {
  const [state,setState] = useState<State>()
  const [error,setError] = useState('')
  const [busy,setBusy] = useState<Action|'read'|''>('read')
  const [refresh,setRefresh] = useState(0)
  const [message,setMessage] = useState('')
  const [selected,setSelected] = useState<Set<string>>(new Set())
  const [preview,setPreview] = useState('')
  const confirm = useConfirm()
  const errorBox = useRef<HTMLDivElement>(null)

  useEffect(()=>{
    const controller = new AbortController()
    const {signal} = controller
    api<State>('/api/git',{signal}).then(next=>{
      if (signal.aborted) return
      setState(next)
      setSelected(new Set())
      setPreview('')
    }).catch(error=>{if (!signal.aborted) setError(reason(error))})
      .finally(()=>{if (!signal.aborted) setBusy('')})
    return ()=>controller.abort()
  },[refresh])
  useEffect(()=>{ if (error) errorBox.current?.focus() },[error])

  const read = ()=>{setBusy('read'); setError(''); setRefresh(n=>n+1)}
  const files = state?.changes ?? []
  const chosen = files.filter(file=>file.allowed && selected.has(file.path))
  const deletions = chosen.filter(file=>file.status==='D')
  const articles = files.filter(file=>file.allowed && file.path.startsWith('content/posts/') &&
    file.status!=='D' && /\.mdx?$/i.test(file.path))
  const tooMany = chosen.length>250 || chosen.reduce((total,file)=>total+file.path.length,0)>21000
  const locked = !!busy || !!error || !!state?.blocked || !state?.branch
  const remoteReady = !!state?.remote && !!state.url
  const enabled:Record<Action,boolean> = {
    fetch:remoteReady && !locked,
    pull:remoteReady && !locked && !files.length && !!state?.behind && !state.ahead,
    commit:!locked && !tooMany && !!chosen.length && !!message.trim(),
    push:remoteReady && !locked && !state?.behind && !!state?.ahead && state.ahead===state.outgoing.length,
  }

  function toggle(paths:string[],checked:boolean) {
    setSelected(current=>{
      const next = new Set(current)
      for (const path of paths) {
        if (checked) next.add(path)
        else next.delete(path)
      }
      return next
    })
  }

  async function execute(action:Action) {
    if (!state || !enabled[action]) return
    if (action==='push') {
      const ok = await confirm({
        tone:'primary', icon:ArrowUpFromLine, title:'确认推送到远程',
        message:<>将以下 {state.outgoing.length} 个提交推送到 <bdi><strong>{state.remote}/{state.branch}</strong></bdi>。</>,
        details:<div className="sync-confirm-details">
          <code className="sync-url"><bdi>{state.url}</bdi></code>
          <CommitList items={state.outgoing}/>
          <p>未提交的工作区更改不包含在本次推送中。</p>
        </div>,
        accept:`确认推送 ${state.outgoing.length} 个提交`,
      })
      if (!ok) return
    } else if (action==='commit' && deletions.length) {
      const ok = await confirm({
        tone:'warning', icon:CircleAlert, title:'确认提交删除记录',
        message:<>将向本地分支 <bdi><strong>{state.branch}</strong></bdi> 提交 {chosen.length} 个文件的更改，其中包括删除以下 {deletions.length} 个文件：</>,
        details:<div className="sync-confirm-details">
          <ul className="sync-remove">{deletions.map(file=><li key={file.path}><bdi>{file.path}</bdi></li>)}</ul>
          <p>仅提交到本地，不会推送。</p>
        </div>,
        accept:'确认提交到本地',
      })
      if (!ok) return
    }
    setBusy(action)
    setError('')
    try {
      const payload = action==='commit'
        ? {version:state.version, paths:chosen.map(file=>file.path), message:message.trim()}
        : {version:state.version}
      const next = await post<State>('/api/git/'+action,payload)
      setState(next)
      if (action==='commit') setMessage('')
      if (action==='commit' || action==='pull' || next.version!==state.version) {
        setSelected(new Set())
        setPreview('')
      }
      if (action==='pull') onSynced()
      notify(success[action])
    } catch (error) {
      setError(reason(error))
    } finally { setBusy('') }
  }

  return <section className="sync-panel">
    <div className="sync-row">
      <h1 className="page-title">远程仓库</h1>
      <div className="spacer"/>
      <button className="btn" onClick={read} disabled={!!busy}><RefreshCw size={15} className={busy==='read'?'spin':''}/>刷新状态</button>
    </div>
    {error && <div className="error" role="alert" tabIndex={-1} ref={errorBox}><CircleAlert size={17}/><span>{error}</span>
      <button className="btn" disabled={!!busy} onClick={read}>重新读取</button></div>}
    {!state && busy && <p className="empty" role="status">正在读取本地仓库…</p>}
    {state && <>
      <section className="sync-box sync-overview">
        <div className="sync-row">
          <span className="sync-tag"><GitBranch size={15}/><bdi>{state.branch || '未检出分支'}</bdi></span>
          <code title={state.head}>{state.head.slice(0,7)}</code>
          <div className="spacer"/>
          {remoteReady && <>
            <button className="btn" disabled={!enabled.fetch} onClick={()=>execute('fetch')}><RefreshCw size={15} className={busy==='fetch'?'spin':''}/>{busy==='fetch'?progress.fetch:'检查远程'}</button>
            <button className="btn" disabled={!enabled.pull} onClick={()=>execute('pull')}><ArrowDownToLine size={16}/>{busy==='pull'?progress.pull:`拉取 (${state.behind})`}</button>
          </>}
        </div>
        {remoteReady ? <>
          <div className="sync-row"><Cloud size={16}/><strong>{state.remote}</strong><bdi className="sync-url">{state.url}</bdi></div>
          <div className="sync-row sync-summary">
            <strong>领先 {state.ahead} · 落后 {state.behind}</strong>
            <span>基于本地记录，点击「检查远程」更新。检查不会改动本地文件。</span>
          </div>
          {state.behind>0 && <p className="sync-warning">{state.ahead ? '本地和远程分支都已有新提交，请在 Git 客户端合并后刷新。' : files.length ? '本地有未提交的更改，请先处理这些更改再拉取。' : '远程有新提交，请先拉取再推送。'}</p>}
        </> : !state.remote && !!state.branch && <div className="sync-connect">
          <strong>尚未连接远程仓库</strong>
          <p>在内容仓库目录运行以下命令，将占位符换成仓库地址，然后刷新状态。</p>
          <code>git remote add origin &lt;仓库地址&gt;</code>
        </div>}
        {state.blocked && <div className="sync-warning" role="alert"><CircleAlert size={16}/>{state.blocked}</div>}
      </section>
      <div className="sync-columns">
        <section className="sync-box sync-changes">
          <div className="sync-row sync-heading"><h2>本地更改</h2><span>{files.length} 个文件</span><div className="spacer"/>
            {!!articles.length && <button className="sync-link" disabled={!!busy}
              onClick={()=>setSelected(new Set(articles.map(file=>file.path)))}>仅选新增和修改的文章 ({articles.length})</button>}
            <button className="sync-link" disabled={!chosen.length || !!busy} onClick={()=>setSelected(new Set())}>清空选择</button>
          </div>
          {!files.length && <div className="empty"><CheckCircle2 size={26}/>工作区干净，没有待提交的更改</div>}
          <div className="sync-files">
            {groupFiles(files).map(([dir,items])=>{
              const paths = items.filter(file=>file.allowed).map(file=>file.path)
              const count = paths.filter(path=>selected.has(path)).length
              return <div key={dir}>
                <label className="sync-dir">
                  <input type="checkbox" aria-label={`选择目录 ${dir}`} disabled={!paths.length || !!busy}
                    ref={node=>{if(node) node.indeterminate=count>0 && count<paths.length}}
                    checked={!!paths.length && count===paths.length} onChange={e=>toggle(paths,e.target.checked)}/>
                  <Folder size={15}/><bdi>{dir}</bdi><small>{count} / {paths.length} 可选</small>
                </label>
                {items.map(file=><div key={file.path} className="sync-item">
                  <div className="sync-file" data-picked={selected.has(file.path)}>
                    <label><input type="checkbox" disabled={!file.allowed || !!busy} checked={selected.has(file.path)} onChange={e=>toggle([file.path],e.target.checked)}/>
                      <bdi title={file.path}>{file.path.startsWith(dir+'/')?file.path.slice(dir.length+1):file.path}</bdi>
                    </label>
                    {file.staged && <small>已暂存</small>}
                    <span className="sync-kind" data-kind={file.status}>{labels[file.status]}</span>
                    {file.allowed ? <button className="icon-button" title="查看差异" aria-label={`查看差异 ${file.path}`} aria-expanded={preview===file.path}
                      onClick={()=>setPreview(preview===file.path?'':file.path)}><FileDiff size={17}/></button> : <small>不可选</small>}
                  </div>
                  {preview===file.path && <Difference path={file.path}/>}
                </div>)}
              </div>
            })}
          </div>
        </section>
        <div className="sync-side">
          <section className="sync-box sync-action">
            <div className="sync-row"><GitCommitHorizontal size={19}/><h2>本地提交</h2><div className="spacer"/><small>已选 {chosen.length} 个文件</small></div>
            <textarea aria-label="提交说明" rows={3} maxLength={1500} value={message} disabled={!!busy} placeholder="简述本次修改，例如：更新博客文章" onChange={e=>setMessage(e.target.value)}/>
            {tooMany && <p className="sync-warning">每次最多提交 250 个文件。文件较多或路径过长，请分批提交。</p>}
            {!!deletions.length && <span className="sync-remove">包含 {deletions.length} 个已删除文件</span>}
            <button className="btn primary" disabled={!enabled.commit} onClick={()=>execute('commit')}>{busy==='commit'?progress.commit:'提交到本地'}</button>
            <p className="sync-note">仅记录勾选的文件，不会上传到远程。</p>
          </section>
          {remoteReady && <section className="sync-box sync-action">
            <div className="sync-row"><ArrowUpFromLine size={17}/><h2>待推送</h2><div className="spacer"/><small>{state.ahead} 个提交</small></div>
            {state.outgoing.length ? <CommitList items={state.outgoing}/> : <p className="sync-note">没有待推送的本地提交。</p>}
            {state.ahead!==state.outgoing.length && <p className="sync-warning">提交记录未全部显示，请在 Git 客户端核对并推送。</p>}
            <button className="btn" disabled={!enabled.push} onClick={()=>execute('push')}>{busy==='push'?progress.push:'推送到远程'}</button>
          </section>}
        </div>
      </div>
    </>}
  </section>
}
