import { useLayoutEffect, useRef, useState } from 'react'

// Release focus and actions immediately. Keep the last panel content mounted
// only while its own exit transitions run, never waiting for child spinners.
export function usePresence<E extends HTMLElement, T>(value:T | undefined) {
  const ref = useRef<E>(null)
  const open = value !== undefined
  const [state,setState] = useState({open, item:value, session:0})
  if (open !== state.open || (open && state.item !== value)) {
    // Reopening during exit must not reuse a previous search or unsaved form.
    setState({open, item:value ?? state.item, session:state.session + Number(open && !state.open)})
  }
  useLayoutEffect(()=>{
    if (open || state.item === undefined) return
    const pending = ref.current?.getAnimations?.().filter(a=>a instanceof CSSTransition) ?? []
    let cancelled = false
    const release = ()=>{
      if (!cancelled) setState(last=>last.open ? last : {...last,item:undefined})
    }
    if (pending.length) Promise.allSettled(pending.map(a=>a.finished)).then(release)
    else release()
    return ()=>{cancelled=true}
  },[open,state.item])
  return {ref,...state}
}

// Measure only on layout changes. Animate the final column as a single layer
// so CodeMirror doesn't rewrap every line on every frame of a sidebar toggle.
export function useSheetMotion() {
  const ref = useRef<HTMLElement>(null)
  useLayoutEffect(()=>{
    const sheet = ref.current!
    const reduced = matchMedia('(prefers-reduced-motion: reduce)')
    let motion: Animation | undefined
    let viewport = innerWidth
    const center = ()=>sheet.offsetLeft + sheet.offsetWidth / 2
    let previous = center()
    const stop = ()=>motion?.cancel()
    const observer = new ResizeObserver(()=>{
      const next = center()
      const delta = previous - next
      previous = next
      if (viewport !== innerWidth || reduced.matches) {
        viewport = innerWidth
        stop()
        return
      }
      if (Math.abs(delta)<1) return
      const style = getComputedStyle(sheet)
      const offset = parseFloat(style.translate) || 0
      stop()
      motion = sheet.animate([{translate:(offset+delta)+'px 0'},{translate:'0px 0'}],{
        duration:Number(style.getPropertyValue('--travel-ms')),
        easing:style.getPropertyValue('--arrive').trim()
      })
    })
    observer.observe(sheet)
    reduced.addEventListener('change',stop)
    return ()=>{
      stop()
      observer.disconnect()
      reduced.removeEventListener('change',stop)
    }
  },[])
  return ref
}
