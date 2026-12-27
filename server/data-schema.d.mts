export type Field = {
  key: string; label: string; required?: boolean; placeholder?: string
  type: 'text'|'image'|'url'|'number'|'boolean'|'tags'|'lines'|'textarea'|'select'|'category'|'group'|'list'
  min?: number; max?: number; step?: number; default?: boolean
  options?: Record<string,string>; fields?: Field[]; item?: string
}
export type Item = Record<string,unknown>
export type DataSchema = {title:string; noun:string; unique?:string; fields:Field[]}
export const dataSchemas: Record<string, DataSchema>
export function validateItems(kind:string, items:Item[], originals:(Item|null)[]): void
