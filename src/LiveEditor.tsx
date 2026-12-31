import {forwardRef, useImperativeHandle, useLayoutEffect, useRef, type ReactNode, type RefObject} from 'react'
import {EditorView, keymap, placeholder} from '@codemirror/view'
import {defaultKeymap, history, historyKeymap, redo, undo} from '@codemirror/commands'
import {Prec, type EditorState} from '@codemirror/state'
import {markdown, markdownLanguage} from '@codemirror/lang-markdown'
import type {Entry, Library} from './api'
import {md, previewClick, previewKey} from './Preview'
import {Article} from './preview/Article'
import {changePath, joinParagraph, liveFocus, liveMarkdown, paragraphBreak} from './preview/live'
import {useRichBlocks} from './preview/rich'
import './live.css'

export type Section = {level:number; title:string; line:number}
export type LiveActions = {
  outline:()=>Section[]
  jump:(line:number)=>void
  insert:(before:string,after:string,example:string)=>void
  focus:()=>void
  history:(action:'undo'|'redo')=>void
}
type Props = {entry:Entry; library:Library; titleInput?:ReactNode; onChange:(body:string)=>void;
  cursor:RefObject<{start:number;end:number}>; savedState:RefObject<EditorState|null>}

function insert(view:EditorView,before:string,after:string,example:string) {
  let {from,to}=view.state.selection.main
  const line=view.state.doc.lineAt(from)
  if (['## ','> ','- '].includes(before) && from===to && line.text.trim()) {
    from=line.from
    to=line.to
    if (line.text.startsWith(before)) {
      view.dispatch({changes:{from,to:from+before.length},userEvent:'delete'})
      view.focus()
      return true
    }
  }
  if (before && before===after && from>=before.length && view.state.sliceDoc(from-before.length,from)===before &&
    view.state.sliceDoc(to,to+after.length)===after) {
    view.dispatch({changes:[{from:from-before.length,to:from},{from:to,to:to+after.length}],
      selection:{anchor:from-before.length,head:to-before.length},userEvent:'delete'})
    view.focus()
    return true
  }
  const text=view.state.sliceDoc(from,to) || example
  const anchor=from+before.length
  view.dispatch({changes:{from,to,insert:before+text+after}, selection:{anchor,head:anchor+text.length},
    scrollIntoView:true,userEvent:'input'})
  view.focus()
  return true
}

export default forwardRef<LiveActions,Props>(function LiveEditor({entry,library,titleInput,onChange,cursor,savedState},ref) {
  const host=useRef<HTMLDivElement>(null)
  const editor=useRef<EditorView|null>(null)
  const path=entry.path.slice(0,entry.path.lastIndexOf('/')+1)
  const initial=useRef({body:entry.body,path})
  useImperativeHandle(ref,()=>({
    focus() { editor.current?.focus() },
    outline() {
      const view=editor.current
      if (!view) return []
      // Parse on demand so code fences are ignored without doing extra work per keystroke.
      const tokens=md.parse(view.state.doc.toString(),{path:initial.current.path})
      const sections:Section[]=[]
      tokens.forEach((token,index)=>{
        if (token.level===0 && token.type==='heading_open' && token.map) {
          sections.push({level:Number(token.tag.slice(1)),title:tokens[index+1].content,line:token.map[0]+1})
        }
      })
      return sections
    },
    jump(line) {
      const view=editor.current
      if (!view) return
      const pos=view.state.doc.line(Math.min(line,view.state.doc.lines)).to
      view.dispatch({selection:{anchor:pos},effects:EditorView.scrollIntoView(pos,{y:'start',yMargin:28})})
      view.focus()
    },
    history(action) {
      const view=editor.current
      if (!view) return
      if (action==='undo') undo(view)
      else redo(view)
      view.focus()
    },
    insert(before,after,example) {
      if (editor.current) insert(editor.current,before,after,example)
    }
  }),[])
  useLayoutEffect(()=>{
    const {body,path}=initial.current
    const {start,end}=cursor.current
    const selection={anchor:Math.min(start,body.length),head:Math.min(end,body.length)}
    const cached=savedState.current
    const view=new EditorView({
      parent:host.current!, doc:body,
      state:cached?.doc.toString()===body ? cached.update({selection,effects:liveFocus.of(false)}).state : undefined,
      selection,
      extensions:[
        history(), markdown({base:markdownLanguage}), EditorView.lineWrapping, liveMarkdown(path),
        EditorView.contentAttributes.of({'aria-label':'正文','spellcheck':'false','autocapitalize':'off'}),
        placeholder('从这里开始写作…'),
        Prec.highest(keymap.of([
          {key:'Enter',run:v=>paragraphBreak(v),shift:v=>paragraphBreak(v,true)},
          {key:'Backspace',run:v=>joinParagraph(v,true)},
          {key:'Delete',run:v=>joinParagraph(v,false)}
        ])),
        keymap.of([
          {key:'Mod-b',run:v=>insert(v,'**','**','粗体')},
          {key:'Mod-i',run:v=>insert(v,'*','*','斜体')},
          ...historyKeymap,...defaultKeymap
        ]),
        EditorView.updateListener.of(update=>{
          if (update.selectionSet || update.docChanged) {
            const {from,to}=update.state.selection.main
            cursor.current={start:from,end:to}
          }
          if (update.docChanged) onChange(update.state.doc.toString())
        })
      ]
    })
    editor.current=view
    return ()=>{savedState.current=view.state;view.destroy();editor.current=null}
  },[cursor,onChange,savedState])
  useLayoutEffect(()=>{
    const view=editor.current!
    if (view.state.doc.toString()!==entry.body) view.dispatch({changes:{from:0,to:view.state.doc.length,insert:entry.body}})
  },[entry.body])
  useLayoutEffect(()=>{
    editor.current!.dispatch({effects:changePath.of(path)})
  },[path])
  useRichBlocks(host)
  return <Article entry={entry} library={library} titleInput={titleInput}>
    <div className="live-body" ref={host} onClick={previewClick} onKeyDown={previewKey}/>
  </Article>
})
