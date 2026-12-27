import hljs from 'highlight.js/lib/core'
import bash from 'highlight.js/lib/languages/bash'
import css from 'highlight.js/lib/languages/css'
import javascript from 'highlight.js/lib/languages/javascript'
import json from 'highlight.js/lib/languages/json'
import markdown from 'highlight.js/lib/languages/markdown'
import python from 'highlight.js/lib/languages/python'
import sql from 'highlight.js/lib/languages/sql'
import typescript from 'highlight.js/lib/languages/typescript'
import xml from 'highlight.js/lib/languages/xml'
import yaml from 'highlight.js/lib/languages/yaml'
import type { MarkdownIt } from 'markdown-it'
import { attributes, escape } from './links'

for (const [lang, grammar] of Object.entries({ bash, css, javascript, json, markdown, python, sql, typescript, xml, yaml })) {
  hljs.registerLanguage(lang, grammar)
}
hljs.registerAliases(['svelte', 'astro', 'vue'], { languageName: 'xml' })

interface FileEntry { name: string; depth: number; directory?: boolean; index?: number }
interface CodeEntry { info: string; content: string }

function parseTree(text: string) {
  const entries: FileEntry[] = []
  for (const line of text.split('\n')) {
    const match = /^([\t ]*)(?:[-*+]\s+|\d+[.)]\s+)(.+)$/.exec(line)
    const prefix = /^((?:(?:[│|]| )[ \t]{3})*)(?:[├└+`][─-]{2}\s)/.exec(line)
    const depth = prefix ? prefix[1].length / 4 + 1 : (match?.[1] ?? '').replaceAll('\t', '  ').length / 2
    const name = (match?.[2] ?? line.slice(prefix?.[0].length ?? 0)).trim().replace(/^`(.+)`$/, '$1')
    if (name) entries.push({ name, depth })
  }
  return entries
}

function tree(rows: FileEntry[], icon: string, active = 0) {
  const levels: number[] = []
  const fragments: string[] = []
  rows.forEach(({ depth, name, directory, index }, cursor) => {
    while (levels.length && levels[levels.length - 1] >= depth) {
      fragments.push('</div></details>')
      levels.pop()
    }
    const branch = directory || name.endsWith('/') || (!Number.isInteger(index) && rows[cursor + 1]?.depth > depth)
    if (branch && levels.length < 30) {
      levels.push(depth)
      fragments.push(`<details open><summary>${escape(name)}</summary><div>`)
    } else {
      const ext = /\.(js|jsx|ts|tsx|json|yaml|yml|css|html|md|mdx|py|svelte|astro)$/i.exec(name)?.[1].toLowerCase() ?? 'file'
      const label = `<span class="pv-leaf pv-ext-${ext}">${escape(name)}</span>`
      fragments.push(index === undefined ? label : `<button type="button" data-pv-tab="${index}" aria-pressed="${index === active}">${label}</button>`)
    }
  })
  return `<div class="pv-tree${icon === 'colored' ? ' pv-colored' : ''}">${fragments.join('')}${'</div></details>'.repeat(levels.length)}</div>`
}

export function fileTree(text: string, attrs: Record<string, string>) {
  const heading = attrs.title || '文件目录'
  return `<section class="pv-box"><header>${escape(heading)}</header>${tree(parseTree(text), attrs.icon)}</section>`
}

function lineIndices(raw = '') {
  const ranges = raw.split(',').slice(0, 100).map(s => s.trim().split('-').map(Number))
  return (line: number) => ranges.some(([start, end = start]) => line >= start && line <= end)
}

// Reopen trusted highlighter spans to keep multiline strings/comments valid across line wrappers.
function lines(html: string, attrs: Record<string, string>) {
  const open: string[] = []
  const ins = lineIndices(attrs.ins), del = lineIndices(attrs.del), mark = lineIndices(attrs.mark)
  return html.split('\n').map((line, i) => {
    const before = open.join('')
    for (const match of line.matchAll(/<span class="[^"]*">|<\/span>/g)) {
      if (match[0] === '</span>') open.pop()
      else open.push(match[0])
    }
    const style = ins(i + 1) ? ' pv-ins' : del(i + 1) ? ' pv-del' : mark(i + 1) ? ' pv-mark' : ''
    return `<span class="pv-line${style}">${before}${line}${'</span>'.repeat(open.length)}</span>`
  }).join('\n')
}

function code({ info, content }: CodeEntry, compact = false) {
  const language = info.trim().split(/\s+/, 1)[0].toLowerCase()
  const attrs = attributes(info)
  attrs.mark ??= /(?:^|\s)\{([\d,-]+)\}/.exec(info)?.[1] ?? ''
  const source = content.replace(/\n$/, '')
  const highlighted = source.length <= 100000 && hljs.getLanguage(language)
    ? hljs.highlight(source, { language, ignoreIllegals: true }).value : escape(source)
  const title = compact ? language : attrs.title || language || '文本'
  const body = attrs.ins || attrs.del || attrs.mark ? lines(highlighted, attrs) : highlighted
  return `<div class="pv-code"><header><span>${escape(title)}</span><button type="button" data-pv-copy>复制</button></header><pre><code>${body}</code></pre></div>`
}

export function tabStrip(labels: string[], active = 0) {
  return `<div class="pv-tabs">${labels.map((label, i) => `<button type="button" data-pv-tab="${i}" aria-pressed="${i === active}">${escape(label)}</button>`).join('')}</div>`
}

export function codeTree(files: CodeEntry[], attrs: Record<string, string>) {
  const names = files.map((file, i) => attributes(file.info).title || `示例 ${i + 1}`)
  const active = Math.max(0, names.indexOf(attrs.entry))
  const height = /^\d{1,4}px$/.test(attrs.height) ? Math.max(160, Math.min(900, parseInt(attrs.height))) : 350
  const rows: FileEntry[] = []
  let previous: string[] = []
  names.forEach((name, index) => {
    const parts = name.split('/').filter(Boolean).slice(0, 30)
    const leaf = parts.pop() ?? name
    let shared = 0
    while (shared < parts.length && parts[shared] === previous[shared]) shared++
    for (let i = shared; i < parts.length; i++) rows.push({ name: parts[i], depth: i, directory: true })
    rows.push({ name: leaf, depth: parts.length, index })
    previous = parts
  })
  const panels = files.map((file, i) => `<div data-pv-pane="${i}"${i === active ? '' : ' hidden'}>${code(file, true)}</div>`)
  return `<section class="pv-box pv-explorer" data-pv-group style="--pv-height:${height}px">
    <header><span>${escape(attrs.title || '代码文件')}</span><button type="button" data-pv-expand>展开</button></header>
    <div class="pv-columns">${tree(rows, 'colored', active)}<div>${tabStrip(names, active)}${panels.join('')}</div></div></section>`
}

export function registerCode(md: MarkdownIt) {
  md.renderer.rules.fence = (tokens, i) => {
    const token = tokens[i]
    return /^file-tree(?:\s|$)/i.test(token.info.trim()) ? fileTree(token.content, attributes(token.info)) : code(token)
  }
}
