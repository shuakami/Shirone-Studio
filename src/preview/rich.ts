import {useEffect, type RefObject} from 'react'
import type {MarkdownIt} from 'markdown-it'
import {katex} from '@mdit/plugin-katex'
import 'katex/dist/katex.min.css'
import './rich.css'

export function registerRichBlocks(md: MarkdownIt) {
  md.use(katex, {trust: false, throwOnError: false, maxExpand: 500, maxSize: 20, mathFence: true})
  const fence = md.renderer.rules.fence!
  md.renderer.rules.fence = (tokens, i, options, env, renderer) => {
    const token = tokens[i]
    if (!/^mermaid(?:\s|$)/i.test(token.info.trim())) return fence(tokens, i, options, env, renderer)
    return `<figure class="pv-mermaid"><figcaption>正在绘制 Mermaid…</figcaption><pre><code>${md.utils.escapeHtml(token.content)}</code></pre></figure>\n`
  }
}

export function useRichBlocks(container: RefObject<HTMLDivElement | null>) {
  useEffect(() => {
    const root = container.current
    if (!root) return
    let previous: HTMLElement[] = []
    let cancel: (()=>void) | undefined
    // CodeMirror mounts and unmounts blocks as the viewport changes. Keep an
    // existing diagram alive while the author types elsewhere in the article.
    const refresh = () => {
      const next = Array.from(root.querySelectorAll<HTMLElement>('figure.pv-mermaid'))
      if (next.length===previous.length && next.every((el,i)=>el===previous[i])) return
      previous=next
      cancel?.()
      cancel=draw(next)
    }
    const observer = new MutationObserver(refresh)
    observer.observe(root,{childList:true,subtree:true})
    refresh()
    return () => {observer.disconnect();cancel?.()}
  }, [container])
}

function draw(figures:HTMLElement[]) {
    const diagrams = figures.slice(0,20).filter(el=>el.querySelector('code'))
    if (!diagrams.length) return
    const frame = document.createElement('iframe')
    const {port1, port2} = new MessageChannel()
    const urls: string[] = []
    const fail = (figure: HTMLElement) => {
      const label = figure.querySelector('figcaption')
      if (label) label.textContent = '无法绘制 Mermaid，请检查语法、图表大小或自定义配置。'
    }
    figures.slice(20).forEach(fail)
    let remaining = diagrams.length
    let cancelled = false
    const stop = () => {
      cancelled = true
      port1.close()
      frame.remove()
    }
    const deadline = setTimeout(() => { stop(); diagrams.forEach(fail) }, 15000)
    port1.onmessage = ({data}) => {
      if (cancelled || !Number.isInteger(data?.index)) return
      const figure = diagrams[data.index]
      if (!figure) return
      if (typeof data.svg !== 'string' || data.svg.length > 2_000_000) fail(figure)
      else {
        // Keep SVG in image context even if a diagram contains links or markup.
        const image = new Image()
        const url = URL.createObjectURL(new Blob([data.svg], {type: 'image/svg+xml'}))
        urls.push(url)
        image.alt = 'Mermaid 图表'
        image.onerror = () => fail(figure)
        image.onload = () => figure.replaceChildren(image)
        image.src = url
      }
      if (--remaining === 0) { clearTimeout(deadline); stop() }
    }
    const timer = setTimeout(() => {
      frame.setAttribute('sandbox', 'allow-scripts')
      frame.setAttribute('aria-hidden', 'true')
      frame.tabIndex = -1
      frame.className = 'diagram-sandbox'
      frame.onload = () => {
        if (!cancelled) frame.contentWindow?.postMessage(diagrams.map(el => el.querySelector('code')?.textContent), '*', [port2])
      }
      frame.src = '/diagram.html'
      document.body.append(frame)
    }, 300)
    return () => {
      clearTimeout(timer)
      clearTimeout(deadline)
      stop()
      urls.forEach(url => URL.revokeObjectURL(url))
    }
}
