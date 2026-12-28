import { player } from 'player-source'
import { notify } from './components'
import type { Request, State } from './model'

type Result={first:number;total:number;count:number;duplicates:number;queueRevision:number}
type Placement='next'|'end'|'replace'
export type Edit='move'|'remove'|'clear'|'undo'

export async function enqueue(tracks:string[],position:Placement,state:State) {
  try {
    const r=await player.call<Result>('enqueue',{tracks,position,queueRevision:state.queueRevision})
    const slot=r.count===1 ? String(r.first) : r.first+'–'+(r.first+r.count-1)
    const verb=position==='next'?'下一首播放':position==='end'?'已加入队尾':'已替换优先插播'
    notify(verb+' · 第 '+slot+' 位，共 '+r.total+' 首'+(r.duplicates?' · 保留 '+r.duplicates+' 次重复':' · 重复加入会保留'))
    return true
  } catch(e){notify((e as Error).message);return false}
}
export async function editQueue(action:Edit,queueRevision:number,details:Request={}) {
  try {
    const r=await player.call<Result>('queue_edit',{action,queueRevision,...details})
    notify(action==='clear'?'已清空优先插播 · 当前歌曲继续播放':
      action==='undo'?'已撤销 · 优先插播 '+r.total+' 首':
      action==='remove'?'已移出待播 · 剩余 '+r.total+' 首':'已移到第 '+r.first+' 位')
    return true
  } catch(e){notify((e as Error).message);return false}
}
