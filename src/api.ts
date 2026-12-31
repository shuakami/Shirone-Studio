export type Workspace = {id:string; fullName:string; branch:string; writable:boolean}
export type GitHubSession = {
  mode:'github'; scope:'app'|'public_repo'|'repo'; installUrl?:string|null
  user:{login:string; id:number}|null; workspace:Workspace|null
}
export type LanRole = 'host'|'phone'|'admin'
export type Session = {mode:'local'; lan?:LanRole} | GitHubSession
export type Source = Session['mode']
export type LaunchSession = Session | {mode:'pair'} | {mode:'hybrid'; github:boolean; lan?:'host'}
const storageKey = 'shirone-workspace'
let workspace = sessionStorage.getItem(storageKey) || ''
let prefix = '/api/'
let lifetime = new AbortController()
let pending = 0
export const writing = () => pending>0

// Switching is always explicit. Never retry an operation against a different source.
export function setSource(source:Source|null) {
  lifetime.abort()
  lifetime = new AbortController()
  prefix = source ? `/api/${source}/` : '/api/'
  workspace = source==='github' ? sessionStorage.getItem(storageKey)||'' : ''
}
export function setWorkspaceId(id:string) {
  if (id!==workspace) {
    lifetime.abort()
    lifetime = new AbortController()
    workspace = id
  }
  if (id) sessionStorage.setItem(storageKey,id)
  else sessionStorage.removeItem(storageKey)
}
function endpoint(url:string) {
  return url.replace(/^\/api\//,prefix)
}
export async function api<T>(url:string, init?:RequestInit):Promise<T> {
  const {signal:active} = lifetime
  const signal = init?.signal ? AbortSignal.any([active,init.signal]) : active
  const headers = new Headers(init?.headers)
  headers.set('X-Shirone-Studio','local')
  if (workspace) headers.set('X-Shirone-Workspace', workspace)
  const write = init?.method?.toUpperCase()==='POST'
  if (write) pending++
  try {
    const response = await fetch(endpoint(url),{...init,headers,signal})
    const result = await response.json()
    signal.throwIfAborted()
    if (response.status===401 || response.status===410) {
      window.dispatchEvent(new CustomEvent('studio-expired',{detail:response.status}))
    }
    if (!response.ok) throw new Error(result.error || '操作失败，请重试')
    return result
  } finally { if (write) pending-- }
}
export function post<T>(url:string, data:unknown) {
  return api<T>(url, {method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(data)})
}
export const imageUrl = (path:string) => endpoint(`/api/image?path=${encodeURIComponent(path)}${workspace?'&workspace='+encodeURIComponent(workspace):''}`)
export type Kind = 'posts'|'moments'|'series'|'spec'
export type Page = Kind|'overview'|'media'|'data'|'settings'|'sync'
export const names = {overview:'概览',posts:'文章',moments:'说说',series:'系列',spec:'独立页面',data:'页面数据',media:'媒体库',settings:'站点设置',sync:'远程仓库'}
export type Entry = {path:string,meta:Record<string,unknown>,body:string,revision:string|null,error?:string}
export type Library = {entries:Entry[], repo:string, zone:string, branch:string,
  themeColor?:{hue:number; style:string; spec:'2021'|'2025'}; seriesCard?:'hidden'|'top'|'bottom'}
export function postCategory(entry:Entry,library:Library) {
  const category=String(entry.meta.category||'').trim()
  if(category || !entry.meta.series) return category
  const series=library.entries.find(e=>!e.error && e.path===`content/series/${String(entry.meta.series).trim()}.md`)
  return String(series?.meta.defaultCategory||'').trim()
}
export const titleOf = (entry:Entry) => String(entry.meta.title || entry.body.trim().split('\n')[0].slice(0,65) || entry.path.split('/').pop())
export function dateInZone(zone:string, date = new Date()) {
  return new Intl.DateTimeFormat('sv-SE',{timeZone:zone,dateStyle:'short',timeStyle:'medium'}).format(date)
}
