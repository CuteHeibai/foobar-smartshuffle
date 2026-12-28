import {ActionMenu} from './ActionMenu'
import {useCallback,useId,useLayoutEffect,useRef,useState} from 'react'
import { Check, ChevronLeft, ChevronDown, Clock3, ListPlus, Sparkles, Copy, FolderPlus, ListEnd, ListStart, Pencil, Play, Plus, Radio, Trash2, X } from 'lucide-react'
import {player} from 'player-source'
import {Icon,notify} from './components'
import type {State,Request,Playlist} from './model'

const cueKey='smartshuffle.playlistMenuSeen.v1'
let seen=false
function hasSeenMenu(){
  try{return seen||localStorage.getItem(cueKey)==='1'}catch{return seen}
}

export function PlaylistShortcuts({s,home,openTool}:{s:State;home:boolean;openTool:(key:'later'|'collections')=>void}){
  const id=useId()
  const [origin,show]=useState<{anchor:HTMLButtonElement;last:boolean}>()
  const [used,mark]=useState(hasSeenMenu)
  const close=useCallback(()=>show(undefined),[])
  function open(anchor:HTMLButtonElement,last=false){
    show({anchor,last})
    seen=true
    mark(true)
    try{localStorage.setItem(cueKey,'1')}catch{/* The session hint still works without storage. */}
  }
  function choose(run:()=>void){
    origin?.anchor.focus({preventScroll:true})
    close()
    run()
  }
  const hint=home?'整单待播、稍后听':'整单待播、智能合集'
  const current=home?s.current:undefined
  return <div className="fastLists" role="group" aria-label="歌单快捷操作">
    <button className="newList" aria-keyshortcuts="Control+N" data-tip="新建歌单　Ctrl + N" onClick={()=>lists({action:'create'})}><Plus/>新建歌单</button>
    <button className="moreLists" aria-haspopup="menu" aria-expanded={!!origin} aria-controls={origin?id:undefined}
      data-tip={current?'加入歌单、'+hint:hint} aria-description={current?'加入歌单、'+hint:hint}
      onClick={e=>origin?close():open(e.currentTarget)}
      onKeyDown={e=>{
        if(e.key==='ArrowDown'||e.key==='ArrowUp'){e.preventDefault();open(e.currentTarget,e.key==='ArrowUp')}
      }}>更多<ChevronDown aria-hidden/></button>
    {home&&!used&&<span className="menuCue" aria-hidden>{hint}</span>}
    {origin&&<ActionMenu origin={origin} id={id} label="更多歌单操作" extra="listPopup" close={close}>
      {current&&<button role="menuitem" tabIndex={-1} onClick={()=>choose(()=>lists({action:'copy',tracks:[current.id]}))}>
        <ListPlus/><span>加入歌单<small>{current.title}</small></span></button>}
      <button role="menuitem" tabIndex={-1} disabled={!s.playlists.some(p=>p.count)} onClick={()=>choose(()=>lists({action:'enqueue'}))}>
        <ListEnd/><span>整单待播<small>{s.playlists.some(p=>p.count)?'可多选，插到下一首或排在队尾':'先向歌单添加歌曲'}</small></span></button>
      {home?<button role="menuitem" tabIndex={-1} onClick={()=>choose(()=>openTool('later'))}>
        <Clock3/><span>稍后听<small>查看暂存的歌曲</small></span></button>:
        <button role="menuitem" tabIndex={-1} onClick={()=>choose(()=>openTool('collections'))}><Sparkles/>智能合集</button>}
    </ActionMenu>}
  </div>
}

type Action='create'|'manage'|'rename'|'duplicate'|'enqueue'|'copy'|'move'|'remove'|'delete'|'folder'
export type ListRequest={action:Action;list?:Playlist;tracks?:string[];items?:number[]}
export function lists(req:ListRequest){window.dispatchEvent(new CustomEvent('playlist-tools',{detail:req}))}
export function PlaylistActions({s,request:r,close,visit}:{s:State;request:ListRequest;close:()=>void;visit:(guid:string)=>void}){
 const dialog=useRef<HTMLDialogElement>(null)
 const list=r.list, guid=list?.guid
 const [action,set]=useState(r.action)
 const [name,rename]=useState('')
 const [chosen,choose]=useState<string[]>(guid?[guid]:[])
 const [smart,shuffle]=useState(false)
 const [busy,lock]=useState(false)
 const [error,fail]=useState('')
 const tracks=r.tracks||[]
 const count=chosen.reduce((n,g)=>n+(s.playlists.find(p=>p.guid===g)?.count||0),0)
 useLayoutEffect(()=>{const d=dialog.current!;d.showModal();return ()=>d.close()},[])
 useLayoutEffect(()=>{fail('');const d=dialog.current!;d.scrollTop=0;if(action!=='copy'&&action!=='move')d.querySelector('input')?.focus()},[action])
 const transfer=action==='move'||action==='copy'
 const back=()=>{if(!busy){if(action===r.action||transfer)close();else set(r.action)}}
 const title={manage:list?.name,create:'新建歌单',rename:'重命名',duplicate:'复制为新歌单',enqueue:'整单待播',copy:'加入歌单',move:'移动到歌单',remove:'从歌单移除',delete:'删除歌单',folder:'同步文件夹'}[action]
 const send=(action:string,fields:Request={})=>player.call<{guid?:string;count:number;first:number;total:number;cancelled?:boolean}>('playlist_action',{guid,action,...fields})
 async function run(task:()=>Promise<string|void>){
   if(busy)return
   lock(true);fail('')
   try{const msg=await task();if(msg)notify(msg);close()}
   catch(e){fail((e as Error).message)}finally{lock(false)}
 }
 const edit=(a:Action)=>{rename(a==='rename'?list!.name:a==='duplicate'?list!.name+' (副本)':'');set(a)}
 const add=(position:'next'|'tail')=>run(async()=>{
   const result=await send('enqueue',{guids:chosen,position,order:smart?'smart':'native'})
   return '已加入 '+result.count+' 首 · 从第 '+result.first+' 位开始，共 '+result.total+' 首'
 })
 const create=()=>run(async()=>{
   const n=name.trim()
   if(!n)throw Error('请输入歌单名称')
   if(action==='create'||action==='copy'){
     const result=await player.call<{guid:string}>('tool_change',{key:'playlist',name:n})
     if(tracks.length)await send('copy',{guid:result.guid,tracks})
     visit(result.guid)
   }else{
     const result=await send(action,{name:n})
     if(result.guid)visit(result.guid)
   }
   return (action==='rename'?'已重命名为':'已创建')+'「'+n+'」'
 })
 const picker=action==='copy'||action==='move'||action==='enqueue'
 const dangerous=action==='delete'||action==='remove'||action==='folder'
 return <dialog ref={dialog} aria-label={title} className="listDialog" onKeyDown={e=>e.stopPropagation()}
   onCancel={e=>{e.preventDefault();back()}} onClick={e=>{if(e.target===e.currentTarget&&!busy)close()}}>
   <div>
     <header>{!transfer&&action!==r.action&&<Icon name="返回操作" onClick={back}><ChevronLeft/></Icon>}
       <h2>{title}</h2><Icon name="关闭歌单操作" disabled={busy} onClick={close}><X/></Icon></header>
     <fieldset disabled={busy}>
     {action==='manage'&&list&&<>
       <p>{list.count} 首歌曲{list.automatic?' · 文件夹智能歌单':''}</p>
       <button disabled={!list.count} onClick={()=>run(async()=>{await player.call('play_playlist',{guid})})}><Play/>播放此歌单</button>
       <button disabled={!list.count} onClick={()=>edit('enqueue')}><ListEnd/>整单待播</button>
       <button disabled={!list.count||s.source===guid} onClick={()=>run(async()=>{await send('source');return '已设置续播来源，当前歌曲继续播放'})}>
         <Radio/>{s.source===guid?'当前续播来源':'设为续播来源'}</button>
       <hr/>
       {list.writable!==false&&<div className="transferOptions" role="group" aria-label="导入">
         <button onClick={()=>run(async()=>{await send('files')})}><Plus/>添加文件</button>
         <button onClick={()=>run(async()=>{await send('directory')})}><FolderPlus/>添加文件夹</button>
       </div>}
       <button onClick={()=>edit('folder')}><FolderPlus/>{list.automatic?'更换同步文件夹':'转为文件夹智能歌单'}</button>
       <hr/>
       <button onClick={()=>edit('rename')}><Pencil/>重命名</button>
       <button onClick={()=>edit('duplicate')}><Copy/>复制为新歌单</button>
       <button className="destructive" disabled={s.source===guid} onClick={()=>edit('delete')}><Trash2/>删除歌单</button>
     </>}
     {picker&&<>
       {action==='enqueue'?<p>按勾选顺序加入，保留重复歌曲。当前播放不变。</p>:<p>已选 {tracks.length} 首歌曲</p>}
       {transfer&&list?.writable&&<div className="transferOptions" role="group" aria-label="转存方式">
         <button aria-pressed={action==='copy'} onClick={()=>set('copy')}><Copy/>加入歌单</button>
         <button aria-pressed={action==='move'} onClick={()=>set('move')}><ListEnd/>移动到</button>
       </div>}
       {action==='move'&&<p>选择目标后，将从「{list?.name}」移出所选歌曲。</p>}
       {action==='copy'&&<form onSubmit={e=>{e.preventDefault();create()}}>
          <input placeholder="新歌单名称" aria-label="新歌单名称" maxLength={100} required value={name} onChange={e=>rename(e.target.value)}/>
          <button disabled={!name.trim()}>新建并加入</button>
       </form>}
       <div className="listPicker">{s.playlists.map(p=>{
         const order=chosen.indexOf(p.guid)
         return action==='enqueue'?<button key={p.guid} aria-pressed={order>=0} disabled={!p.count}
           onClick={()=>choose(order<0?[...chosen,p.guid]:chosen.filter(x=>x!==p.guid))}>
           <i>{order>=0?order+1:''}</i><span>{p.name}</span><small>{p.count} 首</small></button>:
           <button key={p.guid} disabled={p.writable===false||action==='move'&&p.guid===guid}
           onClick={()=>run(async()=>{await send(action,{guid:p.guid,from:guid,tracks,items:r.items});return '已'+(action==='move'?'移动':'加入')+'到「'+p.name+'」'})}>
           <span>{p.name}</span><small>{p.writable===false?'只读':p.count+' 首'}</small></button>
       })}</div>
       {action==='enqueue'&&<>
         <button aria-pressed={smart} disabled={player.demo} onClick={()=>shuffle(!smart)}><i>{smart&&<Check/>}</i>智能随机排列<small>已选 {count} 首</small></button>
         <div className="listPair"><button disabled={!count} onClick={()=>add('next')}><ListStart/>下一首播放</button>
          <button disabled={!count} onClick={()=>add('tail')}><ListEnd/>加入队尾</button></div>
       </>}
     </>}
     {['create','rename','duplicate'].includes(action)&&<>
       <form onSubmit={e=>{e.preventDefault();create()}}>
         <input placeholder="歌单名称" aria-label="歌单名称" maxLength={100} required value={name} onChange={e=>rename(e.target.value)}/>
         <button disabled={!name.trim()}>{action==='rename'?'保存':'创建'}</button>
       </form>
       {action==='create'&&!tracks.length&&<button onClick={()=>run(async()=>{const result=await player.call<{cancelled?:boolean}>('tool_change',{key:'folder'});if(!result.cancelled)return '智能歌单已创建'})}><FolderPlus/>从文件夹创建智能歌单</button>}
     </>}
     {dangerous&&list&&<>
       <p>{action==='folder'?'将按所选文件夹重新生成「'+list.name+'」的内容。':action==='delete'?'删除歌单「'+list.name+'」？保留音乐文件。':'从「'+list.name+'」移除 '+tracks.length+' 首？保留收藏及音乐文件。'}</p>
       <div className="listPair"><button onClick={back}>取消</button><button onClick={()=>run(async()=>{
         const result=await send(action,{tracks,items:r.items,confirm:list.name,count:list.count})
         if(result.cancelled)return
         if(action==='delete')visit('')
         return '已更新歌单'
       })}>确认{title}</button></div>
     </>}
     </fieldset>
     {error&&<p role="alert">{error}</p>}
   </div>
 </dialog>
}
