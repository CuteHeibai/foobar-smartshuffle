'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const root=path.join(__dirname,'../theme/verdant');
function setup(){
  const writes=[],timers=new Map(),toasts=[];
  let now=1000,serial=0,raw='';
  const c=vm.createContext({
    console,Date:{now:()=>now},window:{SetInterval(fn){timers.set(++serial,fn);return serial;},ClearInterval(id){timers.delete(id);}},
    fb:{ProfilePath:'TEST\\'},utils:{ReadTextFile:()=>raw,WriteTextFile(_,json){writes.push(JSON.parse(json));return true;}},
    fsMode:false,ssSceneImage:null,applyKeyMode(){},repaintAll(){},ssShowToast(text){toasts.push(text);}
  });
  for(const f of ['data/smartshuffle.js','ui/menus.js'])vm.runInContext(fs.readFileSync(path.join(root,f),'utf8'),c,{filename:f});
  const tick=ms=>{now+=ms;c.ssPoll();};
  const reply=(r,token)=>{raw=JSON.stringify({version:1,pid:9,request_id:r.id,response:token?
    {ok:true,menu:{token,items:[{label:'播放',command:13}]}}:{ok:true}});tick(1);};
  const open=(name='file')=>c.ssOpenNativeMenu('main',{root:name},10,30);
  const items=()=>c.ssPopup.levels[0].items;
  return {c,open,tick,writes,reply,items,timers,toasts};
}
function test(name,run){try{run();console.log('PASS',name);}catch(e){process.exitCode=1;console.error('FAIL',name,e.message);}}
test('View only offers the WebView when the full component advertises it, preserving chrome and motion settings',()=>{
  const {c,open,reply,writes,items}=setup();
  c.ssAppearanceMenuItems=()=>[];c.TBH=55;c.ssWebTitleHeight=()=>40;c.ssAnimEnabled=()=>false;
  open('view');reply(writes[0],'old');
  assert.ok(!items().some(item=>item.label==='体验新版播放器'));
  c.ssState={web_frontend:{active:false}};
  open('view');reply(writes.at(-1),'new');
  c.ssPopupChoose(items().find(item=>item.label==='体验新版播放器'));
  const command=writes.at(-1);
  assert.equal(command.op,'web_frontend');assert.equal(command.version,1);
  assert.deepEqual([command.enabled,command.top,command.reduce],[true,40,true]);
});
test('each web shortcut opens only its selected panel once and can return without changing playback',()=>{
  const {c,writes}=setup(),seen=[];
  Object.assign(c,{TBH:44,UISCALE:1,ssWebTitleHeight:()=>32,ssAnimEnabled:()=>true,ssState:{web_frontend:{active:false}},
    SS_SETTINGS_TABS:['appearance','playback','personal','updates','advanced','desktop_lyrics','shortcuts','duplicates'].map(id=>({id})),
    ssOpenSettings:(check,tab)=>{assert.equal(check,false);seen.push(tab)},
    ssStatsOpen:()=>seen.push('stats'),ssOpenPersonal:k=>seen.push(k),ssOpenSmartCollections:()=>seen.push('collections'),
    ssOpenNewPlaylistMenu:()=>seen.push('playlists'),ssOpenNowPlayingMenu:()=>seen.push('track'),
    MENUS:['file','edit','view','playback','library','help'].map(key=>[key,key]),
    ssOpenNativeMenu:(kind,args)=>seen.push(kind+':'+args.root)});
  let session=0;
  for(const destination of [...c.SS_SETTINGS_TABS.map(t=>'settings:'+t.id),...c.MENUS.map(m=>'menu:'+m[1]),
    'stats','later','collections','track','playlists']){
    const event={session:++session,destination,active:false};
    c.ssWebReceivePanel(event);c.ssWebReceivePanel(event);
    assert.equal(seen.length,session);
    assert.equal(seen.at(-1),destination.replace('settings:','').replace('menu:','main:'));
  }
  c.ssWebReceivePanel({session:++session,destination:'settings:unknown',active:false});
  assert.equal(seen.length,session-1);
  assert.equal(writes.length,0);
  c.ssWebResume();
  assert.deepEqual([writes[0].op,writes[0].enabled,writes[0].top],['web_frontend',true,32]);
});
test('mini player shortcut waits for the web panel to close and only requests one window',()=>{
  const {c,writes}=setup();
  const event={session:1,destination:'mini',active:true};
  c.ssWebReceivePanel(event);
  assert.equal(writes.length,0);
  event.active=false;
  c.ssWebReceivePanel(event);
  c.ssWebReceivePanel(event);
  assert.equal(writes.length,1);
  assert.deepEqual([writes[0].op,writes[0].enabled],['mini_player',true]);
});
test('healthy reply uses the matching token, no replay while executing',()=>{
  const {c,open,tick,writes,reply,items,timers}=setup();
  open();reply(writes[0],'live');assert.equal(timers.size,0);c.ssPopupChoose(items()[0]);tick(10000);
  assert.deepEqual(writes.map(x=>x.op),['menu_open','menu_execute']);assert.equal(writes[1].token,'live');
  assert.equal(c.ssFlight.id,writes[1].id);assert.equal(c.ssError,c.ssBridgeTimeout);
});
test('one missing menu read recovers with its original id, without a second command',()=>{
  const {c,open,tick,writes,reply,items}=setup();open();tick(1600);
  assert.equal(writes.length,2);assert.deepEqual(writes[1],writes[0]);reply(writes[1],'retry');
  c.ssPopupChoose(items()[0]);assert.equal(writes[2].token,'retry');assert.equal(writes[2].op,'menu_execute');
});
test('silent component gives an inline retry and lets the waiting action through',()=>{
  const {c,open,tick,writes,reply,items,timers,toasts}=setup();
  open();const first=writes[0];c.ssSend('next');tick(1600);tick(3000);
  assert.equal(writes.at(-1).op,'next');assert.equal(timers.size,0);assert.deepEqual(toasts,[]);
  const retry=items().find(x=>x.run&&/重试/.test(x.label));assert.ok(retry);
  reply(first,'late');assert.equal(c.ssPopup.token,'');assert.equal(c.ssFlight.op,'next');
  reply(writes.at(-1));c.ssPopupChoose(retry);assert.notEqual(writes.at(-1).id,first.id);
  reply(writes.at(-1),'fresh');assert.equal(c.ssPopup.token,'fresh');
});
test('a stalled event loop cannot extend the deadline or leave a false warning',()=>{
  const {c,open,tick,writes,timers,toasts}=setup();open();tick(12000);
  assert.equal(timers.size,0);assert.equal(c.ssFlight,null);assert.equal(c.ssError,'');
  assert.equal(writes.length,1);assert.deepEqual(toasts,[]);
});
test('switch, replace and escape release only the retired read, reject old responses',()=>{
  const {c,open,tick,writes,reply,timers}=setup();
  open();open('edit');assert.equal(writes.at(-1).root,'edit');assert.equal(timers.size,1);
  reply(writes[0],'bad');assert.equal(c.ssPopup.token,'');assert.equal(c.ssFlight.id,writes[1].id);
  c.ssShowPopup([{label:'local'}],0,0);assert.equal(timers.size,0);assert.equal(c.ssFlight,null);
  open();c.ssPopupKey(27);c.ssSend('play_pause');tick(1600);
  assert.equal(writes.at(-1).op,'play_pause');assert.equal(timers.size,0);
});
test('menu queued behind an edit expires locally and never duplicates or clears the edit',()=>{
  const {c,open,tick,writes,items,reply,timers}=setup();c.ssSend('tracks_transfer',{move:true});
  open();tick(4600);assert.equal(c.ssFlight.id,writes[0].id);assert.equal(timers.size,0);
  assert.ok(items().some(x=>/上一|其他|前一/.test(x.label)));assert.ok(items().some(x=>x.run&&/重试/.test(x.label)));
  reply(writes[0]);assert.equal(writes.length,1);
  assert.ok(items().some(x=>x.run&&/超时.*重试/.test(x.label)));
  assert.ok(!items().some(x=>/正在等待/.test(x.label)));
  c.ssSend('queue_add');open();c.ssPopupKey(27);reply(writes[1]);assert.equal(writes.length,2);
});
test('local track actions are ready immediately and an opened submenu survives enrichment',()=>{
  const {c,writes,items,reply}=setup();let calls=0;
  const child={label:'List',run(){calls++;}},copy={label:'复制到',children:[child]};
  c.ssOpenNativeMenu('context',{tracks:['song']},12,34,[copy]);assert.ok(items().includes(copy));
  c.ssPopupKey(40);c.ssPopupKey(39);c.ssPopupKey(40);assert.equal(c.ssPopup.levels.length,2);
  reply(writes[0],'track');assert.equal(c.ssPopup.levels.length,2);
  assert.equal(items()[c.ssPopup.levels[0].selected],copy);
  c.ssPopupKey(13);assert.equal(calls,1);assert.equal(writes.length,1);
});
test('a failed write is bounded, retry preserves targets and adds the appearance menu only once',()=>{
  const {c,open,tick,items,writes,timers}=setup();let n=0;const write=c.utils.WriteTextFile;
  c.ssAppearanceMenuItems=()=>[];c.utils.WriteTextFile=()=>{n++;return false;};
  open('view');for(let i=0;i<300;i++)tick(16);
  assert.ok(n<=2,'write attempts '+n);assert.equal(timers.size,0);assert.equal(c.ssOut.length,0);
  const retry=items().find(x=>x.run&&/重试/.test(x.label));assert.ok(retry);c.utils.WriteTextFile=write;
  c.ssPopupChoose(retry);assert.equal(writes.at(-1).root,'view');
  assert.equal(items().filter(x=>x.label==='外观').length,1);
});
test('invalid reply remains recoverable without a global error or stuck pending text',()=>{
  const {c,open,reply,writes,items,toasts}=setup();open();reply(writes[0]);
  assert.ok(items().some(x=>x.run&&/重试/.test(x.label)));assert.deepEqual(toasts,[]);
});
test('right click uses the selected occurrence without enumerating a cold media library',()=>{
  const {c,writes,reply,items}=setup();
  for(const file of ['ui/selection.js','data/selection_host.js','data/covers.js'])
    vm.runInContext(fs.readFileSync(path.join(root,file),'utf8'),c,{filename:file});
  const track={RawPath:'file://disc.cue',SubSong:3},row={songs:true,ti:0,x0:0,x1:200,y0:30,y1:72};
  let catalogReads=0,refreshed;
  Object.assign(c,{view:'songs',HB_TR:[row],R:{main:{x:0,w:200,y:0,h:200}},W:300,H:280,songsTracks:[{h:track}],
    ssCatalogHandle(){catalogReads++;return track;},ssRefreshMedia(h){refreshed=h;},isHiddenPl:()=>false});
  c.fb.CreateHandleList=()=>({Count:0,Add(h){this[this.Count++]=h;}});
  c.ssBatchTrackMenu(row,10,45);
  assert.deepEqual(writes[0].tracks,['file://disc.cue|3']);
  assert.ok(!JSON.stringify(writes[0]).includes('RawPath'));
  reply(writes[0],'row');
  assert.equal(catalogReads,0);
  const options=items().find(x=>x.drill).children.flatMap(group=>group.children);
  options.find(x=>x.label==='补齐封面和歌手资料').run();assert.equal(refreshed[0],track);
});
test('late acknowledgement of previous command cannot launch an already expired menu',()=>{
  const {c,writes,open,reply,tick,items}=setup();
  c.ssSend('tracks_transfer',{move:true});open();c.ssSend('next');
  const now=c.Date.now();c.Date.now=()=>now+6500;
  reply(writes[0]);tick(1);
  assert.deepEqual(writes.map(x=>x.op),['tracks_transfer','next']);
  assert.ok(items().some(x=>x.run&&/重试/.test(x.label)));
});
test('a mouse release over a newly loaded SDK action cannot execute it',()=>{
  const {c,writes,open,reply,items}=setup();
  const app=fs.readFileSync(path.join(root,'app.js'),'utf8');
  vm.runInContext(app.slice(app.indexOf('function on_mouse_lbtn_down('),app.indexOf('function on_mouse_rbtn_up(')),c);
  Object.assign(c,{ssSearchSelected:false,ssMiniWaiting:false,ssKeyboardFocus:'',hit:boxes=>boxes[0]});
  open();c.SS_MENU_HB=[{item:items()[0],depth:0,index:0}];c.on_mouse_lbtn_down(15,46);
  reply(writes[0],'loaded');c.SS_MENU_HB=[{item:items()[0],depth:0,index:0}];c.ssPopupClick(15,46);
  assert.equal(writes.length,1);assert.ok(c.ssPopup);
  c.on_mouse_lbtn_down(15,46);c.ssPopupClick(15,46);assert.equal(writes[1].op,'menu_execute');
});
test('a long selection keeps all occurrences in order, even after a lost first read',()=>{
  const {c,writes,tick,reply}=setup();
  const tracks=Array.from({length:512},(_,i)=>'file://long.cue|'+(i%11));
  c.ssOpenNativeMenu('context',{tracks,items:tracks.map((_,i)=>i),playlist_guid:'g'},2,5,[]);
  tick(1300);assert.equal(writes.length,2);assert.deepEqual(writes[1],writes[0]);assert.deepEqual(writes[1].tracks,tracks);
  reply(writes[1],'many');assert.equal(c.ssPopup.token,'many');assert.equal(c.ssMenuRead,null);
});
test('a stationary pointer on a loading row does not acquire a newly inserted command',()=>{
  const {c,writes,open,reply,items}=setup();
  Object.assign(c,{mx:20,my:53,TBH:30,hit:boxes=>boxes[0]});
  open();c.SS_MENU_HB=[{item:items()[0],depth:0,index:0}];
  reply(writes[0],'loaded');c.SS_MENU_HB=[{item:items()[0],depth:0,index:0}];c.ssPopupClick(20,53);
  assert.equal(writes.length,1);assert.ok(c.ssPopup);
  c.ssPopupMove(28,53);c.ssPopupClick(28,53);assert.equal(writes[1].op,'menu_execute');
});
test('one lost background read retries once, then promptly releases the menu',()=>{
  for(const [op,args] of [['personal_flags',{tracks:['a']}],['personal_list',{kind:'history'}],['state',{theme_accessibility:{revision:1}}],
                         ['state',{theme_layout:{width:1300}}],['smart_collections',{}],['dsp_state',{}]]){
    const {c,open,writes,tick,reply,toasts}=setup(),results=[];
    c.ssSend(op,args,r=>results.push(r));open();tick(480);
    assert.equal(writes.length,2,op);assert.deepEqual(writes[1],writes[0]);
    reply(writes[1]);assert.equal(writes[2].op,'menu_open');reply(writes[2],'menu');
    assert.equal(results.length,1);assert.ok(results[0].ok);assert.equal(c.ssPopup.token,'menu');
    assert.deepEqual(toasts,[]);assert.equal(c.ssFlight,null);
  }
});
test('expired reads complete once, a late reply cannot displace the current menu or the next action',()=>{
  const {c,open,writes,tick,reply,toasts}=setup(),results=[];
  c.ssSend('personal_list',{kind:'history'},r=>results.push(r));open();tick(420);tick(1450);
  assert.equal(writes.at(-1).op,'menu_open');assert.equal(results.length,1);assert.equal(results[0].code,'timeout');
  const menu=writes.at(-1);c.ssSend('next');reply(writes[0]);assert.equal(c.ssFlight.id,menu.id);
  reply(menu,'good');assert.equal(writes.at(-1).op,'next');reply(writes.at(-1));
  tick(9000);assert.equal(c.ssError,'');assert.equal(results.length,1);assert.deepEqual(toasts,[]);
});
test('only unsent background reads yield to menus, never a submitted action or a queued edit',()=>{
  const {c,open,writes,reply}=setup();
  c.ssSend('next');c.ssSend('personal_list',{kind:'favorites'});c.ssSend('tracks_transfer',{move:true});
  c.ssSend('personal_flags',{tracks:['a']});c.ssSend('state',{theme_accessibility:{revision:2}});
  open();assert.deepEqual(writes.map(r=>r.op),['next']);
  for(let i=0;i<6;i++)reply(writes[i],i===3?'ok':null);
  assert.deepEqual(writes.map(r=>r.op),['next','personal_list','tracks_transfer','menu_open','personal_flags','state']);
});
test('permanent background write failure cannot spin or starve a later menu',()=>{
  const {c,open,tick,writes,toasts}=setup(),write=c.utils.WriteTextFile;let n=0;
  c.utils.WriteTextFile=(p,s)=>JSON.parse(s).op==='personal_flags'?(n++,false):write(p,s);
  c.ssSend('personal_flags',{tracks:['a']});open();for(let i=0;i<120;i++)tick(16);
  assert.equal(n,2);assert.equal(writes[0].op,'menu_open');assert.deepEqual(toasts,[]);
});
test('expired flags keep known membership, release the request and throttle subsequent paints',()=>{
  const {c,writes,tick,toasts}=setup();
  vm.runInContext(fs.readFileSync(path.join(root,'data/personal.js'),'utf8'),c);
  Object.assign(c,{view:'playlist',ssState:{pid:9,personal:{enabled:true,revision:5}}});
  c.window.SetTimeout=()=>42;c.ssPersonalRevision=5;c.ssPersonalFlags.a={favorite:true,later:true};
  c.ssPersonalFlagRev.a=4;c.ssPersonalWantedIDs=['a'];c.ssPersonalFetchFlags();tick(1250);tick(6000);
  assert.equal(c.ssPersonalFlagFlight,'');assert.deepEqual(Object.keys(c.ssPersonalRequests),[]);
  assert.equal(c.ssPersonalFlags.a.favorite,true);assert.equal(c.ssPersonalFlags.a.later,true);
  assert.equal(c.ssPersonalFlagRev.a,4);assert.equal(writes.length,2);assert.equal(c.ssFlight,null);assert.deepEqual(toasts,[]);
  assert.ok(c.ssPersonalFlagTimer);
});
test('failed library screens leave loading state and offer a retry without forging bridge state',()=>{
  const {c,tick}=setup();
  vm.runInContext(fs.readFileSync(path.join(root,'data/personal.js'),'utf8'),c);
  const state={pid:7,personal:{enabled:true,revision:5}};Object.assign(c,{view:'history',ssState:state});
  c.ssOpenPersonal('history');tick(7200);
  assert.equal(c.ssPersonal.loading,false);assert.match(c.ssPersonal.error,/重试/);assert.equal(c.ssState,state);
  c.view='smart_collections';c.ssReloadSmartCollections();tick(7200);
  assert.equal(c.ssSmartCollections.loading,false);assert.match(c.ssSmartCollections.error,/重试/);assert.equal(c.ssState,state);
});
test('slow unconfirmed edits keep their place and the warning until confirmation',()=>{
  for(const op of ['next','menu_execute','tracks_transfer','personal_set','update_tags','apply']){
    const {c,tick,writes,open,reply,toasts}=setup();
    c.ssSend(op);open();tick(500);tick(6500);
    assert.equal(writes.length,1);assert.equal(c.ssFlight.id,writes[0].id);
    assert.deepEqual(toasts,[c.ssBridgeTimeout]);reply(writes[0]);assert.equal(c.ssError,'');
  }
});
test('menus recover from a lost idle snapshot or local document read but leave startup in order',()=>{
  for(const op of ['state','lyrics_document']){
    const {c,open,tick,writes,toasts,reply}=setup(),answers=[];
    c.ssSend(op,{},r=>answers.push(r));open();tick(500);tick(1300);
    assert.deepEqual(writes.map(r=>r.op),[op,op,'menu_open']);
    assert.equal(writes[0].id,writes[1].id);assert.equal(answers[0].code,'timeout');
    reply(writes.at(-1),'live');assert.equal(c.ssPopup.token,'live');assert.deepEqual(toasts,[]);
  }
  for(const args of [{theme_version:'1.0.33',theme_color:'dark'},{theme_chrome_ready:false}]){
    const {c,open,tick,writes,reply}=setup();
    c.ssSend('next');c.ssSend('state',args);open();reply(writes[0]);tick(1800);
    assert.deepEqual(writes.map(r=>r.op),['next','state']);reply(writes[1]);assert.equal(writes[2].op,'menu_open');
  }
});
test('a failed flags response cannot masquerade as an empty favorites list',()=>{
  const {c,writes}=setup();
  vm.runInContext(fs.readFileSync(path.join(root,'data/personal.js'),'utf8'),c);
  c.window.SetTimeout=()=>15;c.ssPersonalRevision=6;c.ssPersonalFlags.a={favorite:true,later:true};
  c.ssPersonalFlagRev.a=5;c.ssPersonalWantedIDs=['a'];c.view='playlist';
  c.ssState={version:1,pid:9,personal:{enabled:true,revision:6}};c.ssPersonalFetchFlags();
  c.ssAcceptState({...c.ssState,request_id:writes[0].id,response:{ok:false,error:'unavailable'}});
  assert.equal(c.ssPersonalFlag('a').favorite,true);assert.equal(c.ssPersonalFlag('a').later,true);
  assert.equal(c.ssPersonalFlagRev.a,5);assert.ok(c.ssPersonalFlagTimer);assert.equal(c.ssPersonalFlagFlight,'');
});
test('a genuine delay identifies the pending action once without exposing playlist data',()=>{
  for(const [op,label] of [['tracks_transfer','移动歌曲'],['menu_execute','菜单命令'],['next','下一首']]){
    const {c,writes,reply,tick,toasts}=setup();
    c.ssSend(op,{tracks:['private-path'],move:true});tick(6200);tick(8000);
    assert.equal(writes.length,1);assert.equal(toasts.length,1);assert.ok(toasts[0].includes(label),toasts[0]);
    assert.doesNotMatch(toasts[0],/private-path/);reply(writes[0]);assert.equal(c.ssError,'');
  }
});
