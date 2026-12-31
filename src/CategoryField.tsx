import {FolderOpen} from 'lucide-react'
import {AttributeSelect} from './AttributeSelect'

type Props = {label:string; value:string; options:string[]; onChange:(value:string)=>void; fallback?:string}

export function CategoryField({label,value,options,onChange,fallback}:Props) {
  const names=value && !options.includes(value)?[...options,value]:options
  return <AttributeSelect label={label} value={value} icon={FolderOpen} allowCreate onChange={onChange}
    options={[{value:'',label:fallback?`沿用系列：${fallback}`:'未分类'},...names.map(name=>({value:name,label:name}))]}/>
}
