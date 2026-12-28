import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { Hints } from './Hints'
import { createRoot } from 'react-dom/client'
import { flushSync } from 'react-dom'
import { Album as Disc, AudioLines, ChevronLeft, ChevronRight, Clock3, Heart, Home,
  ListMusic, Moon, Music2, Search, Settings, Sun, X, ListEnd, Ellipsis } from 'lucide-react'
import {lists,PlaylistActions,PlaylistShortcuts,type ListRequest} from './PlaylistActions'
import { player } from 'player-source'
import { buildIndex, formatTime, matches, playbackName, type State } from './model'
import { act, notify, Art, ArtRevision, Bar, Icon, PlayIcon, Preference, Stage, usePage } from './components'
import { Albums, Rows, Spotlight, play } from './library'
import { PreviewControls } from './PreviewControls'
import { Tools, MiniBar, type ToolPage } from './Tools'
import { PriorityQueue } from './Queue'
import { editQueue } from './queueActions'
import { useLayer, useQuietMotion } from './motion'

const links = [
  ['home','现在就听', Home], ['songs','全部歌曲',Music2], ['albums','专辑',Disc],
  ['playlists','歌单',ListMusic], ['favorites','我的收藏',Heart], ['history','最近播放',Clock3]
] as const
type View = { page:string; id?:string; query?:string; top?:number; limit?:number; back?:boolean }
function PlaylistTile({state, item, open}: {state:State; item:State['playlists'][number]; open:()=>void}) {
  const {rows} = usePage('list',state.catalogRevision,item.guid,0)
  const samples = [...new Map(rows.map(row=>[row.album || row.id,row])).values()]
  return <button className="playlistTile" title={item.name} onClick={open}>
    <span className={'playlistArt'+(samples.length>=4?' mosaic':'')}>
      {samples.length ? samples.slice(0,samples.length>=4?4:1).map(song=><Art key={song.id} song={song}/>) : <ListMusic/>}
    </span>
    <span className="meta"><strong>{item.name}</strong><small>{item.count} 首歌曲
      {state.source===item.guid && <span className="source"><AudioLines/>播放来源</span>}</small></span>
  </button>
}
function Playlists({state,open}: {state:State;open:(guid:string)=>void}) {
  const [limit,setLimit] = useState(20)
  return state.playlists.length ? <div className="playlistGrid">
    {state.playlists.slice(0,limit).map(item=><div className="tileBox" key={item.guid}
      onContextMenu={e=>{e.preventDefault();lists({action:'manage',list:item})}}>
      <PlaylistTile state={state} item={item} open={()=>open(item.guid)}/>
      <Icon name={'管理歌单 '+item.name} onClick={()=>lists({action:'manage',list:item})}><Ellipsis/></Icon>
    </div>)}
    {limit<state.playlists.length && <button className="quiet" onClick={()=>setLimit(limit+20)}>更多歌单</button>}
  </div> : <div className="empty" role="status"><ListMusic/>暂无歌单</div>
}
function App() {
  const [state, set] = useState<State>()
  const [message, show] = useState<{text:string; id:number}>()
  useEffect(() => {
    let timer:number, sequence=0
    const feedback = (ev:Event) => {
      show({text:(ev as CustomEvent<string>).detail,id:++sequence})
      clearTimeout(timer)
      timer = window.setTimeout(()=>show(undefined), 3000)
    }
    window.addEventListener('feedback', feedback)
    const unsub = player.subscribe(set)
    act('ready')
    return () => { unsub(); clearTimeout(timer); window.removeEventListener('feedback',feedback) }
  },[])
  const reduced = useQuietMotion() || !!state?.reduce
  document.documentElement.dataset.theme = state?.appearance || 'light'
  document.documentElement.dataset.reduce = String(reduced)
  document.documentElement.dataset.playing = String(!!state?.playing && !state.paused)
  return <><Hints/>{state ? <ArtRevision.Provider value={state.artRevision||0}><Player state={reduced ? {...state,reduce:true} : state}/></ArtRevision.Provider> : <div className="empty">正在连接播放器…</div>}
    {message && <div key={message.id} role="status" className="toast">{message.text}</div>}</>
}

function Player({state:s}: {state:State}) {
  const [view, setView] = useState<View>({page:'home'})
  const [panel, setPanel] = useState('')
  const [detail, setDetail] = useState(false)
  const [stageQueue,setStageQueue] = useState(false)
  const lastVolume = useRef(-12)
  if (s.volume > -100) lastVolume.current = s.volume
  const [prefs, setPrefs] = useState(false)
  const [tools, setTools] = useState<ToolPage|null>(null)
  const [initialTool,setInitialTool] = useState<'file'|'later'|'collections'|'settings:desktop_lyrics'>()
  function lyricSettings(){
    if(player.demo){notify('桌面歌词在安装版中使用');return}
    setPanel('');setInitialTool('settings:desktop_lyrics');setTools('设置')
  }
  const [listDialog,showListDialog]=useState<ListRequest>()
  useEffect(()=>{
    const handle=(event:Event)=>showListDialog((event as CustomEvent<ListRequest>).detail)
    window.addEventListener('playlist-tools',handle)
    return ()=>window.removeEventListener('playlist-tools',handle)
  },[])
  const queueLayer = useLayer<HTMLDivElement>(!!panel,s.reduce)
  const sheet = useLayer<HTMLDialogElement>(prefs,s.reduce)
  const transition = useRef<ViewTransition | null>(null)
  const [picks,setPicks] = useState(false)
  const [feature, selectFeature] = useState(0)
  const [query, search] = useState('')
  const [trail, update] = useState<View[]>([])
  const main = useRef<HTMLElement>(null)
  const [listTools,attachListTools] = useState<HTMLDivElement|null>(null)
  const restoreTop = useRef<number | undefined>(undefined)
  const input = useRef<HTMLInputElement>(null)
  const {page,id} = view
  const home = page==='home'
  const showQueue = queueLayer.mounted || home || stageQueue
  const source = s.playlists.find(p=>p.guid===s.source)
  const catalog = usePage('library', s.catalogRevision)
  const index = useMemo(()=>buildIndex(catalog.rows),[catalog.rows])
  const favorites = usePage('favorites',s.personalRevision)
  const likes = useMemo(()=>new Set(favorites.rows.map(t=>t.id)),[favorites.rows])
  const history = usePage(page==='history'?'history':'',s.personalRevision)
  const list = s.playlists.find(p=>p.guid===id)
  const playlist = usePage(page==='list'?'list':'',s.catalogRevision,id)
  const [priorityAt, priorityPage] = useState(0)
  const [upcomingAt, upcomingPage] = useState(0)
  const priority = usePage(showQueue?'priority':'',s.queueRevision,'',priorityAt)
  // Native next/previous can change position without an edit or a priority queue notification.
  const cursor = s.enabled ? '' : JSON.stringify([s.source,s.sourceItem,s.current?.id,s.nativeOrder,s.catalogRevision])
  const upcoming = usePage(showQueue?'upcoming':'',s.revision + s.queueRevision,cursor,upcomingAt)
  useEffect(()=>{
    if (!showQueue || (priority.done && priorityAt * 100 >= priority.total)) priorityPage(0)
    if (!showQueue || (upcoming.done && upcomingAt * 100 >= upcoming.total)) upcomingPage(0)
  },[showQueue,priority.total,upcoming.total,priority.done,upcoming.done,priorityAt,upcomingAt])
  const catalogRevision = player.demo ? undefined : s.catalogRevision
  const album = index.albums.find(a=>a.key===id)
  const featured = useMemo(() => {
    const today = new Date()
    const day = Math.floor(Date.UTC(today.getFullYear(),today.getMonth(),today.getDate())/86400000)
    const first = index.songs[player.demo ? 5 : day % index.songs.length]
    if (!first) return []
    const seen = new Set([first.id])
    const items = [first]
    for (const a of index.albums) {
      if (items.length === 6) break
      if (!seen.has(a.songs[0].id)) {items.push(a.songs[0]);seen.add(a.songs[0].id)}
    }
    return items
  },[index])
  const found = useMemo(()=>page==='search' ? index.songs.filter(song=>matches(song,query)) : [],[page,query,index])
  const liked = !!s.current && likes.has(s.current.id)
  const rows = page==='album' ? album?.songs || [] : page==='list' ? playlist.rows :
    page==='favorites' ? favorites.rows : page==='history' ? history.rows : page==='search' ? found : index.songs
  const title = page==='album' ? album?.title : page==='list' ? list?.name : page==='search' ? '搜索结果' :
    links.find(([key])=>key===page)?.[1]
  const active = page==='album'?'albums':page==='list'?'playlists':page
  const ready = page==='list' ? playlist.done : page==='favorites' ? favorites.done : page==='history' ? history.done : catalog.done
  const firstRun = !player.demo && ready && !rows.length && ['home','songs','albums'].includes(page)
  useLayoutEffect(()=>{
    if (restoreTop.current===undefined || !main.current) return
    main.current.scrollTop=restoreTop.current
    if (ready || main.current.scrollTop>=restoreTop.current-1) restoreTop.current=undefined
  },[view,rows.length,ready])
  function navigate(to:View, pop=false, limit?:number) {
    if (pop) update(trail.slice(0,-1))
    else if (to.page!==page || to.id!==id) update([...trail.slice(-24), {...view,query,top:main.current?.scrollTop,limit:limit ?? view.limit}])
    search(to.query || '')
    setView({...to,back:pop})
    if (to.page==='home' && !pop) setPicks(false)
    setPanel('')
    restoreTop.current=to.top || 0
  }
  function back() { navigate(trail.at(-1) || {page:'home'},true) }
  function clearSearch() {
    if (page==='search') back()
    input.current?.blur()
  }
  function showDetail(value:boolean) {
    if (value && !s.current) return
    transition.current?.skipTransition()
    if (s.reduce || !document.startViewTransition) { setDetail(value); return }
    const change = document.startViewTransition(()=>flushSync(()=>setDetail(value)))
    transition.current = change
    change.finished.finally(()=>{ if (transition.current===change) transition.current=null })
  }
  useEffect(() => {
    if (s.reduce || !s.current) transition.current?.skipTransition()
    if (!s.current) setDetail(false)
    if (!s.current || !detail) setStageQueue(false)
  },[s.current?.id,s.reduce,detail])
  useEffect(() => {
    const open = () => setPrefs(true)
    const keys = (e:KeyboardEvent) => {
      if (sheet.mounted || tools || listDialog || e.isComposing || e.defaultPrevented || s.miniPlayer) return
      if(e.ctrlKey&&!e.shiftKey&&!e.altKey&&e.key.toLowerCase()==='n'){e.preventDefault();lists({action:'create'});return}
      if (e.ctrlKey && !e.shiftKey && !e.altKey && e.key.toLowerCase()==='z' &&
          s.canUndoQueue && showQueue && !(e.target instanceof HTMLElement && e.target.closest('input,textarea,[contenteditable]'))) {
        e.preventDefault()
        if(!e.repeat) editQueue('undo',s.queueRevision)
        return
      }
      if (!detail && e.ctrlKey && e.key===',') {
        e.preventDefault()
        setPanel('')
        setTools('设置')
        return
      }
      if (e.key==='Escape') {
        e.preventDefault()
        if (detail && stageQueue) setStageQueue(false)
        else if (detail) showDetail(false)
        else if (panel) setPanel('')
        else if (page==='search' || document.activeElement===input.current) clearSearch()
        else if (page!=='home') back()
        else if (picks) setPicks(false)
      }
      if (!detail && e.ctrlKey && e.key.toLowerCase()==='k') {
        e.preventDefault()
        setPanel('')
        requestAnimationFrame(()=>{input.current?.focus();input.current?.select()})
      }
      if (e.code==='Space' && !e.repeat && e.target instanceof HTMLElement && !e.target.closest('input,button,[tabindex]')) {
        e.preventDefault();act('play_pause')
      }
    }
    window.addEventListener('preference',open)
    window.addEventListener('keydown',keys)
    return ()=>{window.removeEventListener('preference',open);window.removeEventListener('keydown',keys)}
  })
  const nav = (a:typeof links[number]) => {
    const [key,label,Symbol] = a
    return <button key={key} aria-label={label} title={label} aria-current={active===key?'page':undefined} className={active===key ? 'on':''} onClick={()=>navigate({page:key})}>
      <Symbol/><span>{label}</span></button>
  }
  function section(name:string, to:string) {
    return <header className="sectionTitle"><h2>{name}</h2><button onClick={()=>navigate({page:to})}>查看全部<ChevronRight/></button></header>
  }
  function queueRows(data:ReturnType<typeof usePage>, name:string) {
    const at = upcomingAt, move = upcomingPage
    return <section><h3>{name}<small>{data.total}</small>
      {data.total>100 && <span className="paging">
        <Icon name={name+'上一页'} disabled={!at} onClick={()=>move(at-1)}><ChevronLeft/></Icon>
        {at+1} / {Math.ceil(data.total/100)}
        <Icon name={name+'下一页'} disabled={data.done} onClick={()=>move(at+1)}><ChevronRight/></Icon>
      </span>}</h3>
      {data.rows.map((item,i)=>{
        const song = index.byId.get(item.id) || item
        const key=song.id+'-'+i
        return <button key={key} className="miniRow" onClick={() =>
          item.item===undefined ? act('play_id',{track_id:song.id}) :
          act('play_upcoming',{track_id:song.id,item:item.item,source:s.source,revision:s.revision,catalogRevision:s.catalogRevision})}>
        <Art song={song}/><span className="meta">
          <strong title={song.title}>{song.title}</strong><small>{song.artist}</small>
        </span><small className="duration">{song.duration ? formatTime(song.duration) : ''}</small><PlayIcon/></button>
      })}</section>
  }
  const queueSections=<>
    <PriorityQueue s={s} rows={priority.rows} total={priority.total} at={priorityAt} move={priorityPage} byId={index.byId}/>
    {!!upcoming.rows.length && queueRows(upcoming, (priority.total?'原列表续播 · ':'')+playbackName(s))}
    {!upcoming.rows.length && !priority.rows.length && !(priority.done && upcoming.done) && <p role="status">正在读取队列…</p>}
  </>
  if(s.miniPlayer)return <MiniBar state={s}/>
  const shortcuts=<PlaylistShortcuts s={s} home={home} openTool={key=>{setInitialTool(key);setTools('常用')}}/>
  const transport=<Bar lyricSettings={lyricSettings} state={s} hero={home} liked={liked} detail={detail} open={()=>showDetail(true)} queue={!!panel} restoreVolume={lastVolume.current}
    toggleQueue={()=>setPanel(panel?'':'queue')} fallback={featured[0]} start={()=>play(featured,0)}/>
  return <>
    <div className={'shell ' + (home?'listening':'browsing')} inert={detail}>
      {home && s.current && <div className="atmosphere" aria-hidden><Art key={s.current.id} song={s.current}/></div>}
      <header className="mast">
        {PREVIEW && <PreviewControls state={s}/>}
        <nav aria-label="音乐导航">{links.map(nav)}</nav>
        <div className="utilities">
          <div className="search" role="search"><label htmlFor="query"><Search/></label><input id="query" ref={input} type="search" placeholder="搜索" aria-label="搜索歌曲、歌手或专辑" aria-keyshortcuts="Control+k"
            value={query} onChange={e=>{
              const value = e.target.value
              if (!value.trim()) { if (page==='search') back(); else search(''); return }
              if (page!=='search') navigate({page:'search'})
              search(value)
              if (main.current) main.current.scrollTop=0
            }}/>
            {query ? <button aria-label="清除搜索" title="清除搜索" onClick={clearSearch}><X/></button>
              : <label htmlFor="query"><kbd>Ctrl K</kbd></label>}
          </div>
          <Icon name={s.appearance==='dark'?'浅色模式':'深色模式'} onClick={()=>act('appearance',{mode:s.appearance==='dark'?'light':'dark'})}>
            {s.appearance==='dark'?<Sun/>:<Moon/>}</Icon>
          <button className="icon gear" aria-label="设置与工具" data-tip="设置与工具　Ctrl + ," aria-keyshortcuts="Control+,"
            aria-haspopup="dialog" aria-expanded={!!tools} onClick={()=>{setPanel('');setTools('常用')}}><Settings/></button>
        </div>
      </header>
      {!home && transport}
      <section className="content">
        {!home && <header className="heading" inert={!!panel}>
          <Icon name="返回" onClick={back}><ChevronLeft/></Icon>
          <h1 title={title}>{title || '音乐库'}</h1>
          {page==='playlists'&&shortcuts}
          {list&&page==='list'&&<div className="fastLists">
            <button disabled={!list.count} onClick={()=>lists({action:'enqueue',list})}><ListEnd/>整单待播</button>
            <button data-tip="添加文件、设为续播来源、重命名等" onClick={()=>lists({action:'manage',list})}><Ellipsis/>管理歌单</button>
          </div>}
          <div className="listTools" ref={attachListTools}/>
        </header>}
        <main ref={main} inert={!!panel}>
          <div key={page+(id||'')} className="page" data-back={view.back}>
          {home && !firstRun && <div className="listenGrid">
            {transport}
            <section className="feed" aria-label="聆听内容">
              <header className="feedHead">
                <button className={!picks?'current':''} aria-pressed={!picks} aria-label="查看待播" onClick={()=>setPicks(false)}>接下来{!!s.priorityCount&&<span className="queueCount">{s.priorityCount}</span>}</button>
                <button className={picks?'current':''} aria-pressed={picks} aria-label="查看精选" onClick={()=>setPicks(true)}>精选</button>
                {s.source_name && <button className="sourceLink" title={s.source_name} disabled={!source}
                  onClick={()=>source && navigate({page:'list',id:source.guid})}><AudioLines/><span>{s.source_name}</span>{source && <ChevronRight/>}</button>}
              </header>
              {shortcuts}
              <div className="feedScroll" key={String(picks)}>
                {picks && featured.length>0 ? <>
                  <Spotlight songs={featured} likes={likes} state={s} index={feature} change={selectFeature}/>
                  {section('专辑精选','albums')}
                  <Albums shelf albums={index.albums} open={a=>navigate({page:'album',id:a.key})}/>
                  {section('歌曲','songs')}
                  {index.songs.slice(0,6).map((song,i)=><button className="miniRow" key={song.id} onClick={()=>play(index.songs,i,'',catalogRevision)}>
                    <Art song={song}/><span className="meta"><strong>{song.title}</strong><small>{song.artist}</small></span><PlayIcon/>
                  </button>)}
                </> : <>
                  {queueSections}
                  {!priority.rows.length && !upcoming.rows.length && priority.done && upcoming.done && <div className="feedEmpty">
                    <ListMusic/><h3>暂无待播歌曲</h3><button className="pill" onClick={()=>navigate({page:'songs'})}>浏览歌曲<ChevronRight/></button>
                  </div>}
                </>}
              </div>
            </section>
          </div>}
          {page==='playlists' && <Playlists state={s} open={guid=>navigate({page:'list',id:guid})}/>}
          {page==='albums' && <Albums albums={index.albums} initial={view.limit} open={(a,limit)=>navigate({page:'album',id:a.key},false,limit)}/>}
          {page!=='albums' && page!=='playlists' && !home && rows.length>0 && <>
            <Rows rows={rows} state={s} likes={likes} list={list} complete={ready} tools={listTools} overview={{cover:!!album||!!list,artist:album?.artist}}
              catalogRevision={page==='songs'?catalogRevision:undefined}/>
          </>}
          {firstRun && <section className="welcome" aria-label="添加音乐">
            <Music2 aria-hidden/>
            <h2>从第一首歌开始</h2>
            <p>从「文件」菜单添加歌曲或文件夹。</p>
            <button className="pill" onClick={()=>{setInitialTool('file');setTools('菜单')}}>前往添加音乐<ChevronRight/></button>
            {shortcuts}
          </section>}
          {!rows.length && !firstRun && !home && page!=='playlists' && <div className="empty" role="status">{page==='search'?<Search/>:<Music2/>}{!ready ? '正在读取音乐库…' :
            page==='search' ? '没有找到匹配的歌曲' : page==='history' ? '暂无播放记录' : page==='favorites' ?
            '点按歌曲旁的爱心，收藏喜欢的音乐' : list ? '点按「管理歌单」添加文件或文件夹' : '新建歌单后即可添加音乐'}
            {page==='search' && ready && <button className="quiet" onClick={clearSearch}>返回浏览</button>}</div>}
          </div>
        </main>
        {queueLayer.mounted && <div ref={queueLayer.ref} className="queueLayer" inert={!panel}>
          <div className="queueShade" aria-hidden onClick={()=>setPanel('')}/>
          <section className="queue" aria-label="待播队列">
            <header><h2>待播队列</h2><Icon name="关闭队列" onClick={()=>setPanel('')}><X/></Icon></header>
            {s.current && <button className="queueNow" onClick={()=>showDetail(true)} title="查看歌词">
              <Art song={s.current}/><span className="meta">
                <small><AudioLines/>{!s.playing?'上次播放':s.paused?'已暂停':'正在播放'}</small>
                <strong>{s.current.title}</strong><small>{s.current.artist}</small>
              </span><ChevronRight/>
            </button>}
            <div>{queueSections}
              {priority.done && upcoming.done && !priority.rows.length && !upcoming.rows.length && <p role="status">暂无待播歌曲</p>}</div>
          </section>
        </div>}
      </section>
    </div>
    {detail && s.current && <Stage lyricSettings={lyricSettings} state={s} liked={liked} back={()=>showDetail(false)} restoreVolume={lastVolume.current}
      toggleQueue={()=>setStageQueue(q=>!q)} queue={stageQueue ? <>
        {queueSections}
        {priority.done && upcoming.done && !priority.total && !upcoming.total && <p role="status">暂无待播歌曲</p>}
      </> : null}/>}
    {sheet.mounted && <Preference state={s} dialog={sheet.ref} open={prefs} close={()=>setPrefs(false)}/>}
    {listDialog&&<PlaylistActions s={s} request={listDialog} close={()=>showListDialog(undefined)}
      visit={guid=>navigate(guid?{page:'list',id:guid}:{page:'playlists'})}/>}
    {tools && <Tools state={s} page={tools} select={setTools} initialMenu={initialTool}
      close={()=>{setTools(null);setInitialTool(undefined)}}/>}
  </>
}
createRoot(document.getElementById('root')!).render(<App/>)
