import type { MarkdownIt } from 'markdown-it'
import { attributes, escape, webUrl } from './links'
import { codeTree, fileTree, tabStrip } from './code'

let accordionId = 0
const alerts = {note:'说明', info:'信息', tip:'提示', important:'重要', warning:'注意', caution:'警告'}
const container = /^(:{3,})\s*(note|info|details|tip|important|warning|caution|collapse-panel|collapse|tabs|tab|steps|step|field-group|field|image-grid|grid|code-tree|file-tree)(?=[\s{\[#]|$)(.*)$/i
const leaf = /^::(github|bilibili|youtube|acfun|artplayer)\s*\{(.*)\}\s*$/i
const clean = (text: string) => text.trim().replace(/^`(.+)`$/, '$1')

// Count nested directives but ignore apparent delimiters inside code examples.
function scan(start: number, end: number, line: (i: number) => string, size: number) {
  const stack = [size]
  const tabs: { index: number; label: string; active: boolean }[] = []
  let fence = ''
  for (let i = start; i < end; i++) {
    const value = line(i)
    if (fence) {
      if (value.startsWith(fence) && !value.split(fence[0]).join('').trim()) fence = ''
      continue
    }
    const marker = /^(?:`{3,}|~{3,})/.exec(value)
    if (marker) { fence = marker[0]; continue }
    if (/^:{3,}$/.test(value) && value.length >= stack[stack.length - 1]) {
      stack.pop()
      if (!stack.length) return { last: i, tabs }
      continue
    }
    const nested = container.exec(value)
    if (nested) stack.push(nested[1].length)
    const tab = /^(?:==|@tab(:active)?)\s+(.+)$/.exec(value)
    if (tab && stack.length === 1) tabs.push({ index: i, label: tab[2], active: Boolean(tab[1]) })
  }
}

function field(name: string, source: string, render: (body: string) => string) {
  const values = new Map<string,string>()
  const rows = source.trimStart().split('\n')
  let i = 0
  for (; i < rows.length; i++) {
    const meta = /^@(name|type|default|required|optional|deprecated)\b\s*(.*)$/.exec(rows[i].trim())
    if (!meta) break
    values.set(meta[1], clean(meta[2]))
  }
  const tags = Object.entries({required:'必填', optional:'可选', deprecated:'已废弃'})
    .filter(([key]) => values.has(key)).map(([key,label]) => `<small class="pv-${key}">${label}</small>`)
  const type = values.get('type')
  const fallback = values.get('default')
  return `<section class="pv-field"><header><strong>${escape(values.get('name') || clean(name))}</strong>${type ? `<code>${escape(type)}</code>` : ''}${tags.join('')}${fallback ? `<span>默认值 <code>${escape(fallback)}</code></span>` : ''}</header>${render(rows.slice(i).join('\n'))}</section>`
}

function card(kind: string, attrs: Record<string, string>) {
  const { repo, title, bvid, id, acid, src } = attrs
  if (kind === 'github') {
    if (!repo || !/^[a-z0-9][\w-]*\/[\w.-]+$/i.test(repo) || /\/(?:\.|\.\.)$/.test(repo)) return ''
    return `<a class="pv-repo" href="https://github.com/${escape(repo)}" target="_blank" rel="noopener noreferrer"><span>GitHub</span><strong>${escape(repo)}</strong><span aria-hidden="true">↗</span></a>`
  }
  let href = '', name = '视频'
  if (kind === 'bilibili' && /^BV[A-Za-z0-9]+$/.test(bvid ?? '')) {
    name = '哔哩哔哩'
    href = `https://www.bilibili.com/video/${bvid}/` + (/^\d+$/.test(attrs.p) ? `?p=${attrs.p}` : '')
  } else if (kind === 'youtube' && /^[\w-]{11}$/.test(id ?? '')) {
    name = 'YouTube'; href = `https://www.youtube.com/watch?v=${id}`
  } else if (kind === 'acfun' && /^ac\d+$/.test(acid ?? '')) {
    name = 'AcFun'; href = `https://www.acfun.cn/v/${acid}`
  } else if (kind === 'artplayer' && src) {
    if (webUrl(src)) href = src
  } else return ''
  const label = `<span>${escape(name)}</span>${escape(title || src || id || bvid || acid)}`
  return href ? `<a class="pv-repo" href="${escape(href)}" target="_blank" rel="noopener noreferrer">${label}<span>↗</span></a>` : `<div class="pv-repo">${label}</div>`
}

interface Section extends Record<string, unknown> {
  name: string
  argument: string
  tabs: { label: string; text: string; active?: boolean }[]
}

export function registerBlocks(md: MarkdownIt) {
  md.block.ruler.before('fence', 'pv_block', (state, start, end, silent) => {
    const line = (i: number) => state.src.slice(state.bMarks[i] + state.tShift[i], state.eMarks[i]).trimEnd()
    const first = line(start)
    if (!first.startsWith('::')) return false
    const single = leaf.exec(first)
    if (single) {
      const result = card(single[1].toLowerCase(), attributes(single[2]))
      if (!result) return false
      if (silent) return true
      const token = state.push('pv_card', '', 0)
      token.map = [start, start+1]
      token.content = result
      state.line = start + 1
      return true
    }
    const head = container.exec(first)
    if (!head || Number(state.env?.pvDepth) >= 16) return false
    const close = scan(start + 1, end, line, head[1].length)
    if (!close) return false
    if (silent) return true
    const body = (from: number, to: number) => state.getLines(from, to, state.blkIndent, false)
    const token = state.push('pv_container', '', 0)
    token.map = [start,close.last+1]
    token.content = body(start + 1, close.last)
    token.meta = {
      name: head[2].toLowerCase(), argument: head[3].trim(),
      tabs: close.tabs.map(({index, label, active}, i) => ({ label, active, text: body(index + 1, close.tabs[i + 1]?.index ?? close.last) })),
    }
    state.line = close.last + 1
    return true
  }, { alt: ['paragraph'] })
  md.renderer.rules.pv_card = (tokens, i) => tokens[i].content
  md.renderer.rules.pv_container = (tokens, i, _options, env) => {
    const { name, argument, tabs } = tokens[i].meta as Section
    const source = tokens[i].content
    const attrs = attributes(argument)
    const label = attrs.title || /^\[([^\]]+)\]/.exec(argument)?.[1] || (!argument.startsWith('{') ? argument : '')
    const next = { ...env, pvDepth: Number(env?.pvDepth || 0) + 1 }
    const render = (body: string) => md.render(body, next)
    if (Object.hasOwn(alerts, name)) {
      const title = label || alerts[name as keyof typeof alerts]
      return `<blockquote class="pv-alert pv-${name}" data-label="${escape(title)}">${render(source)}</blockquote>`
    }
    switch (name) {
      case 'file-tree': return fileTree(source, attrs)
      case 'code-tree': {
        const files = md.parse(source, next).filter(token => token.type === 'fence')
        return files.length ? codeTree(files, attrs) : render(source)
      }
      case 'collapse': {
        const list = md.parse(source, next)
        const items = list.filter(t => t.type === 'list_item_open' && t.level === 1 && t.map)
        if (list[0]?.type !== 'bullet_list_open' || !items.length) return render(source)
        const rows = source.split('\n')
        const accordion = /\baccordion\b/.test(argument) && attrs.accordion !== 'false'
        const expanded = /\bexpand\b/.test(argument) && attrs.expand !== 'false'
        const group = accordion ? ` name="pv-collapse-${++accordionId}"` : ''
        const parts = items.map(item => {
          const [from, to] = item.map!
          const head = /^\s*[-+*]\s+(?::([+-])\s+)?(.+)$/.exec(rows[from])
          if (!head) return ''
          const open = head[1] ? head[1] === '+' : expanded
          const content = rows.slice(from + 1, to).map(row => row.replace(/^ {1,2}/, '')).join('\n')
          return `<details class="pv-box pv-collapse"${group}${open ? ' open' : ''}><summary>${md.renderInline(head[2], next)}</summary><div>${render(content)}</div></details>`
        })
        return parts.join('')
      }
      case 'details':
      case 'collapse-panel': return `<details class="pv-box pv-collapse"${attrs.open === 'true' ? ' open' : ''}><summary>${escape(label || '展开详情')}</summary><div>${render(source)}</div></details>`
      case 'field': return field(label, source, render)
      case 'field-group': return `<div class="pv-box pv-fields">${render(source)}</div>`
      case 'steps': {
        const start = Math.min(99999, Math.max(1, parseInt(attrs.start) || 1))
        return `<div class="pv-steps" style="--pv-start:${start - 1}">${label ? `<strong>${escape(label)}</strong>` : ''}${render(source)}</div>`
      }
      case 'step': return `<div class="pv-step">${label ? `<strong>${escape(label)}</strong>` : ''}${render(source)}</div>`
      case 'grid':
      case 'image-grid': {
        const cols = Math.min(6, Math.max(1, parseInt(attrs.columns) || 3))
        const ratio = /^[1-9]\d{0,3}\/[1-9]\d{0,3}$/.test(attrs.aspect) ? attrs.aspect : '16/10'
        const fit = attrs.fit === 'contain' ? 'contain' : 'cover'
        return `<div class="pv-gallery" style="--pv-cols:${cols};--pv-ratio:${ratio};--pv-fit:${fit}">${render(source)}</div>`
      }
      case 'tabs': {
        if (!tabs.length) {
          const children = md.parse(source, next).filter(t => t.type === 'pv_container' && t.meta?.name === 'tab')
          for (const child of children) {
            const arg = String(child.meta?.argument ?? '')
            tabs.push({ label: attributes(arg).title || arg.replace(/^\[(.*)\]$/, '$1'), text: child.content })
          }
        }
        if (!tabs.length) return render(source)
        const active = Math.max(0, tabs.findIndex(t => t.active))
        const sync = /^#([\w.-]+)$/.exec(argument)?.[1] ?? ''
        const labels = tabs.map(tab => tab.label.replace(/#[\w.-]+$/, ''))
        const controls = tabStrip(labels, active)
        const panels = tabs.map((tab, n) => {
          const key = /#([\w.-]+)$/.exec(tab.label)?.[1] ?? tab.label
          return `<div class="pv-pane" data-pv-value="${escape(key)}" data-pv-pane="${n}"${n === active ? '' : ' hidden'}>${render(tab.text)}</div>`
        })
        return `<section class="pv-box" data-pv-group="${sync}">${controls}${panels.join('')}</section>`
      }
      default: return render(source)
    }
  }

  md.core.ruler.after('block', 'pv_structure', state => {
    const used = (state.env.pvHeadings ??= new Set<string>()) as Set<string>
    const tokens = state.tokens
    tokens.forEach((token, i) => {
      if (token.type === 'heading_open') {
        const text = tokens[i + 1].content.toLowerCase().trim().replace(/[^\p{L}\p{N}_\s-]/gu, '').replace(/\s+/g, '-')
        const base = 'pv-' + text
        let id = base
        for (let n = 1; used.has(id); n++) id = `${base}-${n}`
        used.add(id)
        token.attrSet('id', id)
      }
      if (token.type !== 'blockquote_open' || tokens[i + 1]?.type !== 'paragraph_open') return
      const intro = tokens[i + 2]
      const marker = /^\[!(NOTE|INFO|TIP|IMPORTANT|WARNING|CAUTION)\][ \t]*([^\n]*)(?:\n|$)/i.exec(intro.content)
      if (!marker) return
      const name = marker[1].toLowerCase() as keyof typeof alerts
      intro.content = intro.content.slice(marker[0].length)
      token.attrSet('class', `pv-alert pv-${name}`)
      token.attrSet('data-label', marker[2] || alerts[name])
    })
  })
}
