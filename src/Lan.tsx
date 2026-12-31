import { useEffect, useState, type FormEvent } from 'react'
import { ArrowLeft, ArrowRight, CircleAlert, Clock3, RefreshCw, Wifi } from 'lucide-react'
import { api, post } from './api'

type Pairing = {urls:string[]} & ({direct:true; admin?:boolean} | {direct?:false; code:string; expires:number})
const message = (error:unknown) => error instanceof Error ? error.message : '连接失败，请稍后重试。'

function Problem({text}:{text:string}) {
  return <div className="error" role="alert"><CircleAlert size={17}/><span>{text}</span></div>
}

export function PhonePair() {
  const [code,setCode] = useState('')
  const [busy,setBusy] = useState(false)
  const [error,setError] = useState('')
  async function connect(event:FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (busy || code.length!==8) return
    setBusy(true); setError('')
    try {
      await post('/api/pair',{code})
      location.reload()
    } catch (reason) {
      setError(message(reason)); setBusy(false)
    }
  }
  return <form className="cloud-login-body lan-body" onSubmit={connect}>
    <h1 className="page-title">配对工作台</h1>
    <p>在电脑工作台顶部打开「手机访问」，输入屏幕上的 8 位配对码。</p>
    <input className="lan-input" type="text" inputMode="numeric" autoComplete="one-time-code" enterKeyHint="go"
      aria-label="配对码" placeholder="00000000" value={code} disabled={busy} aria-invalid={!!error}
      onChange={event=>{setCode(event.target.value.replace(/\D/g,'').slice(0,8)); setError('')}}/>
    {error && <Problem text={error}/>}
    <button className="btn primary" disabled={busy || code.length!==8}>{busy?'正在连接…':'连接工作台'}<ArrowRight size={17}/></button>
    <small><Wifi size={15}/>请保持手机与电脑连接同一局域网。</small>
  </form>
}

export function HostPair() {
  const [pair,setPair] = useState<Pairing>()
  const [attempt,setAttempt] = useState(0)
  const [error,setError] = useState('')
  const [now,setNow] = useState(Date.now)
  useEffect(()=>{
    const controller = new AbortController()
    const {signal} = controller
    api<Pairing>('/api/lan',{signal}).then(result=>{
      if (!signal.aborted) { setNow(Date.now()); setPair(result) }
    }).catch(reason=>{if (!signal.aborted) setError(message(reason))})
    return ()=>controller.abort()
  },[attempt])
  const remaining = pair && !pair.direct ? Math.max(0,Math.ceil((pair.expires-now)/1000)) : 0
  const active = remaining>0
  useEffect(()=>{
    if (!active) return
    const timer = window.setInterval(()=>setNow(Date.now()),1000)
    return ()=>window.clearInterval(timer)
  },[active])
  function refresh() {
    setPair(undefined); setError(''); setAttempt(n=>n+1)
  }
  return <div className="cloud-login-body lan-body">
    <h1 className="page-title">手机访问</h1>
    {error ? <Problem text={error}/> : !pair ? <p role="status">正在获取访问地址…</p> : !pair.urls.length ?
      <p role="status">未找到局域网地址。请检查电脑的网络连接，然后刷新。</p> : pair.direct ? <>
      <p>同一局域网内的设备可直接打开以下地址，查看和编辑内容，无需配对码。</p>
      <div className="lan-addresses">{pair.urls.map(url=><code key={url}>{url}</code>)}</div>
      <small><Wifi size={15}/>{pair.admin?'已开放完整管理权限，可在「远程仓库」提交、拉取和推送。':'提交和推送仍需在电脑管理端操作。'}</small>
    </> : <>
      <p>将手机和电脑连接到同一局域网，用手机浏览器打开下方{pair.urls.length>1?'任一':''}地址，输入配对码。</p>
      <div className="lan-addresses">{pair.urls.map(url=><code key={url}>{url}</code>)}</div>
      <div className="lan-ticket">
        <span>配对码</span>
        {active ? <>
          <strong className="lan-code">{pair.code}</strong>
          <small role="timer"><Clock3 size={14}/>{Math.floor(remaining/60)}:{String(remaining%60).padStart(2,'0')} 后过期</small>
        </> : <p role="status">配对码已过期，请刷新。</p>}
      </div>
    </>}
    <div className="lan-actions">
      <a className="cloud-link" href="/"><ArrowLeft size={15}/>返回工作台</a>
      {!pair?.direct && <button type="button" className="btn" disabled={!error && !pair} onClick={refresh}><RefreshCw size={15}/>{pair?'刷新配对码':'刷新'}</button>}
    </div>
  </div>
}
