import { useCloud } from './Cloud'
import { useEffect, useState, useRef } from 'react'
import { ArrowDownWideNarrow, FileSearch, PenLine, MessagesSquare, LibraryBig, Search, Pin, SlidersHorizontal, X,
  LockKeyhole } from './icons'
import { names, postCategory, titleOf, type Kind, type Library, type Entry } from './api'

export function Collection({library,kind,open,create}:{library:Library,kind:Kind,open:(entry:Entry)=>void,create:(kind:Kind)=>void}) {
  const cloud=useCloud()
  const [query,setQuery] = useState('')
  const [filter,setFilter] = useState('全部')
  const [category,setCategory] = useState('')
  const [reverse,setReverse] = useState(false)
  const search=useRef<HTMLInputElement>(null)
  const publishable=kind==='posts'||kind==='moments'
  const CreateIcon=kind==='series'?LibraryBig:kind==='moments'?MessagesSquare:PenLine
  const name=names[kind]
  const all=library.entries.filter(e=>e.path.startsWith(`content/${kind}/`))
  const members=new Map<string,number>()
  if(kind==='series') for(const e of library.entries) {
    if(!e.path.startsWith('content/posts/') || e.error || e.meta.draft) continue
    const slug=String(e.meta.series??'').trim()
    if(slug) members.set(slug,(members.get(slug)??0)+1)
  }
  const categories=Array.from(new Set(all.map(e=>postCategory(e,library)).filter(Boolean)))
  const draftCount=all.filter(e=>e.meta.draft).length
  const status=(e:Entry)=>e.error?'异常':kind==='series'?e.meta.status==='completed'?'已完结':'连载中':e.meta.draft?'草稿':'可发布'
  const tabs=publishable?['全部','可发布','草稿']:kind==='series'?['全部','连载中','已完结']:['全部']
  const sorted = all.filter(e=>(filter==='全部'||filter===status(e))&&(!category || postCategory(e,library)===category)
    && [e.path,e.meta.title,e.meta.tags,e.meta.category,e.body].join(' ').toLowerCase().includes(query.trim().toLowerCase()))
    .sort((a,b)=>{
      const time=(e:Entry)=>String(e.meta.publishedAt||e.meta.published||'')
      const pin=(e:Entry)=>Number(Boolean(e.meta.pinned))
      return pin(b)-pin(a) || (reverse?-1:1)*(time(b).localeCompare(time(a))||titleOf(a).localeCompare(titleOf(b),'zh-CN'))
    })
  useEffect(()=>{
    const focus=(e:KeyboardEvent)=>{
      if((e.ctrlKey||e.metaKey)&&e.key.toLowerCase()==='k' && search.current?.offsetWidth){
        e.preventDefault(); search.current.focus()
      }
    }
    window.addEventListener('keydown',focus)
    return ()=>window.removeEventListener('keydown',focus)
  },[])
  return <>
    <section className="hero">
      <div>
        <h1 className="page-title">{kind==='moments'?'动态（说说）':name}{kind!=='spec'?'管理':''}</h1>
        <p className="collection-counts">{publishable?<><span>共 {all.length} {kind==='moments'?'条说说':'篇文章'}</span><span>{all.filter(e=>status(e)==='可发布').length} 可发布</span><span>{draftCount} 草稿</span></>:kind==='series'?`共 ${all.length} 个系列`:`共 ${all.length} 个页面`}</p>
        {kind==='moments' && <p>说说在博客的「动态」页 /moments/ 按时间展示，可按标签筛选。</p>}
        {kind==='series' && <p>系列单独显示在 /series/。在文章属性中选择「所属系列」即可收录文章。</p>}
      </div>
      {kind!=='spec' && (!cloud || cloud.workspace.writable && !cloud.expired) && <button className="btn primary" onClick={()=>create(kind)}><CreateIcon size={17}/>新建{name}</button>}
    </section>
    <section className={`collection collection-${kind}`}>
      <div className="tools">
        <div className="tabs">{tabs.map(item=><button key={item} aria-pressed={item===filter} onClick={()=>setFilter(item)}>{item}</button>)}</div>
        <div className="filters">
          <div className="finder">
            <Search size={16}/>
            <input ref={search} aria-label={'搜索'+name} placeholder={'搜索'+name+'…'} value={query} onChange={e=>setQuery(e.target.value)}/>
            {query?<button onClick={()=>setQuery('')} aria-label="清空搜索"><X size={15}/></button>:<kbd>Ctrl K</kbd>}
          </div>
          {kind==='posts' && <div className="category"><SlidersHorizontal size={15}/>
            <select aria-label="筛选分类" value={category} onChange={e=>setCategory(e.target.value)}>
              <option value="">全部分类</option>{categories.map(cat=><option key={cat}>{cat}</option>)}
            </select></div>}
        </div>
      </div>
      <div className="data-grid column-names">
        {kind==='posts' && <span className="row-index-heading" aria-hidden="true"/>}
        <span>{kind==='moments'?'说说内容':`${name}标题`}</span>
        <span className="col-group">{kind==='moments'?'地点':kind==='spec'?'文件名':kind==='series'?'默认分类':'分类'}</span>
        {publishable?<button className="date-sort" onClick={()=>setReverse(!reverse)}>发布日期<ArrowDownWideNarrow size={13} style={{transform:reverse?'scaleY(-1)':''}}/></button>:<span>{kind==='series'?'关联文章（非草稿）':''}</span>}
        <span>{kind!=='spec'?'状态':''}</span>
      </div>
      {sorted.map((e,rowIndex)=>{
        const label = status(e)
        const path=e.path.split('/').slice(2).join('/')
        const group=kind==='spec'?path:kind==='moments'?e.meta.location:kind==='posts'?postCategory(e,library)||'未分类':e.meta.defaultCategory
        return <button className="data-grid data-row" key={e.path} disabled={!!e.error} title={e.error||path} onClick={()=>open(e)}>
          {kind==='posts' && <span className="row-index" aria-hidden="true">{String(rowIndex+1).padStart(2,'0')}</span>}
          <span className="item-name">
            {!!e.meta.pinned && <Pin size={14} className="pinned" trigger="none"/>}
            {!!(e.meta.encrypted||e.meta.password)&&<LockKeyhole size={14}/>}
            <span>{e.error?`${path}：${e.error}`:titleOf(e)}</span>
          </span>
          <span className="col-group">{String(group||'—')}</span>
          <span className="date">{kind==='series'?`${members.get(path.replace(/\.md$/,''))??0} 篇`:String(e.meta.published||'').slice(0,10)}</span>
          {kind!=='spec'?<span className={'status'+(e.error?' invalid':e.meta.draft||label==='连载中'?' draft':'')}>{label}</span>:<span/>}

        </button>
      })}
      {!sorted.length && <div className="empty"><FileSearch size={32}/>{all.length?'没有匹配的内容':`还没有${name}`}
        {all.length>0 && <button className="btn" onClick={()=>{setCategory('');setFilter('全部');setQuery('')}}>清除筛选</button>}
      </div>}
    </section>
  </>
}
