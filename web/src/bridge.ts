import type { Player, Request, State } from './model'

interface WebView {
  postMessage(value: string): void
  addEventListener(name: 'message', fn: (e: MessageEvent) => void): void
}
const channel: WebView | undefined = (window as any).chrome?.webview
const waiting = new Map<number, { resolve: (data: any) => void; reject: (error: Error) => void; timer: number }>()
const listeners = new Set<(state: State) => void>()
let seq = 0
channel?.addEventListener('message', ({data}) => {
  if (data?.version !== 1) return
  if (data.state) {
    for (const send of listeners) send(data.state)
    return
  }
  const pending = waiting.get(data.id)
  if (!pending) return
  waiting.delete(data.id)
  clearTimeout(pending.timer)
  if (data.ok) pending.resolve(data.result)
  else pending.reject(new Error(data.message || '操作未完成'))
})
export const player: Player = {
  demo: false,
  call<T>(op: string, fields: Request = {}) {
    return new Promise<T>((resolve, reject) => {
      if (!channel) return reject(new Error('请从播放器的「视图」菜单打开。'))
      const id = ++seq
      const message = JSON.stringify({version:1, op, id, fields})
      if (message.length > 2097152) return reject(new Error('当前选择过大，请减少曲目数量后再试'))
      const timer = window.setTimeout(() => {
        waiting.delete(id)
        reject(new Error('播放器未及时响应，请核对状态后再试'))
      }, 20000)
      waiting.set(id, {resolve, reject, timer})
      channel.postMessage(message)
    })
  },
  subscribe(listener) {
    listeners.add(listener)
    return () => listeners.delete(listener)
  }
}
