import test from 'node:test'
import assert from 'node:assert/strict'
import { player as sample } from '../web/src/demo.ts'
import * as model from '../web/src/model.ts'
import { buildIndex, findLine, canApply, pointAt, groupLines, reorder, matches, decibels, loudness, formatTime, titleScrollSeconds,
  durationLabel, rangePreview, pageKey } from '../web/src/model.ts'

const song = { id: 'file://D:\\音频.flac|0', title: '潮汐', artist: 'Rin', album: '岸', duration: 237 }
const other = { ...song, title: 'Night Train', id: 'file://D:\\音频.flac|1' }

test('a reopened queue cannot show the cached order of a previous revision', () => {
  for (const op of ['priority','upcoming']) {
    const old = pageKey(op, 8, '', 0)
    assert.notEqual(pageKey(op, 9, '', 0), old)
    assert.notEqual(pageKey(op, 8, '', 1), old)
    assert.equal(pageKey(op, 8, '', 0), old)
  }
  assert.notEqual(pageKey('list', 8, 'a'), pageKey('list', 8, 'b'))
  assert.notEqual(pageKey('priority', 8, '', 0), pageKey('upcoming', 8, '', 0))
})

test('queue and transport labels follow the host order even outside Smart Shuffle', () => {
  assert.deepEqual([0,1,2,4].map(nativeOrder=>model.playbackName({enabled:false,nativeOrder})),
    ['顺序播放','列表循环','单曲循环','原生播放顺序'])
  assert.equal(model.playbackName({enabled:true,nativeOrder:2}),'智能随机')
})

test('tools preview exposes all playback orders and keeps unrelated switches independent', async () => {
  let s
  const stop=sample.subscribe(next=>s=next)
  try {
    await sample.call('ready')
    assert.equal(s.tools,true)
    for(const order of [0,1,2]){
      await sample.call('play_order',{order})
      assert.deepEqual([s.enabled,s.nativeOrder],[false,order])
    }
    await sample.call('mode',{enabled:true})
    await sample.call('strategy',{value:'free'})
    await sample.call('desktop_lyrics',{enabled:true})
    assert.deepEqual([s.enabled,s.strategy,s.desktopLyrics],[true,'free',true])
    await sample.call('desktop_lyrics',{enabled:false})
    await sample.call('strategy',{value:'round'})
  } finally { stop() }
})

test('priority edits distinguish adding next from appending and reject a stale queue position',async()=>{
  const queue=async()=>(await sample.call('priority',{offset:0})).items.map(t=>t.id)
  const before=await queue()
  await sample.call('enqueue',{tracks:['sample-2','sample-3'],position:'end'})
  await sample.call('enqueue',{tracks:['sample-4']})
  assert.deepEqual(await queue(),['sample-4',...before,'sample-2','sample-3'])
  await assert.rejects(sample.call('queue_remove',{index:0,track_id:'sample-2'}))
  for(const [index,track_id] of [[0,'sample-4'],[before.length,'sample-2'],[before.length,'sample-3']])
    await sample.call('queue_remove',{index,track_id})
  assert.deepEqual(await queue(),before)
})
test('the active playlist locates the correct repeated occurrence and ignores a stale hint',()=>{
  const rows=[song,other,song]
  const s={source:'source',current:song,playing:true,sourceItem:2}
  assert.equal(model.playingRow(rows,s,'source'),2)
  assert.equal(model.playingRow(rows,s,'other'),0)
  assert.equal(model.playingRow(rows,{...s,sourceItem:1},'source'),0)
  assert.equal(model.playingRow(rows,{...s,playing:false},'source'),-1)
})
test('queue edits keep duplicate occurrences, support replacement and undo, and never restart playback',async()=>{
  let state
  const off=sample.subscribe(s=>state=s)
  const rows=async()=>(await sample.call('priority',{offset:0})).items.map(t=>t.id)
  const edit=(action,fields={})=>sample.call('queue_edit',{action,queueRevision:state.queueRevision,...fields})
  try{
    await sample.call('ready')
    const saved=await rows()
    const now=()=>[state.current.id,state.paused,state.position,state.source,state.personalRevision]
    const before=now()
    const info=await sample.call('enqueue',{tracks:['sample-3','sample-2','sample-3'],position:'replace',queueRevision:state.queueRevision})
    assert.deepEqual([info.first,info.total,info.duplicates],[1,3,1])
    assert.deepEqual(await rows(),['sample-3','sample-2','sample-3'])
    const stale=state.queueRevision
    await edit('move',{index:2,to:1,track_id:'sample-3'})
    assert.deepEqual(await rows(),['sample-3','sample-3','sample-2'])
    await assert.rejects(edit('clear',{queueRevision:stale}))
    await edit('undo')
    assert.deepEqual(await rows(),['sample-3','sample-2','sample-3'])
    await edit('clear')
    assert.deepEqual(await rows(),[])
    await edit('undo')
    await assert.rejects(edit('undo'))
    assert.deepEqual(await rows(),['sample-3','sample-2','sample-3'])
    await sample.call('enqueue',{tracks:saved,position:'replace',queueRevision:state.queueRevision})
    assert.deepEqual(now(),before)
  }finally{off()}
})
test('home playlist shortcuts create, copy and queue without replacing playback',async()=>{
  let s
  const off=sample.subscribe(next=>s=next)
  try {
    await sample.call('ready')
    const initial=[s.source,s.current.id,s.position]
    const result=await sample.call('tool_change',{key:'playlist',name:'晨间'})
    assert.equal(s.playlists.at(-1).guid,result.guid)
    await sample.call('playlist_action',{action:'copy',guid:result.guid,tracks:['sample-2','sample-4']})
    assert.equal(s.playlists.at(-1).count,2)
    await sample.call('playlist_action',{action:'enqueue',guids:[result.guid],position:'next',order:'native'})
    assert.deepEqual((await sample.call('priority',{offset:0})).items.slice(0,2).map(t=>t.id),['sample-2','sample-4'])
    assert.deepEqual([s.source,s.current.id,s.position],initial)
    await sample.call('queue_edit',{action:'undo',queueRevision:s.queueRevision})
  } finally {off()}
})
test('duration summary includes repeated occurrences and never guesses missing lengths', () => {
  assert.equal(durationLabel([]), '')
  assert.equal(durationLabel([song, song]), '8 分钟')
  assert.equal(durationLabel([{...song, duration:3600},song]), '1 小时 4 分钟')
  assert.equal(durationLabel([{...song, duration:22}]), '22 秒')
  assert.equal(durationLabel([song,{...other, duration:undefined}]), '')
  assert.equal(durationLabel([song,{...other, duration:0}]), '')
})

test('hover preview follows the slider thumb travel, including both endpoints', () => {
  assert.equal(rangePreview(-2,112,300),0)
  assert.equal(rangePreview(6,112,300),0)
  assert.equal(rangePreview(56,112,300),150)
  assert.equal(rangePreview(111,112,300),300)
  assert.equal(rangePreview(15,0,100),0)
})

test('library uses RawPath plus subsong, groups by album artist and preserves order', () => {
  const duet = { ...other, artist: 'Rin / Yan', albumArtist: 'Rin' }
  const separate = { ...song, artist: 'Yan', id: 'd|0' }
  const { albums, songs } = buildIndex([song, duet, song, separate])
  assert.deepEqual(songs, [song, duet, separate])
  assert.equal(albums.length, 2)
  assert.deepEqual(albums[0].songs, [song, duet])
  assert(matches(duet, '夜') === false)
  assert(matches(duet, '  NIGHT   岸 rin '))
})

test('preview cannot be applied after a source, point, revision or queue change', () => {
  const point = { x: -.5, y: 1 }
  const preview = { point, token: 'from-engine', revision: 5, source: 'g', include_queue: true }
  const state = { revision: 5, source: 'g', preview }
  assert(canApply(state, point))
  for (const invalid of [{ revision: 6 }, { source: 'h' }, { preview_pending: true },
    { preview: { ...preview, token: '' } }, { preview: null }]) {
    assert(!canApply({ ...state, ...invalid }, point))
  }
  assert(!canApply(state, { ...point, y: 0 }))
  assert(!canApply({ ...state, preview:{ ...preview, include_queue:false } }, point))
  assert.deepEqual(pointAt(-200, -10, 100, 100), { x: -1, y: 1 })
  assert.deepEqual(pointAt(50, 50, 100, 100), { x: 0, y: 0 })
})

test('preference always includes the queue, even if there are no queued tracks yet', () => {
  const point = { x: 0, y: 0 }
  for (const queue_count of [0, 81, 512]) {
    const preview = { point, token: 'valid', revision: 8, source: 'source', include_queue:true, queue_count }
    const state = { revision: 8, source: 'source', preview }
    assert(canApply(state, point))
    assert(!canApply({ ...state, preview:{ ...preview, include_queue:false } }, point))
  }
})

test('timestamped translations stay paired, seeking backwards and preroll clear the active line', () => {
  const lines = groupLines([{ t: 2, text: 'one' }, { t: 2, text: '一' }, { t: 8, text: 'two' }], true)
  assert.deepEqual(lines[0].text, ['one', '一'])
  assert.equal(findLine(lines, 8), 1)
  assert.equal(findLine(lines, 2.1), 0)
  assert.equal(findLine(lines, 0), -1)
  assert.equal(groupLines([{ t: -1, text: 'a' }, { t: -1, text: 'b' }], false).length, 2)
  assert.equal(formatTime(NaN), '0:00')
  assert.equal(formatTime(72.8), '1:12')
})

test('marquee ignores rounding and keeps long mixed-script titles readable at any width', () => {
  assert.equal(titleScrollSeconds(-4), 0)
  assert.equal(titleScrollSeconds(1), 0)
  assert.ok(titleScrollSeconds(8) >= 4)
  assert.ok(titleScrollSeconds(600) >= 25)
  assert.equal(titleScrollSeconds(600), 2 * titleScrollSeconds(300))
})

test('moving playlist occurrences never conflates duplicate songs or emits a no-op', () => {
  assert.deepEqual(reorder(5, [1, 3], 5), [0, 2, 4, 1, 3])
  assert.equal(reorder(5, [1, 2], 3), null)
  assert.equal(reorder(5, [1], 1), null)
})

test('volume round trips, including mute', () => {
  assert.equal(decibels(0), -100)
  assert.equal(decibels(100), 0)
  for (const value of [0, 25, 50, 75, 100]) assert.equal(loudness(decibels(value)), value)
})

test('ten thousand tracks preserve stable order and distinct subsongs when filtering', () => {
  const input = Array.from({length:10000},(_,i) => ({
    ...song, title:'Movement ' + i, id:'file://album-' + (i>>1) + '.flac|' + (i%2), album:'Suite ' + (i>>1)
  }))
  const {songs,albums} = buildIndex([...input,...input])
  assert.equal(albums.length,5000)
  assert.deepEqual(songs,input)
  assert.deepEqual(songs.filter(t=>matches(t,'Movement 9999')), [input[9999]])
  const order = reorder(songs.length,[4,9999],2)
  assert.equal(new Set(order).size,10000)
  assert.deepEqual(order.slice(0,5),[0,1,4,9999,2])
})

test('offline preview plays a playlist and a requested upcoming song without clearing the browse source', async () => {
  let state
  const off=sample.subscribe(s=>{state=s})
  try {
    await sample.call('ready')
    const rows=(await sample.call('list',{guid:'1',offset:0})).items
    assert.equal(state.source,'0')
    await sample.call('play_playlist',{guid:'1'})
    assert.equal(state.source,'1')
    assert.equal(state.current.id,rows[0].id)
    await sample.call('play_id',{track_id:rows[2].id})
    assert.equal(state.current.id,rows[2].id)
    await sample.call('play',{guid:'1',tracks:[rows[0].id],track_id:rows[0].id})
    assert.equal((await sample.call('upcoming',{offset:0})).items.length,rows.length-1)
  } finally {off()}
})
