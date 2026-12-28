import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { Check, ChevronLeft, ChevronRight, Maximize2, Pin, Play, SkipBack, SkipForward, X } from 'lucide-react'
import { player } from 'player-source'
import { Art, Icon, PlayIcon, act } from './components'
import type { Request, State, Track } from './model'

type MenuItem={label:string;checked?:boolean;disabled?:boolean;separator?:boolean;command?:number;children?:MenuItem[]}
type Device={name:string;output_id:string;device_id:string;active:boolean}
type Details={
  gain?:string;tagged?:number
  reduce?:boolean;devices?:Device[];dsp?:{crossfade:{enabled:boolean;available:boolean;duration_ms:number};
    equalizer:{enabled:boolean;available:boolean;preset:string}}
  personal?:boolean;history?:boolean;favorites?:boolean;listening?:boolean;enabled?:boolean
  locked?:boolean;font_bold?:boolean;karaoke_fill?:boolean;mode?:string;color_preset?:string;font_size?:number
  width?:number;experimental_lyrics?:boolean;has_lyrics?:boolean
  opacity?:number;offset_ms?:number;online_lyrics?:boolean;auto_search_eslyric?:boolean;align_lyrics?:boolean
  actions?:{id:string;label:string;key:string;error:string}[]
  current?:string;available?:boolean;automatic?:boolean;checking?:boolean;error?:string;phase?:string;release?:{version:string}
  paused?:boolean;pending?:number;completed?:number;total_groups?:number;total_duplicates?:number
  groups?:{key:string;title:string;artist:string;items:{path:string;format:string}[]}[]
  token?:string;items?:MenuItem[]|Track[];total?:number
  stats?:{rows:{id:string;title:string;artist:string;seconds:number;plays:number}[];total:number;recording:boolean}
}
const labels:Record<string,string>={
  'Open...':'打开…','Add files...':'添加文件…','Add folder...':'添加文件夹…','New playlist':'新建歌单',
  'Add location...':'添加位置…','Preferences':'首选项','Preferences...':'首选项…','Exit':'退出',
  'Play':'播放','Pause':'暂停','Stop':'停止','Next':'下一首','Previous':'上一首','Order':'播放顺序',
  'Play or pause':'播放或暂停','Properties':'属性','Properties...':'属性…','Copy':'复制','Select all':'全选',
  'File Operations':'文件操作','Playback Statistics':'播放统计','Convert':'转换','ReplayGain':'回放增益'
}
function labelOf(item:MenuItem) {
  const clean=item.label.split('\t')[0].replace(/&&|&/g,m=>m==='&&'?'&':'').trim()
  return labels[clean]||clean
}
// Keep each SDK command and its original parent context, including inherited locks.
export function menuGroups(items:MenuItem[],query:string){
  const groups:{name:string;items:MenuItem[]}[]=[]
  const needle=query.trim().toLocaleLowerCase()
  function walk(nodes:MenuItem[],parents:string[],disabled:boolean){
    const name=parents.join(' › ')
    let group:typeof groups[number]|undefined
    for(const node of nodes){
      if(node.separator){group=undefined;continue}
      const label=labelOf(node)
      const locked=disabled||!!node.disabled
      if(node.children?.length){
        group=undefined
        walk(node.children,[...parents,label],locked)
        continue
      }
      if(![name,label,node.label].join(' ').toLocaleLowerCase().includes(needle))continue
      if(!group){group={name,items:[]};groups.push(group)}
      group.items.push({...node,disabled:locked})
    }
  }
  walk(items,[],false)
  return groups
}
function localDay(ago:number) {
  const now=new Date()
  now.setDate(now.getDate()-ago)
  return [now.getFullYear(),String(now.getMonth()+1).padStart(2,'0'),String(now.getDate()).padStart(2,'0')].join('-')
}

type Props={state:State;tracks?:string[];panel:string;title:string;page:string;back:()=>void;close:()=>void}
export function ToolDetails({state:s,tracks,panel,title,page,back,close}:Props) {
  const [data,set]=useState<Details>()
  const [busy,lock]=useState(false)
  const [notice,tell]=useState('')
  const [tick,refresh]=useState(0)
  const [query,search]=useState('')
  const [offset,seek]=useState(0)
  const [days,period]=useState(30)
  const [selected,device]=useState<number>()
  const [confirm,confirming]=useState<{label:string;run:()=>void}>()
  const [name,rename]=useState('')
  const header=useRef<HTMLButtonElement>(null)
  const lyricStatus=panel==='settings:desktop_lyrics'?[s.desktopLyrics,s.desktopLocked,s.current?.id,s.lyricsRevision].join('|'):''
  const current=panel==='track'?s.current?.id:undefined
  const [startDay]=useState(()=>localDay(0))
  const laterRevision=panel==='later'?s.personalRevision:0
  const menu=panel==='selection'||panel==='track'||panel.startsWith('menu:')
  const previous=()=>confirm?confirming(undefined):back()
  useLayoutEffect(()=>{
    header.current?.focus({preventScroll:true})
    header.current?.closest('dialog')?.scrollTo(0,0)
  },[panel,offset])
  useEffect(()=>{
    if(!current&&panel==='track'){tell('当前没有播放歌曲');set(undefined);return}
    if(panel==='collections'||panel==='playlists'){set({});return}
    let alive=true, timer=0
    async function load(){
      try{
        const fields:Request={key:panel}
        if(panel==='stats')Object.assign(fields,{from:localDay(days-1),to:startDay})
        if(panel==='later')fields.offset=offset
        if(current)fields.track_id=current
        if(panel==='selection')fields.tracks=tracks
        const next=await player.call<Details>('tool_read',fields)
        if(!alive)return
        if(panel==='later'&&offset>0&&!next.items?.length){seek(offset-50);return}
        set(next)
        if(menu){search('');confirming(undefined)}
        if(next.checking||['downloading','preparing','verifying'].includes(next.phase||''))timer=window.setTimeout(load,850)
      }catch(e){if(alive)tell((e as Error).message)}
    }
    load()
    return ()=>{alive=false;clearTimeout(timer)}
  },[panel,current,tick,offset,days,menu,laterRevision,startDay,tracks,lyricStatus])
  async function send(op:string,fields:Request,success='已更新',quit=false){
    if(busy)return
    lock(true);tell('')
    try{
      const reply=await player.call<{cancelled?:boolean}>(op,fields)
      if(quit&&!reply?.cancelled){close();return}
      tell(reply?.cancelled?'已取消':success)
      refresh(n=>n+1)
    } catch(e) {tell((e as Error).message)}
    finally{lock(false)}
  }
  function change(key:string,f:Request={},message?:string,quit=false){
    return send('tool_change',{key,...f},message,quit)
  }
  function toggle(label:string,enabled:boolean|undefined,go:(next:boolean)=>void){
    return <button className="toolItem" role="switch" aria-checked={!!enabled} disabled={busy}
      onClick={()=>go(!enabled)}><span>{label}</span><i aria-hidden="true"/></button>
  }
  function choose(label:string,value:string,options:Record<string,string>,go:(next:string)=>void,disabled=false){
    return <label className="toolField"><span>{label}</span>
      <select disabled={busy||disabled} value={value} onChange={e=>go(e.target.value)}>
        {!(value in options)&&<option disabled value={value}>自定义</option>}
        {Object.entries(options).map(([id,text])=><option value={id} key={id}>{text}</option>)}
      </select></label>
  }
  function action(label:string,go:()=>void,hint?:string){
    return <button className="toolItem" disabled={busy} onClick={go}><span>{label}</span>
      {hint&&<small>{hint}</small>}<ChevronRight className="end"/></button>
  }
  const reload=()=>{tell('');set(undefined);refresh(t=>t+1)}
  function scanGain(scope:'selection'|'current'|'library'){
    const all=scope==='library',song=scope==='current'?s.current:undefined
    const ids=song?[song.id]:tracks||[]
    const target=all?'整个音乐库':song?'《'+song.title+'》':'所选 '+ids.length+' 首歌曲'
    const label=all?'扫描整个音乐库':song?'扫描当前歌曲':'扫描所选歌曲的音量'
    return action(label,()=>confirming({
      label:'扫描'+target+'的逐曲增益？扫描结束后，请在 foobar2000 中核对结果，再决定是否更新标签。继续扫描吗',
      run:()=>change('scan_gain',all?{scope:'library'}:{scope:'selection',tracks:ids},'已请求扫描，请查看播放器提示',true)
    }),'ReplayGain')
  }
  function body(d:Details):ReactNode{
    if(menu){
      const groups=menuGroups((d.items||[]) as MenuItem[],query)
      return <>
        {panel==='selection'&&!query&&<section><h3>音量均衡</h3>
          <p>{d.tagged??0} / {tracks?.length??0} 首有单曲增益。可在“播放与音频”开启均衡。</p>
          {scanGain('selection')}</section>}
        <div className="commandSearch">
          <input type="search" aria-label="搜索命令" placeholder="搜索命令或分组" value={query} onChange={e=>search(e.target.value)}/>
        </div>
        {groups.map(({name,items},g)=><section key={g} aria-label={name||undefined}>
          {name&&<h3>{name}</h3>}
          {items.map((item,i)=>{
            const text=labelOf(item)
            const label=/^(添加到播放队列|Add to playback queue)$/i.test(text)?'添加到 foobar2000 原生队列':text
            const shortcut=item.label.split('\t')[1]
            const run=()=>send('tool_menu_execute',{token:d.token,command:item.command},'',true)
            const full=name?name+' › '+label:label
            return <button className="toolItem menuCommand" key={item.command??'disabled-'+i} disabled={busy||item.disabled||!item.command}
              title={full} onClick={()=>{
                if(/remove|delete|erase|clear|reset|删除|移除|清空|重置|回收站/i.test(full))confirming({label:full,run})
                else run()
              }}>
              {item.checked&&<Check/>}<span>{label}</span>{shortcut&&<small>{shortcut}</small>}
            </button>
          })}
        </section>)}
        {!groups.length&&<p role="status">{query?'没有匹配的命令':'目前没有可用的命令'}</p>}
      </>
    }
    switch(panel){
      case 'settings:appearance':return <section>
        {choose('界面外观',s.appearance,{light:'浅色',dark:'深色'},mode=>send('appearance',{mode}))}
        {toggle('减少动态效果',d.reduce,value=>change('reduce',{value}))}
      </section>
      case 'settings:playback':{
        const devices=d.devices||[],active=devices.findIndex(v=>v.active),chosen=selected??active
        const cf=d.dsp?.crossfade,eq=d.dsp?.equalizer
        const fade=cf?.enabled?String(cf.duration_ms):'0'
        const preset=eq?.enabled?eq.preset:'off'
        return <>
          <section><h3>播放顺序</h3>
            {choose('播放模式',s.enabled?'smart':String(s.nativeOrder??0),{smart:'智能随机',0:'顺序播放',1:'列表循环',2:'单曲循环'},
              mode=>mode==='smart'?send('mode',{enabled:true}):send('play_order',{order:Number(mode)}))}
            {s.enabled&&choose('随机策略',s.strategy||'round',{round:'整轮',free:'自由偏好'},value=>send('strategy',{value}))}
          </section>
          <section><h3>音量均衡</h3>
            {choose('回放增益',d.gain??'off',{off:'关闭',track:'逐曲均衡',album:'按专辑均衡',order:'跟随播放顺序'},
              mode=>change('gain',{mode},'已更新回放增益，从下一首生效'))}
            <p>逐曲模式拉近歌曲间的音量差，专辑模式保留曲间动态。需要 ReplayGain 标签。开启时会根据已有峰值防止削波。</p>
            {s.current&&scanGain('current')}
            {scanGain('library')}
          </section>
          <section><h3>音频输出</h3>
            {choose('输出设备',String(chosen),Object.fromEntries(devices.map((v,i)=>[i,v.name])),i=>device(Number(i)),!devices.length)}
            {devices[chosen]&&chosen!==active&&action('应用输出设备',()=>{
              const {output_id,device_id}=devices[chosen]
              change('output',{output_id,device_id},'已切换输出设备');device(undefined)
            })}
            {choose('交叉淡化',fade,{'0':'关闭','1000':'1 秒','2000':'2 秒','3000':'3 秒','5000':'5 秒','8000':'8 秒'},
              v=>change('crossfade',{enabled:v!=='0',duration_ms:Number(v)}),!cf?.available)}
            {choose('均衡器',preset,{off:'关闭',flat:'平直',vocal:'人声',bass_boost:'低音增强',pop:'流行',acg_rock:'动漫摇滚',jazz:'爵士',classical:'古典'},
              v=>change('equalizer',{enabled:v!=='off',preset:v}),!eq?.available)}
          </section>
          <section>{action('播放器首选项',()=>change('settings',{},''))}</section>
        </>
      }
      case 'settings:desktop_lyrics':{
        const patch=(option:string)=>(value:boolean|number|string)=>change('lyrics',{option,value})
        const step=(key:string,label:string,value:number,unit:string,delta:number,min:number,max:number,write=patch(key))=>
          <div className="toolField"><span>{label}</span>
            <button disabled={busy||value<=min} aria-label={'减小'+label} onClick={()=>write(Math.max(min,value-delta))}>−</button>
            <output>{value} {unit}</output>
            <button disabled={busy||value>=max} aria-label={'增大'+label} onClick={()=>write(Math.min(max,value+delta))}>＋</button></div>
        return <>
          <section>
            {toggle('显示桌面歌词',d.enabled,patch('enabled'))}
            {toggle('锁定并穿透鼠标',d.locked,patch('locked'))}
            <p>{d.locked?'右键底栏歌词按钮，即可回到这里解锁。':'解锁后可拖动桌面歌词，也可以拖动两侧调整宽度。'}</p>
            {d.enabled&&!d.has_lyrics&&<p role="status">{s.current?'当前尚无可显示的歌词':'开始播放后显示歌词'}</p>}
            {choose('显示方式',d.mode||'bilingual',{single:'单行',double:'双行',bilingual:'双语'},patch('mode'))}
            {choose('高亮颜色',d.color_preset||'apple_blue',{apple_blue:'蓝色',apple_white:'白色',cover:'跟随封面',mint:'薄荷',gold:'金色',netease_red:'红色'},patch('color_preset'))}
            {step('font_size','字号',d.font_size??28,'pt',2,18,56)}
            {step('width','窗口宽度',d.width??760,'px',40,420,1400,patch('width'))}
            {step('opacity','不透明度',Math.round(100*(d.opacity??.95)),'%',5,30,100,v=>patch('opacity')(Number(v)/100))}
            {step('offset_ms','时间偏移',d.offset_ms??0,'ms',100,-10000,10000)}
            {toggle('加粗文字',d.font_bold,patch('font_bold'))}
            {action('重置位置',()=>patch('reset_position')(true))}
          </section>
          <section>
            {toggle('自动搜索 ESLyric',d.auto_search_eslyric,patch('auto_search_eslyric'))}
            {toggle('实验性逐字歌词',d.experimental_lyrics,patch('experimental_lyrics'))}
            <p>同时应用于全屏和桌面歌词。关闭时按句显示，并保留逐字设置。</p>
            {d.experimental_lyrics&&<>
              {toggle('逐字高亮',d.karaoke_fill,patch('karaoke_fill'))}
              {toggle('联网查找与预取歌词',d.online_lyrics,patch('online_lyrics'))}
              {toggle('本地歌词时间对齐',d.align_lyrics,patch('align_lyrics'))}
              <p>联网查找会发送歌名和歌手。本地对齐需要 Whisper tiny 模型。</p>
            </>}
          </section>
        </>
      }
      case 'settings:shortcuts':return <>
        <section>{toggle('全局快捷键',d.enabled,value=>change('shortcuts',{value}))}
          <p>输入组合键后按 Enter 保存，留空可解除绑定。</p>
          {d.actions?.map(a=><div key={a.id}>
            <form className="toolField" onSubmit={e=>{
              e.preventDefault()
              const value=String(new FormData(e.currentTarget).get('key')||'').trim()
              if(value!==a.key)change('shortcut',{action:a.id,value})
            }}>
              <label htmlFor={'hotkey-'+a.id}>{a.label}</label>
              <input id={'hotkey-'+a.id} key={a.key} name="key" placeholder="未设置" defaultValue={a.key} disabled={busy} maxLength={48}/>
              <button aria-label={'保存'+a.label} disabled={busy} type="submit"><Check/></button>
            </form>
            {a.error&&<p>{a.error}</p>}
          </div>)}
        </section>
        <section>{action('播放器键盘快捷键',()=>change('open_shortcuts',{},''))}</section>
      </>
      case 'settings:personal':return <>
        <section>{toggle('收藏、历史与稍后听',d.personal,value=>change('personal',{value}))}
          {toggle('记录聆听统计',d.history,value=>change('history',{value}))}</section>
        <section><h3>智能随机的偏好信号</h3>
          {toggle('参考收藏',d.favorites,value=>change('favorites',{value}))}
          {toggle('参考聆听记录',d.listening,value=>change('listening',{value}))}
        </section>
      </>
      case 'settings:advanced':return <>
        <section>{toggle('本地音频分析',!d.paused,value=>change('scan',{value:!value}))}
          <p>已分析 {d.completed??0} 首 · 等待 {d.pending??0} 首</p></section>
        <section><h3>个人数据与配置</h3>
          {action('导出备份',()=>change('export',{},'备份已导出'))}
          {action('合并备份',()=>confirming({label:'合并备份和现有记录',run:()=>change('merge',{},'已合并备份')}))}
          {action('从备份恢复',()=>confirming({label:'用所选备份覆盖现有配置和个人记录',run:()=>change('overwrite',{},'已恢复备份')}))}
        </section>
        <section>{action('播放器首选项',()=>change('settings',{},''))}</section>
      </>
      case 'settings:updates':return <section>
        <p>当前版本 {d.current||'—'}</p>
        {toggle('启动时自动检查',d.automatic,value=>change('automatic',{value}))}
        {d.checking?<p>正在检查更新…</p>:action('检查更新',()=>change('update_check',{},''))}
        {d.available&&action('更新并重启',()=>confirming({label:'更新并重启播放器',run:()=>change('update_install',{},'正在准备更新')}),d.release?.version)}
        {d.error&&<p>{d.error}</p>}
      </section>
      case 'settings:duplicates':return <section>
        {action('重新检查',reload,d.total_groups+' 组 · '+d.total_duplicates+' 首重复')}
        {d.groups?.map(g=><details key={g.key}><summary>{g.title} · {g.artist}</summary>
          {g.items.map((item,i)=><p key={i}>{item.path}</p>)}</details>)}
        {!d.groups?.length&&<p>没有找到疑似重复歌曲</p>}
      </section>
      case 'collections':return <section>
        <p>选择一个合集开始播放，按当前曲库和记录生成。</p>
        {Object.entries({top_recent:'最近高分常听',forgotten_favorites:'收藏久未听',hidden_gems:'曲库遗珠',energetic:'动感节奏',chill:'舒缓轻听'})
          .map(([id,label])=><button className="toolItem" key={id} disabled={busy}
            onClick={()=>change('collection',{collection:id},'',true)}><Play/>{label}</button>)}
      </section>
      case 'later':return <section>
        {!(d.items?.length)&&<p>暂时没有稍后听的歌曲。</p>}
        {(d.items as Track[]||[]).map(t=><div className="toolTrack" key={t.id}>
          <button className="miniRow" disabled={busy} onClick={()=>change('later_play',{track_id:t.id},'',true)}>
            <Art song={t}/><span className="meta"><strong>{t.title}</strong><small>{t.artist}</small></span><Play/>
          </button>
          <button className="icon" disabled={busy} aria-label={'从稍后听移除 '+t.title}
            onClick={()=>send('listen_later',{track_id:t.id,value:false},'已从稍后听移除')}><X/></button>
        </div>)}
        {(d.total??0)>50&&<div className="toolField">
          <button disabled={!offset} onClick={()=>seek(offset-50)}>上一页</button>
          <span>{offset/50+1} / {Math.ceil((d.total||0)/50)}</span>
          <button disabled={offset+50>=(d.total||0)} onClick={()=>seek(offset+50)}>下一页</button>
        </div>}
      </section>
      case 'stats':return <section>
        {choose('最近',String(days),{'7':'7 天','30':'30 天','90':'90 天'},value=>{set(undefined);period(Number(value))})}
        <p>{d.stats?.recording?'正在记录':'已暂停记录'} · 共 {d.stats?.total||0} 首，按播放次数排行</p>
        {d.stats?.rows.map((song,i)=><div className="toolTrack" key={song.id+'-'+i}>
          <b>{i+1}</b><span className="meta"><strong>{song.title}</strong><small>{song.artist}</small></span>
          <small>{song.plays} 次 · {Math.round(song.seconds/60)} 分钟</small>
        </div>)}
      </section>
      case 'playlists':return <>
        <section>
          <form className="toolField" onSubmit={e=>{
            e.preventDefault()
            if(name.trim())change('playlist',{name:name.trim()},'已在歌单中创建「'+name.trim()+'」')
          }}>
            <input required maxLength={100} value={name} aria-label="歌单名称" placeholder="歌单名称"
              disabled={busy} onChange={e=>rename(e.target.value)}/>
            <button type="submit" disabled={busy||!name.trim()}>创建</button>
          </form>
        </section>
        <section>{action('从文件夹创建智能歌单',()=>change('folder',{},'已创建智能歌单'))}</section>
      </>
      default:return <p>暂时无法打开该页面</p>
    }
  }
  return <div className="toolDetail" data-panel={panel} onKeyDown={e=>{
    if(e.key==='Escape'&&(confirm||query)){e.preventDefault();e.stopPropagation();if(confirm)previous();else search('')}
  }}>
    <header>
      <button className="icon" aria-label={'返回'+page} ref={header} onClick={previous}><ChevronLeft/></button>
      <strong>{title}</strong>
      <button className="icon" aria-label="关闭工具" onClick={close}><X/></button>
    </header>
    {notice&&<p className="toolNote" role="status">{notice}</p>}
    {confirm?<section>
      <p>确认{confirm.label}？</p>
      <div className="toolField"><button onClick={()=>confirming(undefined)}>取消</button>
        <button onClick={()=>{confirming(undefined);confirm.run()}}>确认</button></div>
    </section>:data?body(data):notice?action('重试',reload):<p role="status">正在读取…</p>}
  </div>
}

export function MiniBar({state:s}:{state:State}) {
  const [pin,setPin]=useState(false)
  const playing=s.playing&&!s.paused
  const restore=()=>act('tool_change',{key:'mini',enabled:false})
  return <section className="compactPlayback" aria-label="迷你播放器" onKeyDown={e=>{
    if(e.key==='Escape'){e.preventDefault();e.stopPropagation();restore()}
  }}>
    <button onClick={restore} className="compactSong" title="恢复完整窗口" aria-label="恢复播放器">
      <Art song={s.current}/><span className="meta"><strong>{s.current?.title||'尚未播放'}</strong><small>{s.current?.artist}</small></span>
    </button>
    <Icon name="上一首" onClick={()=>act('previous')}><SkipBack fill="currentColor"/></Icon>
    <Icon name={playing?'暂停':'播放'} extra="compactPlay" onClick={()=>act('play_pause')}><PlayIcon pause={playing}/></Icon>
    <Icon name="下一首" onClick={()=>act('next')}><SkipForward fill="currentColor"/></Icon>
    <Icon name="置顶" active={pin} onClick={async()=>{
      if(await act('tool_change',{key:'mini',enabled:true,pin:!pin}))setPin(!pin)
    }}><Pin/></Icon>
    <Icon name="还原窗口" onClick={restore}><Maximize2/></Icon>
  </section>
}
