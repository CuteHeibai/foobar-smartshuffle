import { useCallback, useEffect, useLayoutEffect, useId, useMemo, useRef, useState, type CSSProperties, type MouseEvent as ReactMouse } from 'react'
import { createPortal } from 'react-dom'
import { Clock3, FolderOpen, Play, Radio, Check, ChevronDown, ChevronLeft, ChevronRight, Heart, ListPlus, ListStart, ListEnd, ListRestart, LocateFixed, Music2, X } from 'lucide-react'
import {player} from 'player-source'
import {ToolDetails} from './ToolDetails'
import { act, notify, Art, Favorite, Icon, PlayIcon } from './components'
import { enqueue } from './queueActions'
import { ActionMenu } from './ActionMenu'
import { lists } from './PlaylistActions'
import { clamp, durationLabel, formatTime, playingRow, reorder, type Album, type Playlist, type State, type Track } from './model'

export function play(items:Track[], index = 0, guid = '', catalogRevision?:number) {
  if (!items[index]) return
  if (catalogRevision !== undefined) {
    act('catalog_play',{track_id:items[index].id,index,revision:catalogRevision})
    return
  }
  act('play',{track_id:items[index].id, guid, index, tracks:guid ? [items[index].id] : items.map(t => t.id)})
}

type QueueEntry = {
  list?:Playlist; items?:number[]; start?:()=>void
  ids:string[]; title:string; anchor:HTMLButtonElement
  point?:{x:number;y:number}; last?:boolean
}

function QueueTrigger({menuId,id,description,multiple,active,open}:{
  menuId:string;id:string;description?:string;multiple?:boolean;active:boolean
  open:(anchor:HTMLButtonElement,last?:boolean)=>void
}) {
  return <button className="queueTrigger" id={id} aria-label={multiple?'所选歌曲待播与更多操作':'待播与更多操作'}
    data-tip={multiple?'批量待播或加入歌单':'待播、加入歌单和歌曲工具 · 也可右键打开'} aria-description="可选择插播位置或加入歌单"
    aria-describedby={description} aria-haspopup="menu" aria-expanded={active} aria-controls={active?menuId:undefined}
    onClick={e=>open(e.currentTarget)}
    onContextMenu={multiple?e=>{e.preventDefault();open(e.currentTarget)}:undefined}
    onKeyDown={e=>{
      if(e.key==='ArrowDown'||e.key==='ArrowUp'||e.key==='ContextMenu'||(e.shiftKey&&e.key==='F10')){
        e.preventDefault()
        open(e.currentTarget,e.key==='ArrowUp')
      }
    }}>待播与更多<ChevronDown aria-hidden/></button>
}

function SelectionTools({state,tracks,close}:{state:State;tracks:string[];close:()=>void}){
  const dialog=useRef<HTMLDialogElement>(null)
  useLayoutEffect(()=>{const d=dialog.current!;d.showModal();return ()=>d.close()},[])
  return <dialog ref={dialog} className="toolPanel" aria-label="歌曲工具" onCancel={close}
    onClick={e=>{if(e.target===e.currentTarget)close()}} onKeyDown={e=>e.stopPropagation()}>
    <ToolDetails state={state} tracks={tracks} panel="selection" title={'歌曲工具 · '+tracks.length+' 首'} page="歌曲列表" close={close} back={close}/>
  </dialog>
}

export function QueueEntryMenu({entry,state,menuId,close,tools}:{
  entry:QueueEntry;state:State;menuId:string;close:()=>void;tools:(ids:string[])=>void
}) {
  const {ids,anchor}=entry
  const [level,enter]=useState('')
  const [flags,setFlags]=useState<{later:boolean;liked:boolean}>()
  const [error,fail]=useState('')
  useEffect(()=>{
    if(level!=='收藏与稍后听')return
    let live=true
    setFlags(undefined);fail('')
    player.call<{later:boolean;liked:boolean}>('tool_read',{key:'selection_flags',tracks:ids})
      .then(data=>{if(live)setFlags(data)},e=>{if(live)fail(e.message)})
    return ()=>{live=false}
  },[level,ids,state.personalRevision])
  function finish() {
    close()
    if(anchor.isConnected)anchor.focus({preventScroll:true})
  }
  const count=state.priorityCount
  const choices=[
    ['next','下一首播放',ListStart,'插到优先待播最前，原有歌曲顺延'],
    ['end','加入队尾',ListEnd,count?'已有 '+count+' 首，从第 '+(count+1)+' 首开始':'排在优先待播末尾，先于原歌单播放'],
  ] as const
  const item={role:'menuitem',tabIndex:-1}
  function branch(label:string,Glyph:typeof ListStart){
    return <button {...item} aria-haspopup="menu" data-branch={label} onClick={()=>enter(label)}>
      <Glyph/>{label}<ChevronRight className="end"/></button>
  }
  function transfer(action:'copy'|'remove'){
    finish()
    lists({action,tracks:ids,list:entry.list,items:entry.items})
  }
  return <ActionMenu origin={entry} id={menuId} label={level||'待播与歌曲操作'} close={close} extra="songPopup"
    level={level} description={menuId+'-title'}>
    {level?<button {...item} data-parent aria-label="返回歌曲操作" onClick={()=>enter('')}><ChevronLeft/>{level}</button>:null}
    <div id={menuId+'-title'} className="queueEntryTitle">{entry.title}</div>
    {!level&&<>
      {entry.start&&<button {...item} onClick={()=>{finish();entry.start!()}}><Play/>立即播放</button>}
      {choices.map(([position,label,Glyph,hint])=>
        <button key={position} {...item} aria-label={label} data-position={position}
          aria-describedby={menuId+'-'+position} onClick={()=>{finish();void enqueue(ids,position,state)}}>
          <Glyph aria-hidden/><span>{label}<small id={menuId+'-'+position}>{hint}</small></span>
        </button>)}
      <div className="queueEntryRules">{ids.length>1?'按列表顺序加入，':''}重复添加会逐次保留</div>
      {ids.length===1?branch('更多播放方式',Radio):
        <button {...item} data-position="replace" onClick={()=>{finish();void enqueue(ids,'replace',state)}}>
          <ListRestart/><span>替换优先待播<small>替换原有插播，不中断当前播放</small></span></button>}
      <button {...item} aria-haspopup="dialog" onClick={()=>transfer('copy')}>
        <ListPlus/>加入歌单{entry.list?.writable?'或移动':''}<ChevronRight className="end"/></button>
      {branch('收藏与稍后听',Heart)}
      <button {...item} aria-haspopup="dialog" onClick={()=>{finish();if(player.demo)notify('歌曲工具在安装版中打开');else tools(ids)}}>
        <FolderOpen/><span>文件与标签<small>音量均衡、歌曲属性</small></span><ChevronRight className="end"/></button>
      {entry.list?.writable&&<button {...item} className="removeSong" aria-haspopup="dialog" onClick={()=>transfer('remove')}>
        <X/>从此歌单移除</button>}
    </>}
    {level==='更多播放方式'&&<>
      <button {...item} data-position="replace" aria-label="替换优先待播" onClick={()=>{finish();void enqueue(ids,'replace',state)}}>
        <ListRestart/><span>替换优先待播<small>替换原有插播，不中断当前播放</small></span></button>
      {ids.length===1&&<button {...item} onClick={()=>{finish();if(player.demo)notify('相似电台在安装版中打开');else act('play_similar',{track_id:ids[0]})}}>
        <Radio/><span>播放相似歌曲<small>切换到以这首歌为起点的电台</small></span></button>}
    </>}
    {level==='收藏与稍后听'&&<>
      <button {...item} disabled={!flags} onClick={()=>{finish();act('favorite',{tracks:ids,value:!flags!.liked},flags!.liked?'已取消收藏':'已加入收藏')}}>
        <Heart/>{flags?.liked?'取消收藏':'收藏'}</button>
      <button {...item} disabled={!flags} onClick={()=>{finish();act('later_selection',{tracks:ids,value:!flags!.later},flags!.later?'已从稍后听移除':'已加入稍后听')}}>
        <Clock3/>{flags?.later?'从稍后听移除':'加入稍后听'}</button>
      {error&&<div className="queueEntryRules" role="alert">{error}</div>}
    </>}
  </ActionMenu>
}

type Props = { rows:Track[]; state:State; likes:Set<string>; list?:Playlist; complete?:boolean; catalogRevision?:number
  overview?:{cover:boolean;artist?:string}; tools?:HTMLDivElement|null }
export function Rows({rows, state, likes, list, complete,catalogRevision,overview,tools}:Props) {
  const [selected, select] = useState<number[]>([])
  const menuId=useId()
  const [toolTracks,showTools]=useState<string[]>()
  const [entry,setEntry]=useState<QueueEntry>()
  const closeEntry=useCallback(()=>setEntry(undefined),[])
  const [pointer, drag] = useState<{index:number; x:number; y:number; before:number; moving:number[]}>()
  const timer = useRef<number>(0)
  const start = useRef<{x:number;y:number}|null>(null)
  const body = useRef<HTMLDivElement>(null)
  const [windowRange, range] = useState([0, 35])
  const height = 62
  const summarize = !!overview && !!complete
  const duration = useMemo(()=>summarize ? durationLabel(rows) : '',[summarize,rows])
  const currentId = state.playing ? state.current?.id : undefined
  const now = useMemo(()=>playingRow(rows,state,list?.guid),[currentId,rows,state.source,state.sourceItem,list?.guid])
  function locate() {
    const box = body.current, main = box?.closest('main')
    if (!box || !main || now<0) return
    const offset = box.getBoundingClientRect().top - main.getBoundingClientRect().top + main.scrollTop
    main.scrollTo({top:offset + (now+.5)*height - main.clientHeight/2, behavior:state.reduce?'instant':'smooth'})
  }
  useEffect(() => {
    select([]); drag(undefined); closeEntry()
    const box = body.current!, root = box.closest('main')!
    const measure = () => {
      const top = root.getBoundingClientRect().top - box.getBoundingClientRect().top
      const start = Math.max(0, Math.floor(top / height) - 5)
      range([start, start + Math.ceil(root.clientHeight / height) + 11])
    }
    const observer = new ResizeObserver(measure)
    observer.observe(root)
    observer.observe(box)
    root.addEventListener('scroll', measure)
    measure()
    return () => { clearTimeout(timer.current); observer.disconnect(); root.removeEventListener('scroll', measure) }
  }, [rows])
  const cancel = () => { clearTimeout(timer.current); start.current = null; drag(undefined) }
  const drop = pointer && reorder(rows.length,pointer.moving,pointer.before)
  const ids = selected.map(i => rows[i]?.id).filter(Boolean)
  function openQueue(anchor:HTMLButtonElement,i?:number,last=false,point?:QueueEntry['point']) {
    cancel()
    if(!point && entry?.anchor===anchor){closeEntry();return}
    const batch=i===undefined
    const first=batch?selected[0]:i
    setEntry({anchor,point,last,list,start:(!batch||ids.length===1)?()=>play(rows,first,list?.guid,catalogRevision):undefined,items:batch?selected:[i],ids:batch?ids:[rows[i].id],title:batch?'已选 '+ids.length+' 首':rows[i].title})
  }
  function rowMenu(e:ReactMouse<HTMLDivElement>,i:number) {
    e.preventDefault()
    const anchor=e.currentTarget.querySelector<HTMLButtonElement>('.queueTrigger')!
    const point=e.clientX||e.clientY?{x:e.clientX,y:e.clientY}:undefined
    openQueue(anchor,selected.includes(i)?undefined:i,false,point)
  }
  const summary = overview && <div className={'listHead'+(overview.cover?' hasCover':'')}>
      {overview.cover && <Art song={rows[0]}/>}
      <div className="listInfo">
        <p>{overview.artist && <strong title={overview.artist}>{overview.artist}</strong>}
          {complete ? [rows.length+' 首歌曲', duration].filter(Boolean).join(' · ') : '正在读取…'}</p>
        <button className="pill" disabled={!complete} onClick={()=>list ? act('play_playlist',{guid:list.guid}) : play(rows,0,'',catalogRevision)}>
          <PlayIcon/>播放全部</button>
      </div>
      {now>=0 && <button className="locate" aria-label="定位当前播放" title="定位当前播放" onClick={locate}>
        <LocateFixed/><span>定位当前播放</span></button>}
    </div>
  const actions = ids.length ? <div className="selected" role="group" aria-label="已选歌曲操作">
    <b>已选 {ids.length} 首</b>
    <QueueTrigger id={menuId+'-batch'} menuId={menuId} multiple active={entry?.anchor.id===menuId+'-batch'}
      open={(anchor,last)=>openQueue(anchor,undefined,last)}/>
    <button aria-label="收藏所选歌曲" onClick={() => act('favorite',{tracks:ids,value:true},'已加入收藏')}><Heart/><span>收藏</span></button>
    <Icon name="取消选择" onClick={() => select([])}><X/></Icon>
  </div> : !overview?.cover ? summary : null
  return <>
    {overview?.cover && summary}
    {tools ? createPortal(actions,tools) : actions}
    {toolTracks&&<SelectionTools state={state} tracks={toolTracks} close={()=>showTools(undefined)}/>}
    {entry && <QueueEntryMenu key={entry.anchor.id} tools={showTools} entry={entry} state={state} menuId={menuId} close={closeEntry}/>}
    <div className="table" ref={body} onPointerCancel={cancel}
    onPointerMove={e => {
      if (!pointer) {
        if (start.current && Math.hypot(e.clientX-start.current.x, e.clientY-start.current.y) > 6) cancel()
        return
      }
      const main = body.current!.closest('main')!
      const box = main.getBoundingClientRect()
      if (e.clientY > box.bottom-30) main.scrollTop += 12
      if (e.clientY < box.top+30) main.scrollTop -= 12
      drag({...pointer,x:e.clientX,y:e.clientY,
        before:clamp(Math.round((e.clientY-body.current!.getBoundingClientRect().top)/height),0,rows.length)})
    }}
    onPointerUp={() => {
      if (drop && list) act('reorder',{guid:list.guid,expected:rows.map(row=>row.id),order:drop})
      cancel()
    }}>
    <div style={{height:rows.length*height,position:'relative','--indexWidth':String(rows.length).length+'ch'} as CSSProperties}>
      {rows.slice(...windowRange).map((row,n) => {
        const i = n+windowRange[0], current = i === now
        const pick = () => select(previous => previous.includes(i) ? previous.filter(x => x!==i) : [...previous,i].sort((a,b)=>a-b))
        return <div key={i} className={'row' + (current ? ' current' : '') + (selected.includes(i) ? ' picked' : '')}
          onContextMenu={e=>rowMenu(e,i)}
          style={{position:'absolute',top:i*height,height}} onDoubleClick={e=>{if(!e.ctrlKey && !(e.target as HTMLElement).closest('button')) play(rows,i,list?.guid,catalogRevision)}}
          onPointerDown={e=>{
            if (e.button!==0 || (e.target as HTMLElement).closest('button')) return
            if (e.ctrlKey) {pick();return}
            const moving = selected.includes(i) ? selected : [i]
            if (!selected.includes(i)) select([])
            if (!list?.reorderable || !complete) return
            const {clientX:x, clientY:y, pointerId} = e
            start.current = {x,y}
            timer.current = window.setTimeout(() => {
              if (!body.current?.hasPointerCapture(pointerId) && start.current) {
                body.current?.setPointerCapture(pointerId)
                drag({index:i,x,y,before:i,moving})
              }
            }, 300)
          }}>
          <button className="index" data-tip={list?.reorderable?'单击播放 · Ctrl 多选 · 长按歌曲拖动排序':'单击播放 · Ctrl 多选'} aria-label={'播放 '+row.title} onClick={e=> e.ctrlKey ? pick() : play(rows,i,list?.guid,catalogRevision)}>
            <span>{selected.includes(i) ? <Check/> : current ? <i className={'meter'+(state.paused ? ' still':'')}><i/><i/><i/></i> : i+1}</span>
            <PlayIcon/></button>
          <Art song={row}/><div className="meta"><strong id={menuId+'-title-'+i} title={row.title}>{row.title}</strong><small>{row.artist || '未知歌手'}</small></div>
          <small className="albumName" title={row.album}>{row.album}</small>
          <Favorite song={row} liked={likes.has(row.id)}/>
          <QueueTrigger id={menuId+'-row-'+i} description={menuId+'-title-'+i} menuId={menuId}
            active={entry?.anchor.id===menuId+'-row-'+i} open={(anchor,last)=>openQueue(anchor,i,last)}/>
          <small className="duration">{formatTime(row.duration)}</small>
        </div>
      })}
      {drop && <div className="mark" style={{top:pointer!.before*height}}/>}
    </div>
    {pointer && <div className="ghost" style={{left:pointer.x+12,top:pointer.y+8}}><Art song={rows[pointer.index]}/>
      {pointer.moving.length > 1 ? pointer.moving.length + ' 首歌曲' : rows[pointer.index]?.title}</div>}
  </div></>
}

export function Spotlight({songs, likes, state, index, change}: {
  songs:Track[]; likes:Set<string>; state:State; index:number; change:(index:number)=>void
}) {
  const at = index % songs.length
  const song = songs[at]
  const active = state.current?.id === song.id && state.playing && !state.paused
  const [last, remember] = useState<{song:Track;back:boolean}>()
  useEffect(()=>{if (state.reduce) remember(undefined)},[state.reduce])
  function select(next:number, back=next<at) {
    if (next===at) return
    if (!state.reduce) remember({song,back})
    change(next)
  }
  const layers = last && last.song.id!==song.id && !state.reduce ? [last.song,song] : [song]
  return <div className="feature" data-back={last?.back}>
    {layers.map(track=><div className="sceneLayer" key={track.id} onAnimationEnd={event=>{
      if (event.target===event.currentTarget && track.id===song.id) remember(undefined)
    }}>
      <Art song={track} className="haze"/><Art song={track} className="scene"/>
    </div>)}
    <div className="lead">
      <div className="eyebrow"><Music2/> 今日精选</div>
      <h2 key={song.id} aria-live="polite" title={song.title}>{song.title}</h2><p>{[song.artist,song.album].filter(Boolean).join('\u00a0\u00a0·\u00a0\u00a0')}</p>
      <div className="featureTools">
        <button className="pill" onClick={() => state.current?.id === song.id && state.playing ? act('play_pause') : play(songs,at)}>
          <PlayIcon pause={active}/>{active ? '暂停' : '播放'}</button>
        <Favorite song={song} liked={likes.has(song.id)}/>
        {songs.length > 1 && <div className="switch" role="group" aria-label="切换精选">
          <Icon name="上一张精选" onClick={()=>select((at+songs.length-1)%songs.length,true)}><ChevronLeft/></Icon>
          <div className="dots">{songs.map((item,i)=><button key={item.id} title={item.title}
            aria-label={'精选 '+(i+1)+' '+item.title} aria-pressed={at===i} onClick={()=>select(i)}/>)}</div>
          <Icon name="下一张精选" onClick={()=>select((at+1)%songs.length,false)}><ChevronRight/></Icon>
        </div>}
      </div>
    </div>
  </div>
}

export function Albums({albums, open, shelf=false, initial=50}: {
  albums:Album[]; open:(a:Album,limit:number)=>void; shelf?:boolean; initial?:number
}) {
  const [limit, set] = useState(initial)
  const end = useRef<HTMLDivElement>(null)
  useEffect(()=>{
    if(!end.current) return
    const observer = new IntersectionObserver(([e])=>{ if(e.isIntersecting) set(n=>n+50) }, {rootMargin:'300px'})
    observer.observe(end.current)
    return ()=>observer.disconnect()
  }, [limit,albums])
  return <><div className={'albums'+(shelf?' shelf':'')}>
    {albums.slice(0, shelf?5:limit).map(a=><article key={a.key}>
      <button onClick={()=>open(a,limit)}><Art song={a.songs[0]}/><span className="meta">
        <strong title={a.title}>{a.title}</strong><small>{a.artist || '未知歌手'}</small></span></button>
      <div className="albumPlay"><Icon name={'播放专辑 '+a.title} onClick={()=>play(a.songs)}><PlayIcon/></Icon></div>
    </article>)}
  </div>{!shelf && limit<albums.length && <div ref={end} className="load"/>}</>
}
