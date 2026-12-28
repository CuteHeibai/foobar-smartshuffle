'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const root=path.join(__dirname,'../theme/verdant');let passed=0;
function test(name,fn){try{fn();console.log('PASS '+name);passed++;}catch(e){console.error('FAIL '+name);throw e;}}
function harness(){
  let paints=0,next=0,now=Date.now();const timers=new Map(),writes=[];
  const c={console,Date:{now:()=>now},Math,Number,JSON,isFinite,UISCALE:1,W:1100,H:740,TBH:32,CAPBW:46,
    window:{Width:1100,Height:740,ID:123,Repaint(){paints++;},RepaintRect(){paints++;},SetTimeout(fn){timers.set(++next,fn);return next;},ClearTimeout(id){timers.delete(id);},SetInterval(){return 1;},ClearInterval(){}},
    fb:{ProfilePath:'P:\\',IsPlaying:false},plman:{ActivePlaylist:0},utils:{IsKeyPressed:()=>false,WriteTextFile(p,t){writes.push(JSON.parse(t));return true;}},
    repaintAll(){paints++;},repaintPanes(){paints++;},applyKeyMode(){},pbShuffle:true,fsMode:false,fsView:'default',ssLyricVisible:true,confirmDel:null,
    RGB:(r,g,b)=>(0xff000000|(r<<16)|(g<<8)|b),RGBA:(r,g,b,a)=>((a<<24)|(r<<16)|(g<<8)|b),
    ssInk:a=>((a<<24)|0xffffff),ssAccent:a=>((a<<24)|0x1ed760),ssAlpha:(c,a)=>((a<<24)|(c&0xffffff)),
    COL:{base:1,black:2,text:3,text2:4,green:5,line:6},FONT:{},M:{radius:10,barH:96},R:{queue:{x:800,y:40,w:290,h:600}},
    panelBg(){},roundBottom(){},tL(){},tC(){},repaintBar(){},repaintQueue(){},ssHideLyrics(){},ssSyncLyricPanel(){},
    drawIcon(){},drawCover(){},vol2pos(){return 0;},clamp01:x=>x,fmtTime(){return '';},tR(){},
    hit:(rows,x,y)=>rows.find(r=>x>=r.x0&&x<=r.x1&&y>=r.y0&&y<=r.y1)||null,
  };vm.createContext(c);vm.runInContext(fs.readFileSync(path.join(root,'core/corners.js'),'utf8'),c);
  function load(file){const p=path.join(root,file);if(fs.existsSync(p))vm.runInContext(fs.readFileSync(p,'utf8'),c);}
  load('data/smartshuffle.js');load('ui/motion.js');load('ui/menus.js');load('ui/layout.js');load('ui/files.js');load('ui/hover.js');load('ui/selection.js');load('data/selection_host.js');
  return {c,load,writes,paints:()=>paints,advance(ms){now+=ms;},flush(){now+=200;const jobs=[...timers.values()];timers.clear();jobs.forEach(fn=>fn());}};
}
test('lyrics are the initial right pane and its first tab',()=>{
  const h=harness(),c=h.c;let app=fs.readFileSync(path.join(root,'app.js'),'utf8');
  vm.runInContext(app.slice(0,app.lastIndexOf('\nlayout();')),c);
  assert.equal(c.rightTab,'lyrics');c.R={queue:{x:800,y:40,w:290,h:600}};c.ssLyricVisible=true;
  h.load('views/bar.js');h.load('views/queue.js');
  c.drawQueue({FillSolidRect(){},FillPolygon(){}});assert.equal(c.HB_TABS[0].tab,'lyrics');
});
test('rapid pointer events update the ball immediately and schedule at most one frame',()=>{
  const h=harness(),c=h.c;c.ssModal=true;c.ssDragging=true;
  for(let i=0;i<100;i++)c.ssSetDraft(i/100,.4);
  assert.equal(c.ssDraft.x,.99);assert.ok(h.paints()<=1,'pointer events must not redraw the full player each time');
  h.flush();assert.ok(h.paints()<=2);
});
test('queued track metadata uses the live handle when the bridge returns an id as the title',()=>{
 const {c,load}=harness();
 c.TF={title:{EvalWithMetadb:()=> 'Queued Song'},artist:{EvalWithMetadb:()=> 'Artist'}};
 c.ssTrackID=h=>h.RawPath+'|'+h.SubSong;
 load('views/queue.js');
 const handle={RawPath:'file://D:/Song.flac',SubSong:0};
 const track={id:c.ssTrackID(handle),title:c.ssTrackID(handle),artist:''};
 const info=c.ssQueueDisplayMeta(track,[{Handle:handle}]);
 assert.equal(info.t,'Queued Song');assert.equal(info.a,'Artist');
 assert.equal(c.ssQueueDisplayMeta(track,[]).t,'未知曲目');
});
test('track right-click retains plugin context commands even in locked playlists',()=>{
  const h=harness(),c=h.c;c.plman={IsPlaylistLocked:()=>true,GetPlaylistName:()=>'',IsAutoPlaylist:()=>true};
  h.load('data/playlist_edit.js');assert.equal(c.openTrackMenu(2,4,10,20),true);
  assert.equal(h.writes.at(-1).op,'menu_open');assert.equal(h.writes.at(-1).kind,'context');
  assert.equal(h.writes.at(-1).playlist,2);assert.equal(h.writes.at(-1).item,4);
});
test('playback modes lead the menu with preferences, statistics and a smart-only restart',()=>{
  const h=harness(),c=h.c;let stats=0;
  c.ssStatsOpen=()=>stats++;
  c.ssState={enabled:true,listening_stats:true,orders:[{index:0,name:'默认'},{index:1,name:'列表循环'},{index:2,name:'单曲循环'},{index:4,name:'随机'}]};
  assert.equal(typeof c.ssShowPlaybackModes,'function');c.ssShowPlaybackModes(100,200);
  const rows=c.ssPopup.levels[0].items;
  assert.deepEqual(Array.from(rows.slice(0,4),r=>r.label),['智能随机','顺序播放','列表循环','单曲循环']);
  assert.deepEqual(Array.from(rows.slice(0,4),r=>r.icon),['shuffle','sequence','repeat','repeat1']);
  assert.equal(rows[0].checked,true);assert.equal(rows[4].separator,true);
  assert.equal(rows.find(r=>r.label==='调整随机偏好…').run,c.ssOpen);
  c.ssPopupChoose(rows.find(r=>r.label==='聆听统计…'));assert.equal(stats,1);
  c.ssShowPlaybackModes(100,200);c.ssPopupChoose(rows.find(r=>r.label==='重新开始一轮'));
  assert.equal(h.writes.at(-1).op,'restart');
  c.ssAcceptState({...c.ssState,version:1,request_id:h.writes.at(-1).id,response:{ok:true}});
  c.ssShowPlaybackModes(100,200);
  c.ssPopupChoose(rows.find(r=>r.label==='列表循环'));
  assert.equal(h.writes.at(-1).op,'playback_mode');assert.equal(h.writes.at(-1).order,1);
  c.ssState.enabled=false;c.ssState.native_order=1;c.ssShowPlaybackModes(100,200);
  const native=c.ssPopup.levels[0].items;
  assert.ok(!native.some(r=>r.label==='重新开始一轮'));assert.equal(native.find(r=>r.label==='列表循环').checked,true);
});
test('the playback-mode button and menu use the same icons for each available mode',()=>{
  const h=harness(),c=h.c;
  h.load('views/bar.js');
  for(const [enabled,order,icon] of [[true,0,'shuffle'],[false,0,'sequence'],[false,1,'repeat'],[false,2,'repeat1']]){
    c.pbShuffle=enabled;c.ssState={enabled,native_order:order};
    c.ssShowPlaybackModes(100,200);
    const current=c.ssPopup.levels[0].items.find(row=>row.checked),button=c.ssPlaybackModeIndicator();
    assert.equal(current.icon,icon);assert.equal(button.icon,icon);assert.equal(button.title,current.label);
  }
});
test('the playback plugin submenu keeps both settings and update accessible',()=>{
  const h=harness(),c=h.c;c.ssState={update:{available:true,release:{version:'v1.2.3'}}};
  c.ssMeasureText=(gr,t)=>t.length*12;
  const gr={FillSolidRect(){},FillPolygon(){},DrawPolygon(){},DrawLine(){},SetSmoothingMode(){}};
  c.ssShowPlaybackModes(800,500,{x0:977,y0:650,x1:1027,y1:682});c.ssDrawPopup(gr);
  const plugin=c.SS_MENU_HB.find(h=>h.item.label==='插件 · 有更新');assert.ok(plugin);
  const x=plugin.x0+10,y=plugin.y0+10;
  c.ssPopupMove(x,y);assert.equal(c.ssPopup.levels.length,1);
  c.ssPopupClick(x,y);assert.equal(c.ssPopup.levels.length,2);
  c.ssDrawPopup(gr);
  const settings=c.SS_MENU_HB.find(h=>h.item.label==='插件设置…');assert.ok(settings);
  assert.equal(settings.item.icon,'settings');
  assert.ok(fs.existsSync(path.join(root,'assets/icons/settings.svg')));
  c.ssPopupClick(settings.x0+10,settings.y0+10);assert.equal(h.writes.at(-1).op,'settings');
  c.ssAcceptState({...c.ssState,version:1,request_id:h.writes.at(-1).id,response:{ok:true}});
  c.ssShowPlaybackModes(800,500);
  c.ssPopupKey(38);c.ssPopupKey(39);c.ssPopupKey(38);c.ssPopupKey(13);
  assert.equal(h.writes.at(-1).op,'update_open');
});
test('context and regular popups share row, check and submenu visuals',()=>{
 const {c}=harness();
 const items=[{label:'Checked',checked:true},{label:'Submenu',children:[{label:'Action'}]}];
 const paint=kind=>{
  const calls=[];
  c.ssMeasureText=(gr,text)=>text.length*8;
  c.ssFillContinuousRect=(gr,x,y,w,h,rx,ry,col)=>calls.push(['fill',rx,ry,col]);
  c.ssStrokeContinuousRect=(gr,x,y,w,h,rx,ry)=>calls.push(['stroke',rx,ry]);
  c.strokeRound=(gr,x,y,w,h,r)=>calls.push(['round',r]);
  c.tL=(gr,text,font,col,x,y)=>calls.push(['label',text,x-c.ssPopup.levels[0].rect.x]);
  c.tC=(gr,text,font,col,x,y,w)=>calls.push(['icon',text,x+w-c.ssPopup.levels[0].rect.x-c.ssPopup.levels[0].rect.w]);
  c.ssShowPopup(items,100,100,'',false,kind);c.ssPopup.levels[0].hover=0;
  c.ssDrawPopup({FillSolidRect(){},DrawLine(){calls.push(['chevron']);}});
  return [c.ssPopup.levels[0].rowHeight,calls];
 };
 assert.deepEqual(paint('context'),paint('main'));
});
test('output picker uses themed rows and changes only explicit different devices',()=>{
  const h=harness(),c=h.c,changes=[];h.load('data/output.js');
  c.window.CreatePopupMenu=()=>{throw Error('native light popup must not be opened');};
  c.fb.GetOutputDevices=()=>JSON.stringify([{name:'Current',active:true,output_id:'a',device_id:'1'},{name:'Other',output_id:'b',device_id:'2'}]);
  const anchor={x0:990,y0:680,x1:1026,y1:716};
  c.fb.SetOutputDevice=(...args)=>changes.push(args);c.ssShowOutputs(10,20,anchor);
  assert.equal(c.ssPopup.anchor,anchor);
  assert.equal(changes.length,0);c.ssPopupChoose(c.ssPopup.levels[0].items[1]);assert.deepEqual(changes,[['b','2']]);
});
test('preference drag frames reuse one dimmed background instead of repainting the library',()=>{
  const h=harness(),c=h.c;let base=0,modal=0;
  const graphics={FillSolidRect(){},DrawImage(){},SetSmoothingMode(){},SetInterpolationMode(){}};c.gdi={CreateImage(){return {GetGraphics:()=>graphics,ReleaseGraphics(){},Dispose(){}};}};
  c.ssDrawBase=()=>base++;c.drawPreference=()=>modal++;c.ssModal=true;
  const target={DrawImage(){}};for(let i=0;i<60;i++)c.ssPaintModal(target);
  assert.equal(base,1);assert.equal(modal,1);c.W++;c.ssPaintModal(target);assert.equal(base,2);
});
test('gradient is cached and the glass ball uses translucent trail layers',()=>{
  const h=harness(),c=h.c;let gradients=0;const alpha=[];
  c.gdi={CreateImage(){return {GetGraphics:()=>({FillGradRect(){gradients++;}}),ReleaseGraphics(){},Dispose(){}};}};
  h.load('views/preference.js');c.ssGradientGrid(200);const once=gradients;c.ssGradientGrid(200);assert.equal(gradients,once);assert.ok(once>1);
  c.ssDraft={x:.4,y:.2};c.ssTrail=[{x:0,y:0,time:Date.now()}];
  c.ssDrawGlassBall({FillEllipse(x,y,w,h,col){alpha.push((col>>>24)&255);},DrawEllipse(){},DrawLine(){}},10,10,200);
  assert.ok(alpha.length>=4);assert.ok(alpha.every(a=>a>0&&a<255));
});
test('native submenu response retains hierarchy, disabled state and exact command token',()=>{
  const h=harness(),c=h.c;c.ssOpenNativeMenu('main',{root:'file'},0,10);const request=h.writes.at(-1);
  c.ssAcceptState({version:1,request_id:request.id,response:{ok:true,menu:{token:'native-7',items:[{label:'Plugin',children:[{label:'Action',command:42}]}]}}});
  assert.equal(c.ssPopup.levels[0].items[0].children[0].command,42);
  c.ssPopupKey(40);c.ssPopupKey(39);c.ssPopupKey(40);c.ssPopupKey(13);
  assert.equal(h.writes.at(-1).op,'menu_execute');assert.equal(h.writes.at(-1).token,'native-7');assert.equal(h.writes.at(-1).command,42);
});
test('default geometry follows forty percent unless the desktop minimum takes precedence',()=>{
  const {c}=harness();
  for(const [width,height] of [[1280,680],[1920,1040],[2560,1400],[3840,2080],[5120,1400],[1080,1880]]){
    c.ssState={display:{work_width:width,work_height:height}};
    const size=c.ssDefaultWindowSize();
    const minimum=c.ssDesktopWindowMinimum(true);
    assert.ok(size.width>=minimum.width&&size.height>=minimum.height);
    assert.ok(size.width<=width&&size.height<=height);
    if(size.width>minimum.width&&size.height>minimum.height){
      assert.ok(Math.abs(size.width*size.height/(width*height)-.4)<.002);
      if(width>height)assert.ok(size.width/size.height>=1.45&&size.width/size.height<=1.86);
    }
  }
  c.ssState={display:{work_width:1280,work_height:680}};
  assert.equal(c.ssDefaultWindowSize().width,920);assert.equal(c.ssDefaultWindowSize().height,600);
  c.ssState=null;assert.equal(c.ssDefaultWindowSize(),null);
  for(const width of [0,-1,NaN,Infinity]){c.ssState={display:{work_width:width,work_height:1040}};assert.equal(c.ssDefaultWindowSize(),null);}
});
test('initial proportional window waits for monitor data and later manual sizes are retained',()=>{
  const h=harness(),c=h.c,props=new Map(),sizes=[];let restores=0;
  c.window.GetProperty=(key,dflt)=>props.has(key)?props.get(key):dflt;
  c.window.SetProperty=(key,value)=>props.set(key,value);
  const wizard={FrameStyle:0,SetCaptionAreaSize(){},ExitMaximize(){restores++;},SetWindowSize(w,h){sizes.push([w,h]);}};
  c.ActiveXObject=function(){return wizard;};h.load('ui/chrome.js');
  assert.equal(c.ssConfigureChrome(),true);assert.deepEqual(sizes,[]);
  c.ssAcceptState({version:1,display:{work_width:2560,work_height:1400}});
  const size=c.ssDefaultWindowSize();assert.deepEqual(sizes,[[size.width,size.height]]);
  c.ssConfigureChrome();assert.equal(sizes.length,1);assert.equal(restores,1);
});
test('proportional restore centers on a secondary monitor with negative coordinates',()=>{
  const {c}=layoutHarness(),moves=[];
  c.UIWizard={ExitMaximize(){},SetWindowSize(){},SetWindowPosition(x,y){moves.push([x,y]);}};
  c.ssState={display:{work_left:-2560,work_top:-100,work_width:2560,work_height:1400}};
  c.ssApplyDefaultWindow(true);const size=c.ssDefaultWindowSize();
  assert.deepEqual(moves,[[Math.round(-2560+(2560-size.width)/2),Math.round(-100+(1400-size.height)/2)]]);
});
test('stale open counter at theme startup does not cover the default lyrics',()=>{
  const h=harness(),c=h.c;c.utils.ReadTextFile=()=>JSON.stringify({version:1,pid:1,ui_open:9});
  c.ssStart();assert.equal(c.ssModal,false);assert.equal(c.ssSeenOpen,9);
});
function layoutHarness(){
  const h=harness(),c=h.c,props=new Map();
  c.window.GetProperty=(key,dflt)=>props.has(key)?props.get(key):dflt;c.window.SetProperty=(key,value)=>props.set(key,value);
  c.W=1180;c.H=780;c.ssDensity=1;c.M={gap:10,navW:240,queueW:300,barH:96,navTopH:58,rowH:50};c.R={};c.UIWizard=null;c.applyCaption=()=>{};
  const app=fs.readFileSync(path.join(root,'app.js'),'utf8');
  vm.runInContext(app.slice(app.indexOf('function layout('),app.indexOf('// bitmaps are keyed')),c);
  c.ssRightOpen=true;c.layout();return {h,c,props};
}
test('all three columns and footer regions keep content space at different window widths',()=>{
  const {c}=layoutHarness();c.ssWidths={nav:470,right:520,info:430,tools:450};
  for(const w of [800,1180,1800]){c.W=w;c.layout();assert.ok(c.R.main.w>=Math.min(330,w*.36)-2);assert.ok(c.R.navW>0);assert.equal(c.R.queueW>0,w>=1000*c.ssDensity);assert.ok(w-c.R.barInfoW-c.R.barToolsW>=Math.min(310,w*.34)-2);}
});

test('legacy footer widths cannot override the responsive footer layout',()=>{
  const {h,c}=layoutHarness();
  for(const width of [800,1180,1800]){
    c.W=width;c.ssWidths={nav:210,right:350};c.layout();
    const expected=[c.R.barInfoW,c.R.barToolsW];
    c.window.GetProperty=(key,dflt)=>key==='SmartShuffle: track info width'?640:key==='SmartShuffle: output controls width'?620:dflt;
    h.load('ui/layout.js');c.layout();
    assert.deepEqual([c.R.barInfoW,c.R.barToolsW],expected,'saved footer widths must no longer change playback-bar geometry');
  }
});

test('footer divider positions no longer capture drags while both upper dividers do',()=>{
  const {c,props}=layoutHarness();
  assert.equal(c.ssSplitAt(c.R.main.x-c.M.gap/2,c.R.top.y+30),'nav');
  assert.equal(c.ssSplitAt(c.R.queue.x-c.M.gap/2,c.R.top.y+30),'right');
  for(const x of [c.R.barInfoW,c.W-c.R.barToolsW]){
    assert.equal(c.ssSplitAt(x,c.R.barY+30),'');
    assert.equal(c.ssResizeBegin(x,c.R.barY+30),false);
  }
  assert.equal(c.ssResizing,null);assert.equal(props.size,0);
});
test('a maximized library can drag beyond the old 260-pixel cap and restore the saved width',()=>{
 const {h,c,props}=layoutHarness();
 c.W=2560;c.H=1440;c.ssWidths.nav=260;c.layout();
 const initial=c.R.navW,y=c.R.top.y+40,start=c.R.main.x-c.M.gap/2,target=start+240;
 assert.equal(initial,260);
 assert.ok(c.ssResizeBegin(start,y));
 assert.ok(c.ssResizeMove(target,y));h.flush();
 assert.equal(c.R.navW,500);
 assert.ok(c.ssResizeEnd(target,y));
 assert.equal(props.get(c.SS_WIDTH_KEYS.nav),500);
 assert.ok(c.R.main.w>=720&&c.R.queue.w>=220);
 c.W=1180;c.H=780;c.layout();assert.ok(c.R.navW<=240);
 c.W=2560;c.H=1440;c.layout();assert.equal(c.R.navW,500);
});
test('the divider moves immediately while tiles interpolate between their intact positions',()=>{
  const h=harness(),c=h.c;
  c.M.gap=10;
  Object.assign(c,{view:'home',R:{navW:200,queueW:0,top:{y:44},main:{x:210},barY:650},HB_CARD:[
    {kind:'album',id:'release',x0:470,y0:142,paintX:470,paintY:142}
  ]});
  assert.equal(c.ssResizeBegin(205,200),true);
  c.R.main.x=250;
  const position=()=>{const p=c.ssResizePosition('album:release',250,362);return [p.x,p.y];};
  assert.deepEqual(position(),[510,142]);
  h.advance(48);
  const moving=position();assert.ok(moving[0]>250&&moving[0]<510&&moving[1]>142&&moving[1]<362);
  h.advance(100);assert.deepEqual(position(),[250,362]);
  c.ssAbortResize();assert.deepEqual(position(),[250,362]);
});
test('splitter drags coalesce geometry updates and preserve native lyrics until release',()=>{
  const {h,c,props}=layoutHarness();let hidden=0;c.ssHideLyrics=()=>hidden++;
  assert.equal(c.ssResizeBegin(c.R.main.x-c.M.gap/2,120),true);
  for(let i=0;i<100;i++)c.ssResizeMove(260+i,120);
  const initial=c.R.navW;h.flush();assert.ok(c.R.navW>initial&&c.R.navW<=Math.round(c.W*.36));assert.equal(hidden,0);
  c.ssResizeEnd(359,120);assert.equal(props.get(c.ssCompactNavKey),c.R.navW);assert.equal(props.has(c.SS_WIDTH_KEYS.nav),false);assert.equal(c.ssResizing,null);
  c.ssModal=true;assert.equal(c.ssResizeBegin(c.R.main.x-c.M.gap/2,120),false);
});
test('splitter movement repaints live panes with fixed content metrics and leaves the other side in place',()=>{
 const {h,c}=layoutHarness();let chrome=0,paints=0,panes=0;
 c.repaintPanes=()=>panes++;c.repaintAll=()=>paints++;
 c.UIWizard={set FrameStyle(v){chrome++;},set MoveStyle(v){chrome++;},set DisableWindowSizing(v){chrome++;},SetCaptionAreaSize(){chrome++;}};
 c.W=2560;c.H=1440;c.layout();chrome=0;
 const right=c.R.queue.w,art=c.M.artSz,scales=c.R.libraryScales,start=c.R.main.x-c.M.gap/2;
 c.ssResizeBegin(start,120);
 for(let frame=1;frame<=10;frame++){c.ssResizeMove(start+frame*4,120);h.flush();}
 assert.equal(chrome,0);assert.equal(panes,10);assert.equal(paints,0);
 assert.equal(c.R.queue.w,right);assert.equal(c.M.artSz,art);assert.deepEqual(c.R.libraryScales,scales);
 c.ssResizeEnd(start+40,120);assert.equal(c.ssResizing,null);assert.equal(paints,1);
});

test('outer resize preserves the text font objects, nominal row height and UI scale',()=>{
 const {c}=layoutHarness(),density=c.ssDensity,fonts=c.FONT,rowHeight=c.M.rowH;
 c.UISCALE=1.25;
 for(const [width,height] of [[920,600],[1440,900],[1180,780]]){
   c.W=width;c.H=height;c.layout();assert.equal(c.ssDensity,density);assert.equal(c.FONT,fonts);assert.equal(c.M.rowH,rowHeight);assert.equal(c.UISCALE,1.25);
 }
});

test('settings reset clears every width and restores the window without changing playback state',()=>{
  const {c,props}=layoutHarness(),sizes=[];c.ssWidths={nav:300,right:400,info:280,tools:360};
  c.UIWizard={ExitMaximize(){},SetWindowSize(w,h){sizes.push([w,h]);},SetCaptionAreaSize(){}};
  c.ssState={display:{work_width:1920,work_height:1040},now_id:'song',point:{x:.6,y:-.5},remaining:[{id:'next'}],enabled:true};const before=JSON.stringify(c.ssState);
  c.rightTab='queue';
  c.ssResetLayout();for(const key of Object.keys(c.SS_WIDTH_KEYS)){assert.equal(c.ssWidths[key],0);assert.equal(props.get(c.SS_WIDTH_KEYS[key]),0);}
  const size=c.ssDefaultWindowSize();assert.deepEqual(sizes,[[size.width,size.height]]);assert.equal(c.rightTab,'lyrics');assert.equal(JSON.stringify(c.ssState),before);
});
test('reset uses the current monitor while repeated state updates preserve a manual resize',()=>{
  const {c}=layoutHarness(),sizes=[];
  c.UIWizard={ExitMaximize(){},SetWindowSize(w,h){sizes.push([w,h]);},SetCaptionAreaSize(){}};
  c.ssAcceptState({version:1,display:{work_width:1920,work_height:1040}});
  c.ssAcceptState({version:1,display:{work_width:1080,work_height:1880}});
  assert.equal(sizes.length,1);c.ssResetLayout();assert.equal(sizes.length,2);
  assert.ok(Math.abs(sizes[1][0]*sizes[1][1]/(1080*1880)-.4)<.002);
});
test('persisted native layout reset is consumed once across state refreshes',()=>{
  const {c}=layoutHarness();let resets=0;c.ssResetLayout=()=>resets++;
  c.ssAcceptState({version:1,ui_layout_reset:3});c.ssAcceptState({version:1,ui_layout_reset:3});assert.equal(resets,1);
  c.ssAcceptState({version:1,ui_layout_reset:4});assert.equal(resets,2);
});
test('opening native menus sends their request before any separate lyrics-hide round trip',()=>{
  const h=harness(),c=h.c;c.ssHideLyrics=()=>c.ssSend('lyrics_panel',{visible:false});
  c.ssOpenNativeMenu('main',{root:'file'},12,32);
  assert.equal(h.writes[0].op,'menu_open');assert.equal(c.ssPopup.nativeMenu,true);assert.ok(c.ssMenuPollTimer);
});
test('menu opening, nested hover and closing reuse the displayed scene without rebuilding the library',()=>{
  const h=harness(),c=h.c;let base=0,draws=0,disposed=0; c.rightTab='queue';
  c.ssSceneImage={Dispose(){disposed++;}};c.ssSceneW=c.W;c.ssSceneH=c.H;
  c.ssDrawBase=()=>base++;c.drawTitleBar=()=>{};c.ssDrawPopup=()=>draws++;
  c.ssShowPopup([{label:'File'}],12,32,'',true);
  for(let i=0;i<10;i++)c.ssPaintPopup({DrawImage(){}});
  assert.equal(base,0);assert.equal(draws,10);c.ssClosePopup();assert.equal(c.ssPopupRestore,true);assert.equal(disposed,0);
});
test('every fullscreen overlay draws the live stage instead of reusing a desktop snapshot',()=>{
  const {c}=harness();let full=0,desktop=0,titles=0,popups=0;
  c.fsMode=true;c.ssSceneImage={};c.ssSceneW=c.W;c.ssSceneH=c.H;
  const background={SetSmoothingMode(){},SetInterpolationMode(){},FillSolidRect(){},DrawImage(){}};
  c.gdi={CreateImage(){return {GetGraphics:()=>background,ReleaseGraphics(){},Dispose(){}};}};
  const target={...background,DrawImage(image){assert.notEqual(image,c.ssSceneImage);}};
  c.drawFullscreen=g=>{assert.equal(g,target);full++;};c.ssDrawBase=()=>desktop++;
  c.drawTitleBar=()=>titles++;c.ssDrawPopup=()=>popups++;
  for(const kind of ['playback','output','viz']){
    c.ssShowPopup([{label:'Action'}],12,32,'',false,kind);
    c.ssPaintPopup(target);c.ssPaintPopup(target);
    assert.equal(c.ssPopupImage,null);c.ssClosePopup();assert.equal(c.ssPopupRestore,false);
  }
  assert.equal(full,6);
  c.drawFullscreen=g=>{assert.equal(g,background);full++;};
  c.drawPreference=()=>{};c.ssPaintModal(target,true);c.ssPaintModal(target,true);
  assert.deepEqual([full,desktop,titles,popups],[7,0,0,6]);assert.equal(c.fsMode,true);
});
test('fullscreen puts the exit toggle in the desktop footer hitbox at each display size',()=>{
  const h=harness(),c=h.c,icons=[],hints=[];h.load('views/bar.js');
  Object.assign(c,{HB_CTRL:[],ssOutputError:'',fsView:'default',hv:()=>false,drawTrackBar(){},ssFillContinuousRect(){},
    drawIcon:(g,name,colour,x,y,w,h,size)=>icons.push({name,size}),tR:(g,label,f,colour,x,y,w,h)=>hints.push({label,y,h})});
  for(const [w,h] of [[950,650],[1180,780],[1440,900],[2560,1440]]){
    c.W=w;c.H=h;c.R.barScale=c.ssDesktopBarScale(w,h);c.M.barH=Math.round(96*c.R.barScale);c.R.barY=h-c.M.barH;
    const render=(scale,by,height,fullscreen)=>{
      c.HB_CTRL=[];
      c.ssDrawFooterTools({},by,height,scale,c.ssFooterToolLayout(scale,fullscreen),fullscreen);
      return c.HB_CTRL.find(box=>box.act==='fullscreen');
    };
    c.hv=()=>false;
    render(c.R.barScale,c.R.barY,c.M.barH,false);assert.equal(icons.at(-1).name,'expand');
    const scale=Math.min(1.7,h/780,w/1180),fullHeight=Math.round(120*scale),fsScale=scale*56/48;
    const exit=render(fsScale,h-fullHeight,fullHeight,true);assert.equal(icons.at(-1).name,'compress');
    const spectrum=c.HB_CTRL.find(box=>box.act==='viz');assert.ok(spectrum.x1<exit.x0);
    assert.ok(Math.abs((exit.y0+exit.y1)/2-(spectrum.y0+spectrum.y1)/2)<=1);
    c.hv=(x0,y0,x1,y1)=>x0===exit.x0&&y0===exit.y0&&x1===exit.x1&&y1===exit.y1;
    render(fsScale,h-fullHeight,fullHeight,true);
    const hint=hints.at(-1);assert.equal(hint.label,'退出全屏');
    assert.ok(exit.y0-hint.y-hint.h>=0&&exit.y0-hint.y-hint.h<=12);
  }
});
test('the spectrum invalidates its painted band and plays behind every fullscreen overlay',()=>{
  const h=harness(),c=h.c,invalidations=[],fills=[],bodies=[];let lookups=0;
  c.blend=()=>0;
  const app=fs.readFileSync(path.join(root,'app.js'),'utf8');
  vm.runInContext(app.slice(0,app.lastIndexOf('\nlayout();')),c);h.load('views/fullscreen.js');
  c.window.RepaintRect=(...rect)=>invalidations.push(rect);
  c.drawVizBody=(gr,y,bottom)=>bodies.push([y,bottom]);
  c.fsMode=true;c.fsView='viz';
  for(const [w,h] of [[1180,780],[1440,900],[2560,1440]]){
    c.W=w;c.H=h;c.repaintViz();
    let smoothing;
    c.drawVizBand({SetSmoothingMode:mode=>smoothing=mode,FillSolidRect:(x,y,w,h)=>{
      assert.equal(smoothing,3);fills.push([x,y,w,h]);
    }});
    assert.equal(smoothing,2);
    const rect=fills.at(-1);assert.deepEqual(invalidations.at(-1),rect);
    assert.deepEqual(bodies.at(-1),[rect[1],rect[1]+rect[3]]);
    assert.equal(rect[1]+rect[3],c.ssFsStageBottom(w,h));
  }
  c.fb.GetAudioChunk=()=>{lookups++;return {SampleCount:512};};c.vizAnalyse=()=>true;
  for(const kind of ['playback','output','viz']){c.ssPopup={kind};c.vizUpdate();}
  c.ssPopup=null;c.ssModal=true;c.vizUpdate();c.ssModal=false;
  assert.equal(lookups,4);assert.equal(invalidations.length,7);
});
test('fullscreen output and preference overlays do not move a native child',()=>{
  const h=harness(),c=h.c;
  h.load('views/preference.js');
  const stage={x:180,y:120,w:520,h:460},seen=[];
  Object.assign(c,{fsMode:true,fsView:'lyrics',NP:{},ssFsLyricsRect:()=>stage,ssFsStageBottom:()=>640,ssFsScale:()=>1.4,
    ssGeometry:()=>({x:250,y:180,w:360,h:330}),ssPlaceLyrics:(r,font,exclude)=>seen.push({r,font,exclude})});
  for(const kind of ['playback','output']){
    c.ssShowPopup([{label:'Action'}],12,32,'',false,kind);
    c.ssPopup.levels[0].rect={x:390,y:260,w:240,h:100};
    c.ssSyncLyricPanel();c.ssClosePopup();
  }
  c.ssModal=true;c.ssSyncLyricPanel();c.ssModal=false;c.ssSyncLyricPanel();
  assert.deepEqual(seen,[]);assert.equal(c.ssLyricVisible,false);
});
test('statistics stays fullscreen and returns to the originating stage',()=>{
  const h=harness(),c=h.c;
  c.blend=()=>0;h.load('views/fullscreen.js');h.load('data/stats.js');
  Object.assign(c,{fsMode:true,fsView:'viz',view:'home',startViz(){},stopViz(){}});
  c.ssStats.from='2026-01-01';c.ssStats.to='2026-01-10';
  c.ssStatsOpen();
  assert.equal(c.fsMode,true);assert.equal(c.fsView,'stats');assert.equal(c.view,'home');
  assert.equal(h.writes.at(-1).op,'listening_stats');
  c.doFsAct('stats-back');
  assert.equal(c.fsMode,true);assert.equal(c.fsView,'viz');assert.equal(c.ssStats.timer,0);
});
test('top menus remain open during pointer travel until explicitly dismissed',()=>{
  const h=harness(),c=h.c;c.ssShowPopup([{label:'A'}],10,40);c.ssPopup.root='file';
  c.ssPopup.levels[0].rect={x:10,y:40,w:230,h:100};c.ssPopup.levels.push({items:[],rect:{x:244,y:40,w:230,h:100}});
  c.ssPopupMove(242,60);assert.equal(c.ssMenuLeaveTimer,0);c.ssPopupMove(250,60);
  h.flush();assert.ok(c.ssPopup);c.ssPopupMove(600,300);h.flush();assert.ok(c.ssPopup);c.ssPopupKey(27);assert.equal(c.ssPopup,null);
});
test('window resizing keeps text metrics stable and lays out square covers and custom widths',()=>{
  const {h,c}=layoutHarness();c.gdi={Font:(name,size,style)=>({name,size,style})};h.load('core/tokens.js');
  c.ssWidths.nav=290;c.W=850;c.H=600;c.layout();const small={font:c.FONT.rowTitle.size,row:c.M.rowH,cover:c.M.artSz,scale:c.ssDensity};
  c.W=1800;c.H=1100;c.layout();assert.equal(c.FONT.rowTitle.size,small.font);assert.equal(c.M.rowH,small.row);assert.ok(c.M.artSz>=small.cover);assert.equal(c.ssDensity,small.scale);
  assert.equal(c.ssWidths.nav,290);assert.equal(c.R.navW,290);
});
test('recycle action requires a matching preparation and explicit confirmation; cancel never applies',()=>{
  const h=harness(),c=h.c;c.ssRecyclePrepare('file://D:/music/song.flac|0');
  assert.equal(h.writes[0].op,'recycle_prepare');c.ssRecycleConfirm();assert.equal(h.writes.length,1);
  const id=h.writes[0].id;c.ssAcceptState({version:1,request_id:id,response:{ok:true,recycle:{token:'file-identity',path:'D:/music/song.flac'}}});
  assert.equal(h.writes.length,1);c.ssRecycleCancel();assert.equal(h.writes.at(-1).op,'recycle_cancel');assert.equal(c.confirmDel,null);assert.ok(!h.writes.some(q=>q.op==='recycle_apply'));
});
test('confirmed recycle sends only the native identity token and keeps the dialog until acknowledgement',()=>{
  const h=harness(),c=h.c;c.ssRecyclePrepare('file://D:/music/song.flac|0');const id=h.writes[0].id;
  c.ssAcceptState({version:1,request_id:id,response:{ok:true,recycle:{token:'exact-token',path:'D:/music/song.flac'}}});
  c.ssRecycleConfirm();assert.equal(h.writes.at(-1).op,'recycle_apply');assert.equal(h.writes.at(-1).token,'exact-token');assert.ok(!('path' in h.writes.at(-1)));assert.ok(c.confirmDel);
  c.ssAcceptState({version:1,request_id:h.writes.at(-1).id,response:{ok:true,recycled:true}});assert.equal(c.confirmDel,null);
});


test('4K song hover coalesces 100 moves and restores only the old and new rows',()=>{
  const h=harness(),c=h.c,blits=[],invalid=[];c.W=3840;c.H=2160;
  c.mx=110;c.my=110;c.R.main={x:80,y:40,w:2900,h:1950};c.HB_Q=[];
  c.HB_TR=[{x0:100,y0:100,x1:2800,y1:160},{x0:100,y0:160,x1:2800,y1:220}];
  c.window.RepaintRect=(...r)=>invalid.push(r);c.ssSceneImage={};c.ssSceneW=c.W;c.ssSceneH=c.H;
  c.drawMain=()=>{throw Error('hover must never rebuild song list');};
  const gr={DrawImage(...r){blits.push(r);},FillPolygon(){},FillSolidRect(){}};
  c.ssPaintRowHover(gr,false);blits.length=0;
  for(let i=0;i<100;i++){c.my=170;c.ssRequestRowHover();}
  assert.equal(invalid.length,0);h.flush();assert.equal(invalid.length,2);
  c.ssPaintRowHover(gr,true);assert.equal(blits.length,2);
  assert.ok(blits.every(r=>r[3]===2700&&r[4]===60),'copies must be row-sized at 4K');
  c.mx=c.my=-1;c.ssRequestRowHover();h.flush();c.ssPaintRowHover(gr,true);
  assert.equal(c.ssHoverPainted,null,'leaving clears the last row');
});
test('partial scene copy is bounded to its dirty panel',()=>{
  const h=harness(),c=h.c,blits=[];c.W=3840;c.H=2160;c.ssSceneImage={ReleaseGraphics(){}};
  c.ssEndScene({DrawImage(...r){blits.push(r);}}, {},[{x:0,y:2000,w:3840,h:160}]);
  assert.equal(blits.length,1);assert.deepEqual(blits[0].slice(1),[0,2000,3840,160,0,2000,3840,160]);
});



test('bitmap text uses grayscale antialiasing and keeps ellipsis alignment',()=>{
 const h=harness(),c=h.c,draws=[],hints=[];c.gdi={Font:(n,s)=>({n,s})};h.load('core/tokens.js');
 const gr={CalcTextHeight:()=>22,SetTextRenderingHint:v=>hints.push(v),DrawString:(...v)=>draws.push(v),GdiDrawText(){throw Error('bitmap labels must use GDI+ DrawString');}};
 c.tL(gr,'中文 & 日本語',c.FONT.pl,1,1.2,2.5,100,20);c.tR(gr,'Right',c.FONT.pl,1,0,0,100,20);
 assert.deepEqual(hints,[3,3]);assert.equal(draws.length,2);assert.equal(draws[0][0],'中文 & 日本語');assert.equal((draws[0][7]>>>20)&15,3);assert.equal((draws[1][7]>>>28)&15,2);
});
test('new playlist footer has separated measured lines at normal and enlarged density',()=>{
 const h=harness(),c=h.c,lines=[];h.load('views/nav.js');c.R.navLib={x:0,y:0,w:260,h:700};c.hv=()=>false;c.navDropHover=false;c.strokeRound=()=>{};c.lineH=(g,f)=>f==='primary'?25:22;c.FONT={pl:'primary',plSub:'sub'};c.tL=(g,t,f,col,x,y,w,h)=>lines.push({t,y,h});
 const gr={FillEllipse(){},FillPolygon(){}};
 for(const density of [1,1.25]){lines.length=0;c.ssDensity=density;c.drawAddPlaylist(gr,600,72*density);if(lines.length===2)assert.ok(lines[0].y+lines[0].h<lines[1].y);}
});
test('late background search results never replace newer input and lyrics retain snippets',()=>{
 const h=harness(),c=h.c;h.load('data/discovery.js');c.searchTrks=[];c.getSearchIdx=()=>[{id:'a',title:'Song'}];c.getArtistList=()=>[];
 c.ssSearchCatalog='cat';c.ssSearchQuery='new';c.ssSearchRequest='new-id';
 c.ssAcceptDiscovery({metadata:{search:{id:'old',ok:true,pending:false,result:{query:'old',catalog:'cat',matches:[{id:'a',index:0}]}}}});assert.equal(c.searchTrks.length,0);
 c.ssAcceptDiscovery({metadata:{search:{id:'new-id',ok:true,pending:false,result:{query:'new',catalog:'cat',matches:[{id:'a',index:0,reason:'歌词',snippet:'new lyric'}]}}}});assert.equal(c.searchTrks[0].snippet,'new lyric');
});
test('artist cards use verified names and their own portraits, never album covers',()=>{
 const h=harness(),c=h.c,calls=[];h.load('views/cards.js');c.ssDrawArtistAvatar=(...args)=>calls.push(args.at(-1));c.ssArtistName=()=> 'Verified';c.ssArtistRecord=()=>({verified:true});c.tC=(g,t)=>calls.push(t);c.artistCover=()=>{throw Error('album cover is not an artist portrait');};
 c.paintArtistCard({FillPolygon(){}},0,0,160,{name:'Original'},false);assert.deepEqual(calls,['Original','Verified','歌手']);
});


test('minimized host surface never replaces the last usable content geometry',()=>{
 const h=harness(),c=h.c;c.window.GetProperty=(k,d)=>d;c.UIWizard={WindowState:0};
 const app=fs.readFileSync(path.join(root,'app.js'),'utf8');vm.runInContext(app.slice(0,app.lastIndexOf('\nlayout();')),c);
 c.W=1180;c.H=780;c.layout=()=>{throw Error('minimizing must not recalculate typography');};c.on_size(199,34);assert.equal(c.W,1180);assert.equal(c.H,780);
});


test('actual mouse callback and paint dispatcher bypass main rendering between song rows',()=>{
 const h=harness(),c=h.c;c.window.GetProperty=(k,d)=>d;const app=fs.readFileSync(path.join(root,'app.js'),'utf8');vm.runInContext(app.slice(0,app.lastIndexOf('\nlayout();')),c);
 c.ssResizeMove=c.ssPopupMove=c.ssPointerMove=()=>false;c.hoverSig=(x,y)=>'r'+Math.floor(y/60);c.scrollSection=()=> 'pl';c.hoverZone=()=> 'main';
 c.dupPrompt=c.rgPrompt=null;c.sgMenuOpen=c.plSortMenuOpen=false;c.hoverZoneKey='main';c.scrollKey='pl';c.hoverKey='r0';c.ssSceneImage={};c.HB_TR=[];c.HB_Q=[];c.repaintMain=()=>{throw Error('row movement redrew main');};
 for(let i=1;i<100;i++)c.on_mouse_move(400,i*60);h.flush();c.clearDirty();c.ssHoverDirty=true;
 let overlays=0;c.ssPaintRowHover=()=>overlays++;c.ssSyncLyricPanel=()=>{throw Error('hover must not issue lyrics geometry work');};c.on_paint({});assert.equal(overlays,1);
});


function metadataHarness(){
 const h=harness(),c=h.c,library=[],playlists=[[],[]];
 const list=items=>Object.assign([...items],{Count:items.length,Add(item){this.push(item);this.Count++;}});
 const format=key=>({EvalWithMetadb:t=>t[key]||'',EvalWithMetadbs:ts=>Array.from(ts,t=>t[key]||'')});
 c.fb.CreateHandleList=()=>list([]);c.fb.GetLibraryItems=()=>list(library);c.fb.GetNowPlaying=()=>null;c.fb.TitleFormat=()=>format('mbid');
 c.TF={artist:format('artist'),artistName:format('artist'),album:format('album'),albkey:format('album')};
 Object.assign(c.plman,{PlaylistCount:2,GetPlaylistName:i=>['Music','__smartshuffle__'][i],GetPlaylistItems:i=>list(playlists[i]),GetPlaybackQueueContents:()=>[]});
 Object.assign(c,{SS_ROOT:'P:\\smartshuffle\\',artInFlight:0,artCache:{},ssSelectOwner:null,
   ssAppearanceMenuItems:()=>[],artWarmRepaint(){},dupWatch:null});
 c.utils.GetAlbumArtAsyncV2=()=>({then(resolve){resolve(null);}});
 h.load('data/playback.js');h.load('data/library.js');h.load('data/discovery.js');h.load('data/art.js');h.load('data/covers.js');
 const app=fs.readFileSync(path.join(root,'app.js'),'utf8');
 vm.runInContext(app.slice(0,app.lastIndexOf('\nlayout();')),c);
 function finish(request,result){
   c.ssFlight=null;
   const state={metadata:{[request.task]:{id:request.id,ok:true,result}}};
   c.ssAcceptDiscovery(state);c.ssAcceptCovers(state);
 }
 return {...h,library,playlists,list,finish};
}
test('disc-only MP3 artwork reaches both the displayed album and the automatic probe without a network lookup',()=>{
 const h=metadataHarness(),c=h.c;
 const track={RawPath:'file://D:/disc.mp3',Path:'D:/disc.mp3',SubSong:0,artist:'Name',album:'Album'};
 const disc={Width:240},front={Width:256},calls=[];
 Object.assign(c,{capPut:(cache,order,cap,key,img)=>cache[key]=img,artOrder:[],ART_CAP:8});
 c.artWarmRepaint=()=>{};c.pumpArt=()=>{};c.artInFlight=1;
 c.utils.GetAlbumArtAsyncV2=(id,t,slot,stub,embedded)=>({then(ok){
   calls.push([slot,embedded]);ok({image:slot===2?disc:null});
 }});
 c.startArt(track,'Album');assert.equal(c.artCache.Album,disc);assert.equal(c.artInFlight,0);
 c.ssQueueMedia(h.list([track]),false,true);c.ssCoverStep();
 assert.equal(c.ssCoverMissing.size,0);
 assert.deepEqual(calls,[[0,false],[2,true],[0,false],[2,true]]);
 c.utils.GetAlbumArtAsyncV2=(id,t,slot)=>({then(ok){assert.equal(slot,0);ok({image:front});}});
 c.artInFlight=1;c.startArt(track,'Album2');assert.equal(c.artCache.Album2,front);
});
test('manual refresh takes priority over a startup probe, retries a verified artist and reports failed cover rows',()=>{
 const h=metadataHarness(),c=h.c,notes=[];
 c.ssShowToast=text=>notes.push(text);
 const track={RawPath:'file://D:/missing.mp3',Path:'D:/missing.mp3',SubSong:0,artist:'Name',album:'Album'};
 const other={...track,Path:'D:/backlog.mp3',RawPath:'file://D:/backlog.mp3',artist:'Other'};
 c.ssArtists.Name={verified:true,portrait:'existing.jpg'};
 c.ssQueueMedia(h.list([other,track]),false,false);c.ssRefreshMedia(h.list([track]));
 assert.equal(c.ssCoverRows[0].handle,track);assert.equal(c.ssCoverRows.length,2);
 assert.match(notes[0],/正在/);c.ssCoverStep();h.advance(500);c.ssCoverStep();
 const request=h.writes.at(-1);assert.equal(request.task,'artist_auto');assert.equal(request.name,'Name');
 c.utils.ReadTextFile=()=>JSON.stringify({Name:{verified:true,portrait:'existing.jpg'}});
 h.finish(request,{artist:{verified:true,portrait:'existing.jpg'}});h.advance(1200);c.ssCoverStep();
 const covers=h.writes.at(-1);assert.equal(covers.task,'covers');assert.equal(covers.refresh_missing,true);
 h.finish(covers,{covers:covers.rows.map(r=>({id:r.id,status:'error',error:'503'}))});
 assert.match(notes.at(-1),/封面.*(失败|暂不可用|超时)/);
});
test('transport rejection releases both media queues, and later unrelated automatic work stays silent',()=>{
 const h=metadataHarness(),c=h.c,notes=[];c.ssShowToast=text=>notes.push(text);
 const t={RawPath:'file://D:/offline.mp3',Path:'D:/offline.mp3',SubSong:0,artist:'Offline',album:'Album'};
 c.ssRefreshMedia(h.list([t]));c.ssCoverStep();h.advance(500);c.ssCoverStep();
 for(let i=0;i<2;i++){
   const req=c.ssFlight;c.ssFlight=null;assert.equal(typeof req.onReply,'function');
   req.onReply({ok:false,error:'offline'});c.ssCoverStep();
 }
 assert.equal(c.ssCoverRequest,'');assert.equal(c.ssArtistAutoRequest,'');
 assert.match(notes.at(-1),/暂不可用|失败/);
 const before=notes.length;
 c.ssQueueArtistAuto('Other','Other Album',null,false);h.advance(500);c.ssCoverStep();
 h.finish(h.writes.at(-1),{needs_review:true});assert.equal(notes.length,before);
});
test('a new unverified singer can be checked from the track menu and a rejected request is recoverable',()=>{
 const h=metadataHarness(),c=h.c;
 const track={RawPath:'file://D:/new.flac',Path:'D:/new.flac',SubSong:0,artist:'Unverified Artist',album:'New Album'};
 h.library.push(track);
 c.ssOpenNativeMenu('context',{tracks:[c.ssTrackID(track)]},12,24);
 c.ssAcceptMenu(c.ssFlight,{response:{menu:{token:'context',items:[]}}});
 const options=c.ssPopup.levels[0].items.find(item=>item.label==='音频、文件、标签与工具').children.flatMap(group=>group.children);
 const lookup=options.find(item=>item.label==='核验歌手身份…');assert.ok(lookup);c.ssFlight=null;lookup.run();
 assert.equal(c.ssFlight.task,'artist_lookup');assert.equal(c.ssFlight.name,track.artist);
 c.ssFlight.onReply({ok:false,error:'unavailable'});
 assert.equal(c.ssArtistRequest,'');assert.ok(c.ssPopup.levels[0].items.some(item=>item.label==='重试'));
});
test('manual refresh observes an existing local image even when the album tag is missing',()=>{
 const h=metadataHarness(),c=h.c,notes=[];c.ssShowToast=text=>notes.push(text);
 const t={Path:'D:/disc.mp3',RawPath:'file://D:/disc.mp3',SubSong:0,artist:'?',album:''};
 c.utils.GetAlbumArtAsyncV2=()=>({then(ok){ok({image:{Width:100}});}});
 c.ssRefreshMedia(h.list([t]));c.ssCoverStep();
 assert.match(notes.at(-1),/本地封面.*歌手缺少标签/);
 assert.equal(h.writes.length,0);
});
test('an unacknowledged background lookup cannot block manual retry or the next playback action',()=>{
 const h=metadataHarness(),c=h.c;
 c.ssQueueArtistAuto('Test','Album',null,true);c.ssCoverStep();
 const old=c.ssFlight.id;c.ssSend('play_pause');h.advance(6100);c.ssPoll();
 assert.equal(c.ssArtistAutoRequest,'');assert.equal(c.ssFlight.op,'play_pause');
 c.ssFlight=null;c.ssQueueArtistAuto('Test','Album',null,true);c.ssCoverStep();
 assert.notEqual(c.ssArtistAutoRequest,old);
 const retry=c.ssArtistAutoRequest;
 c.ssAcceptDiscovery({metadata:{artist_auto:{id:old,ok:false}}});assert.equal(c.ssArtistAutoRequest,retry);
});
test('a known collaborator does not suppress the missing guest or pass a shared ID to the guest',()=>{
 const h=metadataHarness(),c=h.c;
 c.ssArtists.Group={verified:true,portrait:'group.jpg'};
 const item={RawPath:'file://D:/duet.mp3',Path:'D:/duet.mp3',SubSong:0,artist:'Group/Guest',album:'Duets',mbid:'11111111-1111-1111-1111-111111111111'};
 c.utils.GetAlbumArtAsyncV2=()=>({then(ok){ok({image:{Width:100}});}});
 c.ssQueueMedia(h.list([item]),false,true);c.ssCoverStep();h.advance(500);c.ssCoverStep();
 const job=h.writes.at(-1);
 assert.equal(job.name,'Guest');assert.deepEqual(job.mbids,[]);assert.equal(job.require_credit,true);
 assert.equal(job.path,undefined);assert.equal(job.report,undefined);
});
test('missing cached artwork is retried even if both manifests still contain file names',()=>{
 const h=metadataHarness(),c=h.c;
 const track={RawPath:'file://D:/a.mp3',Path:'D:/a.mp3',SubSong:0,artist:'Name',album:'Album'};
 c.utils.IsFile=()=>false;
 c.ssArtists.Name={verified:true,portrait:'vanished.jpg'};
 c.ssCoverTracks['D:/a.mp3|0']={cover:'vanished-cover.jpg'};
 c.ssQueueMedia(h.list([track]),false,true);c.ssCoverStep();h.advance(500);c.ssCoverStep();
 assert.equal(h.writes.at(-1).task,'artist_auto');h.finish(h.writes.at(-1),{needs_review:true});
 c.ssCoverStep();assert.equal(h.writes.at(-1).task,'covers');
});
test('a partial batch reports both successful and missing covers and keeps the artist request unique',()=>{
 const h=metadataHarness(),c=h.c,notes=[];
 c.ssShowToast=text=>notes.push(text);
 const tracks=[0,1].map(n=>({RawPath:'file://D:/'+n+'.mp3',Path:'D:/'+n+'.mp3',SubSong:0,artist:'Solo',album:'Album'+n}));
 c.utils.GetAlbumArtAsyncV2=(id,t)=>({then(ok){ok(t===tracks[0]?{image:{Width:100}}:null);}});
 c.ssRefreshMedia(h.list(tracks));c.ssCoverStep();h.advance(500);c.ssCoverStep();
 const job=h.writes.at(-1);assert.equal(job.task,'artist_auto');
 h.finish(job,{artist:{verified:true,portrait:'pic.jpg'}});c.ssCoverStep();
 const request=h.writes.at(-1);assert.equal(request.task,'covers');assert.equal(request.rows.length,1);
 assert.equal(request.rows[0].report,undefined);assert.equal(notes.length,1);
 h.finish(request,{covers:[{id:request.rows[0].id,status:'missing'}]});c.ssCoverStep();
 assert.equal(h.writes.filter(r=>r.task==='artist_auto').length,1);
 assert.match(notes.at(-1),/封面 1\/2.*未找到/);assert.equal(c.ssMediaReport,null);
});
test('opening an artist schedules silent verification again after the earlier job finishes',()=>{
 const h=metadataHarness(),c=h.c;
 c.ssShowPopup=()=>{throw Error('automatic lookup must stay silent');};
 c.ssQueueArtistAuto('Name','Album',null,true);c.ssCoverStep();
 const first=h.writes.at(-1);assert.equal(first.task,'artist_auto');assert.equal(first.name,'Name');
 h.finish(first,{needs_review:true});
 c.ssQueueArtistAuto('Name','Album',null,true);c.ssCoverStep();
 assert.notEqual(h.writes.at(-1).id,first.id);
});
test('new playlist tracks get artwork and artist lookups without a restart and the track menu can retry',()=>{
 const h=metadataHarness(),c=h.c;
 const newTrack={RawPath:'file://D:/new.flac',Path:'D:/new.flac',SubSong:0,artist:'New Artist',album:'New Album'};
 h.playlists[1].push(newTrack);c.on_playlist_items_added(1);c.ssCoverStep();
 assert.equal(h.writes.length,0,'managed playlist is excluded');
 h.playlists[0].push(newTrack);c.on_playlist_items_added(0);
 c.ssCoverStep();h.advance(500);c.ssCoverStep();
 const artist=h.writes.at(-1);assert.equal(artist.task,'artist_auto');assert.equal(artist.name,'New Artist');
 assert.equal(c.getArtistList().length,0,'an unresolved artist stays off the list');
 h.finish(artist,{needs_review:true});c.ssCoverStep();
 const cover=h.writes.at(-1);assert.equal(cover.task,'covers');assert.equal(cover.rows[0].path,newTrack.Path);
 h.finish(cover,{covers:[]});c.ssCoverStep();
 const other={RawPath:'file://D:/other.flac',Path:'D:/other.flac',SubSong:0,artist:'Other Artist',album:'Other Album'};
 h.library.push(other);c.ssInvalidateCatalog();c.libItems_=null;
 c.ssOpenNativeMenu('main',{root:'view'},0,0);
 assert.ok(!c.ssPopup.extra.some(item=>item.label==='补齐封面和歌手资料'));
 c.ssFlight=null;
 c.ssOpenNativeMenu('context',{tracks:[c.ssTrackID(newTrack)]},0,0);
 c.ssAcceptMenu(c.ssFlight,{response:{menu:{token:'context',items:[{label:'转换',command:1}]}}});
 const options=c.ssPopup.levels[0].items.find(item=>item.label==='音频、文件、标签与工具').children.flatMap(group=>group.children);
 const refresh=options.find(item=>item.label==='补齐封面和歌手资料');assert.ok(refresh);
 assert.ok(options.some(item=>item.command===1));
 c.ssFlight=null;refresh.run();
 assert.deepEqual(Array.from(c.ssCoverRows,item=>item.handle.Path),[newTrack.Path]);
 c.ssCoverStep();h.advance(500);c.ssCoverStep();
 const retry=h.writes.at(-1);assert.equal(retry.task,'artist_auto');assert.notEqual(retry.id,artist.id);
 c.utils.ReadTextFile=()=>JSON.stringify({'New Artist':{verified:true}});
 h.finish(retry,{artist:{verified:true}});
 assert.deepEqual(Array.from(c.getArtistList(),a=>a.name),['New Artist']);
});
test('library additions schedule work and stopping an idle queue preserves the startup pass',()=>{
 const h=metadataHarness(),c=h.c;
 const track={RawPath:'file://D:/new.flac',Path:'D:/new.flac',SubSong:0,artist:'Name',album:'Album'};
 c.ssStartCovers();
 c.ssCoverStep();
 assert.notEqual(c.ssCoverStartup,0);
 h.library.push(track);c.on_library_items_added(h.list([track]));
 c.ssCoverStep();h.advance(500);c.ssCoverStep();
 assert.equal(h.writes.at(-1).name,'Name');
});

test('unresolved artists retry with new evidence while current search hits survive verification',()=>{
 const h=metadataHarness(),c=h.c;
 c.ssQueueArtistAuto('Name','First',null,false);
 h.advance(500);c.ssCoverStep();
 const original=h.writes.at(-1);h.finish(original,{needs_review:true});
 const mbid='11223344-5566-7788-99aa-bbccddeeff00';
 c.ssQueueArtistAuto('Name','Second',{artist:'Name',mbid},false);
 h.advance(500);c.ssCoverStep();
 const retry=h.writes.at(-1);
 assert.deepEqual(retry.albums,['First','Second']);assert.deepEqual(retry.mbids,[mbid]);
 const hit={artist:'Name',snippet:'Matching lyric'};
 c.searchQ2='matching lyric';c.searchTrks=[hit];
 c.utils.ReadTextFile=()=>JSON.stringify({Name:{verified:true}});
 h.finish(retry,{artist:{verified:true}});
 assert.equal(c.searchQ2,'matching lyric');assert.equal(c.searchTrks[0],hit);
});
test('context menu preserves native commands when selected IDs have no available handle',()=>{
 const h=metadataHarness(),c=h.c;
 c.ssOpenNativeMenu('context',{track_id:'file://D:/absent.flac|0'},0,0);
 c.ssAcceptMenu(c.ssFlight,{response:{menu:{token:'context',track_id:'file://D:/absent.flac|0',items:[{label:'转换',command:1}]}}});
 const options=c.ssPopup.levels[0].items.find(item=>item.label==='音频、文件、标签与工具').children.flatMap(group=>group.children);
 assert.ok(!options.some(item=>item.label==='补齐封面和歌手资料'));
 assert.ok(options.some(item=>item.command===1));
});

test('context menus stay open after mouse leaves and close on outside click',()=>{
 const h=harness(),c=h.c;c.ssShowPopup([{label:'Tagging'}],10,40,'native',true,'context');c.ssPopup.levels[0].rect={x:10,y:40,w:230,h:100};
 c.ssPopupMove(700,500);c.ssMenuLeave();h.flush();assert.ok(c.ssPopup,'track context menu must remain open');c.ssPopupClick(700,500);assert.equal(c.ssPopup,null);
});
test('a valid GdiBitmap without Dispose remains available for artist rendering',()=>{
 const h=harness(),c=h.c;h.load('data/discovery.js');let drawn=0;
 const graphics={SetInterpolationMode(){},FillSolidRect(){},DrawImage(){}};const bitmap={Width:120,Height:80};
 c.gdi={Image:()=>bitmap,CreateImage:()=>({GetGraphics:()=>graphics,ReleaseGraphics(){},ApplyMask(){}})};
 c.circleMask=()=>({});c.coverCol=()=>1;c.ssArtists.Name={verified:true,name:'Name',portrait:'local.jpg'};
 c.ssDrawArtistAvatar({DrawImage(){drawn++;},FillEllipse(){}},0,0,64,'Name');assert.equal(drawn,1);assert.ok(c.ssArtistImages['Name|64']);
});
test('known collaborators keep their albums without inventing a joint artist or splitting a verified band',()=>{
 const h=metadataHarness(),c=h.c;
 for(const key of ['title','len','year','discno','trackno'])c.TF[key]=c.TF.album;
 h.library.push({RawPath:'file://D:/a.mp3',SubSong:0,Path:'D:/a.mp3',artist:'Group/Guest',album:'Duet'},
                {RawPath:'file://D:/b.mp3',SubSong:0,Path:'D:/b.mp3',artist:'AC/DC',album:'Rock'});
 c.ssArtists={Group:{verified:true},'AC/DC':{verified:true},AC:{verified:true}};
 assert.deepEqual(Array.from(c.getArtistList(),r=>r.name),['AC/DC','Group']);
 assert.equal(c.ssArtistRecord('Group/Guest'),null);
 assert.equal(c.getAlbumCatalog().byArtist.get('Group').size,1);
 assert.equal(c.getAlbumCatalog().albums.length,2);
 assert.equal(c.getAlbumCatalog().byArtist.get('Group/Guest').size,1);
 c.utils.ReadTextFile=()=>JSON.stringify({...c.ssArtists,Guest:{verified:true}});c.ssLoadArtists();
 assert.equal(c.getAlbumCatalog().byArtist.get('Guest').size,1);
});
test('artist lists contain only confirmed records while all song handles remain intact',()=>{
 const h=harness(),c=h.c;h.load('data/discovery.js');h.load('data/library.js');
 const handles={Count:3,0:{Path:'a'},1:{Path:'b'},2:{Path:'c'}};c.ssCatalogHandles=()=>handles;c.ssCatalogArtistNames=()=>['One','Unknown','Two'];c.ssArtists={One:{verified:true},Two:{verified:true}};
 const artists=c.getArtistList();assert.deepEqual(Array.from(artists,a=>a.name),['One','Two']);assert.equal(handles.Count,3);
 c.utils.ReadTextFile=()=>JSON.stringify({Two:{verified:true}});c.ssLoadArtists();assert.equal(c.artistList,null);assert.deepEqual(Array.from(c.getArtistList(),a=>a.name),['Two']);
});


test('both internal playlists are excluded from navigation while normal lists remain visible',()=>{
 const h=harness(),c=h.c;h.load('data/playback.js');h.load('data/library.js');const names=['Music','__verdant_np__','__smartshuffle__','Custom'];c.plman.PlaylistCount=names.length;c.plman.GetPlaylistName=i=>names[i];assert.deepEqual(Array.from(c.visiblePlaylists()),[0,3]);
});
test('lyric search activation sends the exact target and timestamp with the search sequence',()=>{
 const h=harness(),c=h.c;h.load('data/discovery.js');c.rightTab='queue';c.searchTrks=[{id:'a|0'},{id:'b|0',reason:'歌词',lyric_time:12.5}];
 assert.equal(c.ssPlaySearchHit(1),true);const request=h.writes.at(-1);assert.equal(request.op,'play_match');assert.equal(request.track_id,'b|0');assert.equal(request.seconds,12.5);assert.deepEqual(Array.from(request.tracks),['a|0','b|0']);assert.equal(c.rightTab,'lyrics');
});
test('untimed search hit plays normally without a fabricated seek',()=>{
 const h=harness(),c=h.c;h.load('data/discovery.js');c.searchTrks=[{id:'a|0',reason:'歌词',lyric_time:null}];c.ssPlaySearchHit(0);assert.equal('seconds' in h.writes.at(-1),false);
});
test('artist menu entries open artist details, provenance or the actual local image',()=>{
 const h=harness(),c=h.c;h.load('data/discovery.js');c.ssArtists.Name={verified:true,name:'Canonical',country:'JP',description:'Description',source:'https://musicbrainz.org/artist/id',portrait:'local.png',portrait_license:'CC BY'};
 let artist='';c.loadArtist=name=>artist=name;c.ssArtistMenu('Name',10,40);let items=c.ssPopup.levels[0].items;items[0].run();assert.equal(artist,'Name');assert.equal(c.view,'artist');assert.ok(items.filter(i=>!i.separator).every(i=>typeof i.run==='function'));
 items.find(i=>i.label.indexOf('头像')===0).run();assert.equal(h.writes.at(-1).op,'artist_resource');assert.equal(h.writes.at(-1).resource,'portrait');
});
test('sorted playlist drag submits native indices and duplicate occurrences stay independent',()=>{
 const h=harness(),c=h.c;let sent;c.ssSend=(op,args)=>sent={op,args};c.view='playlist';c.R={main:{x:0,y:0,w:600,h:300}};c.window.SetInterval=()=>1;c.utils.IsKeyPressed=k=>k===1;
 c.ssState={playlists:[{index:0,guid:'guid',writable:true,name:'List'}]};c.plman.ActivePlaylist=0;c.getPlOrder=()=>[2,0,1];const hs=[{Path:'same',SubSong:0},{Path:'same',SubSong:0},{Path:'z',SubSong:0}];hs.Count=3;c.getItems=()=>hs;
 c.HB_TR=[2,0,1].map((item,i)=>({pl:0,item,x0:0,x1:600,y0:i*50,y1:(i+1)*50}));c.HB_PL=[];c.HB_Q=[];
 c.ssSelectionDown(100,20);c.ssSelectionUp(100,20);c.ssSelectionDown(100,20);h.advance(170);c.ssSelectionMove(100,145);c.ssSelectionUp(100,145);
 assert.equal(sent.op,'track_reorder');assert.deepEqual(Array.from(sent.args.order),[0,1,2]);assert.deepEqual(Array.from(sent.args.expected),['same|0','same|0','z|0']);assert.equal(c.plSort,'manual');
});
test('multi-select context menu sends the full selected occurrence set to native Converter',()=>{
 const h=harness(),c=h.c;c.view='songs';c.R={main:{x:0,y:0,w:600,h:300}};c.utils.IsKeyPressed=k=>k===16;c.window.SetInterval=()=>1;c.ssState={playlists:[]};c.canEditPl=()=>false;c.isHiddenPl=()=>false;
 c.songsTracks=[0,1,2].map(i=>({h:{Path:'track'+i,SubSong:0}}));c.HB_TR=[0,1,2].map(i=>({songs:true,ti:i,x0:0,x1:600,y0:i*50,y1:(i+1)*50}));c.HB_PL=[];c.HB_Q=[];
 c.utils.IsKeyPressed=()=>false;c.ssToggleTrackSelection(c.HB_TR[0]);c.ssToggleTrackSelection(c.HB_TR[1]);c.ssToggleTrackSelection(c.HB_TR[2]);
 let request;c.ssOpenNativeMenu=(kind,args,x,y,extra)=>request={kind,args,extra};c.ssBatchTrackMenu(c.HB_TR[1],100,60);
 assert.equal(request.args.tracks.length,3);assert.ok(!request.extra.some(i=>i.label==='移动到歌单'));assert.ok(request.extra.find(i=>i.label==='添加到歌单').children[0].run);
});
test('Ctrl-clicking sidebar playlists queues the selected GUIDs in sidebar order without changing the active playlist',()=>{
 const h=harness(),c=h.c;h.load('data/playlist_edit.js');h.load('data/library.js');
 c.window.GetProperty=(k,d)=>d;
 const app=fs.readFileSync(path.join(root,'app.js'),'utf8');vm.runInContext(app.slice(0,app.lastIndexOf('\nlayout();')),c);
 const ignore=()=>false;
 Object.assign(c,{view:'playlist',vizMenuOpen:false,dupPrompt:null,rgPrompt:null,SS_ARTIST_HB:null,SS_QUEUE_SB:null,
  ssPointerDown:ignore,ssPointerUp:ignore,ssResizeBegin:ignore,ssResizeEnd:ignore,
  inRect:(x,y,r)=>x>=r.x0&&x<=r.x1&&y>=r.y0&&y<=r.y1,repaintNav(){},repaintAll(){}});
 c.utils.IsKeyPressed=key=>key===17;
 c.plman.ActivePlaylist=0;c.plman.GetPlaylistName=i=>'List '+i;c.plman.IsPlaylistLocked=()=>false;
 c.ssState={playlists:[{index:0,guid:'current'},{index:1,guid:'first'},{index:2,guid:'second'}]};
 c.HB_PL=[1,2].map((i)=>({i,x0:0,x1:150,y0:i*50,y1:(i+1)*50}));
 c.on_mouse_lbtn_down(60,125);c.on_mouse_lbtn_up(60,125);
 c.on_mouse_lbtn_down(60,75);c.on_mouse_lbtn_up(60,75);
 assert.equal(c.plman.ActivePlaylist,0);assert.equal(h.writes.length,0);
 assert.ok(c.on_mouse_rbtn_up(60,125));
 const command=c.ssPopup.levels[0].items[0];
 assert.equal(command.label,'将 2 张歌单排到待播队尾');
 let drawer;c.ssSetRightPane=(tab,open)=>drawer={tab,open};command.run();
 assert.equal(h.writes.at(-1).op,'queue_add_playlists');
 assert.deepEqual(Array.from(h.writes.at(-1).playlist_guids),['first','second']);
 assert.deepEqual(drawer,{tab:'queue',open:true});
});
test('a double click inserts and starts one song without creating a route playlist',()=>{
 const h=harness(),c=h.c;h.load('data/library.js');c.vizMenuOpen=false;c.window.GetProperty=(k,d)=>d;const app=fs.readFileSync(path.join(root,'app.js'),'utf8');vm.runInContext(app.slice(0,app.lastIndexOf('\nlayout();')),c);
 c.ssModal=false;c.dupPrompt=c.rgPrompt=null;c.HB_TR=[{songs:true,ti:0,x0:0,y0:0,x1:500,y1:60}];c.songsTracks=[{h:{Path:'song',SubSong:2}}];c.HB_Q=[];c.on_mouse_lbtn_dblclk(100,20);
 assert.equal(h.writes.at(-1).op,'queue_add');assert.equal(h.writes.at(-1).play,true);assert.deepEqual(Array.from(h.writes.at(-1).tracks),['song|2']);assert.equal(c.rightTab,'queue');
});
test('playback menu hides redundant native random modes and keeps four choices',()=>{
 const h=harness(),c=h.c;c.ssState={orders:[0,1,2,3,4,5,6].map(index=>({index,name:'order'+index}))};c.ssShowPlaybackModes(0,40);
 const rows=c.ssPopup.levels[0].items;
 assert.deepEqual(Array.from(rows.slice(0,4),i=>i.label),['智能随机','顺序播放','列表循环','单曲循环']);
 assert.ok(rows.slice(4).every(row=>!row.checked));
});
test('startup cover filter skips real artwork and groups missing tracks for one album lookup',()=>{
 const h=metadataHarness(),c=h.c;
 c.ssArtists.Artist={verified:true,portrait:'artist.jpg'};
 const tracks=['existing','a','b'].map(id=>({RawPath:'file://'+id,Path:id,SubSong:0,artist:'Artist',album:'Album'}));
 let row=0;c.utils.GetAlbumArtAsyncV2=()=>({then(fn){fn(row++===0?{image:{}}:{image:null});}});
 c.ssQueueMedia(h.list(tracks),false,false);
 for(let i=0;i<4;i++)c.ssCoverStep();
 const req=h.writes.at(-1);assert.equal(req.task,'covers');assert.equal(req.refresh_missing,true);
 assert.deepEqual(Array.from(req.rows,r=>r.path),['a','b']);assert.equal(row,3);
});
test('Chinese menu labels preserve native command identity and user-defined text',()=>{
 const h=harness(),c=h.c;c.utils.ReadTextFile=()=>fs.readFileSync(path.join(root,'locale/zh-CN.json'),'utf8');h.load('ui/localization.js');assert.equal(c.ssMenuLabel('&Convert...\tCtrl+X'),'转换…');assert.equal(c.ssMenuLabel('My preset'),'My preset');
 c.ssShowPopup([{label:'Convert',command:21}],0,40,'token',true);c.ssPopupChoose(c.ssPopup.levels[0].items[0]);assert.equal(h.writes.at(-1).command,21);assert.equal(h.writes.at(-1).token,'token');
});

test('favorite hover draws the cached heart on entering its hit box and restores it on exit',()=>{
  const h=harness(),c=h.c,painted=[];vm.runInContext(fs.readFileSync(path.join(root,'core/util.js'),'utf8'),c);
  c.R.main={x:0,y:0,w:500,h:100};c.HB_Q=[];
  c.HB_TR=[{x0:0,y0:0,x1:500,y1:60,favoriteAction:{x0:450,x1:478,y0:16,y1:44,active:true}}];
  c.ssDrawPersonalHeart=(...args)=>painted.push(args.slice(1));c.ssSceneImage={};
  const gr={DrawImage(){},FillPolygon(){}};c.mx=460;c.my=30;c.ssPaintRowHover(gr,false);
  assert.deepEqual(painted,[[450,16,28,true,true]]);
  c.mx=449;c.ssPaintRowHover(gr,true);assert.equal(painted.length,1);
});
test('playing number cell repaints alone and yields to hover or a suspended host',()=>{
 const h=harness(),c=h.c,damage=[],bars=[];
 const row={x0:0,x1:500,y0:20,y1:52,rowY:0,rowH:52};
 Object.assign(c,{view:'songs',ssSceneImage:{},NP:{},ssMeterPaused:false,ssMeterFocused:true,
   scrollTimer:0,drag:null,rgPrompt:null,dupPrompt:null,renameEdit:null,sgMenuOpen:false,plSortMenuOpen:false,
   mx:-1,my:-1,ssReducedMotion:false,ssMeterCell:{row,x:40,w:28,scale:1},ssSelectionDirty:false,
   dirtyAll:false,anyDirty:()=>false,ssMainRowIndex:()=>0});
 c.window.RepaintRect=(...args)=>damage.push(args);
 c.window.Repaint=()=>assert.fail('whole window repaint');
 c.ssInvalidateRowRasters=c.ssDropSceneImage=()=>assert.fail('cache invalidation');
 const g={FillSolidRect:(...args)=>bars.push(args),DrawImage(){}};
 c.ssDrawMeter(g);assert.equal(bars.length,3);assert.ok(bars.every(([x,y,w,h])=>y>=20&&y+h<=52));
 c.ssSyncMeterTimer();const timer=c.ssMeterTimer;c.ssSyncMeterTimer();assert.ok(timer);assert.equal(c.ssMeterTimer,timer);
 h.flush();assert.equal(damage.length,1);assert.deepEqual(damage[0],[40,20,28,32,false]);
 const scene=c.ssSceneImage;assert.ok(c.ssPaintMeterDamage(g));assert.equal(c.ssSceneImage,scene);
 for(const blocker of [()=>{c.UIWizard.WindowState=2;},()=>{c.window.IsVisible=false;}]){
   c.UIWizard={WindowState:0};c.window.IsVisible=true;c.ssSyncMeterTimer();blocker();h.flush();
   assert.equal(damage.length,1);assert.equal(c.ssMeterTimer,0);
 }
 c.window.IsVisible=true;c.UIWizard.WindowState=0;
 c.mx=100;c.my=35;bars.length=0;c.ssDrawMeter(g);assert.equal(bars.length,3); // clipped, no play button
 row.y0=row.rowY;bars.length=0;c.ssDrawMeter(g);assert.equal(bars.length,3);
 // A number-cell-only repaint would erase part of the row hover tint.
 c.ssSyncMeterTimer();assert.equal(c.ssMeterTimer,0,'suspend partial updates on hovered title');
 c.mx=44;bars.length=0;c.ssDrawMeter(g);assert.equal(bars.length,0);
 const icons=[];c.drawIcon=(_,icon)=>icons.push(icon);
 c.HB_TR=[{x0:0,x1:400,y0:0,y1:60,rowY:0,rowH:60,pgx0:8,pgx1:46,playOnHover:true,playVisible:false,
   more:{x0:300,x1:324,y0:18,y1:42},favoriteAction:{x0:350,x1:378,y0:16,y1:44,active:false}}];
 c.inRect=()=>false;c.HB_Q=[];c.R={main:{x:0,y:0,w:400,h:120}};c.ssDrawPersonalHeart=()=>icons.push('heart');
 c.ssPaintRowHover({FillSolidRect(){},FillPolygon(){}},false);
 assert.deepEqual(icons.sort(),['heart','more','play']);
 for(const [key,val] of Object.entries({ssMeterPaused:true,fsMode:true,ssPopup:{},scrollTimer:1,
    drag:'seek',ssMeterFileDrag:true,ssMeterFocused:false,ssMeterHidden:true,ssSelectOwner:{},ssMeterCell:null})){
   c.mx=-1;c.ssSyncMeterTimer();assert.ok(c.ssMeterTimer,key);const before=c[key];c[key]=val;c.ssSyncMeterTimer();assert.equal(c.ssMeterTimer,0,key);c[key]=before;
 }
});
test('a move between adjacent rows restores the previous hover band once',()=>{
 const h=harness(),c=h.c,blits=[];
 Object.assign(c,{R:{main:{x:0,y:0,w:400,h:120}},HB_Q:[],ssSceneImage:{},ssSelectionRects:()=>[],
   ssDrawSelection(){},HB_TR:[0,1].map(i=>({x0:0,y0:60*i,x1:400,y1:60*i+60})),mx:30,my:20});
 const gr={DrawImage:(_,x,y,w,h)=>blits.push([x,y,w,h]),FillPolygon(){}};
 c.ssPaintInteractions(gr);blits.length=0;c.my=80;c.ssPaintInteractions(gr);
 assert.deepEqual(blits,[[0,0,400,120]]);
 blits.length=0;c.my=20;c.ssPaintInteractions(gr,[{x:0,y:0,w:400,h:120}]);
 assert.deepEqual(blits,[],'the scroll composite just restored both rows');
});
test('an isolated meter frame never schedules an accessibility rebuild or redraws chrome',()=>{
 const h=harness(),c=h.c;const src=fs.readFileSync(path.join(root,'app.js'),'utf8');
 vm.runInContext(src.slice(0,src.lastIndexOf('\nlayout();')),c);
 c.dupPrompt=c.rgPrompt=null;c.sgMenuOpen=c.plSortMenuOpen=false;
 let scheduled=0;c.ssPaintMeterDamage=()=>true;c.ssSyncMeterTimer=()=>scheduled++;
 c.ssScheduleAccessibility=()=>assert.fail('decorative frame scheduled the accessibility tree');
 c.ssDrawResizers=()=>assert.fail('decorative frame redrew chrome');
 c.on_paint({});assert.equal(scheduled,1);
});
test('leaving fullscreen restores only a window maximized by the theme',()=>{
 const h=harness(),c=h.c;h.load('core/util.js');h.load('views/fullscreen.js');
 for(const initial of [0,1]){
  let state=initial,width=initial===1?2560:1536,height=initial===1?1440:960,x=initial===1?0:512,y=initial===1?0:240;
  Object.assign(c,{view:'songs',fsMode:false,fsView:'default',stopViz(){},applyCaption(){},
   UIWizard:{get WindowState(){return state;},get WindowWidth(){return width;},get WindowHeight(){return height;},
    get WindowX(){return x;},get WindowY(){return y;},ToggleMaximize(){state=1;width=2560;height=1440;x=y=0;},
    ExitMaximize(){state=0;},SetWindowSize(w,h){width=w;height=h;},SetWindowPosition(a,b){x=a;y=b;}}});
  const rect=[x,y,width,height];c.enterFullscreen();assert.equal(state,1);c.exitFullscreen();assert.equal(state,initial);assert.deepEqual([x,y,width,height],rect);
 }
});
console.log(passed+' interaction regression checks passed');
