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
