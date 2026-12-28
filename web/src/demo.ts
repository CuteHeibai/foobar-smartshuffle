// Silent interaction fixture. No music, user data, random generator or native bridge in this bundle.
import type { Player, State, Track, Request } from './model'
const records = [
  ['云朵来信', '许晴川', '夏日放映室'],
  ['Bloom', 'Lumi Chen', 'In Bloom'],
  ['夜行列车', '海岸公路', 'Midnight Transit'],
  ['慢慢升起', '南方有山', '日出之前'],
  ['山岚', '屿白', '远山回声'],
  ['落日航线', '林屿', '潮汐以南'],
  ['午后四点', '许晴川', '夏日放映室'],
  ['看海的人', '林屿', '潮汐以南'],
  ['Drift', 'Lumi Chen', 'In Bloom'],
  ['新宿以西', '海岸公路', 'Midnight Transit'],
  ['北方的风', '屿白', '远山回声'],
  ['春天的影子', '南方有山', '日出之前']
]
const tracks = records.map(([title, artist, album], i) => ({
  id:'sample-' + i, title, artist, album, duration: [242, 231, 268, 287, 254, 259][i % 6],
  art: [0,1,2,3,4,5,0,5,1,2,4,3][i], favorite: [0,2,7].includes(i)
}))
const folders = [
  {name:'海边散步', ids:[5,0,7,8,2,4]}, {name:'深夜电台', ids:[2,9,5,4]},
  {name:'专注时刻', ids:[4,10,6,11]}, {name:'周末散心', ids:[1,0,3,11]}
]
let state: State = {
  current: tracks[5], playing: true, paused: true, position: 86, volume: -6, seekable: true,
  point: {x: 0, y: 0}, playlists: folders.map(({name, ids}, i) => ({guid:String(i), name, count:ids.length, reorderable:true})),
  enabled: true, source:'0', source_name: folders[0].name, revision: 1, catalogRevision: 1,
  personalRevision: 1, lyricsRevision: 1, queueRevision: 1, preview: null, preview_pending: false,
  appearance:'light', reduce:false,tools:true,nativeOrder:0,strategy:'round',desktopLyrics:false
}
let queue = [tracks[7], tracks[9]]
let undo:typeof queue|undefined
let history = [tracks[5], tracks[2], tracks[0], tracks[3], tracks[7], tracks[4]]
let sequence = tracks.slice()
const subscribers = new Set<(s: State) => void>()
const laterIds=new Set<string>()
function emit(change: Partial<State>) {
  state = {...state, ...change,priorityCount:queue.length,canUndoQueue:!!undo}
  subscribers.forEach(fn => fn(state))
}
function start(song: typeof tracks[number]) {
  if (!song) return
  undo=undefined
  history = [song, ...history.filter(item => item !== song)]
  emit({ current: song, paused:false, position:0, lyricsRevision:state.lyricsRevision+1,
    personalRevision:state.personalRevision+1, queueRevision:state.queueRevision+1 })
}
function next() {
  start(queue.shift() || sequence[(sequence.findIndex(t => t.id === state.current?.id) + 1) % sequence.length])
}
function execute(op: string, f: Record<string, any>):unknown {
  const song = tracks.find(item => item.id === f.track_id)!
  const folder = folders[Number(f.guid)]
  const page = (rows: Track[]) => ({ items:rows.slice(f.offset, f.offset + 100), total:rows.length })
  switch (op) {
    case 'ready': emit({}); break
    case 'library': return page(tracks)
    case 'tool_change':
      if(f.key==='playlist'){
        const guid=String(folders.length)
        folders.push({name:f.name,ids:[]})
        emit({playlists:[...state.playlists,{guid,name:f.name,count:0,reorderable:true}],catalogRevision:state.catalogRevision+1})
        return {guid}
      }
      throw Error('此操作需要安装版')
    case 'playlist_action':{
      if(f.action==='enqueue'){
        const selected=f.guids.flatMap((g:string)=>folders[Number(g)].ids.map(i=>tracks[i].id))
        return execute('enqueue',{tracks:selected,position:f.position==='tail'?'end':'next'})
      }
      if(f.action==='copy')folder.ids.push(...f.tracks.map((id:string)=>tracks.findIndex(t=>t.id===id)))
      else if(f.action==='rename')folder.name=f.name
      else if(f.action==='source'){emit({source:f.guid,source_name:folder.name});return}
      else throw Error('此操作需要安装版')
      emit({playlists:state.playlists.map(p=>p.guid===f.guid?{...p,name:folder.name,count:folder.ids.length}:p),catalogRevision:state.catalogRevision+1})
      return
    }
    case 'list': return page(folder.ids.map(i => tracks[i]))
    case 'favorites': return page(tracks.filter(t => t.favorite))
    case 'history': return page(history)
    case 'priority': return page(queue)
    case 'upcoming': {
      if (state.enabled) return page(sequence.filter(t => t !== state.current))
      const at=sequence.findIndex(t=>t.id===state.current?.id)
      if (state.nativeOrder===2 && at>=0) return page([sequence[at]])
      return page(sequence.slice(at+1).concat(state.nativeOrder===1 ? sequence.slice(0,at+1) : []))
    }
    case 'immersive': break
    case 'play_id': start(song); break
    case 'play_playlist':
    case 'play':
      sequence = folder ? folder.ids.map(i=>tracks[i]) : f.tracks.map((id: string) => tracks.find(t => t.id === id))
      if (folder) emit({ source:f.guid, source_name:folder.name })
      start(song || sequence[0]); break
    case 'play_pause': emit({ paused:!state.paused }); break
    case 'previous': start(sequence[(sequence.findIndex(t => t.id === state.current?.id) + sequence.length - 1) % sequence.length]); break
    case 'next': next(); break
    case 'seek': emit({position:f.seconds}); break
    case 'volume': emit({volume:f.value}); break
    case 'appearance': emit({appearance:f.mode}); break
    case 'favorite':
      for (const t of tracks) if (f.tracks.includes(t.id)) t.favorite = f.value
      emit({personalRevision:state.personalRevision + 1}); break
    case 'enqueue': {
      if(f.position==='replace'&&f.queueRevision!==state.queueRevision)throw Error('待播已更新')
      const added:typeof queue=f.tracks.map((id: string) => tracks.find(t => t.id === id)!)
      undo=queue.slice()
      if(f.position==='replace')queue=[]
      const first=f.position==='end'?queue.length+1:1,seen=new Set(queue)
      let duplicates=0
      for(const t of added){if(seen.has(t))duplicates++;seen.add(t)}
      if(f.position==='end') queue.push(...added)
      else queue.unshift(...added)
      emit({queueRevision:state.queueRevision+1})
      return {first,total:queue.length,duplicates,count:added.length,queueRevision:state.queueRevision}
    }
    case 'queue_edit': {
      if(f.queueRevision!==state.queueRevision)throw Error('待播已更新')
      const before=queue.slice()
      if(f.action==='undo'&&undo){queue=undo;undo=undefined}
      else if(f.action==='clear'){queue=[];undo=before}
      else if(['move','remove'].includes(f.action)&&queue[f.index]?.id===f.track_id){
        if(f.action==='move'&&!(f.to>=0&&f.to<queue.length))throw Error('待播位置无效')
        const track=queue.splice(f.index,1)[0]
        if(f.action==='move')queue.splice(f.to,0,track)
        undo=before
      }else throw Error('待播已更新')
      emit({queueRevision:state.queueRevision+1})
      return {first:(f.to??-1)+1,total:queue.length,queueRevision:state.queueRevision}
    }
    case 'queue_remove':
    case 'queue_play': {
      if(!queue[f.index] || queue[f.index].id!==f.track_id ||
          (f.queueRevision!==undefined && f.queueRevision!==state.queueRevision)) throw Error('优先待播已变化')
      const removed=queue.splice(f.index,1)[0]
      if(op==='queue_play') start(removed)
      else emit({queueRevision:state.queueRevision+1})
      break
    }
    case 'reorder':
      folder.ids = f.order.map((i: number) => folder.ids[i])
      emit({catalogRevision:state.catalogRevision + 1}); break
    case 'mode': emit({enabled:!!f.enabled,nativeOrder:0}); break
    case 'play_order': emit({enabled:false,nativeOrder:f.order}); break
    case 'strategy': emit({strategy:f.value}); break
    case 'desktop_lyrics': emit({desktopLyrics:f.enabled}); break
    case 'tool_read':
      if(f.key==='selection_flags')return {later:f.tracks.every((id:string)=>laterIds.has(id)),liked:f.tracks.every((id:string)=>tracks.find(t=>t.id===id)?.favorite)}
      throw Error('请在安装版中查看')
    case 'later_selection':
    case 'listen_later':
      for(const id of f.tracks||[f.track_id])if(f.value)laterIds.add(id);else laterIds.delete(id)
      emit({inLater:laterIds.has(state.current?.id||'')}); break
    case 'preview': {
      // Recorded states for the visual fixture. Only Engine computes a real permutation.
      const order = f.x < -.25 ? [4,6,11,2,8] : f.y > .25 ? [2,0,4,3,7] : f.x > .25 ? [0,7,2,9,3] : [7,2,0,4,1]
      const rows = f.include_queue && queue.length ? queue : order.map(i => tracks[i])
      emit({preview:{token:'sample', point:{x:f.x,y:f.y}, source:state.source,
        revision:state.revision, include_queue:f.include_queue, queue_count:f.include_queue ? queue.length : 0, tracks:rows, total:rows.length}})
      break
    }
    case 'apply':
      if (state.preview) emit({point:state.preview.point, preview:null, enabled:true})
      break
    case 'cancel': emit({preview:null}); break
    case 'lyrics': return {synced:true, lines:[
      '风停在渡口的另一边', '远处的灯，依次亮起', '沿着海岸走得慢一些', '晚霞落在白色的帆上',
      '听潮水把今天轻轻折起', '穿过橘色的地平线', '把这一刻留给海面', '等星光沿着航线归来',
      '你听，夏天还没有走远', '我们把影子留在岸边'
    ].map((text, i) => ({text, t:!i ? 0 : 56 + i * 7}))}
  }
}
export const player: Player = {
  demo: true,
  async call<T>(op: string, fields: Request = {}) { return execute(op, fields) as T },
  subscribe(listener) {
    subscribers.add(listener)
    const timer = setInterval(() => {
      if (state.paused) return
      if (state.position >= state.current!.duration!) next()
      else emit({position:state.position + .25})
    }, 250)
    return () => { clearInterval(timer); subscribers.delete(listener) }
  }
}
