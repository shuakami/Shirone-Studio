import type { MarkdownIt } from 'markdown-it'
import { imageUrl } from '../api'

// Keep source-controlled values out of HTML except via escape(), numeric clamps, or the token renderer.
export function escape(value: string) {
  return value.replaceAll('&', '&amp;').replaceAll('"', '&quot;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll("'", '&#39;')
}

export function attributes(raw: string) {
  const result: Record<string, string> = Object.create(null)
  const pattern = /(?:^|[\s{])([a-zA-Z][\w-]*)\s*=\s*(?:"([^"]*)"|'([^']*)'|\{([^}]*)\}|([^\s}]+))/g
  for (const [, key, double, single, range, bare] of raw.matchAll(pattern)) {
    result[key] = double ?? single ?? range ?? bare
  }
  return result
}

export function webUrl(value: string) {
  if (!/^https?:\/\/[^/\s]/i.test(value) || /[\\\u0000-\u0020]/.test(value)) return false
  try {
    const url = new URL(value)
    return !url.username && !url.password
  } catch { return false }
}

export function localImage(src: string, path: string) {
  if (!src || src.startsWith('//')) return
  const absolute = src.startsWith('/')
  const parts = absolute ? ['public'] : path.split('/').slice(0, -1)
  const unsafe = (s: string) => !s || /[\\/:*?"<>|\u0000-\u001f]|[. ]$/.test(s) || s.startsWith('.')
  if (!absolute && (parts[0] !== 'content' || parts.length < 2 || parts.some(unsafe))) return
  const segments = src.split(/[?#]/, 1)[0].slice(absolute ? 1 : 0).split('/')
  for (const segment of segments) {
    let part: string
    try { part = decodeURIComponent(segment) } catch { return }
    if (part === '.') continue
    if (part === '..') {
      if (parts.length <= 1) return
      parts.pop()
    } else {
      if (unsafe(part)) return
      parts.push(part)
    }
  }
  const file = parts.join('/')
  if (/\.(avif|gif|jpe?g|png|webp)$/i.test(file)) return imageUrl(file)
}

export function registerLinks(md: MarkdownIt) {
  md.renderer.rules.link_open = (tokens, index, options, _env, renderer) => {
    const token = tokens[index]
    const href = String(token.attrGet('href') ?? '')
    if (href.startsWith('#')) token.attrSet('href', '#pv-' + href.slice(1))
    else if (webUrl(href)) {
      token.attrSet('target', '_blank')
      token.attrSet('rel', 'noopener noreferrer')
    } else return '<a>'
    return renderer.renderToken(tokens, index, options)
  }
  md.inline.ruler.after('image', 'pv_width', (state, silent) => {
    if (silent || state.src[state.pos] !== '{') return false
    const token = state.tokens.at(-1)
    if (token?.type !== 'image' || state.pending) return false
    const width = /^\{\s*width\s*=\s*["']?(\d{1,4}(?:\.\d+)?)(px|%)?["']?\s*\}/.exec(state.src.slice(state.pos))
    if (!width) return false
    const pct = width[2] === '%'
    token.attrSet('style', `width:${Math.min(pct ? 100 : 4096, Number(width[1]))}${pct ? '%' : 'px'}`)
    state.pos += width[0].length
    return true
  })
  md.renderer.rules.image = (tokens, index, options, env, renderer) => {
    const token = tokens[index]
    const src = String(token.attrGet('src') ?? '')
    const alt = renderer.renderInlineAsText(token.children ?? [], options, env)
    const width = /(?:^|\s)w-([1-9]\d?|100)%(?=\s|$)/.exec(alt)
    const text = width ? alt.replace(width[0], '').trim() : alt
    if (width && !token.attrGet('style')) token.attrSet('style', `width:${width[1]}%`)
    const caption = token.attrGet('title')
    const suffix = caption && tokens.length === 1 ? `<span class="pv-caption">${escape(String(caption))}</span>` : ''
    if (webUrl(src)) {
      const hostname = escape(new URL(src).hostname)
      const style = escape(String(token.attrGet('style') ?? ''))
      return `<button type="button" class="pv-remote" data-src="${escape(src)}" data-alt="${escape(text)}" style="${style}">${escape(text || '外部图片')}<small>点击加载来自 ${hostname} 的图片</small></button>${suffix}`
    }
    const url = localImage(src, String(env?.path ?? ''))
    if (!url) return escape(text || '图片路径无效')
    token.attrSet('src', url)
    token.attrSet('alt', text)
    token.attrSet('loading', 'lazy')
    token.attrSet('referrerpolicy', 'no-referrer')
    return renderer.renderToken(tokens, index, options) + suffix
  }
}
