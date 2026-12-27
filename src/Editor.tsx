import { useCloud } from './Cloud'
import { useConfirm } from './Confirm'
import { lazy, Suspense, useEffect, useRef, useState } from 'react'
import { Archive, ArrowLeft, Bold, Code2, Eye, FilePenLine, FileText, Heading2, ImagePlus, Italic, Link2,
  List, Columns2, Save, X, Quote, Settings2, CircleAlert } from 'lucide-react'
import { type Entry, type Kind, type Library, names, post, titleOf } from './api'
import { MediaPanel } from './Resources'
import './editor.css'

const Preview = lazy(() => import('./Preview').then(module => ({default:module.Preview})))

type Props = {
  entry:Entry; library:Library; kind:Kind; fromOverview:boolean; close:()=>void; onDirty:(dirty:boolean)=>void
  notify:(message:string)=>void; onSaved:(entry:Entry)=>void; onArchived:()=>void
}
const modes = [['编辑',FilePenLine],['分栏',Columns2],['预览',Eye]] as const
const tools = [
  ['二级标题',Heading2,'## ','','标题'],['加粗',Bold,'**','**','粗体'],['斜体',Italic,'*','*','斜体'],
  ['引用',Quote,'> ','','引用'],['列表',List,'- ','','列表项'],['代码块',Code2,'```\n','\n```','代码'],['链接',Link2,'[','](https://)','链接文字']
] as const
export function Editor({entry,library,kind,fromOverview,close,onDirty,notify,onSaved,onArchived}:Props){
  const cloud = useCloud()
  const confirm = useConfirm()
  const readOnly = !!cloud && (!cloud.workspace.writable || !!cloud.expired || cloud.leaving)
  const fresh = entry.revision===null
  const [meta,setMeta]=useState(entry.meta)
  const originalText=entry.body.replaceAll('\r\n','\n')
  const [body,setBody]=useState(originalText)
  const [filename,setFilename]=useState('')
  const [tags,setTags]=useState(Array.isArray(meta.tags)?meta.tags.join('，'):'')
  const [mode,setMode]=useState(window.innerWidth>1270?1:0)
  const [showMeta,setShowMeta]=useState(true)
  const [busy,setBusy] = useState(false)
  const [error,setError]=useState('')
  const [picker,setPicker]=useState<'body'|'cover'>()
  const dialog=useRef<HTMLDialogElement>(null)
  const field=useRef<HTMLTextAreaElement>(null)
  const form=useRef<HTMLFormElement>(null)
  const read=(key:string)=>String(meta[key]??'')
  const series=library.entries.filter(e=>e.path.startsWith('content/series/')).map(e=>e.path.replace('content/series/','').replace(/\.mdx?$/,''))
  const cat=Array.from(new Set(library.entries.map(e=>String(e.meta.category||'')).filter(Boolean)))
  const slug=filename.trim().replace(/\.mdx?$/,'') || (kind==='moments'?read('published'):read('title')).toLowerCase()
    .replace(/[^a-z0-9\u3400-\u9fff_-]+/gi,'-').replace(/^-+|-+$/g,'').slice(0,75)
  const path=fresh?`content/${kind}/${slug}.md`:entry.path
  const dirty=body!==originalText || (fresh&&!!filename) || JSON.stringify(meta)!==JSON.stringify(entry.meta)
  useEffect(()=>onDirty(dirty),[dirty,onDirty])
  useEffect(()=>{
    const saveKey=(e:KeyboardEvent)=>{
      if((e.ctrlKey||e.metaKey)&&e.key.toLowerCase()==='s'){
        e.preventDefault()
        if(!dialog.current?.open) form.current?.requestSubmit()
      }
    }
    window.addEventListener('keydown',saveKey)
    return ()=>window.removeEventListener('keydown',saveKey)
  },[])
  const update=(key:string,value:unknown)=>setMeta(old=>({...old,[key]:value===''?null:value}))
  function insert(before:string,after='',example=''){
    const start=field.current?.selectionStart??body.length
    const end=field.current?.selectionEnd??start
    const text=body.slice(start,end)||example
    setBody(body.slice(0,start)+before+text+after+body.slice(end))
    if(mode===2) setMode(0)
    requestAnimationFrame(()=>{
      field.current?.focus()
      field.current?.setSelectionRange(start+before.length,start+before.length+text.length)
    })
  }
  async function save(){
    if(busy || readOnly) return
    setError('')
    if(fresh && !slug){setShowMeta(true);setError('请先填写文件名。');return}
    setBusy(true)
    try {
      const patch=Object.fromEntries(Object.entries(meta).filter(([key,val])=>fresh||val!==entry.meta[key]))
      const text=originalText===body?entry.body:entry.body.includes('\r\n')?body.replaceAll('\n','\r\n'):body
      const saved=await post<Entry>('/api/save',{path,meta:patch,body:text,revision:entry.revision})
      setMeta(saved.meta);setBody(saved.body.replaceAll('\r\n','\n'));onSaved(saved);onDirty(false)
      notify(cloud?'已提交到 '+cloud.workspace.branch:saved.meta.draft?'草稿已保存到本地':'已保存到本地内容库')
    } catch(e){ setError((e as Error).message);setShowMeta(true) }
    finally{setBusy(false)}
  }
  async function archive(){
    if(readOnly || busy) return
    const accepted = await confirm({
      tone:'danger', icon:cloud?undefined:Archive,
      title:cloud?`删除${names[kind]}并提交？`:'移至回收目录？',
      message:<>
        {cloud ? <>删除会立即提交到 <strong><bdi>{cloud.workspace.fullName}</bdi> / <bdi>{cloud.workspace.branch}</bdi></strong>，可通过 GitHub 提交历史恢复。</>
          : <>内容将从博客中移除，可从本机回收目录恢复。</>}
        {dirty && <strong>未保存的修改将丢失。</strong>}
      </>,
      details:<div className="confirm-file"><FileText size={18}/><div>
        <strong><bdi>{titleOf(entry)}</bdi></strong><small><bdi>{entry.path}</bdi></small>
      </div></div>,
      accept:cloud?'删除并提交':'移至回收目录',
    })
    if(!accepted) return
    setBusy(true)
    try{
      const {backup}=await post<{backup:string}>('/api/archive',{path,revision:entry.revision})
      notify(cloud?`已提交删除记录至 ${cloud.workspace.branch}`:`已移至 ${backup}`);onArchived()
    }catch(e){setError((e as Error).message);setBusy(false)}
  }
  function selectImage(target:'cover'|'body'){
    setPicker(target)
    dialog.current?.showModal()
  }
  const input=(key:string,label:string,placeholder='',list?:string)=>
    <label>{label}<input list={list} value={read(key)} placeholder={placeholder} onChange={e=>update(key,e.target.value)}/></label>
  const toggle=(key:string,label:string,defaultValue=false)=>
    <label className="check"><input type="checkbox" checked={Boolean(meta[key]??defaultValue)} onChange={e=>update(key,e.target.checked)}/>{label}</label>
  return <form className="editor" ref={form} onSubmit={e=>{e.preventDefault();void save()}}>
    <div className="edit-head">
      <button type="button" className="icon-button" aria-label={fromOverview?'返回概览':'返回列表'} onClick={close} disabled={busy}><ArrowLeft size={20}/></button>
      <h1>{readOnly?'查看':fresh?'新建':'编辑'}{names[kind]}</h1>
      <span className="save-label">{dirty?'未保存':readOnly?'只读':fresh?'':cloud?'已与 GitHub 同步':'已保存到本地'}</span>
      <div className="spacer"/>
      <button type="button" className="btn meta-toggle" title="切换属性" aria-pressed={showMeta} onClick={()=>setShowMeta(!showMeta)}><Settings2 size={16}/><span>属性</span></button>
      {!readOnly && <button className="btn primary" type="submit" title={cloud?'保存并提交到 '+cloud.workspace.branch+' (Ctrl+S)':'保存到本地 (Ctrl+S)'} disabled={busy}><Save size={16}/>{busy?'保存中…':cloud?'保存并提交':'保存'}</button>}
    </div>
    {error&&<div className="error" role="alert"><CircleAlert size={17}/>{error}</div>}
    <fieldset disabled={busy} className={'edit-grid'+(showMeta?' has-meta':'')}>
      <section className="sheet">
        {kind!=='moments' && <input readOnly={readOnly} aria-label="标题" className="entry-title" placeholder={`输入${names[kind]}标题`} value={read('title')} onChange={e=>update('title',e.target.value)}/>}
        <div className="editor-tools">
          <div className="formats" hidden={mode===2 || readOnly}>
            {tools.map(([label,Icon,before,after,text])=><button key={label} className="icon-button" type="button" title={label} onClick={()=>insert(before,after,text)}><Icon size={16}/></button>)}
            <button className="icon-button" type="button" title="插入图片" onClick={()=>selectImage('body')}><ImagePlus size={16}/></button>
          </div>
          <div className="modes">{modes.map(([label,Icon],i)=>
            <button type="button" key={label} title={label} aria-label={label} aria-pressed={mode===i} onClick={()=>setMode(i)}><Icon size={15}/></button>)}</div>
        </div>
        <div className={`writing mode-${mode}`}>
          <textarea readOnly={readOnly} ref={field} hidden={mode===2} value={body} aria-label="正文" placeholder="从这里开始写作…" onChange={e=>setBody(e.target.value)} spellCheck={false}/>
          {mode!==0 && <div className="preview-wrap"><Suspense fallback={<p className="rs-state">正在加载预览…</p>}>
            <Preview entry={{...entry,path,body,meta}}/>
          </Suspense></div>}
        </div>
        <div className="edit-foot"><span title={path}>{path}</span><span>{body.replace(/\s/g,'').length} 字</span></div>
      </section>
      {showMeta && <fieldset disabled={readOnly} className="attributes cloud-attributes">
        <h2>{names[kind]}属性</h2>
        {fresh&&<label>文件名<input value={filename} onChange={e=>setFilename(e.target.value)} placeholder={slug||'例如 diary/my-post'}/><small>支持子目录，自动补全 .md</small></label>}
        {(kind==='moments'||kind==='posts')&&<>
          <div className="checks">{toggle('draft','草稿')}{toggle('pinned','置顶')}{kind==='posts'&&toggle('comment','评论',true)}</div>
          {kind==='posts'? <label>发布日期<input type="date" value={read('published')} onChange={e=>{
            const day=e.target.value
            update('published',day)
            if(day && meta.publishedAt) update('publishedAt',day+read('publishedAt').slice(10))
          }}/></label>:
          <label>发布时间<input type="datetime-local" step="1" value={read('published').replace(' ','T')} onChange={e=>{
            const time=e.target.value.replace('T',' ')
            update('published',time.length===16?time+':00':time)
          }}/></label>}
          {kind==='posts'&&input('category','分类','输入或选择分类','categories')}
          <label>标签<input value={tags} placeholder="用逗号分隔" onChange={e=>{
            setTags(e.target.value)
            update('tags',e.target.value.split(/[,，]/).map(s=>s.trim()).filter(Boolean))
          }}/></label>
        </>}
        {(kind==='posts'||kind==='spec')&&<label>摘要<textarea rows={3} value={read('description')} placeholder="简短描述内容" onChange={e=>update('description',e.target.value)}/></label>}
        {kind==='posts'&&<>
          <label>封面<div className="with-action"><input value={read('image')} placeholder="图片地址" onChange={e=>update('image',e.target.value)}/>
            <button className="btn" title="选择封面" type="button" onClick={()=>selectImage('cover')}><ImagePlus size={16}/></button></div></label>
          <details><summary>更多选项</summary>
            {input('publishedAt','精确时间（含时区）','YYYY-MM-DDTHH:mm:ss+08:00')}
            {input('series','系列','系列文件名','series')}
            <datalist id="series">{series.map(s=><option key={s}>{s}</option>)}</datalist>
            <label>系列序号<input type="number" value={read('seriesOrder')} onChange={e=>update('seriesOrder',e.target.value?Number(e.target.value):null)}/></label>
            {input('permalink','固定链接','例如 notes/my-post')}
          </details>
        </>}
        {kind==='moments'&&<>{input('location','地点')}{input('mood','心情图标','Iconify 图标名称')}</>}
        {kind==='series'&&<>
          <label>系列状态<select value={read('status')} onChange={e=>update('status',e.target.value)}><option value="ongoing">连载中</option><option value="completed">已完结</option></select></label>
          {input('defaultCategory','默认分类','','categories')}
        </>}
        <datalist id="categories">{cat.map(c=><option key={c}>{c}</option>)}</datalist>
        {!readOnly && !fresh && kind!=='spec' && <button type="button" className="archive" onClick={archive}><Archive size={15}/>{cloud?'删除并提交':'移至回收目录'}</button>}
      </fieldset>}
    </fieldset>
    <dialog ref={dialog} className="picker" onClick={e=>{if(e.target===dialog.current) dialog.current.close()}}>
      <div><button className="icon-button picker-x" type="button" aria-label="关闭媒体库" onClick={()=>dialog.current?.close()}><X size={19}/></button>
        {picker && <MediaPanel notify={notify} onPick={url=>{
          dialog.current?.close()
          if(picker==='cover') update('image',url)
          else insert(`![](${url})`)
        }}/>}
      </div>
    </dialog>
  </form>
}
