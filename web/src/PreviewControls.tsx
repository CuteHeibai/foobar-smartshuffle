import { useEffect, useRef, useState } from 'react'
import { AudioLines } from 'lucide-react'
import { act, notify } from './components'
import type { State } from './model'

// The embedded player already has native buttons above the WebView.
export function PreviewControls({state}: {state: State}) {
  const dialog = useRef<HTMLDialogElement>(null)
  const [closed, setClosed] = useState(false)
  const [full, setFull] = useState(!!document.fullscreenElement)
  useEffect(() => {
    const sync = () => setFull(!!document.fullscreenElement)
    document.addEventListener('fullscreenchange', sync)
    return () => document.removeEventListener('fullscreenchange', sync)
  }, [])

  function hide(close: boolean) {
    if (close && state.playing && !state.paused) act('play_pause')
    setClosed(close)
    dialog.current?.showModal()
  }
  async function toggleFull() {
    try {
      if (document.fullscreenElement) await document.exitFullscreen()
      else await document.documentElement.requestFullscreen()
    } catch { notify('当前浏览器无法切换全屏') }
  }
  const zoom = full ? '退出全屏' : '全屏预览'
  const restore = closed ? '重新打开播放器' : '还原播放器'
  return <div className="windowLights" role="group" aria-label="预览窗口">
    <button className="closeLight" aria-label="关闭预览" title="关闭预览" onClick={()=>hide(true)}>
      <svg viewBox="0 0 12 12" aria-hidden="true"><path d="M3.6 3.6l4.8 4.8M8.4 3.6L3.6 8.4" stroke="currentColor"/></svg>
    </button>
    <button className="minimizeLight" aria-label="最小化预览" title="最小化预览" onClick={()=>hide(false)}>
      <svg viewBox="0 0 12 12" aria-hidden="true"><path d="M3 6h6" stroke="currentColor"/></svg>
    </button>
    <button className="maximizeLight" aria-label={zoom} title={zoom} onClick={toggleFull}>
      <svg viewBox="0 0 12 12" aria-hidden="true">
        <path fill="currentColor" d={full ? 'M6.5 5.5h3l-3-3zM5.5 6.5h-3l3 3z' : 'M9 3H5.5L9 6.5zM3 9h3.5L3 5.5z'}/>
      </svg>
    </button>
    <dialog ref={dialog} aria-label={restore} className={closed?'previewClosed':'previewDock'} onKeyDown={e=>e.stopPropagation()}>
      <button aria-label={restore} onClick={()=>dialog.current?.close()}>
        <AudioLines/>{!closed && state.current && <strong>{state.current.title}</strong>}{restore}
      </button>
    </dialog>
  </div>
}
