import { useMemo, useState } from 'react'
import { BookOpenText, ChevronDown, ChevronLeft, ChevronRight, CircleAlert, FilePenLine, FileText,
  Images, LockKeyhole, MessagesSquare, NotebookPen, PanelsTopLeft, PenLine, TrendingUp,
  LibraryBig, RefreshCw, X } from './icons'
import { dateInZone, names, titleOf, type Entry, type Kind, type Library, type Page } from './api'
import './overview.css'

type Props = {
  library: Library | undefined
  open: (entry: Entry) => void
  create: (kind: Kind) => void
  navigate: (page: Page) => void
  refresh: () => void
  loading: boolean
  readOnly: boolean
}

const collections = [
  { kind: 'posts', Icon: FileText }, { kind: 'moments', Icon: MessagesSquare },
  { kind: 'series', Icon: BookOpenText }, { kind: 'spec', Icon: PanelsTopLeft },
] as const
const kindOf = (entry: Entry) => entry.path.split('/')[1] as Kind
const dayOf = (entry: Entry) => String(entry.meta.published || '').slice(0, 10)
const locked = (entry: Entry) => Boolean(entry.meta.encrypted || entry.meta.password)

function summarize(entries: Entry[]) {
  const previews = new Map<Kind,Entry>()
  const counts = { posts: 0, moments: 0, series: 0, spec: 0 }
  const posts: Entry[] = [], drafts: Entry[] = [], invalid: Entry[] = []
  const months = new Map<string, number>()
  const years = new Set<string>()
  for (const entry of entries) {
    const kind = kindOf(entry)
    if (!Object.hasOwn(counts, kind)) continue
    if (entry.error) { invalid.push(entry); continue }
    counts[kind]++
    const previous = previews.get(kind)
    if (!locked(entry) && !entry.meta.draft && (!previous || dayOf(previous) < dayOf(entry))) {
      previews.set(kind,entry)
    }
    if (kind !== 'posts' && kind !== 'moments') continue
    if (entry.meta.draft) { drafts.push(entry); continue }
    if (kind !== 'posts') continue
    posts.push(entry)
    const day = dayOf(entry)
    if (!/^\d{4}-(?:0[1-9]|1[0-2])-\d\d$/.test(day)) continue
    const month = day.slice(0, 7)
    years.add(day.slice(0, 4))
    months.set(month, (months.get(month) || 0) + 1)
  }
  // Order by the declared publication day, not the filesystem or a synthetic edit timestamp.
  const byDate = (a: Entry, b: Entry) => dayOf(b).localeCompare(dayOf(a)) ||
    (Date.parse(String(b.meta.publishedAt)) || 0) - (Date.parse(String(a.meta.publishedAt)) || 0) || a.path.localeCompare(b.path)
  posts.sort(byDate)
  drafts.sort(byDate)
  return { counts, previews, posts, drafts, invalid, months, years: [...years].sort().reverse() }
}

function Trend({ today, data, filter, update }: {
  today: string; data: ReturnType<typeof summarize>; filter: string; update: (month: string) => void
}) {
  const [year, setYear] = useState('')
  const period = data.years.includes(year) ? year : ''
  const end = period ? `${period}-12` : today.slice(0, 7)
  const months = Array.from({ length: 12 }, (_, i) => {
    const d = new Date(`${end}-01T00:00:00Z`)
    d.setUTCMonth(d.getUTCMonth() - 11 + i)
    const key = d.toISOString().slice(0, 7)
    return { key, value: data.months.get(key) || 0, label: d.getUTCMonth() + 1 }
  })
  const max = Math.max(1, ...months.map(month => month.value))
  const total = months.reduce((sum, month) => sum + month.value, 0)
  return <section className="ov-box ov-trend" aria-label="发文趋势">
    <div className="ov-heading">
      <h2><TrendingUp size={19}/>发文趋势</h2>
      <div className="ov-period">
        <select aria-label="发文趋势时间范围" value={period} onChange={event => { setYear(event.target.value); update('') }}>
          <option value="">近 12 个月</option>
          {data.years.map(item => <option value={item} key={item}>{item} 年</option>)}
        </select><ChevronDown size={13}/>
      </div>
    </div>
    <div className="ov-total"><strong>{total}</strong> 篇 <span>按发布日期，不含草稿</span></div>
    <div className="ov-chart" role="group" aria-label="按月份筛选文章">
      {months.map(({ key, label, value }) => <button key={key} type="button" disabled={!value}
        aria-label={`${key}，${value} 篇文章`} aria-pressed={filter === key}
        onClick={() => update(filter === key ? '' : key)}>
        <span className="ov-track">
          <span className="ov-bar" style={{height: `${value / max * 100}%`}}>
            {value > 0 && <span>{value}</span>}
          </span>
        </span>
        <span>{label}月</span>
      </button>)}
    </div>
  </section>
}

function EntryList({ rows, open, drafts, readOnly, filter, clear, navigate }: {
  rows: Entry[]; drafts?: boolean; readOnly: boolean; open: Props['open']; filter?: string
  clear?: () => void; navigate: Props['navigate']
}) {
  const [offset, setOffset] = useState(0)
  const size = drafts ? 3 : 7
  const last = Math.max(0, Math.floor((rows.length - 1) / size) * size)
  const start = Math.min(last, offset)
  const heading = drafts ? '草稿箱' : filter ? '按月查看' : '最近文章'
  return <section className={`ov-box ${drafts ? 'ov-drafts' : 'ov-recent'}`} aria-label={heading}>
    <div className="ov-heading">
      <h2>{drafts ? <NotebookPen size={19}/> : <LibraryBig size={19}/>}{heading}{drafts && <span className="ov-count">{rows.length}</span>}</h2>
      {filter ? <button type="button" className="ov-clear" onClick={clear} aria-label="清除月份筛选">{filter}<X size={14}/></button>
        : !drafts && <button type="button" className="ov-link" onClick={() => navigate('posts')}>全部文章</button>}
      {drafts && rows.length > 0 && <span className="ov-subtitle">{readOnly ? '查看草稿' : '继续写作'}</span>}
    </div>
    {rows.slice(start, start + size).map(entry => {
      const kind = kindOf(entry)
      const Icon = locked(entry) ? LockKeyhole : drafts ? kind === 'moments' ? MessagesSquare : FilePenLine : FileText
      const title = locked(entry) && !entry.meta.title ? `加密${names[kind]}` : titleOf(entry)
      const category = entry.meta.category
      const day = dayOf(entry)
      return <button type="button" key={entry.path} className="ov-entry" title={title} onClick={() => open(entry)}>
        <span className="ov-doc"><Icon size={18}/></span>
        <span className="ov-label"><strong>{title}</strong>
          {drafts ? <small>{names[kind]}<span className="draft-path">{entry.path.split('/').slice(2).join('/')}</span></small>
            : <small>{typeof category === 'string' && category.trim() ? category : '未分类'}</small>}
        </span>
        {!drafts && <time dateTime={day || undefined}>{day || '未标日期'}</time>}

      </button>
    })}
    {!rows.length && <div className="ov-empty">
      {drafts ? <NotebookPen size={25}/> : <FileText size={30}/>}
      <p>{drafts ? '暂无文章或说说草稿' : filter ? '这个月还没有文章' : '暂无可发布的文章'}</p>
      {!drafts && !filter && <button type="button" className="ov-link" onClick={() => navigate('posts')}>查看文章列表</button>}
    </div>}
    {rows.length > size && <div className="ov-pager">
      <span>{start + 1}–{Math.min(start + size, rows.length)} / {rows.length}</span>
      <button className="icon-button" type="button" disabled={!start} aria-label={`上一页${heading}`} onClick={() => setOffset(start - size)}><ChevronLeft size={16} style={{transform:'scaleX(-1)'}} trigger="none"/></button>
      <button className="icon-button" type="button" disabled={start >= last} aria-label={`下一页${heading}`} onClick={() => setOffset(start + size)}><ChevronRight size={16}/></button>
    </div>}
  </section>
}

export function Overview({ library, open, create, navigate, refresh, loading, readOnly }: Props) {
  const [month, setMonth] = useState('')
  const data = useMemo(() => summarize(library?.entries ?? []), [library?.entries])
  if (!library) return <section className="ov-load" aria-live="polite">
    <h1 className="page-title">创作概览</h1>
    <p>{loading ? '正在读取内容…' : '暂时无法读取内容'}</p>
    {!loading && <button type="button" className="btn" onClick={refresh}><RefreshCw size={16}/>重新读取</button>}
  </section>
  const today = dateInZone(library.zone).slice(0, 10)
  const filter = data.months.has(month) ? month : ''
  const recent = filter ? data.posts.filter(entry => dayOf(entry).startsWith(filter)) : data.posts
  return <div className="ov-root" aria-busy={loading}>
    <div className="ov-summary">
      <div className="ov-banner">
        <h1>创作概览</h1>
        <div className="ov-actions">
          {!readOnly ? <>
            <button type="button" className="btn primary" onClick={() => create('posts')}><PenLine size={16}/>新建文章</button>
            <button type="button" className="btn" title="新建说说" onClick={() => create('moments')}><MessagesSquare size={16}/>新建说说</button>
          </> : <button type="button" className="btn primary" onClick={() => navigate('posts')}><FileText size={16}/>浏览文章</button>}
          <button type="button" className="btn ov-media" title="媒体库" onClick={() => navigate('media')}><Images size={16}/>媒体库</button>
        </div>
      </div>
      <div className="ov-stats" role="group" aria-label="内容统计">
        {collections.map(({kind, Icon}) => {
          const sample = data.previews.get(kind)
          const excerpt = sample?.body.slice(0,240).replace(/!\[[^\]]*\]\([^)]*\)/g,'').replace(/[#*>_`~]/g,'').trim()
          return <button type="button" className={'folder folder-'+kind} key={kind} onClick={() => navigate(kind)}
            aria-label={names[kind]+'，'+data.counts[kind]}>
            <span className="folder-paper" aria-hidden="true">
              <strong>{sample ? titleOf(sample) : names[kind]}</strong>
              {sample && <small>{dayOf(sample)}</small>}
              <span>{excerpt}</span>
            </span>
            <span className="folder-front">
              <span><Icon size={19} trigger="none"/>{names[kind]}</span>
              <small>{data.counts[kind]} {kind==='posts'?'篇':kind==='moments'?'条':'个'}</small>
            </span>
          </button>
        })}
      </div>
    </div>
    {data.invalid.length > 0 && <div className="ov-invalid" role="status">
      <CircleAlert size={16}/><span>{data.invalid.length} 个文件读取失败，未计入统计。</span>
      <button type="button" onClick={() => navigate(kindOf(data.invalid[0]))}>查看{names[kindOf(data.invalid[0])]}</button>
    </div>}
    <div className="ov-grid">
      <EntryList key={filter} rows={recent} open={open} readOnly={readOnly} navigate={navigate} filter={filter} clear={() => setMonth('')}/>
      <div className="ov-side">
        <EntryList rows={data.drafts} open={open} readOnly={readOnly} navigate={navigate} drafts/>
        <Trend data={data} today={today} filter={filter} update={setMonth}/>
      </div>
    </div>
  </div>
}
