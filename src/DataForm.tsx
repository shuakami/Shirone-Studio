import { useEffect, useLayoutEffect, useState, type RefObject } from 'react'
import { ArrowDown, ArrowUp, Check, ChevronLeft, Picture, Trash2,
  X } from './icons'
import type { Field, Item } from '../server/data-schema.mjs'
import { MediaPanel } from './Resources'
import { useConfirm } from './Confirm'

export function defaults(fields:Field[]):Item {
  const result:Item = {}
  for (const f of fields) {
    if (f.type==='select' && f.options) result[f.key]=Object.keys(f.options)[0]
    if (f.required && ['tags','lines','list'].includes(f.type)) result[f.key]=[]
  }
  return result
}

type Inputs = {
  kind?: string
  fields:Field[]
  item:Item
  update:(value:Item)=>void
  pick:(set:(url:string)=>void)=>void
  readOnly:boolean
}

function autoFavicon(value:string) {
  try {
    const url = new URL(value)
    if (!/^https?:$/.test(url.protocol)) return ''
    return `https://icons.duckduckgo.com/ip3/${url.hostname}.ico`
  } catch { return '' }
}

function InputsGrid({kind,fields,item,update,pick,readOnly}:Inputs) {
  function change(key:string, value:unknown) {
    const next = {...item}
    if (value===undefined) delete next[key]
    else next[key]=value
    update(next)
  }
  const extra = Object.keys(item).filter(key=>!fields.some(f=>f.key===key))
  return <div className="entity-fields">
    {fields.map(f=>{
      const val = item[f.key]
      const set = (value:unknown)=>change(f.key,value)
      const text = String(val??'')
      const input = {'aria-label':f.label, required:f.required, placeholder:f.placeholder}
      const setText = (value:string)=>set(value==='' && !f.required ? undefined : value)
      if (f.type==='boolean') return <label key={f.key} className="entity-check">
        <input type="checkbox" checked={Boolean(val??f.default)} onChange={event=>set(event.target.checked)}/>{f.label}
      </label>
      if (f.type==='list' || f.type==='group') {
        const group = f.type==='group'
        const entries:Item[] = group ? (val ? [val as Item] : []) : Array.isArray(val) ? val : []
        function put(values:Item[]) {
          set(group ? values[0] : values.length || f.required ? values : undefined)
        }
        function move(index:number, dest:number) {
          const next = entries.slice()
          next.splice(dest,0,...next.splice(index,1))
          put(next)
        }
        const noun = f.item || f.label
        return <section className="entity-group" key={f.key}>
          <div className="entity-group-head">
            <strong>{f.label}{!group && `（${entries.length}）`}</strong>
            {!readOnly && (!group || !entries.length) && <button type="button" className="btn"
              onClick={()=>put([...entries,defaults(f.fields!)])}>添加{noun}</button>}
          </div>
          {entries.map((entry,i)=><div className="entity-sub" key={i}>
            {!readOnly && <div className="entity-group-head">
              <span>{group?'':`${noun} ${i+1}`}</span>
              <div className="entity-tools">
                {!group && <>
                  <button type="button" className="icon-button" title={`上移${noun}`} disabled={!i} onClick={()=>move(i,i-1)}><ArrowUp size={15}/></button>
                  <button type="button" className="icon-button" title={`下移${noun}`} disabled={i===entries.length-1} onClick={()=>move(i,i+1)}><ArrowDown size={15}/></button>
                </>}
                <button type="button" className="icon-button entity-remove" title={`移除${noun}`}
                  onClick={()=>put(entries.filter((_,n)=>n!==i))}><Trash2 size={15}/></button>
              </div>
            </div>}
            <InputsGrid kind={kind} fields={f.fields!} item={entry} pick={pick} readOnly={readOnly}
              update={next=>put(entries.map((value,n)=>n===i?next:value))}/>
          </div>)}
        </section>
      }
      const wide = ['textarea','tags','lines'].includes(f.type)
      const list = f.type==='tags' || f.type==='lines'
      const selection = f.type==='category'
      return <div key={f.key} className={'entity-control'+(wide?' wide':'')}>
        <span>{f.label}{f.required && !list && <b aria-hidden="true"> *</b>}</span>
        {f.type==='select' ? <select {...input} value={text} onChange={event=>set(event.target.value)}>
          {(!text || !Object.hasOwn(f.options!,text)) && <option value={text}>{text||'请选择'}</option>}
          {Object.entries(f.options!).map(([value,label])=><option key={value} value={value}>{label}</option>)}
        </select>
        : f.type==='number' ? <input {...input} type="number" min={f.min} max={f.max} step={f.step||'any'}
          value={text} onChange={event=>set(event.target.value===''?undefined:event.target.valueAsNumber)}/>
        : list ? <StringList field={f} value={val} update={set}/>
        : f.type==='textarea' ? <textarea {...input} rows={3} value={text} onChange={event=>setText(event.target.value)}/>
        : <div className="with-action">
          <input {...input} value={text} list={selection?'entity-categories':undefined}
            placeholder={f.placeholder || (selection?'输入或选择分类':f.type==='image'?'图片路径或网址':f.type==='url'?'网址或站内路径':undefined)}
            onChange={event=>setText(event.target.value)}
            onBlur={event=>{
              if (kind==='friends' && f.key==='siteurl' && !item.imgurl) {
                const icon = autoFavicon(event.currentTarget.value)
                if (icon) change('imgurl',icon)
              }
            }}/>
          {f.type==='image' && !readOnly && <button type="button" title={`选择${f.label}`} className="btn" onClick={()=>pick(setText)}><Picture size={16}/></button>}
        </div>}
      </div>
    })}
    {extra.length>0 && <small className="entity-extras">保留原有自定义字段：{extra.join('、')}</small>}
  </div>
}

function StringList({field,value,update}:{field:Field;value:unknown;update:(list?:string[])=>void}) {
  const lines = field.type==='lines'
  const [raw,setRaw] = useState(()=>Array.isArray(value)?value.join(lines?'\n':'，'):'')
  function change(text:string) {
    setRaw(text)
    const parts = text.split(lines?/\r?\n/:/[,，\n]/).map(item=>item.trim()).filter(Boolean)
    update(parts.length || field.required ? parts : undefined)
  }
  return lines ? <textarea rows={3} aria-label={field.label} placeholder="每行一项" value={raw} onChange={e=>change(e.target.value)}/>
    : <input aria-label={field.label} placeholder="用中文或英文逗号分隔" value={raw} onChange={e=>change(e.target.value)}/>
}

type FormProps = {
  kind?: string
  dialog:RefObject<HTMLDialogElement|null>
  open:boolean
  title:string
  fields:Field[]
  initial:Item
  categories:{key:string;label:string}[]
  apply:(item:Item)=>void
  close:()=>void
  notify:(message:string)=>void
  changed:(dirty:boolean)=>void
  readOnly:boolean
}
export function DataForm({dialog,open,kind,title,fields,initial,categories,apply,close,notify,changed,readOnly}:FormProps) {
  const confirm = useConfirm()
  const [draft,setDraft] = useState(initial)
  const [error,setError] = useState('')
  const [picker,setPicker] = useState<{apply:(url:string)=>void}>()
  const dirty = JSON.stringify(draft)!==JSON.stringify(initial)
  useEffect(()=>changed(dirty),[dirty,changed])
  useLayoutEffect(()=>{
    if (!open) return
    const modal = dialog.current!
    modal.showModal()
    return ()=>modal.close()
  },[dialog,open])
  async function leave() {
    if (picker) {setPicker(undefined);return}
    if (!dirty || await confirm({
      tone:'warning',title:'放弃本次编辑？',
      message:'表单中尚未应用的修改将丢失。已经应用到列表的内容会保留。',
      cancel:'继续编辑',accept:'放弃修改',
    })) close()
  }
  return <dialog inert={!open} aria-hidden={!open} className="entity-dialog" ref={dialog} aria-label={title}
    onCancel={event=>{event.preventDefault();leave()}}>
    {picker && <section className="entity-media">
      <button type="button" className="btn" onClick={()=>setPicker(undefined)}><ChevronLeft size={16} style={{transform:'scaleX(-1)'}} trigger="none"/>返回表单</button>
      <MediaPanel notify={notify} onPick={url=>{picker.apply(url);setPicker(undefined)}}/>
    </section>}
    <form hidden={!!picker} onSubmit={event=>{
      event.preventDefault()
      if (readOnly || picker) return
      try { apply(draft) } catch (reason) { setError((reason as Error).message) }
    }}>
      <header><h2>{title}</h2><button className="icon-button" type="button" aria-label="关闭表单" onClick={leave}><X size={18}/></button></header>
      <div className="entity-body">
        <datalist id="entity-categories">{categories.map(option=><option key={option.key} value={option.key}>{option.label}</option>)}</datalist>
        <fieldset disabled={readOnly}>
          <InputsGrid kind={kind} fields={fields} item={draft} readOnly={readOnly} update={item=>{setError('');setDraft(item)}}
            pick={apply=>setPicker({apply})}/>
        </fieldset>
      </div>
      {error && <p role="alert" className="entity-problem">{error}</p>}
      <footer>
        <small>{readOnly?'只读模式':'应用到列表后，保存更改才会写入文件。'}</small>
        <button type="button" className="btn" onClick={leave}>{readOnly?'关闭':'取消'}</button>
        {!readOnly && <button type="submit" className="btn primary"><Check size={16}/>应用</button>}
      </footer>
    </form>
  </dialog>
}
