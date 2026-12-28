import { useLayoutEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react'
import { ArrowDown, ArrowUp, ChevronsDown, ChevronsUp, Ellipsis, Undo2, X } from 'lucide-react'
import { act, Art, Icon } from './components'
import { editQueue } from './queueActions'
import { formatTime, type State, type Track } from './model'

type Props={s:State;at:number;move:(p:number)=>void;rows:Track[];total:number;byId:Map<string,Track>}
type Target={i:number;rev:number}
export function PriorityQueue({s,at,move,rows,total,byId}:Props){
  const [position,setPosition]=useState('')
  const [menu,open]=useState<Target>()
  const [over,mark]=useState<number>()
  const root=useRef<HTMLElement>(null)
  const dialog=useRef<HTMLDialogElement>(null)
  const drag=useRef<{i:number;y:number;to:number;rev:number}|undefined>(undefined)
  const focus=useRef<number|undefined>(undefined)
  const rev=s.queueRevision, start=at*100
  const selected=menu?.rev===rev ? menu.i : -1
  const target=rows[selected-start]
  const lookup=(i:number)=>root.current?.querySelector<HTMLButtonElement>('[data-slot="'+i+'"] .miniRow')
  useLayoutEffect(()=>{
    if(menu&&menu.rev!==rev)open(undefined)
    if(!rows.length||focus.current===undefined)return
    const button=lookup(focus.current)
    if(button){button.focus();focus.current=undefined}
  },[rev,rows,at])
  useLayoutEffect(()=>{
    if(!target)return
    const d=dialog.current!
    d.showModal()
    return ()=>d.close()
  },[selected])
  const reveal=(i:number)=>{setPosition(String(i+1));open({i,rev})}
  function close(){open(undefined);lookup(selected)?.focus()}
  async function edit(i:number,to?:number){
    const entry=rows[i-start]
    if(!entry||i===to||to!==undefined&&(to<0||to>=total))return
    open(undefined)
    const next=to??Math.min(i,total-2)
    focus.current=next<0?undefined:next
    const ok=await editQueue(to===undefined?'remove':'move',rev,{index:i,track_id:entry.id,to})
    if(!ok)focus.current=undefined
    else if(next>=0&&Math.floor(next/100)!==at)move(Math.floor(next/100))
  }
  function keys(e:KeyboardEvent,i:number){
    if(e.repeat)return
    if(e.key==='Delete')edit(i)
    else if(e.altKey&&e.key==='ArrowUp')edit(i,i-1)
    else if(e.altKey&&e.key==='ArrowDown')edit(i,i+1)
    else if(e.key==='ContextMenu'||e.shiftKey&&e.key==='F10')reveal(i)
    else return
    e.preventDefault();e.stopPropagation()
  }
  function moving(e:PointerEvent<HTMLButtonElement>){
    const d=drag.current
    if(!d||d.rev!==rev||Math.abs(e.clientY-d.y)<4)return
    const row=document.elementFromPoint(e.clientX,e.clientY)?.closest<HTMLElement>('[data-slot]')
    if(!row||!root.current?.contains(row))return
    d.to=Number(row.dataset.slot)
    mark(d.to===d.i?undefined:d.to)
  }
  function drop(){
    const d=drag.current
    drag.current=undefined;mark(undefined)
    if(d&&d.rev===rev&&d.to!==d.i)edit(d.i,d.to)
  }
  if(!rows.length&&!s.canUndoQueue)return null
  return <section className="priority" aria-label="优先插播" ref={root}>
    <h3>{total?'优先插播':'插播已空'}<small>{total||''}</small>
      <span className="queueActions">
        {s.canUndoQueue&&<button aria-label="撤销队列操作" data-tip="撤销上次队列操作　Ctrl + Z" aria-keyshortcuts="Control+Z" onClick={()=>editQueue('undo',rev)}><Undo2/>撤销</button>}
        {total>0&&<button aria-label="清空优先插播" data-tip="只清空插播，当前歌曲继续播放" onClick={()=>editQueue('clear',rev)}>清空</button>}
      </span>
    </h3>
    {total>0 && <p className="queueHint">先播这 {total} 首，再回到原列表{total>1?' · 拖动序号排序':''}</p>}
    {total>100&&<div className="queuePages">
      <button disabled={at===0} onClick={()=>move(at-1)}>上一页</button>
      <span>{at+1} / {Math.ceil(total/100)}</span>
      <button disabled={start+rows.length>=total} onClick={()=>move(at+1)}>下一页</button>
    </div>}
    {rows.map((entry,n)=>{
      const i=start+n,song=byId.get(entry.id)||entry
      const name='第 '+(i+1)+' 位，'+song.title
      return <div className="priorityRow" data-slot={i} key={i+'-'+song.id}
        data-drop={over===i?(i<(drag.current?.i??0)?'before':'after'):undefined}
        onKeyDown={e=>keys(e,i)} onContextMenu={e=>{e.preventDefault();reveal(i)}}>
        <button className="slot" aria-label={'调整'+name} data-tip="拖动排序 · Alt + ↑ 或 ↓"
          onPointerDown={e=>{if(e.button!==0)return;drag.current={i,y:e.clientY,rev,to:i};e.currentTarget.setPointerCapture(e.pointerId)}}
          onPointerMove={moving} onPointerUp={drop} onPointerCancel={()=>{drag.current=undefined;mark(undefined)}}
          onClick={e=>{if(!e.detail)reveal(i)}}>{i+1}</button>
        <button className="miniRow" aria-label={'播放'+name} aria-keyshortcuts="Alt+ArrowUp Alt+ArrowDown Delete"
          onClick={()=>act('queue_play',{index:i,track_id:song.id,queueRevision:rev})}>
          <Art song={song}/><span className="meta"><strong title={song.title}>{song.title}</strong>
            <small>{song.artist||'未知歌手'}{song.duration?' · '+formatTime(song.duration):''}</small></span>
        </button>
        <Icon name={'待播操作，'+name} extra="queueMore" hint="移动到最前、最后或移出待播" onClick={()=>reveal(i)}><Ellipsis/></Icon>
        <Icon name={'移出待播，'+name} extra="removePriority" hint="移出待播 · 不影响歌单" onClick={()=>edit(i)}><X/></Icon>
      </div>
    })}
    {target&&<dialog className="queueMenu" aria-label="调整优先插播" ref={dialog}
      onKeyDown={e=>e.stopPropagation()} onCancel={e=>{e.preventDefault();close()}}
      onClick={e=>{if(e.target===e.currentTarget)close()}}>
      <div><header><h3>{selected+1} · {(byId.get(target.id)||target).title}</h3><Icon name="关闭待播操作" onClick={close}><X/></Icon></header>
        {total>1&&<form className="slotForm" onSubmit={e=>{
          e.preventDefault()
          const n=Number(position)
          if(Number.isInteger(n)&&n>=1&&n<=total)edit(selected,n-1)
        }}>
          <label>移到第 <input type="number" required min={1} max={total} value={position}
            onFocus={e=>e.target.select()} onChange={e=>setPosition(e.target.value)} aria-label="目标位置"/> 位</label>
          <button disabled={!position||Number(position)===selected+1}>移动</button>
        </form>}
        <button disabled={!selected} onClick={()=>edit(selected,0)}><ChevronsUp/>移到最前</button>
        <button disabled={!selected} onClick={()=>edit(selected,selected-1)}><ArrowUp/>上移一位<kbd>Alt ↑</kbd></button>
        <button disabled={selected===total-1} onClick={()=>edit(selected,selected+1)}><ArrowDown/>下移一位<kbd>Alt ↓</kbd></button>
        <button disabled={selected===total-1} onClick={()=>edit(selected,total-1)}><ChevronsDown/>移到最后</button>
        <button onClick={()=>edit(selected)}><X/>移出待播<kbd>Delete</kbd></button>
      </div>
    </dialog>}
  </section>
}
