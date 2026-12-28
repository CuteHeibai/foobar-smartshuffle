import { useLayoutEffect, useRef, useState } from 'react'
import { ChartColumn, Check, ChevronRight, CircleHelp, Clock3, CopyCheck, Download,
  FolderOpen, Headphones, Keyboard, Library, ListPlus, MicVocal, Monitor, Music2, PencilLine,
  PictureInPicture2, Play, Plus, Settings2, Sparkles, Sun, UserRound, X, type LucideIcon } from 'lucide-react'
import type { Request, State } from './model'
import { player } from 'player-source'
import { ToolDetails } from './ToolDetails'
export { MiniBar } from './ToolDetails'

const tabs = ['常用','设置','菜单'] as const
export type ToolPage = typeof tabs[number]
type Entry = readonly [string,string,LucideIcon,string?]
const settings: Entry[] = [
  ['settings:appearance','外观',Sun,'主题、减少动效'],
  ['settings:playback','播放与音频',Headphones,'音量均衡、音效、输出设备'],
  ['settings:desktop_lyrics','桌面歌词',MicVocal,'锁定、字体、透明度、逐字歌词'],
  ['settings:shortcuts','快捷键',Keyboard,'全局快捷键'],
  ['settings:personal','个人与统计',UserRound,'偏好信号、历史记录'],
  ['settings:duplicates','重复文件体检',CopyCheck],
  ['settings:advanced','高级',Settings2],
  ['settings:updates','软件更新',Download]
]
const menus: Entry[] = [
  ['menu:file','文件',FolderOpen],['menu:edit','编辑',PencilLine],['menu:view','视图',Monitor],
  ['menu:playback','播放',Play],['menu:library','音乐库',Library],['menu:help','帮助',CircleHelp]
]
const shortcuts: Entry[] = [
  ['mini','迷你播放器',PictureInPicture2],['stats','聆听统计',ChartColumn],
  ['later','稍后听',Clock3],['collections','智能合集',Sparkles]
]
const orderNames=['智能随机','顺序','列表循环','单曲循环']
export function Tools({state:s,page,select,close,initialMenu}:{
  initialMenu?:'file'|'later'|'collections'|'settings:desktop_lyrics'
  state:State; page:ToolPage; select:(value:ToolPage)=>void; close:()=>void
}){
  const dialog=useRef<HTMLDialogElement>(null)
  const [entry,enter]=useState<Entry|null>(()=>initialMenu==='file'?menus[0]:[...settings,...shortcuts].find(item=>item[0]===initialMenu)??null)
  const lastTrigger=useRef<HTMLElement|null>(null)
  const [note,show]=useState('')
  const [busy,lock]=useState(false)
  useLayoutEffect(()=>{
    const el=dialog.current!
    el.showModal()
    return ()=>el.close()
  },[])
  useLayoutEffect(()=>{
    dialog.current!.scrollTop=0;show('')
    if(!entry && lastTrigger.current) {
      const target=lastTrigger.current
      dialog.current!.querySelectorAll('button').forEach(b=>{
        if(b.getAttribute('aria-label')===target.getAttribute('aria-label')) b.focus({preventScroll:true})
      })
      lastTrigger.current=null
    }
  },[page,entry])
  async function send(op:string,fields:Request={},done?:()=>void){
    if(busy)return
    lock(true)
    show('')
    try { await player.call(op,fields);done?.() }
    catch(e){show((e as Error).message)}
    finally{lock(false)}
  }
  function open(entry:Entry,target:HTMLElement) {
    const [destination,label]=entry
    if(player.demo){ show('「'+label+'」在安装版中打开。');return }
    if(destination==='mini'){send('tool_change',{key:'mini',enabled:true},close);return}
    lastTrigger.current=target
    enter(entry)
  }
  function row(entry:Entry){
    const [id,label,Glyph,hint]=entry
    return <button key={id} className="toolItem" aria-label={label} disabled={busy} onClick={e=>open(entry,e.currentTarget)}>
      <Glyph/><span>{label}</span>{hint && <small>{hint}</small>}<ChevronRight className="end"/>
    </button>
  }
  function choices(name:string,labels:string[],index:number,change:(i:number)=>void){
    return <div className="choices" role="group" aria-label={name}>
      {labels.map((label,i)=><button key={label} aria-pressed={index===i} disabled={busy}
        onClick={()=>{if(i!==index)change(i)}}>{label}</button>)}
    </div>
  }
  return <dialog className="toolPanel" aria-label="设置与工具" ref={dialog} data-panel={entry?.[0]}
    onCancel={e=>{e.preventDefault();if(entry)enter(null);else close()}}
    onClick={e=>{if(e.target===e.currentTarget){
      const r=e.currentTarget.getBoundingClientRect()
      if(e.clientX<r.left||e.clientX>r.right||e.clientY<r.top||e.clientY>r.bottom)close()
    }}}>
    {entry ? <ToolDetails state={s} panel={entry[0]} title={entry[1]} page={page} back={()=>enter(null)} close={close}/> : <>
    <header>
      {tabs.map(label=><button key={label} aria-pressed={label===page} onClick={()=>select(label)}>{label}</button>)}
      <button className="icon" aria-label="关闭工具" onClick={close}><X/></button>
    </header>
    {note && <p className="toolNote" role="status">{note}</p>}
    {!s.tools ? <p className="toolNote">请更新播放器组件以使用这些选项。</p> : page==='常用' ? <>
      <section>
        <h3>播放模式</h3>
        {choices('播放模式',orderNames,s.enabled?0:(s.nativeOrder??0)+1,i=>i?send('play_order',{order:i-1}):send('mode',{enabled:true}))}
        {s.enabled && <div className="strategy"><span>随机策略</span>
          {choices('随机策略',['整轮','自由偏好'],s.strategy==='free'?1:0,i=>send('strategy',{value:i?'free':'round'}))}
        </div>}
      </section>
      <section>
        <button className="toolItem" role="switch" aria-checked={!!s.desktopLyrics} disabled={busy}
          onClick={()=>send('desktop_lyrics',{enabled:!s.desktopLyrics})}>
          <MicVocal/><span>桌面歌词</span><i aria-hidden="true"/>
        </button>
        {shortcuts.map(row)}
      </section>
      {s.current && <section>
        <button className="toolItem" disabled={busy}
          onClick={()=>send('listen_later',{track_id:s.current!.id,value:!s.inLater})}>
          {s.inLater?<Check/>:<ListPlus/>}<span>{s.inLater?'从稍后听移除':'加入稍后听'}</span>
          <small>{s.current.title}</small>
        </button>
        {row(['track','当前歌曲菜单',Music2])}
      </section>}
    </> : page==='设置' ? <section>{settings.map(row)}</section> : <>
      <section>{menus.map(row)}</section>
      <section>{row(['playlists','新建歌单',Plus])}</section>
    </>}
    </>}
  </dialog>
}
