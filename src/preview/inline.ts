import type { Env, MarkdownIt } from 'markdown-it'
import { attributes, escape, webUrl } from './links'

function definitions(env: Env, field: string) {
  return (env[field] ??= new Map<string, string>()) as Map<string, string>
}

export function registerInline(md: MarkdownIt) {
  md.block.ruler.before('reference', 'pv_definition', (state, first, end, silent) => {
    const line = (n: number) => state.src.slice(state.bMarks[n] + state.tShift[n], state.eMarks[n])
    const text = line(first)
    const abbr = /^\*\[([\w.+-]{1,48})\]:\s*(\S.*)$/.exec(text)
    if (abbr) {
      const terms = definitions(state.env, 'pvTerms')
      if (terms.has(abbr[1])) return false
      if (!silent) { terms.set(abbr[1], abbr[2]); state.line = first + 1 }
      return true
    }
    const note = /^\[\+([^\s\]"'{}=]+)\]:\s*(.*)$/.exec(text)
    if (!note) return false
    const rows = [note[2]]
    let last = first + 1
    while (last < end && state.sCount[last] > state.blkIndent) rows.push(line(last++))
    const value = rows.join(' ').trim()
    if (!value) return false
    if (!silent) {
      const notes = definitions(state.env, 'pvNotes')
      notes.set(note[1], [notes.get(note[1]), value].filter(Boolean).join('\n'))
      state.line = last
    }
    return true
  }, { alt: ['paragraph'] })

  md.inline.ruler.before('text', 'pv_inline', (state, silent) => {
    const at = state.src[state.pos]
    if (silent || ![':', '=', '['].includes(at) || state.linkLevel > 0) return false
    const text = state.src.slice(state.pos, state.posMax)
    const note = /^\[\+([^\s\]"'{}=]+)\]/.exec(text)
    if (note) {
      const explanation = definitions(state.env, 'pvNotes').get(note[1])
      if (!explanation) return false
      const token = state.push('pv_explanation', '', 0)
      token.info = explanation
      token.content = '[+]'
      state.pos += note[0].length
      return true
    }
    const voice = /^:audio-reader\[([^\]\n]+)\]\{([^}\n]+)\}/.exec(text)
    if (voice) {
      const src = attributes(voice[2]).src
      if (!src) return false
      const token = state.push('pv_voice', '', 0)
      token.info = src
      token.content = voice[1]
      state.pos += voice[0].length
      return true
    }
    const spoiler = /^:spoiler\[([^\]\n]+)\]/.exec(text)
    const marker = /^==([^=\n](?:[^\n]*?)?)==(?:\{\.(\w+)\})?/.exec(text)
    const match = spoiler || marker
    if (!match || !match[1].trim() || Number(state.env.pvInlineDepth || 0) >= 6) return false
    if (marker?.[2] && !['primary','secondary','tertiary','error','tip'].includes(marker[2])) return false
    const token = state.push(spoiler ? 'pv_spoiler' : 'pv_marker', '', 0)
    token.content = match[1]
    token.info = marker?.[2] || 'primary'
    state.pos += match[0].length
    return true
  })
  md.renderer.rules.pv_marker = (tokens, i, _opts, env) => {
    const token = tokens[i]
    const text = md.renderInline(token.content, { ...env, pvInlineDepth: Number(env?.pvInlineDepth || 0) + 1 })
    return `<mark class="pv-marker-${token.info}">${text}</mark>`
  }
  md.renderer.rules.pv_spoiler = (tokens, i) => `<button class="pv-spoiler" type="button" aria-pressed="false" title="点击显示或隐藏剧透">${escape(tokens[i].content)}</button>`
  md.renderer.rules.pv_voice = (tokens, i) => {
    const {info, content} = tokens[i]
    return webUrl(info) ? `<a href="${escape(info)}" target="_blank" rel="noopener noreferrer">♫ ${escape(content)}</a>` : `<span class="pv-audio" title="${escape(info)}">♫ ${escape(content)}</span>`
  }

  md.core.ruler.push('pv_terms', state => {
    const terms = definitions(state.env, 'pvTerms')
    if (!terms.size) return
    const keys = [...terms.keys()].sort((a,b) => b.length - a.length).slice(0, 500).map(key => key.replace(/[.+]/g, '\\$&'))
    const regex = new RegExp(`(?<![\\w])(?:${keys.join('|')})(?![\\w])`, 'g')
    for (const row of state.tokens) {
      if (!row.children) continue
      let link = false
      row.children = row.children.flatMap(token => {
        if (token.type === 'link_open') link = true
        if (token.type === 'link_close') link = false
        if (token.type !== 'text' || link) return [token]
        const result = []
        let pos = 0
        for (const match of token.content.matchAll(regex)) {
          if (match.index > pos) {
            const before = new state.Token('text', '', 0)
            before.content = token.content.slice(pos, match.index)
            result.push(before)
          }
          const word = new state.Token('pv_explanation', '', 0)
          word.content = match[0]
          word.info = terms.get(word.content)!
          result.push(word)
          pos = match.index + word.content.length
        }
        token.content = token.content.slice(pos)
        result.push(token)
        return result
      })
    }
  })
  md.renderer.rules.pv_explanation = (tokens, i) => {
    const { info, content } = tokens[i]
    return `<button type="button" class="pv-explain" aria-expanded="false" aria-description="${escape(info)}">${escape(content)}</button><span class="pv-definition" role="tooltip">${escape(info)}</span>`
  }
}
