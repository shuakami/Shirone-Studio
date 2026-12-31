import { useMemo, useState } from 'react'
import { Bookmark, FilePenLine, FileText, LockKeyhole, MessagesSquare, Search } from './icons'
import { titleOf, type Entry } from './api'

function label(entry: Entry) {
  if (!entry.revision) return '新建文稿'
  if (!entry.meta.title && (entry.meta.password || entry.meta.encrypted)) return '加密文稿'
  return titleOf(entry)
}

export function Manuscripts({entries, current, open}: {
  entries: Entry[]
  current: Entry
  open: (entry: Entry) => void
}) {
  const [query, setQuery] = useState('')
  const needle = query.trim().toLowerCase()
  const ordered = useMemo(() => entries
    .filter(entry => !entry.error && /^content\/(posts|moments)\//.test(entry.path))
    .sort((a,b) => Number(!!b.meta.draft) - Number(!!a.meta.draft)
      || String(b.meta.published ?? '').localeCompare(String(a.meta.published ?? ''))), [entries])
  const results = ordered.filter(entry => entry.path !== current.path &&
    (!needle || [label(entry),entry.path,entry.meta.tags].join(' ').toLowerCase().includes(needle)))
  return <section className="manuscripts" aria-label="稿件速查">
    <label><Search size={15}/>
      <input type="search" aria-label="搜索稿件" placeholder="搜索稿件" value={query}
        onChange={event => setQuery(event.target.value)}
        onKeyDown={event => {
          if (event.nativeEvent.isComposing) return
          if (event.key === 'Enter' && needle && results.length) open(results[0])
          if (event.key === 'Escape' && query) {
            event.stopPropagation()
            event.preventDefault()
            setQuery('')
          }
        }}/>
    </label>
    <div className="manuscript" aria-current="true" title={label(current)}>
      <Bookmark size={15} trigger="none"/><span>{label(current)}</span>
    </div>
    <div className="matches" key={needle}>
      {(needle ? results : results.slice(0,3)).map(entry => {
        const Icon = entry.meta.password || entry.meta.encrypted ? LockKeyhole :
          entry.path.startsWith('content/moments/') ? MessagesSquare : entry.meta.draft ? FilePenLine : FileText
        return <button className="manuscript" key={entry.path} title={label(entry)} onClick={()=>open(entry)}>
          <Icon size={15}/><span>{label(entry)}</span>
        </button>
      })}
      {needle && !results.length && <p>没有其他匹配的稿件</p>}
    </div>
  </section>
}
