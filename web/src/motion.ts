import { useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react'

const reduced = matchMedia('(prefers-reduced-motion: reduce)')
const read = () => reduced.matches || document.hidden
function subscribe(notify:()=>void) {
  reduced.addEventListener('change',notify)
  document.addEventListener('visibilitychange',notify)
  return () => {
    reduced.removeEventListener('change',notify)
    document.removeEventListener('visibilitychange',notify)
  }
}

export function useQuietMotion() {
  return useSyncExternalStore(subscribe,read)
}

// Retain the same DOM while a layer fades out. Reopening reverses the CSS transition in place.
export function useLayer<T extends HTMLElement>(open:boolean, instant:boolean) {
  const ref = useRef<T>(null)
  const [held,hold] = useState(open)
  useLayoutEffect(()=>{
    const node = ref.current
    if (!node) { hold(false); return }
    if (open && !instant && !node.hasAttribute('data-open')) {
      // Resolve the starting opacity once, before the first paint of a new layer.
      void node.offsetWidth
    }
    node.toggleAttribute('data-open',open)
    if (open || instant) { hold(open); return }
    const pending = node.getAnimations().map(a=>a.finished)
    if (!pending.length) { hold(false); return }
    let cancelled = false
    Promise.allSettled(pending).then(()=>{ if (!cancelled) hold(false) })
    return ()=>{ cancelled=true }
  },[open,instant])
  return {ref, mounted:open || (held && !instant)}
}
