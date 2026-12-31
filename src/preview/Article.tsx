import {useMemo, useState, type CSSProperties, type ReactNode} from 'react'
import { CalendarDays, Clock3, FileText, FolderOpen, LibraryBig, PencilLine, Tags } from '../icons'
import {Hct, hexFromArgb, SchemeContent, SchemeExpressive, SchemeFidelity, SchemeFruitSalad,
  SchemeMonochrome, SchemeNeutral, SchemeRainbow, SchemeTonalSpot, SchemeVibrant} from '@material/material-color-utilities'
import readingTime from 'reading-time/lib/reading-time'
import {postCategory, titleOf, type Entry, type Library} from '../api'
import {localImage, webUrl} from './links'

const schemes = new Map(Object.entries({
  tonalSpot: SchemeTonalSpot, vibrant: SchemeVibrant, content: SchemeContent, expressive: SchemeExpressive,
  fidelity: SchemeFidelity, fruitSalad: SchemeFruitSalad, monochrome: SchemeMonochrome, neutral: SchemeNeutral, rainbow: SchemeRainbow
}))

function palette(color: Library['themeColor']) {
  const Scheme = schemes.get(color?.style ?? '') ?? SchemeTonalSpot
  const seed = Hct.from(color?.hue ?? 315, 60, 50)
  const light = new Scheme(seed, false, 0, color?.spec ?? '2025')
  const dark = new Scheme(seed, true, 0, color?.spec ?? '2025')
  const tone = (key: 'primary'|'onSurface'|'onSurfaceVariant'|'surfaceContainerLowest'|'primaryContainer'|'outlineVariant'|'surfaceContainer') =>
    `light-dark(${hexFromArgb(light[key])},${hexFromArgb(dark[key])})`
  return {'--blue':tone('primary'), '--ink':tone('onSurface'), '--muted':tone('onSurfaceVariant'),
    '--paper':tone('surfaceContainerLowest'), '--line':tone('outlineVariant'), '--bg':tone('surfaceContainer'),
    '--soft':`color-mix(in srgb, ${tone('primaryContainer')} 35%, var(--paper))`} as CSSProperties
}

type Props = {entry:Entry; library:Library}

function SeriesCard({entry,library}:Props) {
  const slug = String(entry.meta.series || '').trim()
  const series = library.entries.find(e=>!e.error && e.path===`content/series/${slug}.md`)
  if (!series) return null
  const posts = library.entries.filter(e=>!e.error && !e.meta.draft && e.path!==entry.path &&
    e.path.startsWith('content/posts/') && e.meta.series===slug)
  posts.push(entry)
  posts.sort((a,b)=>Number(a.meta.seriesOrder ?? Infinity)-Number(b.meta.seriesOrder ?? Infinity)
    || String(a.meta.published).localeCompare(String(b.meta.published)))
  return <details className="pv-series">
    <summary><LibraryBig size={18}/><span className="series-title">{titleOf(series)}</span>
      <small>{posts.length>1 ? `第 ${posts.indexOf(entry)+1} 篇，共 ${posts.length} 篇` : '共 1 篇'}</small>
      <span className="series-action"><span>目录</span><span>收起</span></span>
    </summary>
    <ol>{posts.map(e=><li key={e.path} aria-current={entry===e?'true':undefined}>{titleOf(e)}</li>)}</ol>
  </details>
}

function Cover({entry}:{entry:Entry}) {
  const [load,setLoad] = useState(false)
  const src = String(entry.meta.image || '').trim()
  const local = localImage(src,entry.path)
  if (local) return <img className="pv-cover" alt="文章封面" src={local}/>
  if (webUrl(src)) return load ? <img className="pv-cover" alt="文章封面" src={src} referrerPolicy="no-referrer"/>
    : <button type="button" className="pv-remote" onClick={()=>setLoad(true)}>加载来自 {new URL(src).hostname} 的封面</button>
  return null
}

export function Article({entry, library, children, titleInput}:Props & {children:ReactNode; titleInput?:ReactNode}) {
  const colors = useMemo(()=>library.themeColor ? palette(library.themeColor) : undefined,[library.themeColor])
  const post = entry.path.startsWith('content/posts/')
  const {published,updated,tags,series} = entry.meta
  const category = postCategory(entry,library)
  const title = titleInput ?? String(entry.meta.title || '')
  const stats = useMemo(()=>readingTime(entry.body.replace(/!?\[([^\]]*)\]\([^)]+\)/g,'$1')
    .replace(/^(?:::{1,}.*|```.*)$/gm,'').replace(/[*`#>~_|]/g,'')),[entry.body])
  const card = post && !!series && library.seriesCard!=='hidden' && <SeriesCard entry={entry} library={library}/>
  return <article className="pv-article" lang="zh-CN" style={colors}>
    {title && <h1 className="pv-title">{title}</h1>}
    {(post || !!published) && <div className="pv-details">
      {!!published && <span><CalendarDays/>{String(published)}</span>}
      {!!updated && updated!==published && <span><PencilLine/>{String(updated)}</span>}
      {post && <span><FolderOpen/>{category || '未分类'}</span>}
      {Array.isArray(tags) && tags.length>0 && <span><Tags/>{tags.join(' / ')}</span>}
      {post && <span className="pv-stats"><FileText/>{stats.words} 字</span>}
      {post && <span className="pv-stats"><Clock3/>{Math.max(1,Math.round(stats.minutes))} 分钟</span>}
    </div>}
    {library.seriesCard==='top' && card}
    {post && !!entry.meta.image && <div className="pv-copy pv-banner"><Cover key={String(entry.meta.image)} entry={entry}/></div>}
    {children}
    {library.seriesCard!=='top' && card}
  </article>
}
