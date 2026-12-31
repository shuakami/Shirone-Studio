import { usePresence, useSheetMotion } from './motion'
import { createPortal } from 'react-dom'
import { useCloud } from './Cloud'
import { useConfirm } from './Confirm'
import { lazy, Suspense, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { CaretDownIcon, CornersOutIcon, CornersInIcon, TextAaIcon, Archive, ArrowLeft, Ellipsis,
  Bold, Code2, FilePenLine, FileText, Heading2, Picture, Italic,
  Link2, List, X, Quote, Settings2, CircleAlert, Sparkles,
  Blocks, Undo2, Redo2, LibraryBig, CircleDot } from './icons'
import type {EditorState} from '@codemirror/state'
import { type Entry, type Kind, type Library, names, post, titleOf } from './api'
import { MediaPanel } from './Resources'
import { CategoryField } from './CategoryField'
import { AttributeSelect } from './AttributeSelect'
import type {LiveActions,Section} from './LiveEditor'
import './editor.css'

const ReadOnlyArticle = lazy(() => import('./Preview').then(module => ({default:module.ReadOnlyArticle})))
const LiveEditor = lazy(()=>import('./LiveEditor'))

type Props = {
  toolbar:HTMLDivElement; entry:Entry; library:Library; kind:Kind; fromOverview:boolean; close:()=>void; onDirty:(dirty:boolean)=>void
  notify:(message:string)=>void; onSaved:(entry:Entry)=>void; onArchived:()=>void
}
const modes = [['live','即时',Sparkles],['source','源码',FilePenLine]] as const
type Mode = typeof modes[number][0]
const snippets = [
  ['提示框',':::tip[提示]\n','\n:::','提示内容'],
  ['注意事项',':::warning[注意]\n','\n:::','注意事项'],
  ['折叠面板',':::details[展开查看]\n','\n:::','折叠内容'],
  ['标签页',':::tabs\n== 标签一\n','\n== 标签二\n第二页内容\n:::','第一页内容'],
  ['步骤',':::steps[步骤]\n1. ','\n2. 第二步\n:::','第一步'],
  ['GitHub 卡片','::github{repo="','"}','LyraVoid/Shirone'],
  ['表格','| 名称 | 说明 |\n| --- | --- |\n| ',' | 内容 |','示例'],
  ['公式','$$\n','\n$$','E = mc^2'],
  ['流程图','```mermaid\nflowchart LR\n  ','\n```','A[开始] --> B[结束]'],
] as const
const tools = [
  ['二级标题',Heading2,'## ','','标题'],['加粗',Bold,'**','**','粗体'],['斜体',Italic,'*','*','斜体'],
  ['引用',Quote,'> ','','引用'],['列表',List,'- ','','列表项'],['代码块',Code2,'```\n','\n```','代码'],['链接',Link2,'[','](https://)','链接文字']
] as const
export function Editor({toolbar,entry,library,kind,fromOverview,close,onDirty,notify,onSaved,onArchived}:Props){
  const cloud = useCloud()
  const confirm = useConfirm()
  const readOnly = !!cloud && (!cloud.workspace.writable || !!cloud.expired || cloud.leaving)
  const fresh = entry.revision===null
  const [meta,setMeta]=useState(entry.meta)
  const originalText=entry.body.replaceAll('\r\n','\n')
  const [body,setBody]=useState(originalText)
  const [filename,setFilename]=useState('')
  const [tags,setTags]=useState(Array.isArray(meta.tags)?meta.tags.join('，'):'')
  const [mode,setMode]=useState<Mode>(readOnly?'source':'live')
  const [sections,setSections]=useState<Section[]>([])
  const [focusMode,setFocusMode]=useState(false)
  const [serif,setSerif]=useState(localStorage.getItem('studio-serif')==='true')
  const [size,setSize]=useState(()=>Math.max(14,Math.min(24,Number(localStorage.getItem('studio-text-size')) || 17)))
  const [moreTools,setMoreTools]=useState(false)
  const [showMeta,setShowMeta]=useState(false)
  const sheet=useSheetMotion()
  const metaButton=useRef<HTMLButtonElement>(null)
  const {ref:metaPanel,item:renderMeta}=usePresence<HTMLDivElement,boolean>(showMeta || undefined)
  const [busy,setBusy] = useState(false)
  const [error,setError]=useState('')
  const [picker,setPicker]=useState<'body'|'cover'|'moment'>()
  const dialog=useRef<HTMLDialogElement>(null)
  const field=useRef<HTMLTextAreaElement>(null)
  const live=useRef<LiveActions>(null)
  const cursor=useRef({start:0,end:0})
  const savedState=useRef<EditorState|null>(null)
  const form=useRef<HTMLFormElement>(null)
  function closeMeta() {
    setShowMeta(false)
    metaButton.current?.focus({preventScroll:true})
  }
  useEffect(()=>{
    if (!showMeta) return
    const panel=metaPanel.current
    panel?.focus({preventScroll:true})
    function dismiss(e:PointerEvent) {
      if (!(e.target instanceof Element) || e.target.closest('dialog,.meta-toggle,.attributes,.edit-head')) return
      if (e.target.closest('.sheet') && matchMedia('(min-width:960px)').matches) return
      setShowMeta(false)
    }
    function escape(e:KeyboardEvent) {
      if (e.key==='Escape' && !e.isComposing && !document.querySelector('dialog[open],:popover-open')) closeMeta()
    }
    document.addEventListener('pointerdown',dismiss)
    document.addEventListener('keydown',escape)
    return ()=>{
      document.removeEventListener('pointerdown',dismiss)
      document.removeEventListener('keydown',escape)
    }
  },[showMeta])
  const read=(key:string)=>String(meta[key]??'')
  const series=library.entries.filter(e=>!e.error && /^content\/series\/[^/]+\.md$/.test(e.path))
    .map(e=>({slug:e.path.slice('content/series/'.length,-3),title:titleOf(e)}))
  const pictures:{src:string;alt?:string}[]=Array.isArray(meta.images)?meta.images:[]
  const cat=Array.from(new Set(library.entries.filter(e=>!e.error).flatMap(e=>[e.meta.category,e.meta.defaultCategory])
    .filter((c):c is string=>typeof c==='string' && !!c.trim()).map(c=>c.trim()))).sort((a,b)=>a.localeCompare(b,'zh-CN'))
  const currentSeries=library.entries.find(e=>!e.error && e.path===`content/series/${read('series').trim()}.md`)
  const slug=filename.trim().replace(/\.mdx?$/,'') || (kind==='moments'?read('published'):read('title')).toLowerCase()
    .replace(/[^a-z0-9\u3400-\u9fff_-]+/gi,'-').replace(/^-+|-+$/g,'').slice(0,75)
  const path=fresh?`content/${kind}/${slug}.md`:entry.path
  const caption=read('title') || (fresh?'新建'+names[kind]:titleOf(entry))
  const dirty=body!==originalText || (fresh&&!!filename) || JSON.stringify(meta)!==JSON.stringify(entry.meta)
  useEffect(()=>onDirty(dirty),[dirty,onDirty])
  useEffect(()=>{
    const saveKey=(e:KeyboardEvent)=>{
      if (e.key==='Escape' && !e.isComposing && !document.querySelector('dialog[open],:popover-open')) setFocusMode(false)
      if((e.ctrlKey||e.metaKey)&&e.key.toLowerCase()==='s'){
        e.preventDefault()
        if(!dialog.current?.open) form.current?.requestSubmit()
      }
    }
    window.addEventListener('keydown',saveKey)
    return ()=>window.removeEventListener('keydown',saveKey)
  },[])
  const update=(key:string,value:unknown)=>setMeta(old=>({...old,[key]:value===''?null:value}))
  useLayoutEffect(()=>{
    field.current?.setSelectionRange(cursor.current.start,cursor.current.end)
  },[mode])
  function changeMode(next:Mode) {
    if (mode===next) return
    if (field.current) cursor.current={start:field.current.selectionStart,end:field.current.selectionEnd}
    setMode(next)
  }
  function insert(before:string,after='',example=''){
    if (mode==='live') return live.current?.insert(before,after,example)
    const start=field.current?.selectionStart??body.length
    const end=field.current?.selectionEnd??start
    const text=body.slice(start,end)||example
    setBody(body.slice(0,start)+before+text+after+body.slice(end))
    requestAnimationFrame(()=>{
      field.current?.focus()
      field.current?.setSelectionRange(start+before.length,start+before.length+text.length)
    })
  }
  async function save(){
    if(busy || readOnly) return
    setError('')
    if(fresh && !slug){setFocusMode(false);setShowMeta(true);setError('请先填写文件名。');return}
    setBusy(true)
    try {
      const patch=Object.fromEntries(Object.entries(meta).filter(([key,val])=>fresh||val!==entry.meta[key]))
      const text=originalText===body?entry.body:entry.body.includes('\r\n')?body.replaceAll('\n','\r\n'):body
      const saved=await post<Entry>('/api/save',{path,meta:patch,body:text,revision:entry.revision})
      setMeta(saved.meta);setBody(saved.body.replaceAll('\r\n','\n'));onSaved(saved);onDirty(false)
      notify(cloud?'已提交到 '+cloud.workspace.branch:saved.meta.draft?'草稿已保存到本地':'已保存到本地内容库')
    } catch(e){ setError((e as Error).message);setShowMeta(false) }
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
  function selectImage(target:'cover'|'body'|'moment'){
    setPicker(target)
    dialog.current?.showModal()
  }
  const input=(key:string,label:string,placeholder='')=>
    <label>{label}<input value={read(key)} placeholder={placeholder} onChange={e=>update(key,e.target.value)}/></label>
  const toggle=(key:string,label:string,defaultValue=false)=>{
    const checked=Boolean(meta[key]??defaultValue)
    return <button type="button" className="property-switch" role="switch" aria-checked={checked} onClick={()=>update(key,!checked)}>
      {label}<span className="switch-track" aria-hidden="true"><span/></span>
    </button>
  }
  return <form id="editor-form" className={'editor'+(focusMode?' focused':'')+(serif?' serif':'')} ref={form}
    style={{'--text-size':size+'px'} as React.CSSProperties} onSubmit={e=>{e.preventDefault();void save()}}>
    {createPortal(<div className="edit-head">
      <button type="button" className="icon-button" aria-label={fromOverview?'返回概览':'返回列表'} onClick={close} disabled={busy}><ArrowLeft size={20}/></button>
      <div className="edit-caption">
        <h1>{mode==='live' && !readOnly ? <button type="button" className="section-trigger" aria-label="文章大纲"
          title="文章大纲" popoverTarget="sections" onClick={()=>{setShowMeta(false);setSections(live.current?.outline() ?? [])}}>
          <span>{caption}</span><CaretDownIcon size={13}/>
        </button> : caption}</h1>
        <span className="save-label">{dirty?'未保存':readOnly?'只读':fresh?'':cloud?'已与 GitHub 同步':'已保存到本地'}</span>
      </div>
      <nav className="section-menu" aria-label="文章大纲" popover="auto" id="sections">
        <button type="button" popoverTarget="sections" popoverTargetAction="hide"
          onClick={()=>form.current?.querySelector('.preview-wrap')?.scrollTo(0,0)}>{caption}</button>
        {sections.map(({line,level,title})=><button key={line} type="button" style={{paddingLeft:12+12*(level-1)}}
          popoverTarget="sections" popoverTargetAction="hide" onClick={()=>live.current?.jump(line)}>{title}</button>)}
        {!sections.length && <p>输入 ## 和空格，添加小节标题</p>}
      </nav>
      <div className="spacer"/>
      <button type="button" className="icon-button type-toggle" title="排版" aria-label="排版" popoverTarget="typography" onClick={()=>setShowMeta(false)}><TextAaIcon size={20}/></button>
      <div popover="auto" id="typography" className="type-menu">
        <div>字号<button type="button" aria-label="缩小字号" disabled={size<=14} onClick={()=>{
          setSize(size-1);localStorage.setItem('studio-text-size',String(size-1))
        }}><span className="size-small">字</span></button><output>{size}</output><button type="button" aria-label="放大字号" disabled={size>=24} onClick={()=>{
          setSize(size+1);localStorage.setItem('studio-text-size',String(size+1))
        }}><span className="size-large">字</span></button></div>
        <div>正文{[false,true].map(value=><button key={String(value)} type="button" aria-pressed={serif===value}
          onClick={()=>{setSerif(value);localStorage.setItem('studio-serif',String(value))}}>{value?'宋体':'黑体'}</button>)}</div>
      </div>
      <button type="button" className="icon-button focus-toggle" title={focusMode?'退出专注':'专注写作'}
        aria-pressed={focusMode} onMouseDown={e=>e.preventDefault()} onClick={()=>{setShowMeta(false);setFocusMode(!focusMode)}}>
        {focusMode?<CornersInIcon size={18}/>:<CornersOutIcon size={18}/>}
      </button>
      <button type="button" className="btn meta-toggle" title="切换属性" aria-label="切换属性" ref={metaButton}
        aria-controls="entry-meta" aria-expanded={showMeta} onClick={()=>{setFocusMode(false);setShowMeta(!showMeta)}}><Settings2 size={16}/><span>属性</span></button>
      {!readOnly && <button className="btn primary" form="editor-form" type="submit" title={cloud?'保存并提交到 '+cloud.workspace.branch+' (Ctrl+S)':'保存到本地 (Ctrl+S)'} disabled={busy}>{busy?'保存中…':cloud?'保存并提交':'保存'}</button>}
    </div>,toolbar)}
    {error&&<div className="error" role="alert"><CircleAlert size={17}/>{error}</div>}
    <fieldset disabled={busy} className="edit-grid">
      <section ref={sheet} className="sheet">
        {kind!=='moments' && mode==='source' && <input readOnly={readOnly} aria-label="标题" className="entry-title" placeholder={`输入${names[kind]}标题`} value={read('title')} onChange={e=>update('title',e.target.value)}/>}
        <div className="editor-tools">
          <div className={moreTools?'formats expanded':'formats'} hidden={readOnly}>
            {tools.map(([label,Icon,before,after,text])=><button key={label} className="icon-button" type="button" title={label} onMouseDown={e=>e.preventDefault()} onClick={()=>insert(before,after,text)}><Icon size={16}/></button>)}
            <button className="icon-button" type="button" title="插入图片" onClick={()=>selectImage('body')}><Picture size={16}/></button>
            <button className="snippet-tool" type="button" title="插入组件" aria-label="插入组件"
              popoverTarget="snippets" onMouseDown={e=>e.preventDefault()}>
              <Blocks size={16}/><span>组件</span>
            </button>
            <button className="icon-button format-more" type="button" aria-label="更多格式" aria-expanded={moreTools}
              onMouseDown={e=>e.preventDefault()} onClick={()=>setMoreTools(!moreTools)}><Ellipsis size={18}/></button>
          </div>
          {!readOnly && <div className="snippet-menu" role="group" aria-label="组件列表" popover="auto" id="snippets">
            {snippets.map(snippet=><button key={snippet[0]} type="button" popoverTarget="snippets"
              popoverTargetAction="hide" onMouseDown={e=>e.preventDefault()} onClick={()=>{
                const start=field.current?.selectionStart ?? cursor.current.start
                const end=field.current?.selectionEnd ?? cursor.current.end
                const before=body.slice(0,start), after=body.slice(end)
                const prefix=!before || before.endsWith('\n\n')?'':before.endsWith('\n')?'\n':'\n\n'
                const suffix=!after || after.startsWith('\n\n')?'':after.startsWith('\n')?'\n':'\n\n'
                insert(prefix+snippet[1],snippet[2]+suffix,snippet[3])
              }}>{snippet[0]}</button>)}
          </div>}
          <div className="modes">{modes.map(([i,label,Icon])=>
            <button type="button" key={label} title={label} aria-label={label} aria-pressed={mode===i} onClick={()=>changeMode(i)}><Icon size={15}/><span>{label}</span></button>)}</div>
        </div>
        <div className="writing">
          {mode==='source' ? <textarea readOnly={readOnly} ref={field} value={body} aria-label="正文" placeholder="从这里开始写作…" onChange={e=>setBody(e.target.value)} spellCheck={false}/>
          : <div className="preview-wrap" inert={busy}><Suspense fallback={<p className="rs-state">正在加载正文…</p>}>
            {readOnly ? <ReadOnlyArticle entry={{...entry,path,body,meta}} library={library}/>
            : <LiveEditor entry={{...entry,path,body,meta}} library={library} ref={live} cursor={cursor} savedState={savedState} onChange={setBody}
              titleInput={kind==='moments'?undefined:<textarea aria-label="标题" rows={1} placeholder={`输入${names[kind]}标题`} value={read('title')}
                onChange={e=>update('title',e.target.value.replace(/[\r\n]+/g,' '))} onKeyDown={e=>{
                  if(e.key==='Enter' && !e.nativeEvent.isComposing) {e.preventDefault(); live.current?.focus()}
                }}/>}/>}
          </Suspense></div>}
        </div>
        <div className="edit-foot">
          {mode==='live' && !readOnly && <div className="edit-history" onMouseDown={e=>e.preventDefault()}>
            <button type="button" className="icon-button" title="撤销" onClick={()=>live.current?.history('undo')}><Undo2 size={16}/></button>
            <button type="button" className="icon-button" title="重做" onClick={()=>live.current?.history('redo')}><Redo2 size={16}/></button>
          </div>}
          <span className="entry-path" title={path}>{path}</span>
          {mode==='live' && !readOnly ? <span className="enter-help"><kbd>Enter</kbd> 分段 <kbd>Shift</kbd> <kbd>Enter</kbd> 换行</span>
            : <span>{body.replace(/\s/g,'').length} 字符</span>}
        </div>
      </section>
      {renderMeta && <div inert={!showMeta} aria-hidden={!showMeta} className="attributes" id="entry-meta" role="region" aria-label="文稿属性" tabIndex={-1} ref={metaPanel}>
        <header><h2>{names[kind]}属性</h2>
          <button className="icon-button" aria-label="关闭属性" type="button" onClick={closeMeta}><X size={18}/></button>
        </header>
        <fieldset disabled={readOnly} className="property-fields">
        {fresh&&<label>文件名<input value={filename} onChange={e=>setFilename(e.target.value)} placeholder={slug|| (kind==='series'?'例如 my-series':'例如 diary/my-post')}/><small>{kind==='series'?'系列文件名用于关联文章，不支持子目录。':'支持子目录，自动补全 .md'}</small></label>}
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
          {kind==='posts'&&<CategoryField label="分类" options={cat} value={read('category')} fallback={String(currentSeries?.meta.defaultCategory||'')} onChange={v=>update('category',v)}/>}
          <label>标签<input value={tags} placeholder="用逗号分隔" onChange={e=>{
            setTags(e.target.value)
            update('tags',e.target.value.split(/[,，]/).map(s=>s.trim()).filter(Boolean))
          }}/></label>
        </>}
        {(kind==='posts'||kind==='spec')&&<label>摘要<textarea rows={3} value={read('description')} placeholder="简短描述内容" onChange={e=>update('description',e.target.value)}/></label>}
        {kind==='posts'&&<>
          <label>封面<div className="with-action"><input value={read('image')} placeholder="图片地址" onChange={e=>update('image',e.target.value)}/>
            <button className="btn" title="选择封面" type="button" onClick={()=>selectImage('cover')}><Picture size={16}/></button></div></label>
          <AttributeSelect label="所属系列" icon={LibraryBig} value={read('series').trim()}
            options={[{value:'',label:'不属于系列'},...series.map(s=>({value:s.slug,label:s.title,detail:s.slug}))]}
            onChange={value=>{
              update('series',value)
              if (!value) update('seriesOrder',null)
            }}/>
          {read('series') && <label>系列序号<input type="number" step="1" placeholder="留空按发布时间排序" value={read('seriesOrder')} onChange={e=>update('seriesOrder',e.target.value?Number(e.target.value):null)}/></label>}
          <details><summary>更多选项</summary>
            {input('publishedAt','精确时间（含时区）','YYYY-MM-DDTHH:mm:ss+08:00')}
            {input('permalink','固定链接','例如 notes/my-post')}
          </details>
        </>}
        {kind==='moments'&&<>{input('location','地点')}{input('mood','心情图标','Iconify 图标名称')}
          <div className="moment-pictures">
            <strong>动态配图</strong>
            <small>显示在动态的图片画廊中，与正文插图分开。</small>
            {pictures.map((picture,i)=><div className="moment-picture" key={i}>
              <input aria-label={`配图地址 ${i+1}`} placeholder="图片地址" value={picture?.src ?? ''} onChange={e=>update('images',pictures.map((p,n)=>n===i?{...p,src:e.target.value}:p))}/>
              <input aria-label={`配图说明 ${i+1}`} placeholder="图片说明（选填）" value={picture?.alt ?? ''} onChange={e=>update('images',pictures.map((p,n)=>n===i?{...p,alt:e.target.value}:p))}/>
              <button type="button" className="icon-button" aria-label={`移除配图 ${i+1}`} onClick={()=>update('images',pictures.filter((_,n)=>n!==i))}><X size={15}/></button>
            </div>)}
            {!readOnly && <div className="with-action">
              <button type="button" className="btn" onClick={()=>selectImage('moment')}><Picture size={15}/>选图</button>
              <button type="button" className="btn" onClick={()=>update('images',[...pictures,{src:'',alt:''}])}><Link2 size={15}/>添加地址</button>
            </div>}
          </div>
        </>}
        {kind==='series'&&<>
          <small>这里的正文显示在系列详情页顶部。要收录文章，请在文章属性中选择「所属系列」。</small>
          <AttributeSelect label="系列状态" icon={CircleDot} value={read('status')||'ongoing'}
            options={[{value:'ongoing',label:'连载中'},{value:'completed',label:'已完结'}]} onChange={value=>update('status',value)}/>
          <CategoryField label="默认分类" options={cat} value={read('defaultCategory')} onChange={v=>update('defaultCategory',v)}/>
        </>}
        {!readOnly && !fresh && kind!=='spec' && <button type="button" className="archive" onClick={archive}><Archive size={15}/>{cloud?'删除并提交':'移至回收目录'}</button>}
        </fieldset>
      </div>}
    </fieldset>
    <dialog ref={dialog} className="picker" onClick={e=>{if(e.target===dialog.current) dialog.current.close()}}>
      <div><button className="icon-button picker-x" type="button" aria-label="关闭媒体库" onClick={()=>dialog.current?.close()}><X size={19}/></button>
        {picker && <MediaPanel notify={notify} onPick={url=>{
          dialog.current?.close()
          if(picker==='cover') update('image',url)
          else if(picker==='moment') update('images',[...pictures,{src:url,alt:''}])
          else insert(`![](${url})`)
        }}/>}
      </div>
    </dialog>
  </form>
}
