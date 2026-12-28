const assert=require('assert').strict,fs=require('fs'),path=require('path'),vm=require('vm');
const root=path.join(__dirname,'..','theme','verdant');
let passed=0,failed=0;
function test(name,fn){
  try{fn();passed++;console.log('PASS '+name);}
  catch(err){failed++;console.error('FAIL '+name+': '+(err&&err.message||err));}
}
function graphics(){
  return new Proxy({
    CalcTextWidth:(s,f)=>String(s||'').length*((f&&f.Size)||13)*0.6,
    CalcTextHeight:(s,f)=>((f&&f.Size)||13)*1.35,
    EstimateLineWrap:(s)=>[String(s||'')]
  },{get:(t,p)=>p in t?t[p]:()=>{}});
}
function context(){
  const sent=[],c={
    console,Date,Math,JSON,Set,Map,Array,Object,Number,String,Boolean,RegExp,Error,parseInt,parseFloat,isFinite,isNaN,
    UISCALE:1,W:1280,H:800,TBH:36,mx:-1,my:-1,fsMode:false,fsView:'default',view:'home',drag:null,
    window:{ID:1,GetProperty:(k,d)=>d,SetProperty(){},Repaint(){},RepaintRect(){},SetTimeout:()=>1,ClearTimeout(){},SetInterval:()=>1,ClearInterval(){},SetCursor(){}},
    utils:{IsKeyPressed:()=>false,ReadTextFile:()=>''},
    fb:{IsPlaying:false,IsPaused:false,PlaybackLength:0,PlaybackTime:0,Volume:0,ProfilePath:'',TitleFormat:fmt=>({EvalWithMetadb:h=>h[fmt]||''}),Exit(){}},
    gdi:{Font:(Name,Size,Style)=>({Name,Size,Style:Style||0,Height:Math.ceil(Size*1.3)}),CreateImage:(Width,Height)=>({Width,Height,GetGraphics:()=>graphics(),ReleaseGraphics(){},Dispose(){},ApplyMask(){}}),LoadSVG:()=>null},
    plman:{ActivePlaylist:0,PlaylistCount:0},
    UIWizard:null,
    ssState:{enabled:true,personal:{enabled:false,history_enabled:true},listening_stats:true,update:{current:'1.0.33',edition:'full',available:true,automatic:true,checking:false,phase:'',release:{version:'1.0.33'}}},
    ssSend:(op,payload)=>{sent.push({op,payload});return sent.length;},
    ssSetAppearance:mode=>{sent.push({op:'theme_appearance',payload:{mode}});},
    repaintAll(){},repaintMain(){},applyCaption(){},applyKeyMode(){},
    hv:()=>false,hit:(list,x,y)=>(list||[]).find(b=>x>=b.x0&&x<b.x1&&y>=b.y0&&y<b.y1)||null,
    inRect:(x,y,b)=>!!b&&x>=b.x0&&x<b.x1&&y>=b.y0&&y<b.y1,
    clampPx:(v,m)=>Math.max(0,Math.min(m,v)),
    ssBeginViewport:(k,g)=>({gr:g,finish(){}}),drawScrollbar(){},
    ssFillContinuousRect(){},ssStrokeContinuousRect(){},strokeRound(){},drawRounded(){},drawCover(){},
    ssLibraryReadingRect:r=>({x:r.x+24,w:r.w-48})
  };
  vm.createContext(c);
  const load=rel=>vm.runInContext(fs.readFileSync(path.join(root,rel),'utf8'),c,{filename:rel});
  load('core/tokens.js');
  load('core/corners.js');
  return {c,load,sent};
}

test('player shortcuts open all real settings tabs without updating software or changing audio',()=>{
  const {c,load,sent}=context();
  load('ui/chrome.js');
  load('views/settings.js');
  load('ui/menus.js');
  let scans=0;
  c.ssScanDuplicates=()=>scans++;
  c.ssState.version=1;
  const player=fs.readFileSync(path.join(__dirname,'../web/src/Tools.tsx'),'utf8');
  const tabs=[...player.matchAll(/\['settings:([a-z_]+)'/g)].map(m=>m[1]);
  assert.deepEqual(tabs.slice().sort(),Array.from(c.SS_SETTINGS_TABS,t=>t.id).sort());
  tabs.forEach((id,i)=>{
    const info={session:i+1,destination:'settings:'+id,active:false};
    c.ssWebReceivePanel(info);
    assert.equal(c.view,'settings');
    assert.equal(c.ssSettingsTab,id);
    c.ssWebReceivePanel(info);
  });
  assert.equal(scans,1);
  assert.deepEqual(sent.map(m=>m.op),['dsp_state']);
});

test('redesigned macOS Settings page is named 设置 with category tabs and dispatches bridge v1 ops',()=>{
  const {c,load,sent}=context();
  const props={},cmds=[],labels=[];let outOpened=0,prefOpened=0;
  c.window.SetProperty=(k,v)=>{props[k]=v;};
  c.fb.RunMainMenuCommand=cmd=>{cmds.push(cmd);return true;};
  c.fb.GetOutputDevices=()=>JSON.stringify([{name:'Speakers',output_id:'o1',device_id:'d1',active:true}]);
  c.ssReducedMotion=false;c.WHEEL_PX=72;c.VOL_CEIL=0;
  load('data/output.js');
  c.ssShowOutputs=()=>{outOpened++;};c.ssOpen=()=>{prefOpened++;};
  load('views/settings.js');
  const g=graphics();
  const origTL=c.tL;
  c.tL=(gr,text,...rest)=>{labels.push(String(text));return origTL(gr,text,...rest);};

  c.view='playlist';
  c.ssOpenSettings(false);
  assert.equal(c.view,'settings');
  assert.equal(c.ssSettingsTab,'appearance','default open lands on appearance tab');
  assert.ok(c.ssSettingsOutputName.includes('Speakers'));

  const paint=(w=980,h=680)=>{labels.length=0;c.drawSettings(g,{x:260,y:40,w,h});};
  const click=(act,val)=>{
    const b=c.HB_SETTINGS.find(x=>x.act===act&&(val===undefined||x.val===val));
    assert.ok(b,'missing settings control: '+act+(val!==undefined?'='+val:''));
    assert.equal(c.ssSettingsClick((b.x0+b.x1)/2,(b.y0+b.y1)/2),true);
  };

  // Appearance tab (wide two-column)
  paint(980,680);
  assert.ok(labels.includes('设置'),'page heading is renamed to 设置');
  assert.ok(!labels.includes('参数选项'),'old title 参数选项 is removed');
  click('appearance-dark');
  click('toggle-reduced-motion');
  click('wheel-step',108);
  click('reset-layout');

  // Switch to Playback tab
  click('tab','playback');
  assert.equal(c.ssSettingsTab,'playback');
  paint(980,680);
  click('output-picker');
  click('playback-mode','1');
  click('open-preference');
  click('vol-ceil',-6);

  // Switch to Personal tab
  click('tab','personal');
  assert.equal(c.ssSettingsTab,'personal');
  paint(980,680);
  click('toggle-personal');
  click('toggle-stats');

  // Open updates directly via ssOpenSettings(true)
  c.ssOpenSettings(true);
  assert.equal(c.ssSettingsTab,'updates','update entry jumps directly to updates tab');
  paint(980,680);
  click('update-check');
  click('update-install');
  click('toggle-auto-update');

  // Switch to Advanced tab + verify compact layout (< 680px)
  click('tab','advanced');
  assert.equal(c.ssSettingsTab,'advanced');
  paint(520,640);
  const tabs=c.HB_SETTINGS.filter(b=>b.act==='tab');
  assert.equal(tabs.length,5,'all 5 category tabs remain reachable in compact layout');
  assert.ok(tabs.every(b=>b.x0>=260&&b.x1<=260+520),'compact tabs stay inside panel bounds');
  click('library-configure');
  click('native-settings');

  // Back button returns to previous view
  click('back');
  assert.equal(c.view,'playlist','back button restores originating view');

  assert.deepEqual(sent.map(s=>s.op),[
    'theme_appearance','reset_layout','playback_mode','personal_config','listening_stats_config',
    'update_check','update_check','update_install','update_config','settings'
  ]);
  assert.equal(sent[0].payload.appearance,'dark');
  assert.equal(sent[2].payload.order,1);
  assert.equal(sent[3].payload.enabled,true);
  assert.equal(sent[4].payload.enabled,false);
  assert.equal(sent[8].payload.automatic,false);
  assert.equal(c.ssReducedMotion,true);
  assert.equal(props['SmartShuffle: reduce motion'],true);
  assert.equal(c.WHEEL_PX,108);
  assert.equal(props['Scrolling: wheel step (px)'],108);
  assert.equal(c.VOL_CEIL,-6);
  assert.equal(props['Playback: output ceiling (dB below max)'],-6);
  assert.equal(outOpened,1);
  assert.equal(prefOpened,1);
  assert.deepEqual(cmds,['Library/Configure']);
});

test('file Preferences renames to 设置 and routes to in-theme Settings',()=>{
  const {c,load}=context();
  const opened=[];
  c.ssOpenSettings=check=>opened.push(!!check);
  c.ssMenuLabel=s=>s;
  load('ui/menus.js');
  const fileItems=c.ssRewriteMainMenuItems([{label:'参数选项',command:5},{label:'退出',command:6}],'file');
  assert.equal(fileItems[0].label,'设置','file menu item renamed to 设置');
  fileItems[0].run();
  const pbItems=c.ssRewriteMainMenuItems([{label:'随机偏好',children:[{label:'插件设置…',command:7},{label:'检查更新…',command:8}]}],'playback');
  pbItems[0].children[0].run();
  pbItems[0].children[1].run();
  assert.deepEqual(opened,[false,false,true]);
});

test('in-theme Track Info sheet caches metadata once and provides native properties fallback',()=>{
  const {c,load}=context();
  load('views/track_info.js');
  let nativeOpened=0;
  const handle={
    RawPath:'file://D:/music/test.flac',Path:'D:\\music\\test.flac',Length:215,FileSize:31457280,
    '%title%':'空の箱','%artist%':'トゲナシトゲアリ','%album%':'Girls Band Cry','%date%':'2024',
    '%tracknumber%':'02','%genre%':'Rock','%codec%':'FLAC','%bitrate%':'1024','%samplerate%':'48000',
    '%__bitspersample%':'24','%channels%':'stereo'
  };
  c.ssOpenTrackInfo(handle,()=>nativeOpened++);
  assert.ok(c.ssTrackInfo&&c.ssTrackInfo.title==='空の箱');
  assert.ok(c.ssTrackInfo.tech.includes('FLAC')&&c.ssTrackInfo.tech.includes('1024'));
  c.drawTrackInfo(graphics());
  const nativeBtn=c.HB_TRACK_INFO.find(b=>b.act==='native');
  const closeBtn=c.HB_TRACK_INFO.find(b=>b.act==='close');
  assert.ok(nativeBtn&&closeBtn,'track info exposes native editor and close buttons');
  assert.equal(c.ssTrackInfoClick((nativeBtn.x0+nativeBtn.x1)/2,(nativeBtn.y0+nativeBtn.y1)/2),true);
  assert.equal(nativeOpened,1);
  assert.equal(c.ssTrackInfo,null);
});

test('WebView title keeps only the three window controls and gives the former link area back to dragging',()=>{
  for(const scale of [1,1.25,1.5,2]){
    const {c,load}=context();
    c.UISCALE=scale;
    load('ui/chrome.js');
    let caption;
    c.UIWizard={SetCaptionAreaSize:(...args)=>caption=args};
    c.drawTitleBar(graphics());
    c.ssState.web_frontend={visible:true};
    c.ssWebTitle(graphics());
    assert.equal(c.HB_TOP_ACTIONS.length,0);
    assert.equal(c.HB_MENU.length,0);
    assert.deepEqual(Array.from(c.HB_CAP,b=>b.act),['close','minimize','maximize']);
    const end=c.HB_CAP.at(-1).x1;
    assert.equal(c.MENU_END,end);
    assert.deepEqual(caption,[end,0,c.W-end,Math.round(32*scale)]);
    for(const b of c.HB_CAP) assert.ok(b.y0>=0 && b.y1<=caption[3] && Math.abs(b.y0+b.y1-caption[3])<=1);
    c.ssState.web_frontend.visible=false;
    c.drawTitleBar(graphics());
    assert.equal(caption[3],c.TBH);
    assert.equal(c.HB_MENU.length,6);
  }
});

test('streamlined title bar exposes top-right appearance toggle and settings gear without breaking menu bar',()=>{
  const {c,load}=context();
  c.MENUS=[['文件','file'],['编辑','edit'],['视图','view'],['播放','playback'],['音乐库','library'],['帮助','help']];
  load('ui/chrome.js');
  c.drawTitleBar(graphics());
  assert.equal(c.HB_MENU.length,6);
  assert.ok(Array.isArray(c.HB_TOP_ACTIONS)&&c.HB_TOP_ACTIONS.length===2);
  assert.deepEqual(Array.from(c.HB_TOP_ACTIONS,b=>b.act),['appearance','settings']);
  assert.ok(c.HB_TOP_ACTIONS[0].x0>c.MENU_END,'top-right actions leave draggable caption gap after menus');
});

test('AntiAlias renders bold and CJK text smoothly without ClearType fringes or GridFit warping',()=>{
  const {c,load}=context();
  assert.equal(c.ssTextRenderingHint,4,'text uses unhinted grayscale AntiAlias (hint 4) for smooth bold CJK and ARGB scenes');
  const hints=[];
  const g=graphics();g.SetTextRenderingHint=h=>hints.push(h);
  c.tL(g,'智能合集',c.FONT.title,c.COL.text,0,0,200,34);
  assert.equal(hints.at(-1),4,'direct large bold display heading uses smooth AntiAlias in light mode');
  c.tL(g,'12px 小字测试',c.FONT.plSub,c.COL.text2,0,0,200,18);
  assert.equal(hints.at(-1),3,'small UI text uses fringe-free AntiAliasGridFit (3) in light mode');
  const offHints=[];
  c.gdi.CreateImage=(Width,Height)=>({Width,Height,GetGraphics:()=>Object.assign(graphics(),{SetTextRenderingHint:h=>offHints.push(h)}),ReleaseGraphics(){},Dispose(){}});
  c.ssDrawPaneLabels(g,()=>c.tL(g,'这是一段非常非常长会触发透明渐隐截断的歌曲标题文字内容',c.FONT.npTitle,c.COL.text,0,0,80,24));
  assert.equal(offHints.at(-1),3,'small transparent fade bitmap uses grid-fitted AntiAliasGridFit for crisp stems');
  c.ssDrawPaneLabels(g,()=>c.tL(g,'这是一段非常非常长会触发透明渐隐截断的大号标题文字内容',c.FONT.title,c.COL.text,0,0,80,34));
  assert.equal(offHints.at(-1),4,'large transparent display heading keeps smooth AntiAlias');

  // When host exposes Semibold/Medium fonts via utils.CheckFont, headings choose refined Medium/Semibold instead of heavy 700 Bold
  load('core/util.js');load('views/fullscreen.js');
  const installed=new Set(['Segoe UI Semibold','Source Han Sans SC Medium','DengXian']);
  c.utils={CheckFont:name=>installed.has(name)};
  c.ssResetFontWeightCache();
  c.FONT=c.ssCreateFonts();
  assert.equal(c.FONT.title.Name,'Segoe UI Semibold','Latin headings prefer Segoe UI Semibold');
  assert.equal(c.FONT.title.Style,0,'Semibold face needs no synthetic Bold style flag');
  const cjkTitle=c.ssCjkFont(c.FONT.title);
  assert.deepEqual([cjkTitle.Name,cjkTitle.Style],['Source Han Sans SC Medium',0],'CJK headings prefer Medium weight over heavy YaHei Bold');
  const scaledTitle=c.ssFsFont(c.FONT.title,1.25);
  assert.deepEqual([c.ssCjkFont(scaledTitle).Name,c.ssCjkFont(scaledTitle).Style],['Source Han Sans SC Medium',0],'scaled headings preserve CJK Medium mapping');
  // Built-in Windows fallback uses DengXian Bold when Medium CJK fonts are absent
  installed.delete('Source Han Sans SC Medium');
  c.ssResetFontWeightCache();
  assert.deepEqual([c.ssCjkFont(c.FONT.title).Name,c.ssCjkFont(c.FONT.title).Style],['DengXian',1],'bare Windows falls back to sleeker DengXian Bold');
});

test('concentric capsules and Settings springs repaint locally and stop cleanly',()=>{
  const {c,load}=context();
  let now=1000,timers=new Map(),nextId=0,mainRepaints=0,fullRepaints=0,barRepaints=0,lastMs=0;
  const dirtyRects=[],ellipses=[];
  c.Date={now:()=>now};
  c.window.SetInterval=(fn,ms)=>{const id=++nextId;lastMs=ms;timers.set(id,fn);return id;};
  c.window.ClearInterval=id=>{timers.delete(id);};
  c.window.RepaintRect=(x,y,w,h)=>dirtyRects.push({x,y,w,h});
  c.repaintMain=scrollOnly=>{mainRepaints++;if(!scrollOnly)barRepaints++;};
  c.repaintAll=()=>{fullRepaints++;};
  c.blend=(a,b,t)=>t<.5?a:b;
  c.ssReducedMotion=false;c.WHEEL_PX=72;c.VOL_CEIL=0;
  const g=graphics();
  g.FillEllipse=(x,y,w,h,col)=>ellipses.push({x,y,w,h,col});
  c.ssSceneImage={Width:1280,Height:800,GetGraphics:()=>g,ReleaseGraphics(){}};
  c.dirtyAll=false;c.anyDirty=()=>false;c.ssModal=false;c.ssPopup=null;c.fsMode=false;
  load('ui/anim.js');
  load('views/settings.js');
  assert.equal(typeof c.ssFillCapsule,'function','true circular capsule primitive exists');
  c.ssOpenSettings(false);
  fullRepaints=0;mainRepaints=0;barRepaints=0;dirtyRects.length=0;
  c.drawSettings(g,{x:260,y:40,w:980,h:680});
  const tabBtn=c.HB_SETTINGS.find(b=>b.act==='tab'&&b.val==='personal');
  c.ssSettingsClick((tabBtn.x0+tabBtn.x1)/2,(tabBtn.y0+tabBtn.y1)/2);
  assert.equal(timers.size,1,'tab change starts one animation timer');
  assert.ok(lastMs<=10,'animation timer uses <=10ms cadence to avoid Windows 30fps quantization');
  assert.equal(fullRepaints,0,'tab switch uses main-pane repaint instead of full-window repaint');
  assert.equal(barRepaints,0,'Settings animation never forces bottom-bar redraw');
  now+=80;for(const fn of Array.from(timers.values()))fn();
  assert.ok(dirtyRects.length>0,'mid-animation uses localized dirty-rect RepaintRect instead of redrawing the entire page');
  assert.ok(dirtyRects.at(-1).w<300,'localized rail dirty rect stays much narrower than the whole main panel');
  assert.equal(c.ssPaintSettingsDamage(g),true,'fast-path painter services localized Settings damage directly');
  now+=420;for(const fn of Array.from(timers.values()))fn();
  assert.equal(timers.size,0,'tab spring settles and releases the shared timer');

  // Async native toggle must glide immediately on click before C++ ssState ack arrives, with a pure circular knob
  c.drawSettings(g,{x:260,y:40,w:980,h:680});
  const swBtn=c.HB_SETTINGS.find(b=>b.act==='toggle-personal');
  assert.ok(swBtn,'personal toggle exists');
  dirtyRects.length=0;ellipses.length=0;mainRepaints=0;
  c.ssSettingsMouseDown((swBtn.x0+swBtn.x1)/2,(swBtn.y0+swBtn.y1)/2);
  assert.ok(c.ssSettingsDown&&c.ssSettingsDown.includes('toggle-personal'),'press records unique control id');
  c.ssSettingsClick((swBtn.x0+swBtn.x1)/2,(swBtn.y0+swBtn.y1)/2);
  assert.equal(c.ssState.personal.enabled,false,'native ssState has not acknowledged yet');
  assert.equal(mainRepaints,0,'toggle click paints via localized dirty rect without full Settings page redraw');
  assert.ok(dirtyRects.length>0&&dirtyRects.at(-1).w<80&&dirtyRects.at(-1).h<50,'toggle dirty rect covers only the switch');
  now+=60;
  for(const fn of Array.from(timers.values()))fn();
  const mid=c.ssSettingsAnimVal('sw-personal',0);
  assert.ok(mid>0.3,'async toggle animates smoothly toward optimistic target even before native ack (got '+mid+')');
  assert.equal(c.ssPaintSettingsDamage(g),true,'toggle mid-flight frame paints on fast path');
  const whiteKnobs=ellipses.filter(e=>e.col===c.RGB(255,255,255));
  assert.ok(whiteKnobs.length>0,'toggle knob draws as a crisp native FillEllipse circle');
  assert.ok(whiteKnobs.every(e=>Math.abs(e.w-e.h)<0.01),'toggle knob stays a pure circle with zero deformation');
  now+=440;for(const fn of Array.from(timers.values()))fn();
  assert.equal(timers.size,0,'toggle spring settles and releases the shared timer');

  // Turning Reduced Motion ON immediately stops all timers and plays ZERO animation
  const appBtn=c.HB_SETTINGS.find(b=>b.act==='tab'&&b.val==='appearance');
  c.ssSettingsClick((appBtn.x0+appBtn.x1)/2,(appBtn.y0+appBtn.y1)/2);
  now+=220;for(const fn of Array.from(timers.values()))fn();
  c.drawSettings(g,{x:260,y:40,w:980,h:680});
  for(const [act,val,key] of [['list-density','compact','seg-density'],['lyric-spacing',40,'seg-spacing']]){
    const option=c.HB_SETTINGS.find(b=>b.act===act&&b.val===val);
    assert.ok(option,act);
    c.ssSettingsClick((option.x0+option.x1)/2,(option.y0+option.y1)/2);
    assert.equal(c.ssSettingsLiveSegVal(key),val);
  }
  const redBtn=c.HB_SETTINGS.find(b=>b.act==='toggle-reduced-motion');
  c.ssSettingsClick((redBtn.x0+redBtn.x1)/2,(redBtn.y0+redBtn.y1)/2);
  assert.equal(c.ssReducedMotion,true,'reduced motion toggled on');
  assert.equal(timers.size,0,'turning reduced motion ON immediately snaps with zero animation timer');
  const pbBtn=c.HB_SETTINGS.find(b=>b.act==='tab'&&b.val==='playback');
  c.ssSettingsClick((pbBtn.x0+pbBtn.x1)/2,(pbBtn.y0+pbBtn.y1)/2);
  assert.equal(timers.size,0,'reduced motion skips all transition timers');
});

test('track context menu merges opposite personal toggles by state and exposes top-level local file delete',()=>{
  const {c,load}=context();
  const sent=[];let openedMenu=null,recycled='';
  c.ssSend=(op,args)=>{sent.push({op,...args});return 'req-1';};
  c.ssTrackID=h=>(h.RawPath||h.Path)+'|'+(h.SubSong||0);
  c.ssPersonalEnabled=()=>true;
  c.ssPersonalFlags=Object.create(null);
  c.ssPersonalFlag=id=>c.ssPersonalFlags[id]||{favorite:false,later:false};
  c.ssPersonalSet=(kind,tracks,value)=>sent.push({op:'personal_set',kind,tracks:[...tracks],value});
  c.canEditPl=()=>false;c.isHiddenPl=()=>false;c.ssPlaylistInfo=()=>null;
  c.ssSetContextTargets=()=>{};c.ssOpenNativeMenu=(kind,args,x,y,extra)=>{openedMenu={kind,args,extra};};
  c.ssRecyclePrepare=id=>{recycled=id;};
  c.view='songs';c.R={main:{x:0,y:0,w:800,h:400}};
  c.songsTracks=[{h:{Path:'file://a.flac',SubSong:0}},{h:{Path:'file://b.flac',SubSong:0}}];
  c.HB_TR=[{songs:true,ti:0,x0:0,x1:800,y0:0,y1:48},{songs:true,ti:1,x0:0,x1:800,y0:48,y1:96}];
  c.HB_PL=[];c.HB_Q=[];c.utils={IsKeyPressed:()=>false};
  load('ui/selection.js');load('data/selection_host.js');load('ui/menus.js');
  c.ssOpenNativeMenu=(kind,args,x,y,extra)=>{openedMenu={kind,args,extra};};

  // Unfavorited & not in later -> shows 收藏 + 添加到稍后听 (never both opposite actions)
  c.ssBatchTrackMenu(c.HB_TR[0],100,20);
  let labels=openedMenu.extra.filter(i=>!i.separator).map(i=>i.label);
  assert.ok(labels.includes('收藏')&&!labels.includes('取消收藏'),'unfavorited track shows 收藏 only');
  assert.ok(labels.includes('添加到稍后听')&&!labels.includes('从稍后听移除'),'track not in later shows 添加到稍后听 only');
  openedMenu.extra.find(i=>i.label==='收藏').run();
  assert.deepEqual(sent.at(-1),{op:'personal_set',kind:'favorites',tracks:['file://a.flac|0'],value:true});

  // Favorited & in later -> flips to 取消收藏 + 从稍后听移除
  c.ssPersonalFlags['file://a.flac|0']={favorite:true,later:true};
  c.ssBatchTrackMenu(c.HB_TR[0],100,20);
  labels=openedMenu.extra.filter(i=>!i.separator).map(i=>i.label);
  assert.ok(labels.includes('取消收藏')&&!labels.includes('收藏'),'favorited track shows 取消收藏 only');
  assert.ok(labels.includes('从稍后听移除')&&!labels.includes('添加到稍后听'),'track in later shows 从稍后听移除 only');
  openedMenu.extra.find(i=>i.label==='取消收藏').run();
  assert.deepEqual(sent.at(-1),{op:'personal_set',kind:'favorites',tracks:['file://a.flac|0'],value:false});

  // Top-level local file delete promoted directly on track context menu
  c.ssPopup={request:'req-menu',context:true,extra:openedMenu.extra,levels:[{items:[],scroll:0,selected:-1}]};
  c.ssAcceptMenu({id:'req-menu',tracks:['file://a.flac|0']},{response:{menu:{token:'tok-1',track_id:'file://a.flac|0',items:[{label:'播放',command:1},{label:'属性',command:2}]}}});
  const topItems=c.ssPopup.levels[0].items;
  const delItem=topItems.find(i=>i&&i.label==='删除本地文件…');
  assert.ok(delItem&&delItem.danger===true,'删除本地文件… is exposed directly on top-level track context menu');
  delItem.run();
  assert.equal(recycled,'file://a.flac|0','clicking 删除本地文件… prepares native recycle confirmation');
});

test('Mac traffic-light symbols match circle parity across DPI scales and cold-start resume exposes full bar controls',()=>{
  const {c,load}=context();
  const drawn=[];
  c.hv=()=>true;c.drawIcon=(g,name,col,x,y,w,h,sz)=>drawn.push({name,x,y,w,h,sz});
  load('ui/chrome.js');
  for(const scale of [1,1.25,1.5,1.75,2]){
    drawn.length=0;c.UISCALE=scale;c.TBH=Math.round(44*scale);
    c.drawWindowControls(graphics());
    assert.equal(drawn.length,3);
    for(const item of drawn){
      assert.equal((item.w-item.sz)%2,0,'exact integer centering margin at UISCALE='+scale+' ('+item.w+' vs '+item.sz+')');
    }
  }
  // Vector traffic-light glyphs share exact (x + w/2, y + h/2) center with FillEllipse
  const v=context(),lines=[],polys=[];
  const vg=Object.assign(graphics(),{
    DrawLine:(x1,y1,x2,y2)=>lines.push({x1,y1,x2,y2}),
    FillPolygon:(col,mode,pts)=>polys.push([...pts])
  });
  v.c.drawIcon(vg,'windowClose',1,10,16,12,12,8);
  assert.equal(lines.length,2,'close draws two diagonals');
  for(const l of lines){assert.ok(Math.abs((l.x1+l.x2)/2-16)<1e-6&&Math.abs((l.y1+l.y2)/2-22)<1e-6,'close diagonals centered exactly on circle');}
  lines.length=0;
  v.c.drawIcon(vg,'windowMinimize',1,10,16,12,12,8);
  assert.equal(lines.length,1);
  assert.ok(Math.abs((lines[0].x1+lines[0].x2)/2-16)<1e-6&&Math.abs(lines[0].y1-22)<1e-6,'minimize line centered exactly on circle');
  v.c.drawIcon(vg,'windowMaximize',1,10,16,12,12,8);
  assert.equal(polys.length,2,'maximize draws symmetric opposing triangles');
  const xs=[...polys[0].filter((_,i)=>i%2===0),...polys[1].filter((_,i)=>i%2===0)];
  const ys=[...polys[0].filter((_,i)=>i%2===1),...polys[1].filter((_,i)=>i%2===1)];
  assert.ok(Math.abs((Math.min(...xs)+Math.max(...xs))/2-16)<1e-6&&Math.abs((Math.min(...ys)+Math.max(...ys))/2-22)<1e-6,'maximize triangles centered exactly on circle');

  // Cold-start resume song (NP=null, ssState.resume present) exposes seek rail, heart & bookmark immediately
  const h=context(),s=h.c,sent=[];
  Object.assign(s,{
    W:1200,H:800,M:{barH:96,gap:8},R:{barY:704,barInfoW:340,barToolsW:320},NP:null,npTitleStr:'',npArtistStr:'',pbShuffle:false,drag:null,fsMode:false,vol2pos:()=>.5,ssOutputError:'',ssError:'',
    fb:{IsPlaying:false,IsPaused:false,PlaybackLength:0,PlaybackTime:0,Volume:0},
    ssState:{resume:{id:'file://song.flac|0',title:'上次歌曲',artist:'测试歌手',duration:240,seconds:60,playlist:'pl-1',item:2},
      playlists:[{index:0,guid:'pl-1',name:'我的歌单'}],personal:{enabled:true}},
    ssPersonalFlags:{'file://song.flac|0':{favorite:true,later:false}},
    ssSend:(op,args)=>sent.push({op,...args}),drawCover(){},ssDrawPersonalHeart(){},ssDrawFooterTools(){},
    ssFooterToolLayout:()=>({modeLeft:820}),ssCatalogHandle:()=>null,getItems:()=>null,isHiddenPl:()=>false
  });
  h.load('core/util.js');h.load('data/personal.js');h.load('views/bar.js');
  s.drawBar(graphics());
  assert.ok(s.HB_SEEK,'seek rail stays interactive on cold-start resume track');
  assert.ok(s.HB_CTRL.some(b=>b.act==='favorite')&&s.HB_CTRL.some(b=>b.act==='later'),'favorite & later controls appear immediately on cold-start resume track');
  s.ssPersonalNow('favorites');
  assert.equal(sent.at(-1).op,'personal_set');
  assert.deepEqual(Array.from(sent.at(-1).tracks),['file://song.flac|0']);
});

test('startup cover safely resolves a saved occurrence while its playlist is loading or shorter',()=>{
  const h=context(),s=h.c, target={RawPath:'file://song.flac',SubSong:2};
  let available=0,lookup=0;
  const handles=new Proxy({get Count(){return available;}},{get(list,key){
    if(key==='Count')return list.Count;
    if(!/^\d+$/.test(key)||Number(key)>=available)throw Error('Index is out of bounds');
    return {RawPath:target.RawPath,SubSong:1};
  }});
  Object.assign(s,{NP:null,plman:{PlaylistCount:1},ssState:{playlists:[{guid:'saved',index:0}]},
    ssCatalogHandle:()=>{lookup++;return target;},getItems:()=>handles,ssTrackID:t=>t.RawPath+'|'+t.SubSong});
  h.load('views/bar.js');
  for(const item of [5,0,-1,undefined,1.5]){
    s.ssFooterResumeHandle=null;
    assert.equal(s.ssFooterCoverHandle({id:'file://song.flac|2',playlist:'saved',item}),target);
  }
  available=1;
  s.ssFooterResumeHandle=null;
  assert.equal(s.ssFooterCoverHandle({id:'file://song.flac|2',playlist:'saved',item:0}),target);
  assert.equal(lookup,6);
  assert.equal(s.ssFooterCoverHandle({id:'file://song.flac|1',playlist:'saved',item:0}).SubSong,1);
  assert.equal(lookup,6);
});

test('shuffle strategy toggle works in both Settings Playback tab and 2D Preference modal',()=>{
  const {c,load}=context();
  const sent=[];
  c.ssSend=(op,args)=>sent.push({op,...args});
  c.ssState.shuffle_strategy='round';c.ssState.cooldown=15;
  load('views/settings.js');
  c.ssOpenSettings(false);
  c.ssSettingsTab='playback';
  c.drawSettings(graphics(),{x:260,y:40,w:980,h:700});
  const freeSeg=c.HB_SETTINGS.find(b=>b.act==='shuffle-strategy'&&b.val==='free');
  assert.ok(freeSeg,'Settings Playback tab exposes 自由偏好 strategy toggle');
  c.ssSettingsClick((freeSeg.x0+freeSeg.x1)/2,(freeSeg.y0+freeSeg.y1)/2);
  assert.deepEqual(sent.at(-1),{op:'shuffle_strategy',strategy:'free'});

  // 2D Preference modal exposes the same strategy toggle
  const m=context(),mc=m.c,mSent=[];
  Object.assign(mc,{
    W:1100,H:760,ssModal:true,ssDraft:{x:0,y:0},ssApplyId:'',ssError:'',ssMessage:'',ssDragging:false,
    ssState:{source:'pl-1',shuffle_strategy:'round',cooldown:15,preview:{token:'t1',point:{x:0,y:0},tracks:[{title:'壱雫空',artist:'MyGO!!!!!'}]}},
    ssSend:(op,args)=>mSent.push({op,...args}),ssReady:()=>true,ssTrailSamples:()=>[],ssRepaintPreference(){},ssDropModalImage(){},
    ssMapPoint:()=>({x:0,y:0}),ssSetDraft(){},ssApply(){},ssCancel(){},
    hit:(list,x,y)=>list.find(b=>x>=b.x0&&x<b.x1&&y>=b.y0&&y<b.y1)
  });
  m.load('views/preference.js');
  mc.drawPreference(graphics(),true);
  const modalFree=mc.SS_HB.find(b=>b.act==='strategy-free');
  const modalRound=mc.SS_HB.find(b=>b.act==='strategy-round');
  assert.ok(modalFree&&modalRound,'Preference modal exposes both 整轮不重复 and 自由偏好 toggles');
  mc.ssPointerUp((modalFree.x0+modalFree.x1)/2,(modalFree.y0+modalFree.y1)/2);
  assert.deepEqual(mSent.at(-1),{op:'shuffle_strategy',strategy:'free'});
  assert.equal(mc.ssState.shuffle_strategy,'free');
});

test('similar-track radio menus, bottom bar context menu, and queue radio header work end-to-end',()=>{
  const h=context(),c=h.c,sent=[],opened=[];
  Object.assign(c,{
    view:'songs',rightTab:'lyrics',ssRightOpen:false,pbShuffle:true,W:1200,H:760,
    R:{barY:664,barInfoW:340,barToolsW:340,queue:{x:860,y:44,w:340,h:620},main:{x:240,y:44,w:620,h:620}},
    M:{barH:96},VOL_CEIL:0,ssOutputError:'',ssError:'',drag:null,HB_CTRL:[],HB_PL:[],HB_Q:[],
    songsTracks:[{h:{RawPath:'file://seed.flac',Path:'seed.flac',SubSong:0}}],
    HB_TR:[{songs:true,ti:0,x0:240,y0:44,x1:840,y1:84}],
    NP:{RawPath:'file://seed.flac',Path:'seed.flac',SubSong:0},npTitleStr:'空の箱',npArtistStr:'トゲナシトゲアリ',
    fb:{IsPlaying:true,IsPaused:false,PlaybackLength:184,PlaybackTime:20,Volume:0},
    plman:{ActivePlaylist:0,PlaylistCount:1,GetPlaylistName:()=>'Music'},
    ssState:{enabled:true,source:'pl-radio',source_name:'__smartshuffle_radio__',
      radio:{id:'file://seed.flac|0',title:'空の箱',artist:'トゲナシトゲアリ'},
      playlists:[{index:0,guid:'pl-0',name:'Music',writable:true}],
      queue:[],remaining:[{id:'file://sim1.flac|0',title:'雑踏、僕らの街',artist:'トゲナシトゲアリ'}],
      personal:{enabled:true,now_favorite:false,now_later:false}},
    ssSend:(op,args)=>{sent.push({op,...args});return 'req-'+sent.length;},
    ssOpenNativeMenu:(kind,args,x,y,extra)=>{opened.push({kind,args,extra});},
    ssSetRightPane:(tab,open)=>{c.rightTab=tab;c.ssRightOpen=open;},
    ssSetContextTargets(){},canEditPl:()=>true,getPlOrder:()=>[0],
    getItems:()=>{const list=[{RawPath:'file://seed.flac',Path:'seed.flac',SubSong:0}];list.Count=1;return list;},
    ssPlaylistInfo:()=>({index:0,guid:'pl-0',name:'Music',writable:true}),
    ssPersonalEnabled:()=>true,ssPersonalFlag:()=>({favorite:false,later:false}),
    ssFooterToolLayout:()=>({modeLeft:820,end:1170,queue:1124,lyrics:1078,volW:76,volX:972,output:942,modeWidth:104}),
    ssTransportLayout:()=>({center:580,seekWidth:280}),
    ssDrawTransport(){},ssDrawFooterTools(){},ssDrawFooterTitle(){},ssDrawPersonalHeart(){},drawCover(){},
    ssTrackTextMetrics:()=>({height:36,title:18,detail:14}),ssBeginViewport:(k,gr)=>({gr,finish(){}}),
    ssDrawCachedRow:(gr,k,x,y,w,h,fn)=>fn(gr),ssDrawQueueTrackLabels(){},ssDrawQueueAction(){},
    ssQueueNeedsMetadata:()=>false,ssQueueDisplayMeta:r=>({t:r.title,a:r.artist}),drawSBV:()=>null,
    clampPx:v=>v,ssQueueScroll:0,ssQueueScrollT:0,SS_QUEUE_MAX:0,SS_QUEUE_SB:null,SB_QUEUE:{},
    ssOpen(){},ssDropPopupImage(){},applyKeyMode(){},ssClosePopup(){}
  });
  h.load('core/util.js');h.load('data/playback.js');h.load('ui/selection.js');
  h.load('data/selection_host.js');h.load('ui/menus.js');h.load('views/bar.js');h.load('views/preference.js');
  c.ssOpenNativeMenu=(kind,args,x,y,extra)=>{opened.push({kind,args,extra});};

  assert.equal(c.isHiddenPl('__smartshuffle_radio__'),true,'radio temporary playlist stays hidden from sidebar');

  // 1. Track row right-click menu contains 播放相似歌曲（电台）
  c.ssBatchTrackMenu(c.HB_TR[0],100,60);
  const trackRadio=opened.at(-1).extra.find(it=>it.label==='播放相似歌曲（电台）');
  assert.ok(trackRadio,'single-track right-click menu exposes 播放相似歌曲（电台）');
  trackRadio.run();
  assert.deepEqual(sent.at(-1),{op:'play_similar',track_id:'file://seed.flac|0'});
  assert.equal(c.rightTab,'queue','starting radio reveals the queue pane');

  // 2. Bottom bar exposes HB_BAR_TRACK and now-playing context menu triggers play_similar
  c.drawBar(graphics());
  assert.ok(c.HB_BAR_TRACK,'bottom bar records now-playing track hitbox for right-click menu');
  assert.equal(c.ssOpenNowPlayingMenu(40,700),true);
  const npRadio=opened.at(-1).extra.find(it=>it.label==='播放相似歌曲（电台）');
  assert.ok(npRadio,'now-playing context menu exposes 播放相似歌曲（电台）');
  npRadio.run();
  assert.deepEqual(sent.at(-1),{op:'play_similar',track_id:'file://seed.flac|0'});

  // 3. Playback modes menu also exposes 播放相似歌曲（电台）
  c.ssShowPlaybackModes(800,600);
  const modeRadio=c.ssPopup.levels[0].items.find(it=>it.label==='播放相似歌曲（电台）');
  assert.ok(modeRadio,'playback modes popup exposes 播放相似歌曲（电台） for active track');

  // 4. Right queue header shows 相似电台 · <种子歌名>
  const texts=[];
  c.tL=(g,s)=>texts.push(String(s));c.tR=(g,s)=>texts.push(String(s));
  c.ssDrawNativeQueue(graphics(),c.R.queue,878,100,660);
  assert.ok(texts.includes('相似电台 · 空の箱'),'queue section header shows 相似电台 · <seed title>');
});

test('preference signals toggles in Settings Playback tab and status hint in 2D Preference modal',()=>{
  const {c,load}=context();
  const sent=[],repaints=[];
  c.window.RepaintRect=(x,y,w,h)=>repaints.push({x,y,w,h});
  c.ssSend=(op,args)=>sent.push({op,...args});
  c.ssState.preference_signals={favorites:true,listening:true};
  load('views/settings.js');
  c.ssOpenSettings(false);
  c.ssSettingsTab='playback';
  c.ssSceneImage={};c.dirtyAll=false;c.anyDirty=()=>false;c.ssModal=false;c.ssPopup=null;c.fsMode=false;
  c.drawSettings(graphics(),{x:260,y:40,w:980,h:760});

  const favHit=c.HB_SETTINGS.find(b=>b.act==='toggle-sig-fav');
  const scoreHit=c.HB_SETTINGS.find(b=>b.act==='toggle-sig-score');
  assert.ok(favHit&&scoreHit,'Settings Playback tab exposes both 收藏优先加成 and 聆听评分联动 switches');
  assert.ok(c.ssSettingsWidgets['sw-sig-fav']&&c.ssSettingsWidgets['sw-sig-score'],'both switches register dirty-rect widget bounds');

  c.ssSettingsClick((favHit.x0+favHit.x1)/2,(favHit.y0+favHit.y1)/2);
  assert.deepEqual(sent.at(-1),{op:'preference_signals',favorites:false});
  assert.ok(repaints.length>=1,'toggling favorite boost uses dirty-rect repaint');

  const beforeScoreRepaints=repaints.length;
  c.ssSettingsClick((scoreHit.x0+scoreHit.x1)/2,(scoreHit.y0+scoreHit.y1)/2);
  assert.deepEqual(sent.at(-1),{op:'preference_signals',listening:false});
  assert.ok(repaints.length>beforeScoreRepaints,'toggling listening score link uses dirty-rect repaint');

  // Light & dark rendering smoke check on Settings Playback tab
  c.SS_APPEARANCE='light';c.drawSettings(graphics(),{x:260,y:40,w:980,h:760});
  c.SS_APPEARANCE='dark';c.drawSettings(graphics(),{x:260,y:40,w:980,h:760});

  // 2D Preference modal subtitle reflects active signal combination & cache key updates
  const m=context(),mc=m.c,drawnTexts=[];
  Object.assign(mc,{
    W:1100,H:760,mx:0,my:0,ssModal:true,ssDraft:{x:0.5,y:0},ssApplyId:'',ssError:'',ssMessage:'',ssDragging:false,
    ssState:{source:'pl-1',shuffle_strategy:'round',cooldown:15,preference_signals:{favorites:true,listening:true},
      preview:{token:'t1',point:{x:0.5,y:0},tracks:[{title:'壱雫空',artist:'MyGO!!!!!'}]}},
    ssSend(){},ssReady:()=>true,ssTrailSamples:()=>[],ssRepaintPreference(){},ssDropModalImage(){},
    tL:(g,s)=>drawnTexts.push(String(s))
  });
  m.load('ui/motion.js');m.load('views/preference.js');
  mc.drawPreference(graphics(),true);
  assert.ok(drawnTexts.some(t=>t.includes('已启用收藏/评分联动')),'modal subtitle shows both signals enabled');
  const keyBoth=mc.ssPreferenceCacheKey();

  drawnTexts.length=0;mc.ssState.preference_signals={favorites:true,listening:false};
  mc.drawPreference(graphics(),true);
  assert.ok(drawnTexts.some(t=>t.includes('已启用收藏加成')),'modal subtitle shows favorites-only boost');
  const keyFav=mc.ssPreferenceCacheKey();
  assert.notEqual(keyBoth,keyFav,'preference cache key invalidates when preference_signals changes');

  drawnTexts.length=0;mc.ssState.preference_signals={favorites:false,listening:true};
  mc.drawPreference(graphics(),true);
  assert.ok(drawnTexts.some(t=>t.includes('已启用评分联动')),'modal subtitle shows listening-only link');

  drawnTexts.length=0;mc.ssState.preference_signals={favorites:false,listening:false};
  mc.drawPreference(graphics(),true);
  assert.ok(drawnTexts.some(t=>t.includes('未启用收藏/评分联动')),'modal subtitle shows signals disabled');
});

test('dynamic smart collections sidebar, Apple Music cards, playback/queue actions, and accessibility',()=>{
  const h=context(),c=h.c,sent=[],drawn=[];
  Object.assign(c,{
    W:1200,H:780,TBH:36,view:'home',rightTab:'queue',ssRightOpen:true,fsMode:false,ssModal:false,ssPopup:null,
    pbShuffle:true,NP:null,npTitleStr:'',npArtistStr:'',ssKeyboardFocus:'',
    R:{main:{x:240,y:44,w:920,h:630},navTop:{x:8,y:44,w:224,h:80},navLib:{x:8,y:132,w:224,h:542},queue:{x:0,y:0,w:0,h:0},barY:684,barInfoW:320},
    M:{cpad:24,rowH:54,radius:10},HB_MENU:[],HB_TABS:[],HB_Q:[],HB_CTRL:[],HB_SEEK:null,HB_VOL:null,HB_TR:[],HB_PL:[],
    fb:{IsPlaying:false,IsPaused:false,PlaybackLength:0,PlaybackTime:0,Volume:0},
    plman:{ActivePlaylist:0,PlaylistCount:0},ssPickedPlaylists:new Set(),
    ssState:{enabled:true,source:'sc-1',source_name:'__smartshuffle_smart__',
      smart_collection:{id:'top_recent',title:'最近高分常听'},
      personal:{enabled:true,revision:1,history_count:5,favorites_count:3,later_count:1},
      queue:[],remaining:[{id:'file://a.flac|0',title:'影色舞',artist:'MyGO!!!!!'}]},
    ssSend:(op,args)=>{const r=Object.assign({op,id:'req-'+(sent.length+1)},args);sent.push(r);return r.id;},
    ssKeyboardAvailable:()=>true,ssPlaybackModeIndicator:()=>({title:'智能随机'}),
    ssInvalidateSelections(){},ssBeginViewport:(k,g)=>({gr:g,finish(){}}),ssDrawCachedRow:(g,k,x,y,w,h,fn)=>fn(g),
    ssRowHover:()=>false,drawCover(){},drawScrollbar(){},drawScrollbarN(){},drawAddPlaylist(){},drawLibCover(){},drawPlCover(){},
    visiblePlaylists:()=>[],fmtNum:String,fmtTime:v=>Math.floor(v/60)+':'+String(Math.floor(v%60)).padStart(2,'0'),
    tL:(g,s)=>drawn.push(String(s)),tC:(g,s)=>drawn.push(String(s)),tR:(g,s)=>drawn.push(String(s)),
    ssSetRightPane:(t,o)=>{c.rightTab=t;c.ssRightOpen=o;},
    ssTrackTextMetrics:()=>({height:36,title:18,detail:14}),ssDrawQueueTrackLabels(){},ssDrawQueueAction(){},
    ssQueueNeedsMetadata:()=>false,ssQueueDisplayMeta:r=>({t:r.title,a:r.artist}),drawSBV:()=>null,
    ssQueueScroll:0,ssQueueScrollT:0,SS_QUEUE_MAX:0,SS_QUEUE_SB:null,SB_QUEUE:{},
    navScroll:0,navScrollT:0,navRevealPl:-1,navDropHover:false,songsGroup:'none',ssTrackID:x=>x.id||''
  });
  h.load('data/playback.js');h.load('data/personal.js');h.load('views/nav.js');
  h.load('views/personal.js');h.load('views/preference.js');h.load('ui/accessibility.js');

  assert.equal(c.isHiddenPl('__smartshuffle_smart__'),true,'smart collection temporary source stays hidden from sidebar');

  // 1. Sidebar exposes 智能合集 entry
  c.drawNav(graphics());
  assert.ok(c.HB_SMART_NAV,'sidebar exposes HB_SMART_NAV for 智能合集');
  assert.ok(drawn.includes('智能合集'),'sidebar renders 智能合集 label');

  // 2. Opening smart collections dispatches read-only smart_collections op and renders 4 cards
  c.ssOpenSmartCollections();
  assert.equal(c.view,'smart_collections');
  assert.equal(sent.at(-1).op,'smart_collections');
  const req=sent.at(-1);
  c.ssAcceptSmartCollections(req,{response:{ok:true,smart_collections:{
    generated_at:1700000000,catalog_count:42,analyzed_count:30,
    collections:[
      {id:'top_recent',title:'最近高分常听',subtitle:'近 30 天高评分',group:'top_recent',total:2,mood_ready:true,
       tracks:[{id:'file://a.flac|0',title:'影色舞',artist:'MyGO!!!!!',album:'迷跡波',duration:210,reason:'评分 95 · 完播 98%'},
               {id:'file://b.flac|0',title:'壱雫空',artist:'MyGO!!!!!',album:'迷跡波',duration:195,reason:'评分 90 · 完播 94%'}]},
      {id:'forgotten_favorites',title:'收藏久未听',subtitle:'近 30 天未播放',group:'forgotten_favorites',total:1,mood_ready:true,
       tracks:[{id:'file://c.flac|0',title:'空の箱',artist:'トゲナシトゲアリ',album:'棘アリ',duration:184,reason:'45 天未听'}]},
      {id:'hidden_gems',title:'曲库遗珠',subtitle:'未听过或极少播放',group:'hidden_gems',total:1,mood_ready:true,
       tracks:[{id:'file://d.flac|0',title:'春日影',artist:'MyGO!!!!!',album:'迷跡波',duration:230,reason:'尚未听过'}]},
      {id:'energetic',title:'动感节奏',subtitle:'高能曲目',group:'mood',total:1,mood_ready:true,
       tracks:[{id:'file://a.flac|0',title:'影色舞',artist:'MyGO!!!!!',album:'迷跡波',duration:210,reason:'能量 92 · 164 BPM'}]},
      {id:'chill',title:'舒缓轻听',subtitle:'柔和曲目',group:'mood',total:1,mood_ready:true,
       tracks:[{id:'file://d.flac|0',title:'春日影',artist:'MyGO!!!!!',album:'迷跡波',duration:230,reason:'舒缓 88 · 76 BPM'}]}
    ]
  }}});

  // Render in both light and dark modes
  drawn.length=0;c.SS_APPEARANCE='light';c.drawSmartCollections(graphics(),c.R.main);
  assert.ok(drawn.includes('最近高分常听')&&drawn.includes('收藏久未听')&&drawn.includes('曲库遗珠')&&drawn.includes('动感 / 舒缓'),'all 4 smart collection cards render');
  assert.ok(drawn.includes('影色舞')&&drawn.includes('评分 95 · 完播 98%'),'active collection tracks and reasons render');
  c.SS_APPEARANCE='dark';c.drawSmartCollections(graphics(),c.R.main);

  // 3. Click 一键播放 -> dispatches play_smart_collection with active collection ID & tracks
  const playAll=c.HB_SMART_ACTIONS.find(b=>b.act==='play-all');
  assert.ok(playAll,'一键播放 button is exposed');
  c.ssSmartPointerDown((playAll.x0+playAll.x1)/2,(playAll.y0+playAll.y1)/2);
  c.ssSmartPointerUp((playAll.x0+playAll.x1)/2,(playAll.y0+playAll.y1)/2);
  assert.equal(sent.at(-1).op,'play_smart_collection');
  assert.equal(sent.at(-1).collection,'top_recent');
  assert.deepEqual(Array.from(sent.at(-1).tracks),['file://a.flac|0','file://b.flac|0']);

  // 4. Click 全部加入队列 -> dispatches queue_add with all tracks
  const queueAll=c.HB_SMART_ACTIONS.find(b=>b.act==='queue-all');
  assert.ok(queueAll,'全部加入队列 button is exposed');
  c.ssSmartPointerDown((queueAll.x0+queueAll.x1)/2,(queueAll.y0+queueAll.y1)/2);
  c.ssSmartPointerUp((queueAll.x0+queueAll.x1)/2,(queueAll.y0+queueAll.y1)/2);
  assert.equal(sent.at(-1).op,'queue_add');
  assert.deepEqual(Array.from(sent.at(-1).tracks),['file://a.flac|0','file://b.flac|0']);

  // 5. Switch to 动感 / 舒缓 card and toggle to 舒缓
  const moodCard=c.HB_SMART_ACTIONS.find(b=>b.act==='card'&&b.id==='mood');
  c.ssSmartPointerDown((moodCard.x0+moodCard.x1)/2,(moodCard.y0+moodCard.y1)/2);
  c.ssSmartPointerUp((moodCard.x0+moodCard.x1)/2,(moodCard.y0+moodCard.y1)/2);
  c.drawSmartCollections(graphics(),c.R.main);
  const chillBtn=c.HB_SMART_ACTIONS.find(b=>b.act==='mood'&&b.val==='chill');
  assert.ok(chillBtn,'mood view exposes 舒缓 segmented button');
  c.ssSmartPointerDown((chillBtn.x0+chillBtn.x1)/2,(chillBtn.y0+chillBtn.y1)/2);
  c.ssSmartPointerUp((chillBtn.x0+chillBtn.x1)/2,(chillBtn.y0+chillBtn.y1)/2);
  drawn.length=0;c.drawSmartCollections(graphics(),c.R.main);
  assert.ok(drawn.includes('春日影')&&drawn.includes('舒缓 88 · 76 BPM'),'switching mood tab displays chill tracks');

  // 6. Accessibility tree exposes sidebar 智能合集 and smart collection actions
  const tree=c.ssReaderTree();
  assert.ok(tree.items.some(i=>i.id==='nav:smart_collections'&&i.name==='智能合集'),'accessibility tree exposes sidebar 智能合集');
  assert.ok(tree.items.some(i=>i.id==='smart:play-all:chill'),'accessibility tree exposes active smart collection play action');

  // 7. Right queue header shows 智能合集 · <title>
  const qTexts=[];
  c.tL=(g,s)=>qTexts.push(String(s));c.tR=(g,s)=>qTexts.push(String(s));
  c.R.queue={x:860,y:44,w:340,h:620};
  c.ssDrawNativeQueue(graphics(),c.R.queue,878,100,660);
  assert.ok(qTexts.includes('智能合集 · 最近高分常听'),'queue header shows 智能合集 · <collection title>');
});

test('smart collections full count, narrow responsive 2-row header, queue source switcher/editor, and sidebar active source badge',()=>{
  const h=context(),c=h.c,sent=[],drawn=[];
  Object.assign(c,{
    W:1100,H:760,TBH:36,view:'smart_collections',rightTab:'queue',ssRightOpen:true,fsMode:false,ssModal:false,ssPopup:null,
    pbShuffle:true,NP:{RawPath:'file://s.flac',Path:'s.flac',SubSong:0},npTitleStr:'空の箱',npArtistStr:'トゲ',ssKeyboardFocus:'',
    R:{main:{x:240,y:44,w:420,h:620},navTop:{x:8,y:44,w:224,h:80},navLib:{x:8,y:132,w:224,h:540},queue:{x:740,y:44,w:340,h:620},barY:684,barInfoW:320},
    M:{cpad:18,rowH:54,radius:10},HB_MENU:[],HB_TABS:[],HB_Q:[],HB_CTRL:[],HB_SEEK:null,HB_VOL:null,HB_TR:[],HB_PL:[],HB_CARD:[],
    fb:{IsPlaying:true,IsPaused:false,PlaybackLength:180,PlaybackTime:10,Volume:0},
    plman:{ActivePlaylist:1,PlaylistCount:2,GetPlaylistName:i=>i===0?'主力歌单':'轻音乐',IsPlaylistLocked:()=>false,GetPlaylistItems:()=>({Count:2})},
    ssPickedPlaylists:new Set(),
    ssState:{enabled:true,source:'guid-radio',source_name:'__smartshuffle_radio__',
      radio:{id:'file://s.flac|0',title:'空の箱',artist:'トゲ'},
      return_source:{guid:'guid-0',name:'主力歌单',index:0},
      playlists:[{index:0,guid:'guid-0',name:'主力歌单',writable:true},{index:1,guid:'guid-1',name:'轻音乐',writable:true}],
      personal:{enabled:true,revision:1,history_count:5,favorites_count:3,later_count:1},
      queue:[{id:'file://m1.flac|0',title:'手动1',artist:'A'}],
      remaining:[{id:'file://r1.flac|0',title:'待播1',artist:'B'},{id:'file://r2.flac|0',title:'待播2',artist:'C'}]},
    ssSend:(op,args)=>{const r=Object.assign({op,id:'req-'+(sent.length+1)},args);sent.push(r);return r.id;},
    ssInvalidateSelections(){},ssBeginViewport:(k,g)=>({gr:g,finish(){}}),ssDrawCachedRow:(g,k,x,y,w,h,fn)=>fn(g),
    ssRowHover:()=>false,drawCover(){},drawScrollbar(){},drawScrollbarN(){},drawAddPlaylist(){},drawLibCover(){},drawPlCover(){},
    visiblePlaylists:()=>[0,1],plName:i=>i===0?'主力歌单':'轻音乐',plCount:()=>12,
    ssPlaylistInfo:i=>c.ssState.playlists[i]||null,
    fmtNum:String,fmtTime:v=>Math.floor(v/60)+':'+String(Math.floor(v%60)).padStart(2,'0'),
    tL:(g,s,f,col,x,y,w,h)=>drawn.push({s:String(s),x,y,w,h}),
    tC:(g,s,f,col,x,y,w,h)=>drawn.push({s:String(s),x,y,w,h}),
    tR:(g,s,f,col,x,y,w,h)=>drawn.push({s:String(s),x,y,w,h}),
    ssSetRightPane:(t,o)=>{c.rightTab=t;c.ssRightOpen=o;},
    ssTrackTextMetrics:()=>({height:36,title:18,detail:14}),ssDrawQueueTrackLabels(){},ssDrawQueueAction(){},
    ssQueueNeedsMetadata:()=>false,ssQueueDisplayMeta:r=>({t:r.title,a:r.artist}),drawSBV:()=>null,
    ssQueueScroll:0,ssQueueScrollT:0,SS_QUEUE_MAX:0,SS_QUEUE_SB:null,SB_QUEUE:{},
    navScroll:0,navScrollT:0,navRevealPl:-1,navDropHover:false,songsGroup:'none',ssTrackID:x=>x.id||'',
    ssSetContextTargets(){},ssDropPopupImage(){},applyKeyMode(){},ssClosePopup(){},drawDots(){},ssQuietRows:false
  });
  h.load('data/playback.js');h.load('data/personal.js');h.load('data/playlist_edit.js');
  h.load('ui/menus.js');h.load('views/nav.js');h.load('views/personal.js');h.load('views/queue.js');h.load('views/preference.js');

  // 1. Smart collections returns all 83 tracks without 50-item truncation & narrow layout stacks header cleanly
  c.ssOpenSmartCollections('mood');
  assert.equal(sent.at(-1).limit,undefined,'smart_collections requests unlimited full results');
  const full83=Array.from({length:83},(_,i)=>({id:'file://g'+i+'.flac|0',title:'Song '+i,artist:'Art',album:'Alb',duration:180,reason:'能量 80'}));
  c.ssAcceptSmartCollections(sent.at(-1),{response:{ok:true,smart_collections:{
    generated_at:1700000001,catalog_count:120,analyzed_count:120,
    collections:[
      {id:'top_recent',title:'最近高分常听',subtitle:'',group:'top_recent',total:0,mood_ready:true,tracks:[]},
      {id:'forgotten_favorites',title:'收藏久未听',subtitle:'',group:'forgotten_favorites',total:0,mood_ready:true,tracks:[]},
      {id:'hidden_gems',title:'曲库遗珠',subtitle:'',group:'hidden_gems',total:0,mood_ready:true,tracks:[]},
      {id:'energetic',title:'动感节奏',subtitle:'',group:'mood',total:83,mood_ready:true,tracks:full83},
      {id:'chill',title:'舒缓轻听',subtitle:'',group:'mood',total:40,mood_ready:true,tracks:full83.slice(0,40)}
    ]
  }}});
  drawn.length=0;
  c.drawSmartCollections(graphics(),{x:240,y:44,w:380,h:620});
  const headItem=drawn.find(d=>d.s==='动感节奏');
  const countPill=drawn.find(d=>d.s==='83 首');
  const playAll=c.HB_SMART_ACTIONS.find(b=>b.act==='play-all');
  const queueAll=c.HB_SMART_ACTIONS.find(b=>b.act==='queue-all');
  assert.ok(headItem&&countPill,'title and count pill are rendered separately with distinct hierarchy');
  assert.ok(playAll&&queueAll&&playAll.y0>headItem.y,'narrow width stacks play/queue buttons onto row 2 without crowding title');
  assert.ok(playAll.x1<=queueAll.x0,'row 2 play and queue buttons do not overlap');
  c.ssSmartPointerDown((playAll.x0+playAll.x1)/2,(playAll.y0+playAll.y1)/2);
  c.ssSmartPointerUp((playAll.x0+playAll.x1)/2,(playAll.y0+playAll.y1)/2);
  assert.equal(sent.at(-1).tracks.length,83,'一键播放 dispatches all 83 tracks');

  // 2. Right Queue source selector, one-click 返回原歌单, 清空手动待播, and per-row hover remove
  drawn.length=0;c.HB_Q=[];
  c.ssDrawNativeQueue(graphics(),c.R.queue,758,100,660);
  const srcBtn=c.HB_QUEUE_HDR.find(b=>b.act==='source-picker');
  const retBtn=c.HB_QUEUE_HDR.find(b=>b.act==='return-source');
  const clrBtn=c.HB_QUEUE_HDR.find(b=>b.act==='clear-priority');
  assert.ok(srcBtn&&retBtn&&clrBtn,'Queue exposes source selector, return-source pill, and clear-priority button');
  assert.ok(drawn.some(d=>d.s==='返回 主力歌单'),'return button names the exact previous user playlist');

  c.ssActivateQueueHeader(retBtn);
  assert.deepEqual({op:sent.at(-1).op,play:sent.at(-1).play},{op:'return_source',play:false});

  c.ssActivateQueueHeader(clrBtn);
  assert.deepEqual({op:sent.at(-1).op,scope:sent.at(-1).scope},{op:'queue_clear',scope:'priority'});

  c.ssActivateQueueHeader(srcBtn);
  const pickerLabels=c.ssPopup.levels[0].items.filter(i=>i&&!i.separator).map(i=>i.label);
  assert.ok(pickerLabels.includes('返回原歌单「主力歌单」'),'source picker offers returning to original playlist');
  assert.ok(pickerLabels.includes('将当前列表另存为新歌单'),'source picker offers saving temporary source as playlist');
  assert.ok(pickerLabels.includes('轻音乐'),'source picker lists user playlists for manual switching');
  c.ssPopup.levels[0].items.find(i=>i&&i.label==='轻音乐').run();
  assert.deepEqual({op:sent.at(-1).op,playlist_guid:sent.at(-1).playlist_guid,play:sent.at(-1).play},{op:'set_source',playlist_guid:'guid-1',play:false});

  // 3. Left sidebar highlights active playback source playlist distinctly from browsing playlist
  c.ssState.source='guid-0';c.view='playlist';c.plman.ActivePlaylist=1;
  const navIcons=[];c.drawIcon=(g,icon)=>navIcons.push(icon);
  drawn.length=0;c.drawNav(graphics());
  assert.ok(navIcons.includes('equalizer')&&c.HB_PL.some(row=>row.isSource),'playing source has an equalizer');
  assert.ok(!drawn.some(d=>String(d.s).includes('播放来源 ·')),'playlist names remain single-line');

  // 4. Playlist context menu exposes 播放此歌单, 设为后续播放来源, 复制为新歌单
  c.openPlaylistMenu(1,50,200);
  const plMenuLabels=c.ssPopup.levels[0].items.filter(i=>i&&!i.separator).map(i=>i.label);
  assert.ok(plMenuLabels.includes('播放此歌单')&&plMenuLabels.includes('设为后续播放来源（不打断当前曲）')&&plMenuLabels.includes('复制为新歌单'),'playlist menu exposes source management & duplicate actions');
});

test('Wave 4 crisp scaled ClearType, opaque overflow labels, valid icons, and black-flash-free transitions',()=>{
  const {c,load}=context();
  load('core/util.js');load('views/fullscreen.js');load('ui/layout.js');load('ui/motion.js');load('views/settings.js');
  // 1. At 1642x960 light mode (scales.main = 1.225), scaled rowTitle/card/sect stay on fringe-free AntiAliasGridFit (3) & YaHei UI
  c.W=1642;c.H=960;c.UISCALE=1;c.SS_APPEARANCE='light';c.ssDensity=1.225;
  const scaledRow=c.ssFsFont(c.FONT.rowTitle,1.225);
  const scaledCard=c.ssFsFont(c.FONT.card,1.225);
  const scaledSect=c.ssFsFont(c.FONT.sect,1.225);
  assert.equal(c.ssResolveTextHint(scaledRow.Size),3,'scaled 17px rowTitle uses AntiAliasGridFit in light mode');
  assert.equal(c.ssResolveTextHint(scaledCard.Size),3,'scaled 17px card heading uses AntiAliasGridFit in light mode');
  assert.equal(c.ssResolveTextHint(scaledSect.Size),3,'scaled 18px section heading uses AntiAliasGridFit in light mode');
  c.utils={CheckFont:name=>name==='Source Han Sans SC Medium'||name==='DengXian'||name==='Segoe UI Semibold'};
  c.ssResetFontWeightCache();
  assert.equal(c.ssCjkFont(scaledCard).Name,'Microsoft YaHei UI','scaled card CJK heading avoids CFF Source Han / DengXian at UI sizes');
  assert.equal(c.ssCjkFont(scaledSect).Name,'Microsoft YaHei UI','scaled section CJK heading avoids CFF Source Han / DengXian at UI sizes');

  // 2. Opaque ssDrawPaneLabels(g, fn, COL.base) uses fringe-free AntiAliasGridFit (3) on overflowing track titles
  const offHints=[];
  c.gdi.CreateImage=(Width,Height)=>({Width,Height,GetGraphics:()=>Object.assign(graphics(),{SetTextRenderingHint:h=>offHints.push(h),FillGradRect(){}}),ReleaseGraphics(){},Dispose(){}});
  const g=Object.assign(graphics(),{FillGradRect(){}});
  c.ssDrawPaneLabels(g,()=>c.tL(g,'这是一首非常长的日语和中文混合歌曲标题测试用来触发渐隐截断',scaledRow,c.COL.text,0,0,90,24),c.COL.base);
  assert.equal(offHints.at(-1),3,'opaque overflow track title uses fringe-free AntiAliasGridFit');

  // 3. DPI-normalized ssLibraryScales avoids double-scaling at 150% DPI
  c.UISCALE=1.5;
  const dpiScales=c.ssLibraryScales(1770,1170);
  assert.deepEqual([dpiScales.nav,dpiScales.main],[1,1],'1770x1170 at 150% DPI normalizes to 1180x780 logical scale 1');
  c.UISCALE=1;

  // 4. Every Settings tab icon resolves to a registered SVG/stroke icon (no missing library -> '?')
  for(const tab of c.SS_SETTINGS_TABS){
    const valid=Object.prototype.hasOwnProperty.call(c.SS_SVG_FILES,tab.icon)||
                Object.prototype.hasOwnProperty.call(c.STROKE_ICONS,tab.icon)||
                Object.prototype.hasOwnProperty.call(c.ICONS,tab.icon);
    assert.ok(valid,'Settings tab icon exists: '+tab.id+' -> '+tab.icon);
  }

  // 5. Coalesced ssPaintTransitionDamage blits full ssSceneImage (0,0,W,H) and bails cleanly on any other pending damage
  c.W=1200;c.H=800;c.ssSceneW=1200;c.ssSceneH=800;
  c.ssSceneImage={Width:1200,Height:800,GetGraphics:()=>graphics(),ReleaseGraphics(){},Dispose(){}};
  c.ssTransImg={Width:800,Height:600,Dispose(){}};
  c.ssTransRect={x:250,y:50,w:800,h:600};
  c.ssFadeStart=Date.now();c.ssTransDirty=true;c.dirtyAll=false;c.anyDirty=()=>false;c.ssControlDamage=null;c.ssHoverDirty=false;c.ssSelectionDirty=false;c.ssMeterDirty=false;c.ssSettingsDamage=null;
  c.fsMode=false;c.ssModal=false;c.ssPopup=null;c.renameEdit=null;c.confirmDel=null;c.dupPrompt=null;c.rgPrompt=null;c.sgMenuOpen=false;c.plSortMenuOpen=false;
  const blits=[];
  const paintGr=Object.assign(graphics(),{DrawImage(img,x,y,w,h){blits.push({img,x,y,w,h});}});
  assert.equal(c.ssPaintTransitionDamage(paintGr),true,'fast-path handles isolated transition damage');
  assert.equal(blits[0].x,0);assert.equal(blits[0].y,0);assert.equal(blits[0].w,1200);assert.equal(blits[0].h,800);
  c.ssTransDirty=true;c.ssControlDamage={scrolln:{x:0,y:0,w:10,h:50}};
  assert.equal(c.ssPaintTransitionDamage(paintGr),false,'fast-path yields when another control damage rect coalesced');
});

test('Wave 5 non-truncating mode pill, balanced playback menu icons/proportions, and snappy 8ms animations',()=>{
  const {c,load}=context();
  load('core/util.js');load('views/fullscreen.js');load('ui/layout.js');load('ui/menus.js');load('views/bar.js');
  // 1. Bottom bar mode pill fits full 4-char CJK mode names at 1180, 1642, and 2560 without truncation
  c.pbShuffle=true;c.ssState={enabled:true,listening_stats:true};c.NP={RawPath:'file://a.flac',SubSong:0};c.npTitleStr='Track';c.npArtistStr='Artist';c.fb.PlaybackLength=180;c.fb.Volume=-10;c.drag=null;c.hv=()=>false;c.vol2pos=()=>0.5;c.drawCover=()=>{};c.ssOutputError='';c.ssError='';
  const drawnLabels=[];
  c.tL=(gr,text,font,col,x,y,w,h)=>{drawnLabels.push({text,font,x,y,w,h});};
  c.tR=()=>{};c.tC=()=>{};
  for(const [w,h] of [[1180,780],[1642,960],[2560,1440]]){
    c.W=w;c.H=h;c.UISCALE=1;
    const s=c.ssDesktopBarScale(w,h);c.ssDensity=s;c.M.barH=Math.round(96*s);
    const widths=c.ssLayoutWidths(w);c.R={barY:h-c.M.barH,barInfoW:widths.info,barToolsW:widths.tools};
    drawnLabels.length=0;c.HB_CTRL=[];
    c.drawBar(graphics());
    const lbl=drawnLabels.find(l=>/^(当前(模式)? · )?智能随机$/.test(l.text));
    assert.ok(lbl,'mode pill renders 智能随机 at '+w+'x'+h);
    // 4 CJK chars at 12*s need ~48*s; ensure generous >=68*s width so it never truncates to 智能...
    assert.ok(lbl.w>=Math.round(68*s),'mode pill text width ('+lbl.w+') fits 4 CJK chars at '+w+'x'+h);
  }
  // 2. Playback popup menu gives every non-separator row an icon and opens without text-jittering glide timer
  let scheduledTimers=0;
  c.window.SetTimeout=()=>{scheduledTimers++;return scheduledTimers;};
  c.W=1642;c.H=960;c.UISCALE=1;c.R={libraryScales:c.ssLibraryScales(1642,960),barY:840};
  c.ssOpen=()=>{};c.ssStatsOpen=()=>{};
  const menuLabels=[];c.tL=(gr,text,font)=>menuLabels.push({text,font});
  c.ssShowPlaybackModes(1200,800,{x0:1100,y0:820,x1:1260,y1:852});
  const menuItems=c.ssPopup.levels[0].items.filter(it=>!it.separator);
  assert.ok(menuItems.every(it=>!!it.icon),'every playback menu row has a matching icon (no blank left indent)');
  c.ssDrawPopup(graphics());
  assert.equal(scheduledTimers,0,'popup opens instantaneously with zero glideY text twitching');
  const smartMenuLbl=menuLabels.find(l=>l.text==='智能随机');
  assert.ok(smartMenuLbl&&smartMenuLbl.font.Size<=16,'playback menu text stays proportional instead of giant 18px');
});

console.log(passed+' passed, '+failed+' failed');
if(failed)process.exitCode=1;
