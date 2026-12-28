import { createContext, useContext, useCallback, useId, useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode, type RefObject } from 'react'
import { AudioLines, ChevronDown, ChevronUp, Disc3, Monitor, Heart, ListMusic, MicVocal, Pause, Play, SkipBack,
  SkipForward, SlidersHorizontal, Shuffle, ListOrdered, Repeat, Repeat1, VolumeX, Volume2, X, RotateCcw, Check } from 'lucide-react'
import { canApply, clamp, decibels, findLine, formatTime, groupLines, loudness, pageKey, playbackName, pointAt, rangePreview, titleScrollSeconds,
  type Line, type Page, type Request, type State, type Track } from './model'
import { ActionMenu } from './ActionMenu'
import { player } from 'player-source'

export function notify(text: string) {
  window.dispatchEvent(new CustomEvent('feedback', {detail:text}))
}
export async function act(op: string, fields?: Request, success?: string) {
  try {
    await player.call(op, fields)
    if (success) notify(success)
    return true
  } catch (e) { notify((e as Error).message); return false }
}
export function usePage(op: string, revision: number, guid = '', pageNumber?:number) {
  const [value, set] = useState<{key:string, rows:Track[], done:boolean, total:number}>({key:'', rows:[], done:false,total:0})
  const key = pageKey(op, revision, guid, pageNumber)
  useEffect(() => {
    if (!op) return
    let alive = true
    async function fetch() {
      const rows: Track[] = []
      let stamp: number | undefined
      while (alive) {
        const offset = pageNumber === undefined ? rows.length : pageNumber * 100
        const page: Page = await player.call(op, {offset, guid, revision:stamp})
        if (!alive) return
        if (page.loading) {
          await new Promise(r => setTimeout(r, 120))
          continue
        }
        stamp = page.revision
        rows.push(...page.items)
        const done = !page.items.length || offset + page.items.length >= page.total
        if (done || rows.length === page.items.length) set({key, rows:rows.slice(), done, total:page.total})
        if (done || pageNumber !== undefined) break
      }
    }
    fetch().catch(e => { if (alive) { set({key, rows:[], done:true,total:0}); notify(e.message) } })
    return () => { alive = false }
  }, [op, guid, key, revision,pageNumber])
  return value.key === key ? value : {key, rows:[], done:false,total:0}
}

// Keep a bounded cache and request only visible covers. Duplicate rows share the same promise.
export const ArtRevision=createContext(0)
const covers = new Map<string, {request:Promise<string>;revision:number;ready:boolean}>()
let inflight = 0
const jobs: (() => void)[] = []
function cover(id: string, revision:number) {
  const prev=covers.get(id)
  if (!prev||(!prev.ready&&prev.revision!==revision)) {
    const promise = new Promise<string>(resolve => {
      function load() {
        inflight++
        player.call<string>('art', {track_id:id}).then(resolve, () => resolve('')).finally(() => {
          inflight--
          jobs.shift()?.()
        })
      }
      if (inflight < 4) load()
      else jobs.push(load)
    })
    const entry={request:promise,revision,ready:false}
    promise.then(src=>{entry.ready=!!src})
    covers.set(id, entry)
    if (covers.size > 120) covers.delete(covers.keys().next().value!)
  }
  return covers.get(id)!.request
}
export function Art({song, className = ''}: {song?: Track | null; className?:string}) {
  const ref = useRef<HTMLSpanElement>(null)
  const [loaded, set] = useState({id:'', src:''})
  const id = song?.id
  const revision=useContext(ArtRevision)
  useEffect(() => {
    if (player.demo || !id || !ref.current) return
    let alive = true
    const observer = new IntersectionObserver(entries => {
      if (alive && entries.some(entry => entry.isIntersecting)) {
        observer.disconnect()
        cover(id!,revision).then(src => { if (alive) set({id:id!, src}) })
      }
    }, {rootMargin:'100px'})
    observer.observe(ref.current)
    return () => { alive = false; observer.disconnect() }
  }, [id,revision])
  const src = loaded.id === id && loaded.src
  const tile = song?.art
  const tone = [...(song?.album || song?.title || '')].reduce((a, b) => (a * 31 + b.charCodeAt(0)) % 360, 218)
  return <span ref={ref} aria-hidden className={'art ' + className} style={{'--tone':tone} as CSSProperties}>
    {tile !== undefined ? <span className="sheet" style={{backgroundPosition:(tile % 3 * 50) + '% ' + Math.floor(tile / 3) * 100 + '%'}}/>
      : src ? <img src={src} draggable={false} alt=""/> : <span className="blank"><Disc3/></span>}
  </span>
}

export function Icon({name, hint, children, onClick, active, disabled = false, extra = ''}: {
  name:string; hint?:string; children:ReactNode; onClick:()=>void; active?:boolean; disabled?:boolean; extra?:string
}) {
  return <button disabled={disabled} className={'icon ' + extra + (active ? ' active' : '')} aria-label={name} aria-pressed={active}
    data-tip={hint||name} onClick={onClick}>{children}</button>
}
export function Favorite({song, liked}: {song:Track; liked:boolean}) {
  return <Icon name={liked ? '取消收藏' : '收藏'} extra="favorite" active={liked} onClick={() =>
    act('favorite', {tracks:[song.id],value:!liked}, liked ? '已取消收藏' : '已加入收藏')}>
    <Heart fill={liked ? 'currentColor' : 'none'}/>
  </Icon>
}
export function PlayIcon({pause}: {pause?:boolean}) {
  return pause===undefined ? <Play fill="currentColor"/> :
    <span aria-hidden="true" className="playShape" data-pause={pause}><Play fill="currentColor"/><Pause fill="currentColor"/></span>
}

function Range({label, value, max, change, disabled, time}: {
  label:string; value:number; max:number; change:(v:number)=>void; disabled?:boolean; time?:boolean
}) {
  const [draft, setDraft] = useState<number>()
  const [hover, setHover] = useState<number>()
  const v = clamp(draft ?? value, 0, max)
  const describe = (n:number) => time ? formatTime(n) : Math.round(n) + '%'
  const tip = draft ?? hover
  const commit = (v: number) => { setDraft(undefined); change(v) }
  const cancel = () => { setHover(undefined); setDraft(undefined) }
  return <span className="slider">
    <input aria-label={label} aria-valuetext={describe(v)} type="range" min={0} max={max || 1} value={v} step="any" disabled={disabled}
      style={{'--pct':v * 100 / (max || 1) + '%'} as CSSProperties}
      onPointerMove={e=>{
        if (disabled || e.buttons) return
        const r = e.currentTarget.getBoundingClientRect()
        setHover(Math.floor(rangePreview(e.clientX-r.left, r.width, max)))
      }}
      onPointerLeave={()=>setHover(undefined)} onPointerDown={()=>setHover(undefined)}
      onChange={e => setDraft(+e.target.value)} onPointerCancel={cancel}
      onPointerUp={e => { if (!disabled && e.button === 0) commit(+e.currentTarget.value) }}
      onKeyUp={() => { if (draft !== undefined) commit(draft) }} onBlur={cancel}/>
    {!disabled && tip!==undefined && <b aria-hidden="true" style={{left:'clamp(24px,'+tip*100/max+'%,100% - 24px)'}}>{describe(tip)}</b>}
  </span>
}
export function Transport({state,start}: {state:State;start?:()=>void}) {
  const active = state.playing && !state.paused
  const menuId=useId()
  const [origin,open]=useState<{anchor:HTMLButtonElement;last:boolean}>()
  const close=useCallback(()=>open(undefined),[])
  const name=state.enabled?'切换到顺序播放':playbackName(state)+'，开启智能随机'
  return <div className="transport">
    <button className={'icon orderToggle'+(state.enabled?' active':'')} aria-label={name} aria-pressed={state.enabled}
      aria-haspopup="menu" aria-expanded={!!origin} aria-controls={origin?menuId:undefined}
      data-tip={name+' · 右键选择模式'} aria-description="右键或上下方向键选择播放模式"
      onClick={()=>{close();act('mode',{enabled:!state.enabled})}}
      onContextMenu={e=>{e.preventDefault();open({anchor:e.currentTarget,last:false})}}
      onKeyDown={e=>{
        if(['ArrowDown','ArrowUp','ContextMenu'].includes(e.key)||e.shiftKey&&e.key==='F10'){
          e.preventDefault();open({anchor:e.currentTarget,last:e.key==='ArrowUp'})
        }
      }}>
      {state.enabled ? <Shuffle/> : state.nativeOrder===1 ? <Repeat/> : state.nativeOrder===2 ? <Repeat1/> : <ListOrdered/>}
    </button>
    {origin&&<ActionMenu id={menuId} origin={origin} close={close} label="播放模式" extra="orderMenu">
      {(['智能随机','顺序播放','列表循环','单曲循环'] as const).map((label,i)=>{
        const selected=i===(state.enabled?0:(state.nativeOrder??0)+1)
        return <button key={label} tabIndex={-1} role="menuitemradio" aria-checked={selected} onClick={()=>{
          origin.anchor.focus({preventScroll:true});close()
          if(!selected)act(i?'play_order':'mode',i?{order:i-1}:{enabled:true},'已切换到'+label)
        }}>{label}{selected&&<Check className="end"/>}</button>
      })}
    </ActionMenu>}
    <Icon name="上一首" onClick={() => act('previous')}><SkipBack fill="currentColor"/></Icon>
    <Icon name={active ? '暂停' : '播放'} extra="primaryPlay" onClick={start || (() => act('play_pause'))}><PlayIcon pause={active}/></Icon>
    <Icon name="下一首" onClick={() => act('next')}><SkipForward fill="currentColor"/></Icon>
    <Icon name="调整随机偏好" hint="调整随机偏好 · 先预览，应用后生效" onClick={() => window.dispatchEvent(new Event('preference'))}><SlidersHorizontal/></Icon>
  </div>
}
export function Seek({state:s}: {state:State}) {
  const elapsed = formatTime(s.position), total = formatTime(s.current?.duration)
  const width = Math.max(5, elapsed.length, total.length) + 'ch'
  return <div className="seek"><span style={{width}}>{elapsed}</span>
    <Range time key={s.current?.id} label="播放进度" value={s.position} max={s.current?.duration || 0}
      disabled={!s.seekable || !s.current?.duration} change={seconds => act('seek',{seconds,track_id:s.current?.id})}/>
    <span style={{width}}>{total}</span></div>
}
function Volume({value,restore}: {value:number;restore:number}) {
  return <span className="volume"><Icon name={value <= -100 ? '取消静音' : '静音'}
    onClick={() => act('volume', {value:value <= -100 ? restore : -100})}>
    {value <= -100 ? <VolumeX/> : <Volume2/>}
  </Icon>
  <Range label="音量" value={loudness(value)} max={100} change={v => act('volume',{value:decibels(v)})}/></span>
}
export function Bar({state, lyricSettings, liked, detail, queue, toggleQueue, open, hero=false, fallback, start,restoreVolume}: {
  lyricSettings:()=>void; hero?:boolean; fallback?:Track; start?:()=>void
  restoreVolume:number
  state:State; liked:boolean; detail:boolean; queue:boolean; toggleQueue:()=>void; open:()=>void
}) {
  const song = state.current || (hero ? fallback : undefined)
  const label = useRef<HTMLSpanElement>(null)
  useEffect(() => {
    const el = label.current, text = el?.firstElementChild
    if (!el || !text) return
    const observer = new ResizeObserver(() => {
      const distance = text.clientWidth - el.clientWidth
      const seconds = titleScrollSeconds(distance)
      el.style.setProperty('--distance', -distance + 'px')
      el.style.setProperty('--duration', seconds + 's')
      el.classList.toggle('scrollTitle', seconds > 0)
    })
    observer.observe(el)
    observer.observe(text)
    return () => observer.disconnect()
  }, [song?.title])
  return <footer className={'playerBar '+(hero?'hero':'mini')} aria-label="播放控制">
    <div className="now">
      <button className="openDetail" data-tip={state.current?'展开封面与歌词':'播放精选'} onClick={state.current?open:start} aria-label={state.current?'展开正在播放':'播放精选'} disabled={!song}>
        <span className="coverLink"><Art key={song?.id} song={song} className={detail ? '' : 'shared'}/><ChevronUp aria-hidden="true"/></span>
        <span className="meta"><strong ref={label} data-tip={song?.title}><span key={song?.title}>{song?.title || '尚未播放'}</span></strong>
          <small>{song ? song.artist || '未知歌手' : '从音乐库选择歌曲'}</small></span>
      </button>
      {song && <Favorite song={song} liked={liked}/>}
    </div>
    <div className="center"><Transport state={state} start={!state.current && fallback ? start : undefined}/><Seek state={state}/></div>
    <div className="tools">
      <button className={'icon'+(state.desktopLyrics?' active':'')} aria-label="歌词"
        data-tip={state.current?'展开歌词 · 右键设置桌面歌词':'桌面歌词设置'}
        aria-description="右键或按 Shift + F10 打开桌面歌词设置"
        onClick={state.current?open:lyricSettings}
        onContextMenu={e=>{e.preventDefault();lyricSettings()}}
        onKeyDown={e=>{if(e.key==='ContextMenu'||(e.shiftKey&&e.key==='F10')){e.preventDefault();lyricSettings()}}}>
        <MicVocal/>{hero && <span>歌词</span>}</button>
      {!hero && <Icon name="待播队列" hint={queue?'收起待播队列':'查看待播、调整顺序'} extra="queueToggle" active={queue} onClick={toggleQueue}>
        <ListMusic/>{!!state.priorityCount&&<span className="queueCount" aria-hidden>{state.priorityCount}</span>}
      </Icon>}
      <Volume value={state.volume} restore={restoreVolume}/>
    </div>
  </footer>
}

export function Stage({state:s, lyricSettings, back, liked,queue,toggleQueue,restoreVolume}: {
  lyricSettings:()=>void; state:State; back:()=>void; liked:boolean; queue:ReactNode;toggleQueue:()=>void;restoreVolume:number
}) {
  const song = s.current!
  useLayoutEffect(()=>{
    if(player.demo)return
    act('immersive',{enabled:true})
    return ()=>{act('immersive',{enabled:false})}
  },[])
  const [doc, set] = useState<{synced:boolean; lines:ReturnType<typeof groupLines>}>()
  const scroll = useRef<HTMLDivElement>(null)
  const [reading, setReading] = useState(false)
  const resumeTimer = useRef(0)
  function follow() {
    clearTimeout(resumeTimer.current)
    setReading(false)
  }
  function browse() {
    if (!doc?.synced || current<0) return
    clearTimeout(resumeTimer.current)
    setReading(true)
    resumeTimer.current = window.setTimeout(follow,5000)
  }
  useEffect(() => {
    set(undefined)
    setReading(false)
    let alive = true
    async function read() {
      let offset = 0
      const lines:Line[] = []
      while (alive) {
        const data:{synced:boolean; lines:Line[]; next?:number} = await player.call('lyrics', {
          track_id:song.id, revision:s.lyricsRevision, offset
        })
        lines.push(...data.lines)
        if (!data.next || data.next <= offset) {
          if (alive) set({synced:data.synced, lines:groupLines(lines,data.synced)})
          return
        }
        offset = data.next
      }
    }
    read().catch(() => { if (alive) set({synced:false,lines:[]}) })
    return () => { alive = false; clearTimeout(resumeTimer.current) }
  }, [song.id, s.lyricsRevision])
  const current = doc?.synced ? findLine(doc.lines, s.position) : -1
  const previous = useRef(-1)
  useLayoutEffect(() => {
    const box = scroll.current
    if (!box || reading || queue) return
    if (current < 0) box.scrollTop = 0
    else {
      const el = box.children[current] as HTMLElement
      const jump = s.reduce || previous.current < 0 || Math.abs(previous.current - current)>1
      box.scrollTo({top:el.offsetTop - (box.clientHeight - el.offsetHeight) / 2, behavior:jump ? 'instant' : 'smooth'})
    }
    previous.current = current
  }, [current, doc, s.reduce, reading, !!queue])
  return <section role="dialog" aria-label="正在播放" className="stage">
    <Art song={song} className="wash"/>
    <Icon name="收起正在播放" extra="back" onClick={back}><ChevronDown/></Icon>
    <div className="stageTools">
      <Volume value={s.volume} restore={restoreVolume}/>
      <Icon name="桌面歌词设置" hint={s.desktopLyrics?'桌面歌词已开启 · 调整显示':'桌面歌词设置'} active={!!s.desktopLyrics} onClick={lyricSettings}><Monitor/></Icon>
      <Icon name={queue?'返回歌词':'查看待播队列'} active={!!queue} onClick={toggleQueue}>
        {queue?<MicVocal/>:<ListMusic/>}
      </Icon>
    </div>
    <div className="record">
      <Art song={song} className="shared"/>
      <div className="stageTitle"><div className="meta"><strong>{song.title}</strong><small>{song.artist}</small></div>
        <Favorite song={song} liked={liked}/></div>
      <Seek state={s}/><Transport state={s}/>
    </div>
    <div className="lyricColumn" hidden={!!queue}>
    <div className="lines" ref={scroll} onWheel={browse} onTouchMove={browse}>
      {doc?.lines.length ? doc.lines.map(({text,t},i) => <button
        key={i} data-tip={'跳转至 '+formatTime(Math.max(0,t))} aria-description={'跳转至 '+formatTime(Math.max(0,t))} className={i === current ? 'here' : ''} disabled={!doc.synced || !s.seekable}
        onClick={() => { follow(); act('seek',{seconds:Math.max(0,t), track_id:song.id}) }}>
        {text.map((line,k) => <span key={k}>{line}</span>)}</button>) : <p>{doc ? '暂无歌词' : '正在读取歌词…'}</p>}
    </div>
      {reading && <button className="follow" aria-label="回到当前歌词" onClick={follow}><AudioLines/>回到当前歌词</button>}
    </div>
    {queue && <section className="stageQueue" aria-label="待播队列">
      <h2>接下来</h2><div className="feedScroll">{queue}</div>
    </section>}
  </section>
}

export function Preference({state, close, open, dialog}: {
  state:State; close:()=>void; open:boolean; dialog:RefObject<HTMLDialogElement|null>
}) {
  const [point, set] = useState(state.point)
  const [busy, wait] = useState(false)
  const [error, fail] = useState('')
  // An acknowledgement can clear the live preview while the sheet is still fading out.
  // The retained rows are display-only. Only the current validated preview can be applied.
  const [leaving, freeze] = useState<State['preview']>(null)
  const current = canApply(state, point) ? state.preview : null
  const p = !open || busy ? leaving : current
  const {x,y} = point
  useLayoutEffect(() => {
    const el = dialog.current!
    el.showModal()
    return () => el.close()
  }, [dialog])
  useEffect(() => {
    if (!open) return
    let alive = true
    const timer = setTimeout(() => {
      fail('')
      player.call('preview',{x,y,include_queue:true}).catch(e => { if (alive) fail(e.message) })
    }, 85)
    return () => { alive = false; clearTimeout(timer) }
  }, [x,y,state.source,open])
  function cancel() {
    if (open && !busy) { freeze(current); act('cancel'); close() }
  }
  async function apply() {
    if (!open || !current || busy) return
    freeze(current)
    wait(true)
    try {
      await player.call('apply', {token:current.token,source:current.source,revision:current.revision})
      close()
      notify(player.demo ? '已预览偏好位置' : '已应用新的播放顺序')
    } catch (e) { fail((e as Error).message); freeze(null); wait(false) }
  }
  function drag(e: React.PointerEvent<HTMLDivElement>) {
    const box = e.currentTarget.getBoundingClientRect()
    set(pointAt(e.clientX-box.left,e.clientY-box.top,box.width,box.height))
  }
  return <dialog ref={dialog} className="preferenceSheet" aria-label="随机偏好" inert={!open} onCancel={e => { e.preventDefault(); cancel() }}
    onKeyDown={e => { if (e.key==='Enter' && (e.target as HTMLElement).tagName !== 'BUTTON') { e.preventDefault(); apply() } }}>
    <header><h2>随机偏好</h2><Icon name="关闭偏好" disabled={busy} onClick={cancel}><X/></Icon></header>
    <div className="preference">
      <div className="map">
        <span>风格跳跃</span><span>少听</span><span>常听</span><span>风格相似</span>
        <div tabIndex={0} aria-label="用方向键调整常听程度和风格" className="pad"
          onPointerDown={e => { if (!busy) { e.currentTarget.setPointerCapture(e.pointerId); drag(e) } }}
          onPointerMove={e => { if (!busy && e.currentTarget.hasPointerCapture(e.pointerId)) drag(e) }}
          onKeyDown={e => {
            if (!busy && e.key.startsWith('Arrow')) {
              e.preventDefault()
              const dx = Number(e.key==='ArrowRight') - Number(e.key==='ArrowLeft')
              const dy = Number(e.key==='ArrowUp') - Number(e.key==='ArrowDown')
              set(pointAt(x*50 + 50 + dx*5, 50-y*50-dy*5, 100, 100))
            }
          }}>
          <i style={{left:(x+1)*50+'%',top:(1-y)*50+'%'}}/>
        </div>
        <button disabled={busy} className="reset" onClick={() => set({x:0,y:0})}><RotateCcw/>恢复均衡</button>
      </div>
      <section><h3>{x < -.2 ? '少听探索' : x > .2 ? '常听优先' : '均衡聆听'} · {y > .2 ? '风格跳跃' : y < -.2 ? '风格相似' : '风格均衡'}</h3>
        <small>{p?.queue_count ? '优先待播' : player.demo ? '示例顺序' : '顺序预览'}{p && ' · 共 ' + p.total + ' 首'}</small>
        {p ? p.tracks.slice(0,5).map((song,i) => <div className="miniRow" key={i}>
          <Art song={song}/><div className="meta"><strong>{song.title}</strong><small>{song.artist}</small></div>
        </div>) : <p>{error || '正在更新预览…'}</p>}
        {p && error && <p role="alert">{error}</p>}
      </section>
    </div>
    <div className="actions">
      <button onClick={cancel} disabled={busy}>取消</button><button className="pill" disabled={!current || busy} onClick={apply}>
        <Check/>{busy ? '应用中…' : '应用'}</button></div>
  </dialog>
}
