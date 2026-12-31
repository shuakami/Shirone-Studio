import {Facet, StateEffect, StateField, type EditorState, type Range} from '@codemirror/state'
import {Decoration, EditorView, WidgetType, type DecorationSet} from '@codemirror/view'
import {syntaxTree} from '@codemirror/language'
import {md} from '../Preview'

type Block = {from:number; to:number; html:string; kind:string; fence?:string}
type LiveState = {blocks:Block[]; decorations:DecorationSet; path:string; focused:boolean}
export const changePath = StateEffect.define<string>()
export const liveFocus = StateEffect.define<boolean>()

// Parse the whole document so nested directives, references and definitions retain context.
// Use token line maps rather than converting rendered HTML back to Markdown.
function blocksFor(state:EditorState, path:string, previous:Block[] = []) {
  const blocks:Block[] = []
  const {doc} = state
  const env = {path}
  // Highlighting long, unchanged code samples is expensive on a phone.
  const fences = new Map(previous.flatMap(b=>b.fence ? [[b.fence,b.html] as const] : []))
  try {
    const tokens = md.parse(doc.toString(),env)
    for (let i=0; i<tokens.length; i++) {
      const token = tokens[i]
      if (token.level!==0 || token.nesting<0 || !token.map) continue
      let end = i+1
      if (token.nesting===1) {
        while (end<tokens.length && tokens[end].level!==0) end++
        end++
      }
      // Text, lists and quotes stay directly editable, including their inline formatting.
      const section = tokens.slice(i,end)
      const simple = section.every(t=>t.type==='inline'
        ? t.children?.every(c=>/^(text|softbreak|hardbreak|code_inline|(em|strong|link|s)_(open|close))$/.test(c.type))
        : /^(heading|paragraph|ordered_list|bullet_list|blockquote|list_item)_(open|close)$/.test(t.type) && !t.attrGet('data-label'))
      if (!simple) {
        const from = doc.line(token.map[0]+1).from
        let last = Math.min(token.map[1],doc.lines)
        while (last>token.map[0]+1 && !doc.line(last).length) last--
        const to = doc.line(last).to
        if (to>from) {
          const fence = token.type==='fence' ? doc.sliceString(from,to) : undefined
          const html = (fence && fences.get(fence)) || md.renderer.render(section,md.options,env)
          if (html.trim()) blocks.push({from,to,html,kind:token.type,fence})
        }
      }
      i=end-1
    }
  } catch { /* Keep the source editable even for incomplete or unsupported syntax. */ }
  return blocks
}

class RenderedBlock extends WidgetType {
  constructor(readonly html:string,readonly atEnd:boolean) { super() }
  eq(other:RenderedBlock) { return this.html===other.html && this.atEnd===other.atEnd }
  toDOM(view:EditorView) {
    const wrapper = document.createElement('div')
    wrapper.className = 'live-block'
    const copy = document.createElement('div')
    copy.className = 'pv-copy'
    copy.innerHTML = this.html
    const edit = document.createElement('button')
    edit.type='button'
    edit.className='live-edit'
    edit.textContent='编辑'
    edit.setAttribute('aria-label','编辑此区块')
    wrapper.append(copy,edit)
    if (this.atEnd) {
      const next = document.createElement('button')
      next.type='button'
      next.className='live-continue'
      next.textContent='＋ 继续写'
      next.addEventListener('mousedown',e=>e.preventDefault())
      next.addEventListener('click',()=>{
        const from = view.state.doc.length
        view.dispatch({changes:{from,insert:'\n\n'},selection:{anchor:from+2},scrollIntoView:true,userEvent:'input'})
        view.focus()
      })
      wrapper.append(next)
    }
    wrapper.addEventListener('mousedown',e=>{
      if (e.target===edit) e.preventDefault()
    })
    wrapper.addEventListener('click',e=>{
      if (!(e.target instanceof Element) || (e.target!==edit && e.target.closest('a,button,summary,input,video,audio'))) return
      const pos = view.posAtDOM(wrapper)
      const block = view.state.field(liveField).blocks.find(b=>b.from<=pos && b.to>=pos)
      if (!block) return
      const first = view.state.doc.lineAt(block.from)
      const anchor = first.to<block.to ? first.to+1 : first.from
      view.dispatch({selection:{anchor}, scrollIntoView:true})
      view.focus()
    })
    return wrapper
  }
}

const marks:Record<string,string> = {StrongEmphasis:'bold', Emphasis:'italic', InlineCode:'code', Link:'link', Strikethrough:'strike'}
function decorate(state:EditorState, blocks:Block[], focused:boolean) {
  const ranges:Range<Decoration>[] = []
  const {from,to} = state.selection.main
  const touches = (start:number,end:number)=>focused && from<=end && to>=start
  for (const block of blocks) {
    const widget = new RenderedBlock(block.html,block.to===state.doc.length &&
      (!block.fence || /\n[ \t]*(?:`{3,}|~{3,})[ \t]*$/.test(block.fence)))
    if (touches(block.from,block.to)) {
      const first = state.doc.lineAt(block.from).number
      const last = state.doc.lineAt(block.to).number
      for (let n=first;n<=last;n++) {
        ranges.push(Decoration.line({class:'live-source'}).range(state.doc.line(n).from))
      }
      ranges.push(Decoration.widget({widget,block:true,side:1}).range(block.to))
    } else ranges.push(Decoration.replace({widget,block:true}).range(block.from,block.to))
  }
  let index = 0
  syntaxTree(state).iterate({enter(node){
    const {name,from:start,to:end} = node
    if (name==='Document') return
    while (index<blocks.length && blocks[index].to<start) index++
    const block = blocks[index]
    if (block && start>=block.from && end<=block.to) return false
    if (/^ATXHeading[1-6]$/.test(name)) {
      ranges.push(Decoration.line({class:'live-h'+name.slice(-1)}).range(state.doc.lineAt(start).from))
    }
    if (name==='ListMark') {
      const bullet=/^[-*+]$/.test(state.sliceDoc(start,end))
      ranges.push(Decoration.mark({class:bullet?'live-bullet':'live-number'}).range(start,end))
    }
    if (name==='QuoteMark') {
      ranges.push(Decoration.line({class:'live-quote'}).range(state.doc.lineAt(start).from))
    }
    if (marks[name] && end>start) ranges.push(Decoration.mark({class:'live-'+marks[name]}).range(start,end))
    if (!/^(HeaderMark|QuoteMark|EmphasisMark|StrikethroughMark|CodeMark|LinkMark|URL|LinkTitle)$/.test(name) || end<=start) return
    const parent = node.node.parent
    if (!parent || (name==='URL' && parent.name!=='Link')) return
    // Reveal Markdown only while editing its punctuation, not the entire current line.
    const prefix=name==='HeaderMark' || name==='QuoteMark'
    const editing=focused && (prefix ? from>=start && from<=end :
      from<end && to>start || (parent.name==='Link' && from>parent.from && from<parent.to))
    if (editing) {
      ranges.push(Decoration.mark({class:'live-marker'}).range(start,end))
    } else {
      const space = prefix && state.sliceDoc(end,end+1)===' '
      ranges.push(Decoration.replace({}).range(start,end+Number(space)))
    }
  }})
  return Decoration.set(ranges,true)
}

const liveField = StateField.define<LiveState>({
  create(state) {
    const path = state.facet(documentPath)
    const blocks = blocksFor(state,path)
    return {blocks,path,focused:false,decorations:decorate(state,blocks,false)}
  },
  update(current,tr) {
    let {blocks,path,focused} = current
    for (const effect of tr.effects) {
      if (effect.is(changePath)) path=effect.value
      if (effect.is(liveFocus)) focused=effect.value
    }
    if (tr.docChanged || path!==current.path) blocks=blocksFor(tr.state,path,path===current.path?blocks:[])
    else if (!tr.selection && focused===current.focused && syntaxTree(tr.startState)===syntaxTree(tr.state)) return current
    return {blocks,path,focused,decorations:decorate(tr.state,blocks,focused)}
  },
  provide:field=>EditorView.decorations.from(field,value=>value.decorations)
})

const documentPath = Facet.define<string,string>({combine:values=>values[0]})
export const liveMarkdown = (path:string)=>[
  documentPath.of(path), liveField, EditorView.focusChangeEffect.of((_,active)=>liveFocus.of(active))
]

// Keep structured blocks line-oriented. Ordinary prose uses Markdown paragraphs
// so the same single Enter works in the editor, preview and published article.
function structured(state:EditorState,pos:number) {
  const line=state.doc.lineAt(pos)
  const block=state.field(liveField).blocks.find(b=>b.from<=pos && pos<=b.to)
  if (block && !['paragraph_open','heading_open'].includes(block.kind)) {
    if (pos!==block.to || !/^\s*(?:`{3,}|~{3,}|:{3,}|\$\$)\s*$/.test(line.text) || block.from===line.from) return true
    return false
  }
  let node=syntaxTree(state).resolveInner(pos,-1)
  while (node.parent) {
    if (/^(FencedCode|CodeBlock|Blockquote|ListItem|Table)$/.test(node.name)) return true
    node=node.parent
  }
  return /^\s*(?:`{3,}|~{3,}|:{3,}|\$\$|\||>|(?:[-+*]|\d+[.)])\s)/.test(line.text)
}

export function paragraphBreak(view:EditorView,soft=false) {
  const {state}=view
  const {from,to,empty}=state.selection.main
  const line=state.doc.lineAt(from)
  if (view.composing || state.selection.ranges.length!==1) return false
  const exit=empty && from===line.to && /^(?:>\s*|(?:[-+*]|\d+[.)])\s+)$/.test(line.text)
    && !state.field(liveField).blocks.some(block=>block.from<=from && from<=block.to)
  if (!exit && (!line.text.trim() || structured(state,from))) return false
  const start=exit?line.from:from
  const insert=exit ? (start && state.doc.line(line.number-1).text.trim()?'\n':'') : soft?'  \n':'\n\n'
  view.dispatch({changes:{from:start,to,insert},selection:{anchor:start+insert.length},
    scrollIntoView:true,userEvent:'input.type'})
  return true
}

export function joinParagraph(view:EditorView,backward:boolean) {
  const {state}=view
  const selection=state.selection.main
  if (view.composing || !selection.empty || state.selection.ranges.length!==1) return false
  const pos=selection.from
  const from=backward?pos-2:pos
  if (from<=0 || state.sliceDoc(from,from+2)!=='\n\n' || structured(state,from) ||
    structured(state,from+2) || !state.doc.lineAt(from).text.trim()) return false
  view.dispatch({changes:{from,to:from+2},selection:{anchor:from},scrollIntoView:true,
    userEvent:backward?'delete.backward':'delete.forward'})
  return true
}
