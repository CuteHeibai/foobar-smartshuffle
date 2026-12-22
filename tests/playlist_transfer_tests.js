'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');
const read = file => fs.readFileSync(path.join(__dirname, '../theme/verdant', file), 'utf8');
const app = read('app.js');
function setup() {
  let time = 0;
  const keys = new Set(), sent = [], notes = [];
  const handles = [0,1,0,3].map(SubSong => ({RawPath:'file://音乐/album.cue', Path:'display', SubSong}));
  handles.Count = handles.length;
  const lists = ['source','dest','locked','auto','__hidden'].map((name,index) =>
    ({index,guid:'g'+index,name,writable:index!==2,autoplaylist:index===3}));
  const c = vm.createContext({
    Date:{now:()=>time}, utils:{IsKeyPressed:k=>keys.has(k)}, window:{
      SetTimeout:()=>1, SetInterval:()=>2, ClearTimeout(){}, ClearInterval(){}, RepaintRect(){}},
    W:1000,H:700,TBH:30,ssDensity:1, view:'playlist', ssState:{playlists:lists,source:'g0'},
    plman:{ActivePlaylist:0,GetPlaylistName:p=>lists.find(v=>v.index===p).name,IsPlaylistLocked:p=>p===2,
      IsAutoPlaylist:p=>p===3,GetPlaylistItems:p=>p===0?handles:[]},
    getItems:p=>p===0?handles:[],getPlOrder:p=>p===0?[2,3,0,1]:[], isHiddenPl:n=>n==='__hidden',
    R:{main:{x:200,y:40,w:800,h:600},navLib:{x:0,y:40,w:200,h:600}},
    HB_PL:lists.map(p=>({i:p.index,x0:0,x1:190,y0:200+p.index*40,y1:240+p.index*40})),
    HB_TR:[2,3,0,1].map((item,i)=>({pl:0,item,x0:200,x1:980,y0:100+i*50,y1:150+i*50})),
    HB_Q:[],HB_CARD:[],ssSceneImage:{},ssInteractionPainted:[],ssInteractionDamage:[],
    hit:(a,x,y)=>a.find(b=>x>=b.x0&&x<b.x1&&y>=b.y0&&y<b.y1),
    ssPixelRect:r=>r,ssQueueInteractionDamage(){},repaintAll(){},ssSetContextTargets(){},
    ssShowPopup:items=>c.menu=items,ssOpenNativeMenu:(kind,args,x,y,items)=>c.menu=items,
    ssSend:(op,args,callback)=>sent.push({op,args:JSON.parse(JSON.stringify(args)),callback}),
    ssShowToast:t=>notes.push(t),ssFlashFooter:t=>notes.push(t),
    ssMiniWaiting:false,ssMiniPlayerActive:()=>false,ssModal:false,ssPopup:null,fsMode:false,renameEdit:null,
    confirmDel:null,dupPrompt:null,rgPrompt:null,sgMenuOpen:false,plSortMenuOpen:false,drag:null,
    ssRecycleKey:()=>false,ssPopupKey:()=>false,ssKeyDown:()=>false,ssFocusKey:()=>false,ssKeyboardFocus:'',
    ssSearchSelected:false,searchQuery:'old',ssSetSearchInput:s=>c.searchQuery=s,applyKeyMode(){},
    NAV_MAX:90,navScroll:0,navScrollT:0,clampPx:(n,m)=>Math.max(0,Math.min(n,m)),repaintNav(){}
  });
  for(const name of ['ui/selection.js','data/playlist_edit.js','data/selection_host.js'])
    vm.runInContext(read(name),c,{filename:name});
  for(const [start,end] of [['function ssKeyboardAvailable','function ssFocusKey'],['function on_key_down','function on_focus']])
    vm.runInContext(app.slice(app.indexOf(start),app.indexOf(end)),c);
  function key(k){keys.add(17);c.on_key_down(k.charCodeAt(0));keys.delete(17);}
  function click(i,multi=false){
    if(multi)keys.add(17);
    c.ssSelectionDown(400,120+50*i);c.ssSelectionUp(400,120+50*i);keys.delete(17);
  }
  function lift(i,target,shift=false,ms=180){
    if(shift)keys.add(16);
    c.ssSelectionDown(400,120+50*i);time+=ms;
    c.mx=50;c.my=220+40*target;c.ssSelectionMove(c.mx,c.my,shift?5:1);
  }
  return {c,keys,sent,notes,lists,key,click,lift,drop:()=>c.ssSelectionUp(c.mx,c.my)};
}

const raw = sub=>'file://音乐/album.cue|'+sub;
const checks = {
  'blocked drag leaves the playlist name visible in both themes'(){
    for(const palette of [{hover:0xffebecf0,rowHover:0x0a101113},{hover:0xff28282a,rowHover:0x0effffff}]){
      const {c,lift}=setup(),fills=[];
      Object.assign(c,{COL:palette,FONT:{},ssFillContinuousRect(...a){fills.push(a.at(-1));},ssStrokeContinuousRect(){},tC(){}});
      lift(0,2);const drop=c.ssPlaylistDrop(c.ssMainSelect.preview());assert.ok(drop.reason);
      c.ssDrawPlaylistDrop({},drop);
      assert.ok((fills[0]>>>24)<64,'the blocked border must not paint over the destination');
    }
  },
  'a new drag clears only feedback for the preceding playlist action'(){
    for(const other of [false,true]){
      const {c,key,click,lift}=setup();
      c.ssShowToast=text=>c.ssToast={text};c.ssToastTick=()=>c.ssToast=null;
      click(0);key('C');assert.match(c.ssToast.text,/已复制/);
      if(other)c.ssShowToast('已加入待播队列');
      lift(0,1);assert.deepEqual(c.ssToast,other?{text:'已加入待播队列'}:null);
    }
  },
  'an incomplete identity cancels the entire selection, never sends a display path'(){
    const {c,click,lift,drop,key,sent,notes}=setup();
    delete c.getItems(0)[3].RawPath;
    click(0);click(1,true);key('C');
    assert.equal(c.ssTrackClipboard,null);
    assert.match(notes.at(-1),/标识/);
    key('X');assert.equal(c.ssTrackClipboard,null);
    lift(0,1);drop();assert.equal(sent.length,0);
  },
  'a partial acknowledgement cannot consume a cut or report successful transfer'(){
    const {c,click,key,sent,notes}=setup();click(0);click(1,true);key('X');
    c.plman.ActivePlaylist=1;key('V');sent[0].callback({ok:true,count:1});
    assert.equal(c.ssTrackClipboard.cut,true);assert.match(notes.at(-1),/核对/);
    key('V');assert.equal(sent.length,1);
  },
  'a new drag dismisses the previous selection count without hiding playback feedback'(){
    const {c,click,lift,drop}=setup(), bar=read('views/bar.js');
    c.repaintBar=()=>{};
    vm.runInContext(bar.slice(bar.indexOf('var ssFooterNote='),bar.indexOf('function ssDrawFooterTools')),c);
    click(0); click(1,true);
    assert.match(c.ssFooterNote,/已选 2 首/);
    click(2);lift(2,1);
    assert.equal(c.ssFooterNote,'');drop();
    c.ssFlashFooter('已加入待播队尾');click(3);
    assert.equal(c.ssFooterNote,'已加入待播队尾');
  },
  'copy survives switching lists and accepts repeated paste only after acknowledgement'(){
    const {c,key,click,sent,notes}=setup();click(3);click(0,true);key('C');
    assert.equal(sent.length,0);assert.match(notes.at(-1),/复制.*2/);
    c.ssInvalidateSelections();c.plman.ActivePlaylist=1;
    key('V');key('V');assert.equal(sent.length,1);
    assert.equal(sent[0].op,'tracks_transfer');assert.deepEqual(sent[0].args.tracks,[raw(0),raw(1)]);
    assert.equal(sent[0].args.move,false);assert.equal(sent[0].args.target_guid,'g1');
    sent[0].callback({ok:true,count:2});key('V');assert.equal(sent.length,2);
    assert.equal(c.ssState.source,'g0');
  },
  'cut is deferred, retains distinct occurrences, follows GUID, retries failure and consumes once'(){
    const {c,key,click,sent,lists}=setup();click(2);click(0,true);key('X');
    key('V');assert.equal(sent.length,0);lists[0].index=5;c.plman.ActivePlaylist=1;
    key('V');assert.equal(sent.length,1);
    const a=sent[0].args;assert.equal(a.move,true);assert.equal(a.playlist_guid,'g0');
    assert.deepEqual(a.items,[2,0]);assert.deepEqual(a.tracks,[raw(0),raw(0)]);
    sent[0].callback({ok:false,error:'busy'});key('V');assert.equal(sent.length,2);
    sent[1].callback({ok:true,count:2});key('V');assert.equal(sent.length,2);
  },
  'cancel and stale cut never move tracks'(){
    const {c,key,click,sent}=setup();click(1);key('X');c.on_key_down(27);
    c.plman.ActivePlaylist=1;key('V');assert.equal(sent.length,0);
    c.plman.ActivePlaylist=0;key('X');c.ssTransferItemsChanged(0);
    c.plman.ActivePlaylist=1;key('V');assert.equal(sent.length,0);
  },
  'drag defaults to copy, shift at release moves, target badge replaces reorder marker'(){
    const {c,keys,click,lift,drop,sent}=setup();click(1);click(0,true);lift(0,1);
    const p=c.ssMainSelect.preview();assert.equal(p.indicator,null);
    assert.match(c.ssPlaylistDrop(p).label,/复制.*2/);
    assert.ok(c.ssSelectionRects().some(r=>r.x<100&&r.y<=245&&r.y+r.h>=270));
    assert.ok(drop());assert.equal(sent[0].args.move,false);assert.equal(sent[0].args.target_guid,'g1');
    assert.deepEqual(sent[0].args.tracks,[raw(0),raw(3)]);sent[0].callback({ok:true,count:2});
    lift(0,1);keys.add(16);assert.match(c.ssPlaylistDrop(c.ssMainSelect.preview()).label,/移动.*2/);
    drop();assert.equal(sent[1].args.move,true);assert.deepEqual(sent[1].args.items,[2,3]);
    assert.equal(c.plman.ActivePlaylist,0);
  },
  'locked sources allow copy only, invalid targets and short gestures do nothing'(){
    for(const i of [0,2,3,4,6]){const t=setup();t.lift(0,i);t.drop();assert.equal(t.sent.length,0);}
    const t=setup();t.lift(0,1,false,50);t.drop();assert.equal(t.sent.length,0);
    t.lists[0].writable=false;t.lists[0].reorderable=false;
    t.lift(0,1,true);t.drop();assert.equal(t.sent.length,0);
    t.keys.delete(16);t.lift(0,1);t.drop();assert.equal(t.sent[0].args.move,false);
  },
  'same-list drag retains reorder and edge scroll only scrolls sidebar'(){
    const t=setup();t.lift(0,1);t.c.my=395;t.c.ssSelectionScroll();
    assert.ok(t.c.navScroll>0);assert.equal(t.c.navScroll,t.c.navScrollT);
    t.c.ssSelectionMove(400,299,1);t.c.ssSelectionUp(400,299);
    assert.deepEqual(t.sent.map(s=>s.op),['track_reorder']);
  },
  'context paste targets the chosen sidebar list without navigation'(){
    const {c,click,sent}=setup();click(0);c.ssBatchTrackMenu(c.HB_TR[0],400,110);
    c.menu.find(it=>/^剪切/.test(it.label)).run();c.openPlaylistMenu(2,40,300);
    assert.equal(c.menu.find(it=>/粘贴/.test(it.label)).disabled,true);
    c.openPlaylistMenu(1,40,260);c.menu.find(it=>/粘贴/.test(it.label)).run();
    assert.equal(sent[0].args.target_guid,'g1');assert.equal(c.plman.ActivePlaylist,0);
  },
  'select all follows display order and shortcuts stay out of editors and other controls'(){
    const {c,key,sent}=setup();key('A');key('C');c.plman.ActivePlaylist=1;
    for(const field of ['fsMode','ssModal','renameEdit','confirmDel','ssPopup','drag','ssTrackInfo']){
      c[field]=true;key('V');c[field]=null;
    }
    c.view='search';c.utils.GetClipboardText=()=>'+text';key('V');assert.equal(c.searchQuery,'old+text');
    assert.equal(sent.length,0);c.view='playlist';key('V');
    assert.deepEqual(sent[0].args.tracks,[raw(0),raw(3),raw(0),raw(1)]);
  }
};
let failures=0;
for(const [name,fn] of Object.entries(checks)){
  try{fn();console.log('PASS',name);}catch(e){failures++;console.error('FAIL',name,'\n',e.stack.split('\n').slice(0,7).join('\n'));}
}
if(failures)process.exitCode=1;
