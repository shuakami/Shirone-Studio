import { usePresence } from './motion'
import { createContext, useCallback, useContext, useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from 'react'
import { CircleAlert, FilePenLine, Trash2, X, type StudioIcon } from './icons'
import './confirm.css'

type Question = {
  title:string
  message:ReactNode
  details?:ReactNode
  accept:string
  cancel?:string
  tone:'primary'|'danger'|'warning'
  icon?:StudioIcon
}
type Confirm = (question:Question)=>Promise<boolean>
const Context = createContext<Confirm|null>(null)

export function useConfirm() {
  const confirm = useContext(Context)
  if (!confirm) throw new Error('请在 ConfirmProvider 中使用确认框。')
  return confirm
}

export function ConfirmProvider({children}:{children:ReactNode}) {
  const [question,setQuestion] = useState<Question>()
  const modal = usePresence<HTMLDialogElement,Question>(question)
  const pending = useRef<((accepted:boolean)=>void) | null>(null)
  const confirm = useCallback<Confirm>(options=>{
    // A second trigger must never replace the decision that is on screen.
    if (pending.current) return Promise.resolve(false)
    return new Promise<boolean>(resolve=>{
      pending.current = resolve
      setQuestion(options)
    })
  },[])
  useLayoutEffect(()=>()=>{ pending.current?.(false); pending.current=null },[])

  function finish(accepted:boolean) {
    const resolve = pending.current
    pending.current = null
    setQuestion(undefined)
    resolve?.(accepted)
  }
  return <Context.Provider value={confirm}>
    {children}
    {modal.item && <ConfirmDialog dialog={modal.ref} key={modal.session} open={modal.open} question={modal.item} finish={finish}/>}
  </Context.Provider>
}

const icons = {primary:CircleAlert,warning:FilePenLine,danger:Trash2}
function ConfirmDialog({question,finish,dialog,open}:{
  question:Question; finish:(accepted:boolean)=>void; dialog:RefObject<HTMLDialogElement|null>; open:boolean
}) {
  const cancel = useRef<HTMLButtonElement>(null)
  const backdrop = useRef(false)
  const {tone, title, message, details, icon:Icon=icons[tone]} = question
  useLayoutEffect(()=>{
    if (!open) return
    const modal = dialog.current!
    // The native top layer also works when a data form is already open.
    modal.showModal()
    cancel.current?.focus({preventScroll:true})
    function blockShortcuts(event:KeyboardEvent) {
      if ((event.ctrlKey || event.metaKey) && ['s','k'].includes(event.key.toLowerCase())) {
        event.preventDefault()
        event.stopPropagation()
      }
      if (event.key==='Escape') event.stopPropagation()
    }
    window.addEventListener('keydown',blockShortcuts,true)
    return ()=>{
      window.removeEventListener('keydown',blockShortcuts,true)
      modal.close()
    }
  },[dialog,open])
  return <dialog inert={!open} aria-hidden={!open} className="studio-confirm" data-tone={tone} ref={dialog} role="alertdialog"
    aria-modal="true" aria-labelledby="confirm-title" aria-describedby={details?'confirm-message confirm-details':'confirm-message'}
    onCancel={event=>{event.preventDefault();finish(false)}}
    onPointerDown={event=>{backdrop.current=event.target===event.currentTarget}}
    onClick={event=>{if (backdrop.current && event.target===event.currentTarget) finish(false)}}>
    <div className="confirm-card">
      <div className="confirm-body">
        <header>
          <span className="confirm-icon"><Icon size={22} aria-hidden="true"/></span>
          <h2 id="confirm-title">{title}</h2>
          <button type="button" className="icon-button" aria-label="关闭确认框" onClick={()=>finish(false)}><X size={18}/></button>
        </header>
        <div id="confirm-message">{message}</div>
        {details && <div id="confirm-details">{details}</div>}
      </div>
      <footer>
        <button type="button" className="btn confirm-cancel" ref={cancel} onClick={()=>finish(false)}>{question.cancel || '取消'}</button>
        <button type="button" className="btn confirm-accept" onClick={()=>finish(true)}>{question.accept}</button>
      </footer>
    </div>
  </dialog>
}
