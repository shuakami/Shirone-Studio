import { usePresence } from './motion'
import { useEffect, useRef, useState } from 'react'
import { ArrowDown, ArrowUp, Check, ChevronLeft, ChevronRight, CircleAlert, Database,
  Eye, EyeOff, Pencil, NotebookPen, RefreshCw, RotateCcw, Save,
  Search, Star, Trash2, Globe } from './icons'
import { dataSchemas, validateItems, type Item } from '../server/data-schema.mjs'
import { api, post } from './api'
import { useCloud } from './Cloud'
import { useConfirm } from './Confirm'
import { pageIcons, PageSwitch, usePageSwitch } from './PageSwitch'
import { DataForm, defaults } from './DataForm'
import './data.css'

type Document = {
  kind:string; revision:string; items:Item[]
  categories?:{key:string;label:string}[]; pageEnabled?:boolean; pageRevision?:string
}
type Row = {index:number|null;value:Item}
type Editing = {position:number;initial:Item}
type Props = {notify:(text:string)=>void; onDirty:(dirty:boolean)=>void; initialKind:string}
const pageSize = 20
const asRows = (items:Item[])=>items.map((value,index)=>({index,value}))
const label = (item:Item)=>String(item.title || item.name || item.source || item.id || item.key || '未命名')
function friendIcon(item:Item) {
  const direct = String(item.imgurl || '').trim()
  if (direct) return direct
  try {
    const url = new URL(String(item.siteurl || '').trim())
    if (/^https?:$/.test(url.protocol)) return `https://icons.duckduckgo.com/ip3/${url.hostname}.ico`
  } catch { /* show the neutral globe while the address is incomplete */ }
  return ''
}
function summary(item:Item) {
  const text = item.desc || item.summary || item.specs || item.description || item.blurb
  return String(item.siteurl || item.artist || item.date || text || item.source || item.key || item.category || '')
}
function badges(kind:string, item:Item, categories:Document['categories']) {
  const status = dataSchemas[kind].fields.find(field=>field.type==='select')
  const tags = item.tags || item.technologies || item.genres
  const category = categories?.find(option=>option.key===item.category)
  return [
    status && status.options?.[String(item[status.key])],
    category?.label || item.category,
    Array.isArray(item.entries) && `${item.entries.length} 条导航`,
    kind==='music' && (item.album || (item.duration && `${item.duration} 秒`)),
    ...(Array.isArray(tags)?tags:[]),
  ].filter(Boolean).slice(0,3).map(String)
}

export default function DataPanel({notify,onDirty,initialKind}:Props) {
  const cloud = useCloud()
  const confirm = useConfirm()
  const [kind,setKind] = useState(initialKind)
  const [doc,setDoc] = useState<Document>()
  const switches = usePageSwitch(notify,next=>setDoc(current=>current?.kind===next.kind
    ? {...current,pageEnabled:next.enabled,pageRevision:next.revision ?? undefined} : current))
  const readOnly = switches.readOnly
  const [rows,setRows] = useState<Row[]>([])
  const [editing,setEditing] = useState<Editing>()
  const form = usePresence<HTMLDialogElement,Editing>(editing)
  const [formDirty,setFormDirty] = useState(false)
  const [query,setQuery] = useState('')
  const [page,setPage] = useState(0)
  const [error,setError] = useState('')
  const [saving,setSaving] = useState(false)
  const busy = saving || !!switches.pending
  const [attempt,setAttempt] = useState(0)
  const search = useRef<HTMLInputElement>(null)
  const saveButton = useRef<HTMLButtonElement>(null)
  const schema = dataSchemas[kind]
  const dirty = !!doc && (doc.items.length!==rows.length || rows.some((row,i)=>row.index!==i ||
    (row.value!==doc.items[i] && JSON.stringify(row.value)!==JSON.stringify(doc.items[i]))))

  useEffect(()=>onDirty(dirty||formDirty),[onDirty,dirty,formDirty])
  useEffect(()=>{
    const controller = new AbortController()
    const {signal} = controller
    api<Document>('/api/data?kind='+kind,{signal}).then(data=>{
      if (signal.aborted) return
      setDoc(data)
      setRows(asRows(data.items))
    }).catch(reason=>{if (!signal.aborted) setError(reason.message)})
    return ()=>controller.abort()
  },[kind,attempt])
  useEffect(()=>{
    const handler = (event:KeyboardEvent)=>{
      if (!(event.ctrlKey || event.metaKey)) return
      const key = event.key.toLowerCase()
      if (key!=='s' && key!=='k') return
      event.preventDefault()
      if (editing) return
      if (key==='s') saveButton.current?.click()
      else search.current?.focus()
    }
    window.addEventListener('keydown',handler)
    return ()=>window.removeEventListener('keydown',handler)
  },[editing])

  async function load(next:string) {
    if (busy) return
    if (dirty && !await confirm({
      tone:'warning',title:'放弃未保存的修改？',
      message:`${next===kind?'重新读取数据':`切换到「${dataSchemas[next].title}」`}后，「${schema.title}」中未保存的修改将丢失。`,
      cancel:'继续编辑',accept:'放弃修改',
    })) return
    setKind(next);setDoc(undefined);setRows([]);setQuery('');setPage(0);setError('')
    switches.clearError()
    setAttempt(n=>n+1)
  }
  function close() {
    setEditing(undefined);setFormDirty(false)
  }
  function create() {
    const initial = defaults(schema.fields)
    if (kind==='friends') {
      const ids = new Set(rows.map(row=>Number(row.value.id)))
      let id = Math.max(0,...[...ids].filter(Number.isSafeInteger))+1
      if (!Number.isSafeInteger(id)) id=1
      while (ids.has(id)) id++
      initial.id = id
    }
    setEditing({position:rows.length,initial})
  }
  function apply(value:Item) {
    if (!editing || !doc || readOnly) return
    const {position} = editing
    const next = rows.slice()
    next[position] = {index:next[position]?.index??null,value}
    validateItems(kind,next.map(row=>row.value),next.map(row=>row.index===null?null:doc.items[row.index]))
    setRows(next);setQuery('');setPage(Math.floor(position/pageSize));setError('');close()
  }
  function move(position:number,to:number) {
    const next = rows.slice()
    next.splice(to,0,...next.splice(position,1))
    setRows(next);setPage(Math.floor(to/pageSize));setError('')
  }
  async function undo() {
    if (!doc || saving || !await confirm({
      tone:'warning',icon:RotateCcw,title:'撤销全部更改？',
      message:`「${schema.title}」将恢复到上次读取或保存时的状态。未保存的新增、编辑、排序和删除都会撤销。`,
      cancel:'保留更改',accept:'撤销更改',
    })) return
    setRows(asRows(doc.items));setError('');setQuery('');setPage(0)
  }
  async function remove(position:number) {
    if (!await confirm({
      tone:'danger',title:`删除${schema.noun}？`,
      message:<>将从「{schema.title}」中移除 <strong><bdi>{label(rows[position].value)}</bdi></strong>。保存前可通过「撤销更改」恢复。</>,
      accept:`删除${schema.noun}`,
    })) return
    setRows(rows.filter((_,index)=>index!==position));setError('')
  }
  async function save() {
    if (!doc || !dirty || busy || readOnly || editing) return
    setSaving(true);setError('')
    try {
      const result = await post<Document>('/api/data',{kind,revision:doc.revision,rows})
      setDoc({...doc,...result});setRows(asRows(result.items))
      notify(schema.title+(cloud?`已提交到 ${cloud.workspace.branch}`:'已保存到本地'))
    } catch (reason) { setError((reason as Error).message) }
    finally { setSaving(false) }
  }
  const term = query.trim().toLowerCase()
  const visible = rows.map((row,position)=>({...row,position})).filter(({value})=>
    !term || JSON.stringify(Object.values(value)).toLowerCase().includes(term))
  const pages = Math.ceil(visible.length/pageSize)
  const current = Math.min(page,Math.max(0,pages-1))
  const adding = editing?.position===rows.length
  const grouped = doc?.categories || []
  return <section className="entity-panel">
    <header className="entity-head">
      <h1 className="page-title">页面数据</h1>
      <div className="entity-tools">
        {doc && <button className="icon-button" title="重新读取数据" disabled={busy} onClick={()=>load(kind)}><RefreshCw size={16}/></button>}
        {dirty && <button className="btn" disabled={saving} onClick={undo}><RotateCcw size={15}/>撤销更改</button>}
        {!readOnly && <button className="btn primary" ref={saveButton} disabled={!dirty || busy} onClick={save}>
          <Save size={16}/>{saving?'保存中…':cloud?'保存并提交':'保存更改'}</button>}
      </div>
    </header>
    <div className="entity-kinds" role="group" aria-label="选择页面数据">
      {Object.entries(dataSchemas).map(([key,{title}])=>{
        const Icon = pageIcons[key]||Database
        return <button key={key} aria-label={title} aria-pressed={kind===key} disabled={busy}
          onClick={()=>{if (kind!==key) load(key)}}><Icon size={21}/>{title}</button>
      })}
    </div>
    {error && <div className="rs-error" role="alert"><CircleAlert size={17}/><span>data/{kind}.ts：{error}</span>
      <button className="btn" onClick={()=>load(kind)}>{doc?'重新读取':'重试'}</button></div>}
    {!doc && !error && <p role="status" className="rs-state">正在读取{schema.title}…</p>}
    {switches.error}
    {doc && <section key={kind} className="entity-card">
      <div className="entity-header">
        <div><h2>{schema.title}<span>{rows.length}</span></h2>
          <p>data/{kind}.ts {dirty && <b>未保存</b>}</p></div>
        {doc.pageRevision && typeof doc.pageEnabled==='boolean' &&
          <PageSwitch page={{kind,enabled:doc.pageEnabled,revision:doc.pageRevision}} control={switches} disabled={saving} showStatus/>}
        <div className="entity-actions">
          <label className="rs-search"><Search size={16}/><input ref={search} aria-label={'搜索'+schema.title} type="search"
            value={query} placeholder={'搜索'+schema.title} onChange={e=>{setQuery(e.target.value);setPage(0)}}/></label>
          {!readOnly && <button className="btn" disabled={saving} onClick={create}><NotebookPen size={16}/>新增{schema.noun}</button>}
        </div>
      </div>
      {term && <p className="entity-find">找到 {visible.length} 项{!readOnly && '，清空搜索后可调整顺序'}</p>}
      {visible.slice(current*pageSize,(current+1)*pageSize).map(({value,position,index})=>{
        const changed = index===null || JSON.stringify(value)!==JSON.stringify(doc.items[index])
        const title = label(value)
        const open = ()=>setEditing({position,initial:value})
        return <div className={'entity-row'+(kind==='friends'?' friend-row':'')} key={position}>
          <button className="entity-identity" disabled={saving} onClick={open}>
            {kind==='friends' ? <span className="entity-portrait friend-portrait">
              {friendIcon(value) ? <img src={friendIcon(value)} alt="" loading="lazy" onError={event=>{event.currentTarget.hidden=true}}/> : null}
              <Globe size={18} aria-hidden="true"/>
            </span> : <span className="entity-portrait">{Array.from(title.trim())[0]?.toUpperCase()}</span>}
            <span className="entity-name"><strong>{title}</strong><small>{summary(value)}</small></span>
          </button>
          <div className="entity-badges">
            {changed && <span className="entity-change">{index===null?'新增':'已修改'}</span>}
            {value.enable===false && <EyeOff aria-label="已停用" size={15}/>}
            {value.featured===true && <Star aria-label="推荐" size={15}/>}
            {badges(kind,value,grouped).map((text,i)=><span key={i} title={text}>{text}</span>)}
          </div>
          <div className="entity-tools">
            {!readOnly && !term && <>
              <button className="icon-button" disabled={saving || !position} aria-label="上移" title="上移" onClick={()=>move(position,position-1)}><ArrowUp size={16}/></button>
              <button className="icon-button" disabled={saving || position===rows.length-1} aria-label="下移" title="下移" onClick={()=>move(position,position+1)}><ArrowDown size={16}/></button>
            </>}
            <button className="icon-button" title={readOnly?'查看':'编辑'} aria-label={readOnly?'查看':'编辑'} disabled={saving} onClick={open}>
              {readOnly?<Eye size={16}/>:<Pencil size={16}/>}</button>
            {!readOnly && <button className="icon-button entity-remove" disabled={saving} aria-label="删除" title="删除" onClick={()=>remove(position)}><Trash2 size={16}/></button>}
          </div>
        </div>
      })}
      {!visible.length && <div className="empty"><Database size={28}/>{term?'没有找到匹配项':`还没有${schema.noun}`}</div>}
      <div className="entity-bottom">
        <span>{dirty?<><CircleAlert size={14}/>更改尚未写入{cloud?'仓库':'本地文件'}</>:<><Check size={15}/>{readOnly?'只读模式':cloud?'保存后提交到当前分支':'保存后写入本地文件'}</>}</span>
        {pages>1 && <div className="entity-tools">
          <button className="icon-button" title="上一页" disabled={!current} onClick={()=>setPage(current-1)}><ChevronLeft size={16} style={{transform:'scaleX(-1)'}} trigger="none"/></button>
          {current+1} / {pages}
          <button className="icon-button" title="下一页" disabled={current===pages-1} onClick={()=>setPage(current+1)}><ChevronRight size={16}/></button>
        </div>}
      </div>
    </section>}
    {form.item && <DataForm key={form.session} kind={kind} dialog={form.ref} open={form.open} title={(readOnly?'查看':adding?'新增':'编辑')+schema.noun} fields={schema.fields} categories={grouped}
      initial={form.item.initial} readOnly={readOnly} notify={notify} close={close} apply={apply} changed={setFormDirty}/>}
  </section>
}
