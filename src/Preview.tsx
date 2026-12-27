import { useMemo, useRef, type KeyboardEvent, type MouseEvent } from 'react'
import MarkdownIt from 'markdown-it'
import type { Entry } from './api'
import { registerLinks, webUrl } from './preview/links'
import { registerCode } from './preview/code'
import { registerBlocks } from './preview/blocks'
import { registerInline } from './preview/inline'
import { registerRichBlocks, useRichBlocks } from './preview/rich'
import './preview.css'

const md = new MarkdownIt({ html: false, linkify: false })
registerLinks(md)
registerCode(md)
registerBlocks(md)
registerInline(md)
registerRichBlocks(md)

function members(group: Element, selector: string) {
  return Array.from(group.querySelectorAll<HTMLElement>(selector))
    .filter(item => item.closest('[data-pv-group]') === group)
}

function switchTab(root: Element, button: HTMLElement) {
  const current = button.closest<HTMLElement>('[data-pv-group]')!
  const active = button.dataset.pvTab
  const value = members(current, '[data-pv-pane]').find(p => p.dataset.pvPane === active)?.dataset.pvValue
  root.querySelectorAll<HTMLElement>('[data-pv-group]').forEach(group => {
    if (current !== group && (!current.dataset.pvGroup || current.dataset.pvGroup !== group.dataset.pvGroup)) return
    const panes = members(group, '[data-pv-pane]')
    const next = group === current ? active : panes.find(p => p.dataset.pvValue === value)?.dataset.pvPane
    if (next === undefined) return
    panes.forEach(p => { p.hidden = p.dataset.pvPane !== next })
    members(group, '[data-pv-tab]').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.pvTab === next)))
  })
}

function previewClick(e: MouseEvent<HTMLDivElement>) {
  if (!(e.target instanceof Element)) return
  const button = e.target.closest('button')
  if (!button) return
  if (button.hasAttribute('data-pv-tab')) switchTab(e.currentTarget, button)
  else if (button.classList.contains('pv-spoiler')) button.setAttribute('aria-pressed', String(button.getAttribute('aria-pressed') !== 'true'))
  else if (button.classList.contains('pv-explain')) button.setAttribute('aria-expanded', String(button.getAttribute('aria-expanded') !== 'true'))
  else if (button.hasAttribute('data-pv-expand')) {
    const panel = button.closest<HTMLElement>('.pv-explorer')!
    if (document.fullscreenElement === panel) void document.exitFullscreen()
    else if (panel.requestFullscreen) void panel.requestFullscreen().catch(() => panel.classList.toggle('pv-max'))
    else panel.classList.toggle('pv-max')
  } else if (button.hasAttribute('data-pv-copy')) {
    const text = button.closest('.pv-code')?.querySelector('code')?.textContent ?? ''
    const done = (message: string) => {
      button.textContent = message
      setTimeout(() => { button.textContent = '复制' }, 1500)
    }
    if (!navigator.clipboard) return done('请手动复制')
    void navigator.clipboard.writeText(text).then(() => done('已复制'), () => done('请手动复制'))
  } else if (button.dataset.src && webUrl(button.dataset.src)) {
    const image = new Image()
    image.alt = button.dataset.alt || '外部图片'
    image.referrerPolicy = 'no-referrer'
    image.style.width = button.style.width
    image.src = button.dataset.src
    button.replaceWith(image)
  }
}

function previewKey(e: KeyboardEvent<HTMLDivElement>) {
  if (!(e.target instanceof HTMLButtonElement)) return
  if (e.key === 'Escape') {
    e.target.closest('.pv-max')?.classList.remove('pv-max')
    if (e.target.classList.contains('pv-explain')) e.target.setAttribute('aria-expanded', 'false')
  }
  if (!e.target.hasAttribute('data-pv-tab') || !['ArrowRight', 'ArrowLeft', 'Home', 'End'].includes(e.key)) return
  const strip = e.target.closest('.pv-tabs')
  if (!strip) return
  e.preventDefault()
  const tabs = Array.from(strip.querySelectorAll('button'))
  const index = tabs.indexOf(e.target) + (e.key === 'ArrowLeft' ? -1 : 1)
  const next = e.key === 'Home' ? tabs[0] : e.key === 'End' ? tabs[tabs.length - 1] : tabs[(index + tabs.length) % tabs.length]
  next.focus()
  switchTab(e.currentTarget, next)
}

export function Preview({ entry }: { entry: Entry }) {
  const container = useRef<HTMLDivElement>(null)
  // Editing a new article title also changes its filename. Only the directory affects relative images.
  const directory = entry.path.slice(0, entry.path.lastIndexOf('/') + 1)
  const html = useMemo(() => {
    try { return md.render(entry.body, { path: directory }) }
    catch { return `<p>暂时无法预览，以下为正文原文：</p><pre>${md.utils.escapeHtml(entry.body)}</pre>` }
  }, [directory, entry.body])
  const markup = useMemo(() => ({ __html: html }), [html])
  useRichBlocks(container, html)
  const { title, published, category } = entry.meta
  const details = [published, category].filter(value => typeof value === 'string' && value.trim())
  return <article className="pv-article" lang="zh-CN">
    {typeof title === 'string' && title.trim() && <h1 className="pv-title">{title}</h1>}
    {details.length > 0 && <div className="pv-details">{details.join('　·　')}</div>}
    <div className="pv-copy" ref={container} onClick={previewClick} onKeyDown={previewKey} dangerouslySetInnerHTML={markup} />
  </article>
}
