const {test}=require('node:test'),assert=require('node:assert/strict'),vm=require('node:vm'),fs=require('node:fs'),path=require('node:path');
function scene(...files){
 const c={TF:{title:{EvalWithMetadb:()=>''},artist:{EvalWithMetadb:()=>''}},COL:{},ssInk:()=>0,blend:(a,b)=>a,window:{SetProperty(){},GetProperty:(k,d)=>d,ID:5},fb:{PlaybackTime:1},gdi:{Font:(Name,Size,Style)=>({Name,Size,Style})},UISCALE:1,
   W:1200,H:800,view:'settings',viewArtist:'',rightTab:'lyrics',fsMode:false,fsView:'lyrics',ssSettingsTab:'appearance',
   ssState:{pid:1,now_id:'file://A|1',lyrics_revision:2},NP:{RawPath:'file://A',Path:'A',SubSong:1},ssModal:false,
   ssPopup:null,ssResizing:null,ssOut:[],ssFlight:null,R:{queue:{x:800,y:20,w:380,h:640}},ssSend(){},repaintQueue(){},repaintAll(){}};
 vm.createContext(c);
 for(const f of files)vm.runInContext(fs.readFileSync(path.join(__dirname,'../theme/verdant',f+'.js'),'utf8'),c);
 return c;
}
test('per-track timing controls do not act on a different song',()=>{
 const c=scene('data/lyrics'),sent=[];let menu;
 c.ssState.lyrics_offset_ms=100;c.ssShowPopup=items=>menu=items;c.ssSend=(op,args)=>sent.push([op,args.offset_ms]);
 c.ssLyricPolicyMenu(2,4);
 const shift=menu.find(item=>item.children).children;
 shift[0].run();assert.deepEqual(sent,[['lyrics_offset',200]]);
 c.ssState.now_id='B';shift[1].run();menu[1].run();assert.equal(sent.length,1);
});
test('display compensation only runs during playback',()=>{
 const c=scene('data/lyrics');c.fb.IsPlaying=true;c.fb.IsPaused=false;
 assert.ok(c.ssLyricClock()>1.04&&c.ssLyricClock()<1.11);
 c.fb.IsPaused=true;assert.equal(c.ssLyricClock(),1);
});
test('retry a missing read once and retire its timeout without replaying actions',()=>{
 const c=scene('data/smartshuffle');let writes=[];
 c.utils={ReadUTF8:()=>'',WriteTextFile:(p,data)=>writes.push(JSON.parse(data))};
 c.ssSend('state');const req=c.ssFlight;req.sentAt-=3500;c.ssPoll();c.ssPoll();
 assert.equal(writes.length,2);assert.equal(writes[1].id,req.id);
 req.sentAt-=7000;c.ssPoll();assert.match(c.ssError,/组件尚未回应/);
 c.utils.ReadUTF8=()=>JSON.stringify({version:1,pid:1,request_id:req.id,response:{ok:true}});
 c.ssPoll();assert.equal(c.ssError,'');assert.equal(c.ssFlight,null);
 c.ssSend('next');c.ssFlight.sentAt-=4000;c.ssPoll();assert.equal(writes.length,3);
});
test('line mode ignores cached timing and hides experimental choices without losing offsets',()=>{
 const c=scene('data/lyrics');let menu;
 Object.assign(c.ssState,{desktop_lyrics:{experimental_lyrics:false,has_lyrics:true,online_lyrics:true,align_lyrics:true},
  lyrics_search:{state:'running'},lyrics_alignment:'aligned',lyrics_versions:[],lyrics_coverage:{total:2,timed:2,ai:1}});
 const line={text:'AB',words:[[0,1,0,1],[1,1,1,2]]};
 c.ssShowPopup=items=>menu=items;
 assert.equal(c.ssTimedPrefix(line,1),null);
 assert.equal(c.ssLyricStatus(c.ssState),'逐句歌词');
 c.ssLyricPolicyMenu(0,0);
 assert.ok(menu.some(a=>/本曲时间/.test(a.label)));
 assert.ok(!menu.some(a=>/逐字|AI|版本|重新搜索/.test(a.label)));
 c.ssState.desktop_lyrics.experimental_lyrics=true;
 assert.equal(c.ssTimedPrefix(line,1),1);
 c.ssLyricPolicyMenu(0,0);
 assert.ok(menu.some(a=>/歌词版本/.test(a.label)));
});
test('lyrics settings group advanced switches under one opt-in while supporting older components',()=>{
 const c=scene('views/settings');
 const cfg={online_lyrics:true,align_lyrics:true,karaoke_fill:true,experimental_lyrics:false};
 const rows=()=>Array.from(c.ssDesktopLyricsToggleRows(cfg),r=>r.id);
 assert.deepEqual(rows(),['enabled','auto-search','locked','experimental']);
 assert.equal(c.SS_DESKTOP_LYRICS_TOGGLE_FIELDS.experimental,'experimental_lyrics');
 cfg.experimental_lyrics=true;
 assert.deepEqual(rows().slice(-3),['online','align','karaoke']);
 delete cfg.experimental_lyrics;
 assert.ok(rows().includes('online')&&!rows().includes('experimental'));
});
test('version picker keeps the original and rejects a stale menu',()=>{
 const c=scene('data/lyrics'),sent=[];let menu;
 Object.assign(c.ssState,{lyrics_versions:[{source:'amll',id:'abc',quality:4,version:'77'}],lyrics_cached:true});
 c.ssShowPopup=items=>menu=items;c.ssSend=(op,args)=>sent.push([op,args.choice]);
 c.ssLyricPolicyMenu(2,4);
 const choices=menu.find(a=>/歌词版本/.test(a.label)).children;
 choices.find(x=>/AMLL/.test(x.label)).run();
 choices.find(x=>/本地/.test(x.label)).run();
 c.ssState.lyrics_revision++;
 choices.find(x=>/AMLL/.test(x.label)).run();
 assert.deepEqual(sent,[['lyrics_version','abc'],['lyrics_version','local']]);
});
test('word clock holds through rests, handles unicode and backwards seeks',()=>{
 const c=scene('data/lyrics'),line={text:'月🌙夜',words:[[0,1,1,1.5],[1,1,2,3],[2,1,3,4]]};
 assert.equal(c.ssTimedPrefix(line,1.8),1);
 assert.equal(c.ssTimedPrefix(line,2.5),2);
 assert.equal(c.ssTimedPrefix(line,4),4);
 assert.equal(c.ssTimedPrefix(line,0),0);
 assert.equal(c.ssTimedPrefix({text:'plain'},2),null);
});
test('settings indicator moves independently of page transitions',()=>{
 const c=scene('ui/motion'),a=c.ssSceneTransitionKey();c.ssSettingsTab='advanced';assert.equal(c.ssSceneTransitionKey(),a);
});
test('themed drawer and fullscreen never show a native panel',()=>{
 const c=scene('data/lyrics','views/preference'),shown=[];
 c.window.GetPanel=()=>({Show:v=>shown.push(v)});
 assert.equal(typeof c.ssNativeLyrics,'undefined');
 for(const fs of [false,true,false]){c.fsMode=fs;c.ssSyncLyricPanel();}
 assert.deepEqual(shown,[false]);
});
test('late lyrics, subsong isolation, and changed files use native revisions',()=>{
 const c=scene('data/lyrics'),requests=[];
 c.ssSend=(op,args,reply)=>requests.push({op,args,reply});
 c.loadLyrics();c.loadLyrics();assert.equal(requests.length,1);
 const deliver=(i,txt)=>requests[i].reply({ok:true,lyrics:{synced:true,lines:[{t:0,text:txt},{t:0,text:'译文'}]}});
 c.ssState.lyrics_revision++;c.loadLyrics();deliver(0,'stale');assert.ok(c.noLyrics());
 deliver(1,'first');assert.equal(c.lyrics.lines[0].text,'first');
 c.NP.SubSong=2;c.loadLyrics();assert.ok(c.noLyrics());
 c.ssState.now_id='file://A|2';c.ssState.lyrics_revision++;c.loadLyrics();deliver(2,'second');assert.equal(c.lyrics.lines[0].text,'second');
});
test('filled controls and dark secondary text retain contrast on raised surfaces',()=>{
 const c=scene('core/tokens');
 function l(v){return [.2126,.7152,.0722].reduce((s,k,i)=>{let u=((v>>(16-8*i))&255)/255;return s+k*(u<=.04045?u/12.92:((u+.055)/1.055)**2.4);},0)}
 for(const mode of ['dark','light']){
  const p=c.ssPalette(mode);
  for(const k of ['accentFill','accentFillHover','accentFillPress'])assert.ok((l(p.onAccentFill)+.05)/(l(p[k])+.05)>=5.5,k);
  if(mode==='dark'){
    for(const base of [p.elev,p.popupAlt,p.buttonHover]){
      assert.ok((l(p.text2)+.05)/(l(base)+.05)>=7);
      assert.ok((l(p.text3)+.05)/(l(base)+.05)>=5.5);
    }
    assert.ok((l(p.accentFill)+.05)/(l(p.base)+.05)>=3);
    assert.ok((p.modalScrim>>>24)<=100);}
 }
});
test('preference partial paint always restores backdrop outside panel',()=>{
 const c=scene('ui/motion');Object.assign(c,{ssReducedMotion:true,ssPreferenceImage:{},ssModalImage:{},ssModalImageW:c.W,ssModalImageH:c.H,ssPreferenceKey:'fallback',ssPreferencePartial:true,ssPreferenceFrameAt:Date.now(),ssGeometry:()=>({x:100,y:100,w:700,h:480})});
 let rect;c.ssPaintModal({DrawImage:(img,...args)=>rect=args.slice(0,4)},false);assert.deepEqual(rect,[0,0,c.W,c.H]);
});
test('appearance transitions use a fixed, opaque destination and no vertical movement',()=>{
 const c=scene('ui/motion','ui/appearance'),old={Width:1200,Height:800,Dispose(){this.dead=true;}};
 Object.assign(c,{ssSceneImage:old,ssSceneW:c.W,ssSceneH:c.H,ssStarted:false,SS_APPEARANCE:'light',ssPalette:()=>({}),ssSyncLyricPanel(){},ssGridImage:null,ssAnimEnabled:()=>true,ssInk:()=>0});
 c.ssApplyAppearance('dark');assert.ok(!old.dead);
 const g={SetSmoothingMode(){},SetInterpolationMode(){}};
 c.gdi.CreateImage=()=>({GetGraphics:()=>g,ReleaseGraphics(){}});
 const calls=[],gr={DrawImage(...args){calls.push(args);}};
 c.ssCaptureTransition();c.ssEndScene(gr,c.ssBeginScene());
 c.ssPaintTransitionLayers(gr,.5,0,0);
 assert.equal(calls[0][0],c.ssSceneImage);assert.equal(calls.at(-1)[0],old);
 assert.equal(calls.at(-1)[2],0);assert.equal(calls.at(-1).at(-1),128);
 c.ssDropTransition();assert.equal(old.dead,true);
});
test('compact preference has a usable grid and leaves axes clear of controls',()=>{
 const c=scene('views/preference');c.ssState.preview={tracks:[{}]};c.ssDragging=false;
 const m=c.ssGeometry(820,420);assert.ok(m.grid.size>=140);assert.ok(m.grid.y+m.grid.size+28<=m.presetY);
});
test('mode switch animates one cover between album and lyric positions',()=>{
 const c=scene('views/fullscreen');
 Object.assign(c,{fsMode:true,fsView:'default',ssAnimEnabled:()=>true,ssAnimSpring(){},ssFsWakeControls(){},loadLyrics(){},applyKeyMode(){},stopViz(){}});
 const old=c.ssFsDefaultGeometry(c.W,c.ssFsStageBottom(c.W,c.H),c.ssFsScale(c.W,c.H),c.ssFsCoverScale(c.W,c.H));
 c.setFsView('lyrics');assert.equal(c.ssFsTransFrom?.x,old.x);assert.equal(c.ssFsTransFrom?.size,old.size);
});
function motionScene(w,h){
 const c=scene('views/fullscreen'),content=[],covers=[];
 Object.assign(c,{W:w,H:h,fsMode:true,fsView:'default',ssAnimEnabled:()=>true,ssAnimSpring(){},ssFsWakeControls(){},
  loadLyrics(){},applyKeyMode(){},stopViz(){},ssFsUseBlurBg:()=>false,ssPaintFsBg(){},ssFsControlsHidden:()=>true,
  ssFsFont(){},FONT:{},ssAlpha:(col,a)=>a,ssRad:()=>12,npTitleStr:'Title',npArtistStr:'Artist',npPlaylistSrc:()=>'Source',
  HB_FS:[],ssMeasureText:()=>70,ssFsIcon:()=>true,drawRounded(g,x,y,size){covers.push({x,y,size})},
  drawFsLyricsStage(g,r,opacity){content.push({...r,label:'Lyrics',opacity})},
  tL(g,label,f,col,x,y,w,h){content.push({x,y,w,h,label,col})}});
 c.tCE=c.tL;
 return {c,content,covers};
}
test('the moving cover never obscures stage text and reverses in place',()=>{
 for(const [w,h] of [[2560,1440],[1265,720],[920,560]]){
  const {c,content,covers}=motionScene(w,h);
  for(const target of ['lyrics','default']){
   c.setFsView(target);
   for(const t of [0,.1,.38,.55,.7,.8,.9,.97,1]){
    c.ssFsTransT=t;content.length=covers.length=0;c.drawFullscreen({});
    assert.equal(covers.length,1,'one cover at every frame');
    const r=covers[0];
    for(const box of content)assert.ok(box.x>=r.x+r.size||box.x+box.w<=r.x||box.y>=r.y+r.size||box.y+box.h<=r.y,
     w+' '+target+' '+t+' '+box.label+' intersects cover');
    if(t===1)assert.ok(content.some(b=>b.label==='Title'));
   }
   c.ssStopFsTransition();
  }
  c.setFsView('lyrics');c.ssFsTransT=.47;c.drawFullscreen({});
  const at=covers.at(-1);c.setFsView('default');c.drawFullscreen({});assert.deepEqual(covers.at(-1),at);
  c.ssAnimEnabled=()=>false;c.setFsView('lyrics');assert.equal(c.ssFsTransFrom,null);
 }
});
test('cover transitions fade in only the free text rectangles, leaving the background intact',()=>{
 for(const dest of ['default','lyrics']){
  const {c,content}=motionScene(2560,1440),fades=[];
  c.fsView=dest==='lyrics'?'default':'lyrics';
  c.ssPaintFsBg=(gr,x,y,w,h,a)=>{if(a!==undefined)fades.push({x,y,w,h,a});};
  c.setFsView(dest);c.ssFsTransT=.87;c.drawFullscreen({});
  const box=c.ssFsCoverFrame(c.ssFsStageBottom(c.W,c.H));
  assert.ok(box.reveal>0&&box.reveal<(dest==='default'?.5:.85),'first clear pixels fade in gently');
  assert.equal(fades.length,0,'no second blur blit');
  assert.equal(content.find(b=>b.label==='Title').col,Math.round(255*box.reveal));
  if(dest==='lyrics')assert.equal(content.find(b=>b.label==='Lyrics').opacity,box.reveal);
 }
});
test('word reveal fades both halves and keeps cached glyphs at full opacity on the next paint',()=>{
 const c=scene('data/lyrics'),draws=[],raster=[];
 Object.assign(c,{tL(g,part,font,color){raster.push(color);},ssMeasureText:(g,s)=>s.length*12});
 c.gdi.CreateImage=()=>({GetGraphics(){return {};},ReleaseGraphics(){}});
 const layout={},font={},gr={DrawImage(...a){draws.push(a);}};
 for(const opacity of [.4,1])c.ssDrawTimedPart(gr,layout,{},'AB',0,1,font,123,456,5,7,56,24,'l',opacity);
 assert.deepEqual(raster,[123,456]);
 assert.deepEqual(draws.map(a=>a.at(-1)),[102,102,255,255]);
 assert.equal(draws[0][0],draws[2][0]);
 assert.equal(draws[0][1]+draws[0][3],draws[1][1]);
});
test('compact return hint stays above the playlist on viz and lyrics',()=>{
 for(const mode of ['viz','lyrics']){
  const {c,content}=motionScene(720,540);c.fsView=mode;
  c.fsMiniNP({});c.drawFsModeSwitcher({});
  const exit=content.find(b=>b.label==='退出全屏');
  assert.ok(exit.y+exit.h<=content.find(b=>b.label==='Source').y);
 }
});
test('selected period drives analytics, including silent dates, even after re-normalization',()=>{
 const c=scene('data/stats');
 const data={seconds:70,total_seconds:165,daily:{'2026-06-15':70},active_days:2,hourly_24:[95],
  period:{from:'2026-06-09',to:'2026-06-15',hourly_24:[70],hourly_24_tracks:[2],daily_tracks:{'2026-06-15':2},
   top_artists:[{artist:'Today',seconds:70}]}};
 const o=c.ssStatsNormalizeOverview(c.ssStatsNormalizeOverview(data));
 assert.equal(o.total_seconds,70);assert.equal(o.daily_avg_seconds,10);assert.equal(o.active_days,1);
 assert.equal(o.hourly_24[0],70);assert.equal(o.hourly_24_tracks[0],2);assert.equal(o.top_artists[0].share,1);
 assert.equal(o.heatmap_90d.length,7);assert.equal(o.heatmap_90d[0].date,data.period.from);assert.equal(o.heatmap_90d.at(-1).tracks,2);
 data.period.from='2026-01-01';const longer=c.ssStatsNormalizeOverview(data);
 assert.equal(longer.heatmap_90d.length,90);assert.equal(longer.periodDays,166);
 assert.equal(longer.heatmap_90d.at(-1).date,data.period.to);
});
test('lyrics advance on the 50 ms theme clock and handle equal timestamps',()=>{
 const c=scene('data/lyrics');c.lyrics={synced:true,lines:[{t:1.2},{t:1.2},{t:2.4}]};
 c.lyCur=-1;let paints=0;c.repaintQueue=()=>paints++;
 assert.equal(c.currentLyricLine(),-1);
 c.fb.PlaybackTime=1.21;c.ssTickLyricLine();assert.equal(paints,1);assert.equal(c.currentLyricLine(),1);
 c.lyCur=1;c.ssTickLyricLine();assert.equal(paints,1);
});
test('action labels have a dedicated semibold face and keep full-size contrast',()=>{
 const c=scene('core/tokens');assert.ok(c.FONT.action.Size>=c.FONT.pl.Size);
 assert.ok(c.FONT.action.Style===1||c.FONT.action.Name.includes('Semibold'));
});
test('multiple settings repaints cover the cleared pixels between widgets',()=>{
 const c=scene('views/settings'),calls=[];
 c.ssSceneImage={GetGraphics:()=>({SetSmoothingMode(){},SetInterpolationMode(){},FillSolidRect(){}}),ReleaseGraphics(){}};
 c.ssSettingsDamage=[{bounds:{x:10,y:20,w:40,h:20}},{bounds:{x:10,y:120,w:40,h:20}}];
 c.ssPaintSettingsDamage({DrawImage:(img,x,y,w,h)=>calls.push({x,y,w,h})});
 assert.ok(calls.some(b=>b.y<=20&&b.y+b.h>=140));
});
test('fullscreen preference drag reuses a single complete lyrics backdrop',()=>{
 const c=scene('data/lyrics','ui/motion');
 let renders=0;const g={DrawImage(){},FillSolidRect(){},SetSmoothingMode(){},SetInterpolationMode(){}};
 c.gdi.CreateImage=(Width,Height)=>({Width,Height,Dispose(){},GetGraphics:()=>g,ReleaseGraphics(){}});
 Object.assign(c,{fsMode:true,ssModal:true,ssReducedMotion:true,ssLyricVisible:false,drawFullscreen(){renders++;},drawPreference(){}});
 for(let i=0;i<20;i++)c.ssPaintModal(g,false);
 assert.equal(renders,1);
});
test('legacy host with visible child is hidden exactly once',()=>{
 const c=scene('views/preference'),sent=[];
 c.ssSend=(op,args)=>sent.push([op,args.visible]);c.ssState={lyrics_panel:{ready:true,visible:true}};
 c.ssSyncLyricPanel();c.ssSyncLyricPanel();assert.deepEqual(sent,[['lyrics_panel',false]]);
});
test('holding a drag never submits preview, release submits final position once',()=>{
 const c=scene('data/smartshuffle','views/preference');const queue=new Map(),sent=[];
 Object.assign(c,{ssModal:true,SS_GRID:{x:0,y:0,size:100},ssSend:(op,p)=>sent.push([op,p.x]),ssRepaintPreference(){}});
 c.window.SetTimeout=f=>{queue.set(1,f);return 1};c.window.ClearTimeout=id=>queue.delete(id);
 c.ssSetDraft(.1,0);c.ssPointerDown(10,10);c.ssPointerMove(30,30);
 assert.equal(queue.size,0);c.ssCommitDraft();assert.equal(sent.length,0);
 c.ssPointerUp(80,70);assert.equal(sent.length,1);assert.equal(sent[0][0],'preview');assert.ok(Math.abs(sent[0][1]-.6)<.001);
});
test('overflow cannot replace card color with pane color',()=>{
 const c=scene('core/tokens'),fills=[];
 const g={CalcTextWidth:()=>240,DrawString(){},SetTextRenderingHint(){},DrawImage(){},FillGradRect(){},FillSolidRect(...a){fills.push(a)}};
 c.gdi.CreateImage=()=>({GetGraphics:()=>g,ReleaseGraphics(){}});
 c.ssDrawPaneLabels(g,()=>c.tL(g,'long label',c.FONT.pl,0xffffffff,0,0,40,30),0xffffffff);
 assert.equal(fills.length,0);
});
test('preview column collapses before it squeezes the pad',()=>{
 const c=scene('views/preference');c.ssDragging=false;c.ssState.preview={tracks:[{}]};
 const m=c.ssGeometry(510,560);assert.ok(m.grid.size>=200);assert.equal(m.withPreview,false);
 assert.equal(c.ssGeometry(1200,800).withPreview,true);
});

test('secondary menus and dialogs own paint before any partial damage',()=>{
 const c=scene(),src=fs.readFileSync(path.join(__dirname,'../theme/verdant/app.js'),'utf8');
 vm.runInContext(src.slice(src.indexOf('function ssPaintFrame('),src.indexOf('\n}',src.indexOf('function ssPaintFrame('))+2),c);
 Object.assign(c,{ssDragging:false,sgMenuOpen:false,plSortMenuOpen:false,confirmDel:false,renameEdit:false,dupPrompt:false,rgPrompt:false,dirtyAll:false,dirtyBar:true,
 dirtyQueue:false,dirtySearch:false,dirtyMain:false,dirtyNav:false,dirtyTitle:false,dirtyPanes:false,ssPopupRestore:false,
 ssSelectionDirty:false,ssHoverDirty:false,ssTransDirty:false,ssSyncLyricPanel(){},anyDirty:()=>true,dirtySince:Date.now(),DIRTY_STALE_MS:500,
 clearDirty(){},ssPaintSettingsDamage(){assert.fail('partial paint stole overlay')},ssBeginScene:()=>({}),ssDrawBase(){},ssEndScene(){},
 ssPaintInteractions(){},drawOverlays(){},ssDrawTransitions(){},ssDrawPopup(){},ssPaintPopup(){},ssPaintModal(){}});
 for(const kind of ['sgMenuOpen','plSortMenuOpen','confirmDel','ssPopup','ssModal']){
  c[kind]=true;c.ssPaintFrame({SetSmoothingMode(){},SetInterpolationMode(){}});c[kind]=false;
 }
});

test('button ink uses final pixels and fits the actual text box',()=>{
 const c=scene('core/tokens'),draws=[];
 const g={CalcTextHeight:(s,f)=>f.Size+3,CalcTextWidth:(s,f)=>s.length*f.Size,DrawString(...a){draws.push(a)},SetTextRenderingHint(){},DrawImage(){assert.fail('no bitmap resampling')}};
 c.gdi.CreateImage=()=>{throw Error('no bitmap')};
 for(const mode of ['light','dark']){
   c.COL=c.ssPalette(mode);c.SS_APPEARANCE=mode;
   c.tC(g,'顺序播放',c.FONT.action,c.COL.onAccentFill,10,20,52,30);
   const [s,f,,x,y,w,h]=draws.at(-1);
   assert.ok(g.CalcTextWidth(s,f)+4<=w);assert.deepEqual([x,y,w,h],[10,20,52,30]);
 }
});
test('fullscreen transport and overlays inherit dark stage ink without changing library',()=>{
 const c=scene('core/tokens','views/fullscreen'),old=c.COL,seen=[];
 Object.assign(c,{fsMode:true,ssEnsureFsBlur(){},ssPaintFsBg(){},drawFsLyrics(){},ssFsControlsHidden:()=>false,
 drawFsModeSwitcher(){seen.push(c.COL.text)},drawFsBar(){seen.push(c.COL.text)}});
 c.drawFullscreen({});assert.deepEqual(seen,[c.ssPalette('dark').text,c.ssPalette('dark').text]);assert.equal(c.COL,old);
});
test('resizing a manually opened compact drawer preserves the requested layout',()=>{
 const c=scene('core/tokens','ui/layout');c.W=950;c.H=650;c.ssRightOpen=c.ssRightForced=true;
 const src=fs.readFileSync(path.join(__dirname,'../theme/verdant/app.js'),'utf8');
 vm.runInContext(src.slice(src.indexOf('function on_size('),src.indexOf('\n}',src.indexOf('function on_size('))+2),c);
 Object.assign(c,{ssMiniWasActive:false,ssMiniWaiting:false,ssClampWindowSize(){},ssHideLyrics(){},ssDropModalImage(){},ssDropSceneImage(){},layout(){},ssReportLayout(){},ssAbortResize(){}});c.window.Repaint=()=>{};
 const before=c.ssLayoutWidths(950);c.on_size(1600,900);c.on_size(950,650);assert.deepEqual(c.ssLayoutWidths(950),before);
});
test('animated cover uses one mask for all intermediate sizes',()=>{
 const c=scene('views/fullscreen'),calls=[];
 Object.assign(c,{fsMode:true,ssFsTransFrom:{x:40,y:40,size:80},ssFsUseBlurBg:()=>false,ssPaintFsBg(){},drawFsLyrics(){},
 ssFsControlsHidden:()=>true,drawRounded(...args){calls.push(args)},ssRad:(k,s)=>Math.round(12*(s||1))});
 for(const t of [.2,.5,.8]){c.ssFsTransT=t;c.drawFullscreen({FillSolidRect(){}});}
 assert.equal(calls.length,3);assert.ok(calls[0][7]>0);
 assert.equal(new Set(calls.map(a=>a[4]+'|'+a[7])).size,1);
 assert.equal(new Set(calls.map(a=>a[3])).size,3);
});
test('coalesced cross-pane hover restores the gap before overlay painting',()=>{
 const c=scene('ui/hover'),calls=[];
 Object.assign(c,{ssSceneImage:{},ssHoverRow:()=>null,ssPaintRowHover(){},ssInteractionDamage:[{x:3,y:4,w:20,h:16},{x:240,y:36,w:80,h:15}]});
 c.ssPaintInteractions({DrawImage:(im,x,y,w,h)=>calls.push({x,y,w,h})});
 assert.ok(calls.some(a=>a.x<=3&&a.x+a.w>=320&&a.y<=4&&a.y+a.h>=51));
});

test('playing fullscreen menus follow the stage and restore the desktop palette on errors',()=>{
 const c=scene('core/tokens','ui/menus'),old=c.COL=c.ssPalette('light');c.SS_APPEARANCE='light';
 c.fsMode=true;c.ssFsUseBlurBg=()=>true;c.ssPopup={levels:[{items:[]}]};c.TBH=40;
 let tint; c.ssPopupMenuWidth=()=>{tint=c.COL.popup;throw Error('paint interrupted')};
 assert.throws(()=>c.ssDrawPopup({}),/paint interrupted/);
 assert.equal(c.COL,old);assert.equal(tint,c.ssPalette('dark').popup);
});

test('small CJK action labels retain counter space at the measured size on blue',()=>{
 const c=scene('core/tokens'),calls=[];
 const gr={DrawString(...args){calls.push(args)},CalcTextWidth:(t,f)=>t.length*f.Size,CalcTextHeight:(t,f)=>f.Size+3,SetTextRenderingHint(){}};
 for(const mode of ['light','dark']){
  c.COL=c.ssPalette(mode);c.SS_APPEARANCE=mode;
  c.tC(gr,'清透蓝',c.FONT.action,c.COL.onAccentFill,3,0,218,32);
  const [,face,,x,y,w,h]=calls.at(-1);
  assert.equal(face.Name,'Microsoft YaHei UI');assert.equal(face.Style,0);assert.equal(face.Size,c.FONT.action.Size);
  assert.deepEqual([x,y,w,h],[3,0,218,32]);
  assert.equal(c.ssMeasuredRuns(gr,'清透蓝',c.FONT.action,32)[0].font,face);
 }
});
test('dark metadata uses medium Latin strokes without emboldening Chinese or growing labels',()=>{
 const c=scene('core/tokens');c.utils={CheckFont:n=>n==='Segoe UI Semibold'};
 const plain=c.FONT.plSub;
 c.SS_APPEARANCE='dark';
 for(const font of [plain,c.FONT.npArtist]){
   const runs=c.ssTextRuns('用 ESLyric 自动补词',font);
   assert.ok(runs.some(r=>r.font.Name==='Segoe UI Semibold'));
   assert.ok(runs.every(r=>r.font.Size===font.Size&&r.font.Style===0));
   assert.equal(c.ssTextRuns('Ave Mujica',font)[0].font.Name,'Segoe UI Semibold');
 }
 c.SS_APPEARANCE='light';assert.equal(c.ssTextRuns('Ave Mujica',plain)[0].font,plain);
});

test('sample 6: use a three-times grayscale raster with bounded cached coverage',()=>{
 const c=scene('core/tokens'),draws=[],fonts=[],sizes=[],calls=[];c.SS_APPEARANCE='dark';c.COL=c.ssPalette('dark');
 const gr={DrawImage(...a){draws.push(a)},DrawString(){assert.fail('fell back to unfiltered ink')},
  CalcTextWidth:(s,f)=>s.length*f.Size,CalcTextHeight:(s,f)=>f.Size+3,SetTextRenderingHint(){}};
 c.gdi.CreateImage=(w,h)=>{sizes.push([w,h]);return {GetGraphics:()=>({...gr,SetTextRenderingHint:n=>calls.push(n),DrawString:(s,f)=>fonts.push(f)}),
 ReleaseGraphics(){},Resize:(Width,Height,mode)=>({Width,Height,mode})}};
 for(const x of [3,11])c.tC(gr,'清透蓝',c.FONT.action,c.COL.onAccentFill,x,0,218,32);
 assert.equal(sizes.length,1);assert.equal(fonts[0].Size,c.FONT.action.Size*3);
 assert.equal(fonts[0].Style,0);assert.deepEqual(calls,[4]);assert.equal(draws.length,4);
 assert.equal(draws[0][0],draws[2][0]);assert.equal(draws[0][0].mode,7);assert.equal(draws[1].at(-1),150);
 assert.equal(draws[0][3],draws[0][7]);assert.equal(draws[0][4],draws[0][8]);assert.equal(draws[2][1]-draws[0][1],8);
 c.ssClearPaneLabelCaches();assert.equal(c.ssInkTiles.size,0);
});

test('stats reopens fresh results, refreshes expired results without blinking and rejects another revision',()=>{
 const c=scene('data/stats'),sent=[];
 c.window.SetInterval=()=>1;c.window.ClearInterval=()=>{};c.ssSend=()=>String(sent.push(1));c.repaintMain=()=>{};
 const st={pid:1,personal:{revision:7,history_enabled:true},response:{stats:{total:5}}};c.ssState=st;
 c.ssStatsOpen();c.ssAcceptStats({id:'1'},st);c.view='home';c.ssStatsStop();c.ssStatsOpen();
 assert.equal(sent.length,1);assert.equal(c.ssStats.data.total,5);
 c.ssStats.next=0;c.ssStatsOpen();assert.equal(sent.length,2);assert.equal(c.ssStats.data.total,5);
 c.ssAcceptStats({id:'2'},st);c.view='home';c.ssState={pid:1,personal:{revision:8,history_enabled:true}};c.ssStatsOpen();
 assert.equal(sent.length,3);assert.equal(c.ssStats.data,null);
});
test('desktop switch shows latest pending intent, reverses immediately and falls back on failure',()=>{
 const c=scene('data/smartshuffle','views/settings'),anim=[];
 Object.assign(c,{view:'settings',ssSettingsTab:'desktop_lyrics',ssState:{desktop_lyrics:{enabled:false}},hit:()=>({act:'toggle-dly-enabled'}),
  ssSettingsQueueWidgets:()=>true,ssSettingsAnimStart:(key,a,b)=>anim.push([key,a,b]),ssSettingsAnimVal:(k,v)=>v,ssSend:(op,obj)=>c.ssOut.push({op,...obj})});
 c.ssSettingsClick(1,1);assert.equal(c.ssSettingsLiveToggleVal('sw-dly-enabled'),true);assert.deepEqual(anim[0],['sw-dly-enabled',0,1]);
 c.ssSettingsClick(1,1);assert.equal(c.ssSettingsLiveToggleVal('sw-dly-enabled'),false);
 c.ssOut=[];assert.equal(c.ssSettingsLiveToggleVal('sw-dly-enabled'),false);
});
test('a desktop switch acknowledgement invalidates only the changed switch unless layout changed',()=>{
 const c=scene('data/smartshuffle','views/settings'),calls=[];
 Object.assign(c,{view:'settings',ssSettingsTab:'desktop_lyrics',ssState:{desktop_lyrics:{enabled:true}},
  ssSettingsQueueWidgets:keys=>{calls.push(keys.join());return true;},ssSettingsAnimStart:()=>{}});
 assert.equal(c.ssSettingsAnimateDesktopLyrics({enabled:false},{enabled:true},{op:'desktop_lyrics',enabled:true}),true);
 assert.deepEqual(calls,['sw-dly-enabled']);
 assert.ok(!c.ssSettingsAnimateDesktopLyrics({font_size:20},{font_size:22}));
});
test('stats worker owns history and uses a deferred reply without accessing the player SDK',()=>{
 const src=fs.readFileSync(path.join(__dirname,'../src/native.cpp'),'utf8');
 const worker=src.slice(src.indexOf('struct StatsSnapshot {'),src.indexOf('void start_stats('));
 assert.ok(worker.includes('ss::listening_stats('));assert.doesNotMatch(worker,/personal\.|metadb_handle|playlist_manager/);
 assert.ok(src.includes('finish_deferred(statsRequest'));assert.ok(src.includes('statsRequest==target'));
});

test('show search progress, candidates and source failures separately',()=>{
 const c=scene('data/lyrics');
 const s={desktop_lyrics:{online_lyrics:true},lyrics_search:{state:'running'}};
 const busy=c.ssLyricStatus(s);
 s.lyrics_search={state:'done',lrclib:'error',amll:'word'};
 s.lyrics_versions=[{quality:4},{quality:2}];
 assert.notEqual(c.ssLyricStatus(s),busy);
 assert.match(c.ssLyricStatus(s),/1/);
 assert.match(c.ssLyricReport(s),/LRCLIB.*AMLL/);
});

test('AI coverage and active timing are distinct',()=>{
 const c=scene('data/lyrics');
 const s={lyrics_alignment:'partial',lyrics_coverage:{ai:2,total:12,timed:3},desktop_lyrics:{source:'local_ai'}};
 assert.match(c.ssLyricStatus(s),/2\/12/);
 s.lyrics_alignment='aligned';s.lyrics_coverage.ai=12;
 assert.match(c.ssLyricStatus(s),/12\/12/);
});

test('a searched version remains identifiable when AI supplies missing timing',()=>{
 const c=scene('data/lyrics');
 c.ssState={lyrics_selected:'v1',lyrics_versions:[{id:'v1',source:'netease',quality:3,version:'123'}],
    lyrics_alignment:'partial',lyrics_coverage:{ai:4,total:12,timed:9},
    desktop_lyrics:{source:'local_ai',has_lyrics:true},lyrics_search:{state:'cache'}};
 const menu=[];
 c.ssAppendWordLyricMenu(menu);c.ssAppendLyricVersions(menu,'track');
 const rows=menu.find(x=>x.label==='逐字覆盖与来源').children.map(x=>x.label);
 assert.ok(rows.some(label=>/网易云音乐.*5 行/.test(label)),JSON.stringify(rows));
 assert.ok(rows.some(label=>/AI 补齐 4 行/.test(label)));
 assert.match(menu.find(x=>x.label&&x.label.indexOf('歌词版本')===0).label,/网易云音乐/);
 assert.match(c.ssLyricStatus(c.ssState),/9\/12/);
 c.ssState.lyrics_selected='';
 assert.match(c.ssLyricStatus(c.ssState),/4\/12/);
});

test('direct platform results distinguish errors, recordings and cache',()=>{
 const c=scene('data/lyrics');
 let s={lyrics_search:{qq:'service_2001',netease:'mismatch'},desktop_lyrics:{online_lyrics:true}};
 assert.match(c.ssPlatformResult(s,'qq'),/2001/);
 assert.match(c.ssPlatformResult(s,'netease'),/版本/);
 s.lyrics_search.netease='line';
 assert.match(c.ssPlatformResult(s,'netease'),/逐句/);
 s.lyrics_search={state:'cache'};s.lyrics_versions=[{source:'qq',quality:3},{source:'netease',quality:2}];
 assert.match(c.ssPlatformResult(s,'netease'),/缓存.*逐句/);
 assert.match(c.ssPlatformResult(s,'qq'),/缓存/);
 assert.doesNotMatch(c.ssPlatformResult(s,'netease'),/失败/);
});

test('playlist scrolling updates the hover key even when the mouse is stationary',()=>{
 const c=scene('ui/hover');
 c.R.main={x:0,y:0,w:500,h:300};
 Object.assign(c,{view:'playlist',mx:180,my:120,HB_Q:[],ssSceneImage:null,hoverKey:'r0',
   HB_TR:[{x0:0,x1:500,y0:100,y1:150}],ssFillContinuousRect(){},
   hoverSig:(x,y)=>{const i=c.HB_TR.findIndex(r=>y>=r.y0&&y<r.y1);return i<0?'':'r'+i;}});
 c.ssPaintInteractions({},true);
 c.HB_TR=[{x0:0,x1:500,y0:50,y1:100},{x0:0,x1:500,y0:100,y1:150}];
 c.ssPaintInteractions({},[c.R.main]);
 assert.equal(c.hoverKey,'r1','moving back to r0 must trigger a repaint');
 c.HB_TR=[];
 c.ssPaintInteractions({},[c.R.main]);
 assert.equal(c.hoverKey,'','folding header moved the hovered row away');
});
test('a clipped playing row keeps its meter until the play button can replace it',()=>{
 const c=scene('ui/hover'),bars=[];
 const row={x0:0,x1:500,y0:105,y1:150,rowY:100,rowH:50,pgx0:10,pgx1:40,playOnHover:true};
 Object.assign(c,{view:'playlist',mx:180,my:120,ssMeterCell:{row,x:10,w:30,scale:1}});
 const gr={FillSolidRect:(x,y,w,h)=>bars.push([y,y+h])};
 c.ssDrawMeter(gr);
 assert.equal(bars.length,3);
 assert.ok(bars.every(([a,b])=>a>=105&&b<=150));
 c.fb.IsPaused=true;bars.length=0;c.ssDrawMeter(gr);
 assert.equal(bars.length,2);assert.deepEqual(bars[0],bars[1]);
 row.y0=100;bars.length=0;c.ssDrawMeter(gr);assert.equal(bars.length,2,'title hover preserves pause');
 c.mx=16;bars.length=0;c.ssDrawMeter(gr);assert.equal(bars.length,0);
});

test('lyrics reserve stable wrapped lines but tighten translation groups and reflow after a spacing change',()=>{
 const c=scene('data/lyrics'),font={},small={},gr={CalcTextHeight:(_,f)=>f===small?15:26,EstimateLineWrap:t=>t.length>5?[t.slice(0,5),5,t.slice(5),2]:[t,t.length]};
 c.lyrics={synced:true,lines:[{t:1,text:'longest'},{t:1,text:'翻译'},{t:2,text:'next'}]};
 const a=c.lyLayout(gr,260,font,small);
 assert.equal(a.top[1],a.blockH[0]);assert.ok(a.top[2]-a.top[1]-a.blockH[1]<=10);
 c.ssLyricGap=40;const b=c.lyLayout(gr,260,font,small);assert.notEqual(a,b);assert.deepEqual(a.subs,b.subs);
 assert.equal(b.top[2]-b.top[1]-b.blockH[1],12);
});
test('automatic row heights respond to logical height and preserve measured text bounds',()=>{
 const c=scene('core/tokens');c.ssTrackTextMetrics=()=>({height:46});
 for(const [h,target] of [[720,54],[1080,58],[1440,62],[2160,66]]){
  c.H=h;c.UISCALE=1;assert.equal(c.ssListRowHeight(1.25),target);
 }
 c.H=1440;c.UISCALE=1.25;assert.equal(c.ssListRowHeight(1.25),73);
 c.H=2160;c.UISCALE=2;assert.equal(c.ssListRowHeight(1.25),116);
 c.UISCALE=1;c.ssRowDensity='compact';assert.ok(c.ssListRowHeight(1)<66);
 c.ssTrackTextMetrics=()=>({height:91});assert.ok(c.ssListRowHeight(1.25)>=91);
});
test('wide desktop tools label the panels and separate preference from changing modes',()=>{
 const c=scene('views/bar');c.W=2560;c.FONT={plSub:{}};c.R.barToolsW=600;c.ssDesktopLyricsConfig=()=>({enabled:false});
 const t=c.ssFooterToolLayout(1.5,false);assert.ok(t.preference<t.output&&t.preference>t.modeLeft+t.modeWidth);
 assert.ok(t.panelLabelFont);assert.ok(t.lyrics-t.desktopLyrics>=80*1.5);
});

test('wide list actions name the target without stealing space in compact mode',()=>{
 const c=scene('views/cards');
 Object.assign(c,{FONT:{},hv:()=>false,ssFillContinuousRect(){},drawIcon(){},tC(){}});
 const draw=(w,pl)=>c.ssDrawListActions({CalcTextWidth:l=>16*l.length},0,0,36,w,pl,1);
 assert.equal(draw(900,1).label,'按顺序播放本歌单');
 assert.equal(draw(900,-1).label,'按顺序播放全部');
 assert.equal(draw(900,-1).shuffle.label,'智能随机播放');
 assert.equal(draw(900,1).queue.label,'加入待播队尾');
 for(const width of [100,154,214,300,360,480,900]){
   const a=draw(width,1);
   assert.ok(!a.shuffle&&a.options&&a.queue);
   assert.ok(a.x1<=a.options.x0&&a.options.x1<a.queue.x0&&a.queue.x1<=width);
   for(const b of [a,a.options,a.queue])assert.ok(b.x1-b.x0>=30);
 }
});

test('blank metadata columns release space for long titles',()=>{
 const c=scene('views/cards'),list={w:1400,moreX:1300,gap:10};
 const cols=c.ssListColumns(list,100,1,{artist:[''],album:['']});
 assert.equal(cols.artistW+cols.albumW,0);
 assert.equal(cols.titleW,1190);
});

test('1554 desktop shows labelled tools with room for the seek bar',()=>{
 const c=scene('views/bar');c.W=1554;c.FONT={plSub:{}};c.R.barInfoW=559;c.R.barToolsW=300;c.ssDesktopLyricsConfig=()=>({enabled:false});
 const t=c.ssFooterToolLayout(1,false);
 assert.ok(t.panelLabelFont);assert.ok(c.ssTransportLayout(c.W,559,t.modeLeft-8,1,t.panelLabelFont).seekWidth>=180);
});
test('wheel reversal responds on the next frame',()=>{
 const c=scene('ui/anim');c.ssReducedMotion=false;
 const v=c.ssAnimStepSpring('scroll:pl',0,300,42,28,.35).value;
 assert.ok(c.ssAnimStepSpring('scroll:pl',v,v-5,10,28,.35).value<v);
});
test('ordinary hover keeps the number while the play cell takes over on demand',()=>{
 const c=scene('ui/hover'),icons=[];
 Object.assign(c,{mx:180,ssSceneImage:null,COL:{},ssFillContinuousRect(){},drawIcon:(_,icon)=>icons.push(icon)});
 const g={FillSolidRect(){},FillEllipse(){}},row={x:0,y:0,w:500,h:56,rowY:0,rowH:56,pgx0:10,pgx1:50,quietActions:true};
 c.ssPaintRowHover(g,false,row);assert.deepEqual(icons,[]);
 c.mx=20;c.ssPaintRowHover(g,false,row);assert.deepEqual(icons,['play']);
});

test('static lyrics respect the same spacing choices as rolling lyrics',()=>{
 const c=scene('data/lyrics'),g={CalcTextHeight:()=>26,EstimateLineWrap:t=>[t,t.length]};
 c.lyrics={synced:false,lines:Array.from({length:10},()=>({text:'line'}))};
 Object.assign(c,{lyStScroll:0,lyStScrollT:0,tC(){},COL:{},clampPx:n=>n});
 c.ssLyricGap=22;c.drawStaticLyrics(g,0,300,0,200,{},.45);const compact=c.lyStMax;
 c.ssLyricGap=40;c.drawStaticLyrics(g,0,300,0,200,{},.45);assert.ok(c.lyStMax>compact);
});

test('lost lyric read releases next user command without reissuing it',()=>{
 const c=scene('data/smartshuffle');let writes=[],failed;
 c.utils={ReadUTF8:()=>'',WriteTextFile:(p,data)=>writes.push(JSON.parse(data))};
 c.ssSend('lyrics_document',{},r=>failed=r);const req=c.ssFlight;
 c.ssSend('next');req.sentAt-=4000;c.ssPoll();req.sentAt-=8000;c.ssPoll();
 assert.equal(c.ssFlight.op,'next');assert.equal(failed.ok,false);
 c.ssFlight.sentAt-=23000;c.ssPoll();assert.equal(c.ssFlight.op,'next');
 assert.deepEqual(writes.map(w=>w.op),['lyrics_document','lyrics_document','next']);
});
test('late search cannot replace a newer local result or leave a spinner',()=>{
 const c=scene('data/discovery');let serial=0,tasks=new Map(),renders=0;
 c.window.SetTimeout=(f,ms)=>{tasks.set(++serial,{ms,f});return serial;};
 c.window.ClearTimeout=k=>tasks.delete(k);c.view='search';c.repaintMain=()=>renders++;
 c.ssSession='s';c.SS_ROOT='';c.utils={WriteTextFile:()=>true};c.ssSend=()=>'old';
 c.getSearchIdx=()=>[];c.getArtistList=()=>[];c.searchTrks=[{title:'Amore'}];
 c.ssScheduleSearch('amore');const fire=n=>Array.from(tasks.values()).find(t=>t.ms===n).f();fire(220);
 const timeout=Array.from(tasks.values()).find(t=>t.ms>220);
 assert.ok(timeout&&timeout.ms<=10000);timeout.f();assert.equal(c.ssSearchBusy,false);
 assert.ok(renders);assert.match(c.ssSearchError,/重试/);
 c.ssAcceptDiscovery({metadata:{search:{id:'old',ok:true,result:{query:'amore',catalog:c.ssSearchCatalog,matches:[]}}}});
 assert.equal(c.searchTrks.length,1);
 c.ssScheduleSearch('aizo');c.ssScheduleSearch('');assert.equal(c.ssSearchBusy,false);
});
test('backend lyric loading expires by track, recovers on new revision',()=>{
 const c=scene('data/lyrics');let now=30000;c.Date={now:()=>now};
 c.ssState.lyrics_loading=true;assert.equal(c.ssLyricWaiting(),true);now+=16000;
 assert.equal(c.ssLyricWaiting(),false);assert.match(c.ssLyricStatus(c.ssState),/超时/);c.ssState.lyrics_revision++;
 assert.equal(c.ssLyricWaiting(),true);
});

test('a pending background lookup without a document does not offer an ineffective reread',()=>{
 const c=scene('data/lyrics');let now=30000,menu;c.Date={now:()=>now};c.ssShowPopup=m=>menu=m;
 c.ssState.desktop_lyrics={has_lyrics:false};c.ssState.lyrics_loading=true;
 c.ssLyricWaiting();now+=16000;assert.equal(c.ssLyricWaiting(),false);
 c.ssLyricPolicyMenu(0,0);assert.ok(!menu.some(m=>m.label==='重新读取当前歌词'));
 c.ssState.desktop_lyrics.has_lyrics=true;c.ssLyricPolicyMenu(0,0);
 assert.ok(menu.some(m=>m.label==='重新读取当前歌词'));
});
test('narrow queue divider uses the active drag width without revealing navigation',()=>{
 const c=scene('core/tokens','ui/layout');c.W=720;c.H=540;c.view='playlist';c.ssRightOpen=c.ssRightForced=true;
 c.ssWidths.right=282;c.ssResizing={key:'right',width:302,other:0};
 const widths=c.ssLayoutWidths(c.W);assert.equal(widths.nav,0);assert.equal(widths.right,302);
});
test('opening the drawer at 720 preserves titles and suspends it on data pages',()=>{
 const c=scene('core/tokens','ui/layout');c.W=720;c.H=540;c.view='playlist';c.ssRightOpen=c.ssRightForced=true;
 const widths=c.ssLayoutWidths(c.W);assert.ok(widths.right>=272);assert.ok(c.W-widths.nav-widths.right>=396);
 for(const v of ['settings','stats']){c.view=v;assert.equal(c.ssLayoutWidths(c.W).right,0);}
 c.view='songs';assert.equal(c.ssLayoutWidths(c.W).right,widths.right);
});
test('page and statistics switches never composite previous text',()=>{
 const c=scene('ui/motion');c.ssReducedMotion=false;c.ssStats={tab:'ranking'};c.view='home';
 c.gdi.CreateImage=()=>({Dispose(){},GetGraphics:()=>({DrawImage(){},SetInterpolationMode(){}}),ReleaseGraphics(){}});
 c.ssSceneImage={Clone:c.gdi.CreateImage};c.ssSceneW=c.W;c.ssSceneH=c.H;c.R.main={x:200,y:42,w:580,h:640};
 c.ssSceneKey=c.ssSceneTransitionKey();
 for(const v of ['albums','stats','stats','playlist']){
   if(c.view==='stats')c.ssStats.tab='overview';
   c.view=v;c.ssCaptureTransition();assert.equal(c.ssTransImg,null);
 }
});
test('title-only invalidation refreshes clipped text before compositing the base and rows',()=>{
 const c=scene('views/bar');let calls=[];
 Object.assign(c,{ssFooterMarqueeDirty:true,ssFooterMarquee:{image:'title',x:50,y:720,w:160,h:28,distance:8},ssFooterMarqueeAllowed:()=>true,ssFooterMarqueeOffset:()=>4,
  dirtyAll:false,ssSceneImage:{GetGraphics:()=>({DrawImage(img){calls.push(img);}}),ReleaseGraphics(){}},ssSceneW:c.W,ssSceneH:c.H,ssPaintInteractions:()=>calls.push('rows')});
 c.ssPaintMarqueeDamage({DrawImage(img){assert.equal(img,c.ssSceneImage);calls.push('base');}});
 assert.deepEqual(calls,['title','base','rows']);
});

test('segmented settings expose current and inactive controls separately',()=>{
 const c=scene('core/tokens','views/settings'),colors=[],hits=[];
 c.hv=()=>false;c.ssFillContinuousRect=()=>{};c.tC=(g,text,font,ink)=>colors.push(ink);
 c.ssSettingsAnimVal=(k,f)=>f;
 c.ssDrawSegmented({},0,0,360,34,[{act:'x',label:'A',val:0},{act:'x',label:'B',val:1},{act:'x',label:'C',val:2,disabled:true}],0,1,(b,act,enabled)=>hits.push(enabled),'m');
 assert.deepEqual(hits,[true,true,false]);assert.equal(new Set(colors).size,3);
});

test('search select-all replaces typed or pasted input without stealing modal keys',()=>{
 const c=scene('data/discovery'),src=fs.readFileSync(path.join(__dirname,'../theme/verdant/app.js'),'utf8');
 for(const name of ['on_char','on_key_down']){
   const i=src.indexOf('function '+name+'(');
   vm.runInContext(src.slice(i,src.indexOf('\n}',i)+2),c);
 }
 let reads=0;
 Object.assign(c,{view:'search',searchQuery:'Amore',ssSearchSelected:false,ssMiniWaiting:false,renameEdit:null,confirmDel:null,
   ssRecycleKey:()=>false,ssPopupKey:()=>false,ssKeyDown:()=>c.ssModal,ssFocusKey:()=>false,utils:{IsKeyPressed:k=>k===17,
   GetClipboardText:()=>{reads++;return '下一首\r\nAIZO';}},repaintMain(){}});
 c.on_key_down(65);c.on_key_down(86);assert.equal(c.searchQuery,'下一首 AIZO');
 c.ssModal=true;c.on_key_down(86);assert.equal(reads,1);
 c.ssModal=false;c.on_key_down(65);c.on_key_down(46);assert.equal(c.searchQuery,'');
});
