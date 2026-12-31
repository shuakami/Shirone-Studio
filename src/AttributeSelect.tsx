import { usePresence } from './motion'
import {useId, useLayoutEffect, useRef, useState, type RefObject, type KeyboardEvent} from 'react'
import {createPortal} from 'react-dom'
import { Check, ChevronDown, Pencil, Search, X, type StudioIcon } from './icons'
import './attribute-select.css'

type Choice = {value:string; label:string; detail?:string}
type Props = {
  label:string; icon:StudioIcon; options:Choice[]; value:string
  onChange:(value:string)=>void; allowCreate?:boolean
}

export function AttributeSelect({label,icon:Icon,options,value,onChange,allowCreate}:Props) {
  const id=useId()
  const trigger=useRef<HTMLButtonElement>(null)
  const [open,setOpen]=useState(false)
  const menu=usePresence<HTMLDialogElement,boolean>(open || undefined)
  const current=options.find(item=>item.value===value)
  const missing={label:`未找到：${value}`,value}
  return <div className="attribute-select">
    <label htmlFor={id}>{label}</label>
    <button type="button" className="attribute-trigger" id={id} ref={trigger} aria-haspopup="dialog"
      aria-expanded={open} aria-label={label} aria-describedby={id+'-value'}
      onClick={()=>setOpen(true)} onKeyDown={e=>{
        if (e.key==='ArrowDown' || e.key==='ArrowUp') { e.preventDefault();setOpen(true) }
      }}>
      <Icon size={16}/><span id={id+'-value'}>{(current??missing).label}</span><ChevronDown size={16}/>
    </button>
    {menu.item && createPortal(<ChoiceMenu dialog={menu.ref} open={open} key={menu.session} label={label} icon={Icon} anchor={trigger.current!}
      options={current?options:[...options,missing]} value={value} allowCreate={allowCreate}
      close={()=>setOpen(false)} onChange={next=>{setOpen(false);if(next!==value) onChange(next)}}/>,document.body)}
  </div>
}

// The dialog is in the browser's top layer, outside the scrolling attributes panel.
function ChoiceMenu({open,dialog,label,icon:Icon,options,value,allowCreate,anchor,close,onChange}:Props & {
  dialog:RefObject<HTMLDialogElement|null>; open:boolean; anchor:HTMLButtonElement; close:()=>void
}) {
  const list=useRef<HTMLDivElement>(null)
  const input=useRef<HTMLInputElement>(null)
  const [query,setQuery]=useState('')
  const [creating,setCreating]=useState(false)
  const search=options.length>5 || options.some(item=>item.detail)
  const needle=query.trim().toLowerCase()
  const visible=options.filter(item=>!needle || `${item.label} ${item.detail??''}`.toLowerCase().includes(needle))
  const startOnBackdrop=useRef(false)
  useLayoutEffect(()=>{
    if (!open) return
    const modal=dialog.current!
    const viewport=window.visualViewport
    // Recompute after rotation or when a virtual keyboard reduces the visible area.
    function position() {
      const width=viewport?.width??window.innerWidth
      const height=viewport?.height??window.innerHeight
      const x=viewport?.offsetLeft??0
      const y=viewport?.offsetTop??0
      // The choices take the place of the property panel without changing its scroll position.
      const panel=anchor.closest('.attributes')?.getBoundingClientRect()
      const full=width<=700 || (width<=1024 && matchMedia('(pointer:coarse)').matches)
      const w=full?width:Math.min(width-24,panel?.width??350)
      const left=full?x:Math.max(x+12,Math.min(panel?.left??x+width-w-24,x+width-w-12))
      const top=Math.max(y+12,Math.min(panel?.top??54,y+height-200))
      modal.classList.toggle('as-sheet',full)
      Object.assign(modal.style,{
        width:`${w}px`,left:`${left}px`,
        maxHeight:`${full?Math.min(height-12,Math.max(350,height*.78)):y+height-top-16}px`,
        top:full?'auto':`${top}px`,
        bottom:full?`${window.innerHeight-y-height}px`:'auto',
      })
    }
    position()
    modal.showModal()
    const selected=list.current?.querySelector<HTMLButtonElement>('[aria-selected=true]')
    selected?.focus({preventScroll:true})
    viewport?.addEventListener('resize',position)
    viewport?.addEventListener('scroll',position)
    window.addEventListener('resize',position)
    return ()=>{
      viewport?.removeEventListener('resize',position)
      viewport?.removeEventListener('scroll',position)
      window.removeEventListener('resize',position)
      modal.close()
      anchor.focus({preventScroll:true})
    }
  },[anchor,open,dialog])
  useLayoutEffect(()=>{
    if(creating) input.current?.focus()
    else if(list.current) {
      list.current.scrollTop=0
      if(!query) list.current.querySelector('[aria-selected=true]')?.scrollIntoView({block:'nearest'})
    }
  },[creating,query])

  function keys(e:KeyboardEvent<HTMLDialogElement>){
    if(e.nativeEvent.isComposing) return
    if((e.ctrlKey || e.metaKey) && ['s','k'].includes(e.key.toLowerCase())){
      e.preventDefault()
      e.stopPropagation()
      return
    }
    if(e.key==='Enter' && e.target===input.current){
      e.preventDefault()
      if(creating) { if(query.trim()) onChange(query.trim()) }
      else if(visible.length) onChange(visible[0].value)
      return
    }
    if(creating || !['ArrowDown','ArrowUp','Home','End'].includes(e.key)) return
    if(e.target===input.current && ['Home','End'].includes(e.key)) return
    e.preventDefault()
    const items=Array.from(list.current!.querySelectorAll<HTMLButtonElement>('[role=option]'))
    const i=items.indexOf(e.target as HTMLButtonElement)
    const next=e.key==='Home'?0:e.key==='End'?items.length-1:
      e.key==='ArrowUp'?(i<=0?items.length-1:i-1):(i+1)%items.length
    items[next]?.focus()
  }
  const title=creating?'新建分类':label
  return <dialog ref={dialog} inert={!open} aria-hidden={!open} className="attribute-menu" aria-label={title}
    onKeyDown={keys} onCancel={e=>{e.preventDefault();close()}}
    onPointerDown={e=>{startOnBackdrop.current=e.target===e.currentTarget}}
    onClick={e=>{if(startOnBackdrop.current && e.target===e.currentTarget) close()}}>
    <div className="choice-panel">
      <header><Icon size={17}/><strong>{title}</strong>
        <button type="button" className="icon-button" aria-label="关闭选择器" onClick={close}><X size={18}/></button>
      </header>
      {(creating || search) && <div className="choice-search">
        {!creating && <Search size={16}/>}
        <input ref={input} aria-label={creating?'新分类名称':`搜索${label}`} autoComplete="off"
          placeholder={creating?'输入新分类名称':`搜索${label}`} value={query} onChange={e=>setQuery(e.target.value)}/>
        {query && <button type="button" className="icon-button" aria-label="清空输入" onClick={()=>{setQuery('');input.current?.focus()}}><X size={15}/></button>}
      </div>}
      {creating ? <footer>
        <button type="button" className="btn" onClick={()=>{setCreating(false);setQuery('')}}>返回</button>
        <button type="button" className="btn primary" disabled={!query.trim()} onClick={()=>onChange(query.trim())}>使用分类</button>
      </footer> : <>
        <div className="choice-list" role="listbox" aria-label={label} ref={list}>
          {visible.map(item=><button type="button" role="option" className="choice-row" key={item.value}
            aria-selected={item.value===value} onClick={()=>onChange(item.value)}>
            <span>{item.label}{item.detail && <small>{item.detail}</small>}</span>
            {item.value===value && <Check size={17}/>}
          </button>)}
          {!visible.length && <p role="status">没有匹配的选项</p>}
        </div>
        {allowCreate && <footer>
          <button type="button" className="choice-create" onClick={()=>setCreating(true)}><Pencil size={16}/>新建分类</button>
        </footer>}
      </>}
    </div>
  </dialog>
}
