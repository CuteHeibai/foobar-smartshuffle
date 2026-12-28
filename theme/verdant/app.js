/* verdant/app.js -- panel state, layout, paint dispatch, input, and foobar callbacks
   Part of Verdant, an Apple Music-style theme for foobar2000. Loaded by main.js;
   every module shares one global scope, so load order is set there. */

/* ------------------------- state ------------------------- */
var W=window.Width>=400?window.Width:Number(window.GetProperty('SmartShuffle: last content width',1180)), H=window.Height>=200?window.Height:Number(window.GetProperty('SmartShuffle: last content height',780)), R={}, NP=null, npTitleStr='', npArtistStr='';
// Repaint scope flags. dirtyAll (sticky) forces a full paint; partial flags accumulate.
// A full window.Repaint() MUST set dirtyAll (use repaintAll) so a paint serviced while a
// partial flag is pending can't blank the rest of the window.
var dirtyAll=true, dirtyBar=false, dirtyQueue=false, dirtySearch=false, dirtyMain=false, dirtyNav=false, dirtyTitle=false, dirtyViz=false, dirtyFsLyrics=false, dirtyPanes=false;
function clearDirty(){ dirtyAll=dirtyBar=dirtyQueue=dirtySearch=dirtyMain=dirtyNav=dirtyTitle=dirtyViz=dirtyFsLyrics=dirtyPanes=false; }
/* When the oldest pending partial flag was raised. A RepaintRect is serviced within a frame or two,
   so a flag still pending long after it went up means its paint was DEFERRED -- the window was
   minimised, and a minimised window gets no WM_PAINT. The paint that finally arrives on restore is
   the OS repainting the whole window onto a fresh surface, not the region we asked for; taking the
   partial path then drew one panel and left the rest a flat grey until something was hovered. The
   1 Hz clock guarantees a pending flag whenever the window is minimised mid-song, and the mouse
   leaving for the taskbar raises one even when paused. Every partial setter calls markDirty() FIRST,
   so the clock records the oldest flag rather than being reset by each new one. */
var dirtySince=0, DIRTY_STALE_MS=250;
function anyDirty(){ return dirtyBar||dirtyQueue||dirtySearch||dirtyMain||dirtyNav||dirtyTitle||dirtyViz||dirtyFsLyrics||dirtyPanes; }
function markDirty(){ if(!anyDirty()) dirtySince=Date.now(); }
function repaintAll(){ if(typeof ssInvalidateRowRasters==='function')ssInvalidateRowRasters();dirtyAll=true; window.Repaint(); }
/* Main's views draw the row/card straddling their crop line at full height and mask only the
   10px gutter below it (see the FillSolidRect(r.x,cropY,...) in each), so the remainder lands on
   the player bar. drawBar runs after main in the partial path, so pairing them covers it -- and
   it is far cheaper than the full-window repaint that used to hide this. */
function repaintMain(scrollOnly){ if(!R||!R.main)return; if(!scrollOnly&&typeof ssInvalidateRowRasters==='function')ssInvalidateRowRasters();markDirty(); dirtyMain=true; window.RepaintRect(R.main.x,R.main.y,R.main.w,R.main.h); if(!scrollOnly||(view!=='stats'&&view!=='settings'&&view!=='playlist'&&view!=='songs'&&view!=='artist'&&view!=='album'&&view!=='albums'&&view!=='smart_collections'&&view!=='favorites'&&view!=='history'&&view!=='later'))repaintBar(); }
function repaintNav(){ markDirty(); dirtyNav=true; window.RepaintRect(R.navLib.x,R.navLib.y,R.navLib.w,R.navLib.h); }
// drawNav paints both nav cards, so a hover crossing between them must invalidate their union
function repaintNavAll(){ markDirty(); dirtyNav=true; window.RepaintRect(R.navTop.x,R.navTop.y,R.navTop.w,(R.navLib.y+R.navLib.h)-R.navTop.y); }
function repaintQueue(scrollOnly){ if(!R.queue||R.queue.w<=0)return; if(!scrollOnly&&typeof ssInvalidateRowRasters==='function')ssInvalidateRowRasters('queue:');markDirty(); dirtyQueue=true; window.RepaintRect(R.queue.x,R.queue.y,R.queue.w,R.queue.h); }
function repaintPanes(){
  markDirty();dirtyPanes=true;window.RepaintRect(0,R.top.y,W,R.top.bottom-R.top.y);
}
// the visualizer's own band, 30 times a second -- see the fullscreen branch of on_paint
function repaintViz(){
  var r=ssFsVizRect(W,H);
  if(!r.h)return;
  markDirty();dirtyViz=true;window.RepaintRect(r.x,r.y,r.w,r.h);
}
function ssRepaintFsLyrics(){
  if(typeof ssInstrumentalStage==='function'&&ssInstrumentalStage())return false;
  if(!fsMode||fsView!=='lyrics'||typeof ssFsLyricsRect!=='function'||typeof ssFsStageBottom!=='function')return false;
  var r=ssFsLyricsRect(W,H,ssFsStageBottom(W,H));
  if(!r||!(r.w>0&&r.h>0))return false;
  markDirty();dirtyFsLyrics=true;window.RepaintRect(r.x,r.y,r.w,r.h,false);return true;
}
function repaintTitle(){ markDirty(); dirtyTitle=true; window.RepaintRect(0,0,W,TBH); }
/* A hover only changes one panel's appearance, so repaint that panel rather than the whole
   window. Hitbox ownership is cleanly panel-aligned (HB_PL/HB_HOME/SBN -> nav, HB_CARD/HB_TR/
   SB/SBH -> main, HB_Q/HB_TABS -> queue, HB_CTRL -> bar, HB_MENU/HB_CAP -> title), so the
   cursor position alone picks the right one. */
function hoverZone(x,y){
  if(y<TBH) return 'title';
  if(R.barY!==undefined && y>=R.barY) return 'bar';
  if(R.queue && x>=R.queue.x) return 'queue';
  if(R.main && x>=R.main.x) return 'main';
  return 'nav';
}
function repaintZone(z){
  if(z==='main') repaintMain(view==='settings');
  else if(z==='nav') repaintNavAll();
  else if(z==='queue') repaintQueue();
  else if(z==='bar') repaintBar();
  else if(z==='title') repaintTitle();
}
var firstRow=0, hoverKey='', scrollKey='', hoverZoneKey='', mx=-1, my=-1, drag=null, dragFrac=0;   // WHEEL_PX: core/props.js
// eased scrolling: animate each rendered position toward its target, repainting only the moving region
var firstRowT=0, navScrollT=0, homeScrollT=0, PL_MAXPX=0, scrollTimer=null,scrollLast=Date.now();
function scrollTick(){
  var now=Date.now(),dt=Math.max(1,Math.min(80,now-scrollLast));scrollLast=now;
  var useSpring=typeof ssAnimStepSpring==='function';
  var alpha=typeof ssReducedMotion!=='undefined'&&ssReducedMotion?1:1-Math.exp(-dt/42),mm=false,nm=false,qm=false;
  function step(key,current,target,zone){
    if(useSpring){
      var res=ssAnimStepSpring('scroll:'+key,current,target,dt,34,0.35);
      if(!res.done){if(zone==='nav')nm=true;else if(zone==='queue')qm=true;else mm=true;}
      else if(Math.abs(current-target)>=0.01){if(zone==='nav')nm=true;else if(zone==='queue')qm=true;else mm=true;}
      return res.value;
    }
    var d=target-current;if(Math.abs(d)<.5)return target;if(zone==='nav')nm=true;else if(zone==='queue')qm=true;else mm=true;return current+d*alpha;
  }
  firstRow=step('pl',firstRow,firstRowT);homeScroll=step('home',homeScroll,homeScrollT);songsScroll=step('songs',songsScroll,songsScrollT);
  searchScroll=step('search',searchScroll,searchScrollT);artScroll=step('art',artScroll,artScrollT);plScroll=step('shelf',plScroll,plScrollT);navScroll=step('nav',navScroll,navScrollT,'nav');
  ssQueueScroll=step('queue',ssQueueScroll,ssQueueScrollT,'queue');
  if(typeof ssPersonalScroll!=='undefined')ssPersonalScroll=step('personal',ssPersonalScroll,ssPersonalScrollT);
  if(typeof ssSmartScroll!=='undefined'&&view==='smart_collections')ssSmartScroll=step('smart',ssSmartScroll,ssSmartScrollT);
  if(typeof ssSettingsScroll!=='undefined'&&view==='settings')ssSettingsScroll=step('settings',ssSettingsScroll,ssSettingsScrollT);
  if((fsMode?fsView:view)==='stats')ssStatsScroll=step('stats',ssStatsScroll,ssStatsScrollT);
  if(mm){if(fsMode)repaintAll();else{repaintMain(true);if(typeof ssTouchScrollBar==='function')ssTouchScrollBar('scroll');}}
  if(nm){repaintNav();if(typeof ssTouchScrollBar==='function')ssTouchScrollBar('scrolln');}
  if(qm){repaintQueue(true);if(typeof ssTouchScrollBar==='function')ssTouchScrollBar('scrollq');}
  // one more frame after the scroll settles, so shimSettle can restart the sweep it suppressed
  if(!mm && !nm && !qm){ stopScrollAnim(); if(shimCount>0) repaintMain(); }
}
function startScrollAnim(){
  if(scrollTimer)return;
  if(typeof ssStopMeterTimer==='function')ssStopMeterTimer();
  scrollLast=Date.now();
  if(typeof ssAnimRegister==='function'){
    scrollTimer=1;
    ssAnimRegister('scroll',function(){scrollTick();});
  }else{
    scrollTimer=window.SetInterval(scrollTick,8);
  }
}
function stopScrollAnim(){
  if(!scrollTimer)return;
  if(typeof ssAnimUnregister==='function')ssAnimUnregister('scroll');
  else window.ClearInterval(scrollTimer);
  scrollTimer=null;
}

function hv(x0,y0,x1,y1){ return mx>=x0 && mx<x1 && my>=y0 && my<y1; }
var HB_PL=[], HB_TR=[], HB_CTRL=[], HB_TABS=[], HB_SEEK=null, HB_VOL=null, HB_Q=[];
var HB_CARD=[],HB_PLPLAY=[],HB_PLAYLIST_PLAY=null,HB_SONGS_PLAY=null,HB_ARTIST_PLAY=null,HB_ALBUMS=null,HB_ALBUM_BACK=null,ssPlaylistPlayDown=null,ssTrackPlayDown=null,ssRowMoreDown=null, HB_HOME=null, HB_CAP=[], HB_MENU=[], SB=null;
var navScroll=0, NAV_MAX=0, SBN=null, HB_ADDPL=null, navDropHover=false;
// deferred "scroll this playlist into view" -- only drawNav knows the row geometry, so it consumes this
var navRevealPl=-1;
function revealPlaylist(i){ navRevealPl=i; }
var plDropHover=false, HB_PLADD_FILES=null, HB_PLADD_FOLDER=null;   // empty-playlist "add songs" zone
// playlist edit: context menu, inline rename, delete confirm
var HB_DOTS=[], renameEdit=null, confirmDel=null, CONF_HB=null, RENAME_HB=null, ssPlaylistPickDown=null, ssLyricPlayDown=false;

var rightTab=typeof ssRightTab==='string'?ssRightTab:'lyrics';
var view='home', viewArtist='', viewAlbum='', artistAlbums=[], homeScroll=0, artScroll=0, artScrollT=0,ssOpenCatalog=null,ssAlbumBack=null;
// Fullscreen "chill" mode + its sub-view (default now-playing / lyrics / visualizer)
var fsMode=false, fsView='default', HB_FS=[], vizTimer=null, vizBars=[];
// Re-asserted every full paint + on_size: JSplitter can reset window.DlgCode on resize/reload.
/* Search and rename need every key, because the user is typing into them. Everywhere else the
   panel still asks for character keys, which is what lets Space reach on_char and act as
   play/pause -- without it the dialog manager swallows Space before the panel ever sees it. */
function applyKeyMode(){ try{ window.DlgCode=((typeof ssTrackInfoEditing==='function'&&ssTrackInfoEditing())||(typeof ssShortcutCapture==='string'&&!!ssShortcutCapture)||ssModal||ssPopup||fsMode||confirmDel||view==='search'||renameEdit||(view==='stats'&&ssStats.edit))?DLGC_WANTALLKEYS:(DLGC_WANTCHARS|2| (ssKeyboardFocus?1:0)); }catch(e){} }

var ssSearchSelected=false;
var searchQuery='', searchScroll=0, searchScrollT=0, searchIdx=null, searchQ2=null, searchArts=[], searchTrks=[], HB_SEARCH=null;
var HOME_MAXROW=0, SS_COLLECTION_SCROLL_MAX=0, SEARCH_MAXPX=0;
// Home "Your Playlists" horizontal shelf: pixel scroll offset + eased target, max, wheel hit-band, h-scrollbar.
var plScroll=0, plScrollT=0, HOME_PLMAX=0, HOME_SHELF_Y0=0, HOME_SHELF_Y1=0, SBH=null;
// The shelf glides freely but always *targets* a card boundary, so the leftmost card keeps its
// rounded edge instead of being cut mid-body (COL.elev against COL.base reads as a seam).
// HOME_STRIDE is published by drawHome, which is the only place the card pitch is known.
var HOME_STRIDE=0;
function snapShelf(px){ var st=HOME_STRIDE||1; return clampPx(Math.round(px/st)*st,HOME_PLMAX); }


function layout(contentOnly){
  var g=M.gap, top0=TBH+g;   // one uniform gap on every side, incl. below the title bar and above the bar
  R.barScale=ssDesktopBarScale(W,H);
  M.barH=Math.round(96*R.barScale);
  R.barY=H-M.barH;
  R.top={x:g,y:top0,bottom:R.barY-g};
  var widths=ssLayoutWidths(W);
  R.suppressed=typeof ssPaneSuppressed==='function'&&ssPaneSuppressed();
  R.navX=g; R.navW=widths.nav;
  R.queueW=widths.right; R.queueX=W-g-R.queueW;
  R.barInfoW=widths.info;R.barToolsW=widths.tools;
  R.mainX=R.navX+R.navW+(R.navW?g:0); R.mainW=R.queueX-(R.queueW>0?g:0)-R.mainX;
  var topH=R.top.bottom-R.top.y;
  R.libraryScales=ssLibraryScales(W,H);
  M.cpad=Math.round(ssLibraryPadding(W)*ssDensity);
  M.artSz=Math.round(Math.max(72*ssDensity,Math.min(110*ssDensity,topH*.25)));
  M.headH=Math.round(66*ssDensity+M.artSz);SHEAD=M.headH;
  var navTopH=Math.round(M.navTopH*R.libraryScales.nav);
  R.navTop={x:R.navX,y:top0,w:R.navW,h:navTopH};
  R.navLib={x:R.navX,y:top0+navTopH+g,w:R.navW,h:topH-navTopH-g};
  R.main={x:R.mainX,y:top0,w:R.mainW,h:topH};
  R.queue={x:R.queueX,y:top0,w:R.queueW,h:topH};
  if(contentOnly)return;
  // frameless; the title-bar strip minus our 3 buttons becomes an OS caption (drag/dbl-click)
  if(UIWizard){ try{ UIWizard.FrameStyle=3; UIWizard.MoveStyle=0; UIWizard.DisableWindowSizing=false; }catch(e){} }
  capW=-1; applyCaption();
  applyKeyMode();
}
// bitmaps are keyed by geometry; and the panel's surface is rebuilt, so the next paint must be full
var ssMiniWasActive=false,ssMiniConflict=false,ssMiniWaiting=false;
function ssSyncMiniWindow(){
  if(typeof ssMiniPlayerActive!=='function')return;
  var compact=ssCompactWindowRequested(),conflict=compact&&ssMiniDesktopOpen();
  // Queue a single native restore even when its entry resize arrives before its acknowledgement.
  if(conflict&&!ssMiniConflict&&!ssMiniRestorePending())ssSend('mini_player',{enabled:false});
  ssMiniConflict=!!conflict;
  var active=ssMiniPlayerActive();
  var waiting=compact&&!active&&ssMiniBelowDesktopSize();
  if(active===ssMiniWasActive&&waiting===ssMiniWaiting)return;
  ssMiniWaiting=waiting;
  ssMiniWasActive=active;ssKeyboardFocus='';applyKeyMode();
  if(active){
    ssStopFooterMarquee();ssStopMeterTimer();ssHideLyrics();
    W=window.Width||W;H=window.Height||H;
  }else{
    HB_MINI=[];ssMiniPressed=ssMiniHover='';ssMiniVolume=false;ssMiniProbe=-1;ssMiniTextBox=null;ssMiniStopScroll();
    if(waiting){W=window.Width;H=window.Height;}
    else if(window.Width>=400&&window.Height>=200){W=window.Width;H=window.Height;layout();dirtyAll=true;}
  }
  capW=-1;applyCaption();
}
function on_size(w,h){
  if(!(w>0&&h>0)){w=window.Width;h=window.Height;}
  ssMeterHidden=!(w>0&&h>0);if(ssMeterHidden)ssStopMeterTimer();
  if(w>0&&h>0)ssClampWindowSize(w,h);
  if(typeof ssMiniPlayerActive==='function'&&w>0&&h>0)ssSyncMiniWindow();
  if((ssMiniWasActive||ssMiniWaiting)&&w>0&&h>0){
    W=w;H=h;capW=-1;applyCaption();window.Repaint();return;
  }
  if(w<400||h<200)return;
  if(typeof ssAbortResize==='function')ssAbortResize();
  if(W!==w||H!==h){
    ssHideLyrics();
    if(typeof ssStopFsTransition==='function')ssStopFsTransition();
    if(fsMode&&typeof ssFsFullPaintUntil!=='undefined')ssFsFullPaintUntil=Date.now()+360;
    if(typeof ssReleasePaletteFrame==='function')ssReleasePaletteFrame();
    ssControlDamage=null;ssSettingsDamage=null;ssMeterFocusBox=null;
    if(typeof ssStopFooterMarquee==='function')ssStopFooterMarquee();
  }
  W=w;H=h;layout();ssDropModalImage();ssDropSceneImage();
  plCardCache={};artCardCache={};artCardN=0;skelImgs={};dirtyAll=true;ssReportLayout();window.Repaint();
}

// name/count come from the per-playlist caches, not fresh interop: this runs on every paint of the playlist view
function activePl(){ var i=plman.ActivePlaylist; return {i:i, name:i>=0?plName(i):'', count:i>=0?plCount(i):0}; }
function updateNP(){
  var m=(fb.IsPlaying||fb.IsPaused)?fb.GetNowPlaying():null;
  NP=m;ssMeterPaused=!m||fb.IsPaused;
  npTitleStr=m?TF.npTitle.EvalWithMetadb(m):'';
  npArtistStr=m?TF.npArtist.EvalWithMetadb(m):'';
}
function repaintBar(){ if(fsMode){ repaintAll(); return; } markDirty(); dirtyBar=true; window.RepaintRect(0,R.barY,W,M.barH); }

/* Only frames that actually redraw main may settle the shimmer -- a bar-only repaint (the 1Hz
   clock) would otherwise count zero skeletons and stop the animation while one is on screen. */
var ssLibraryFonts=new Map();
function ssDrawScaledLibrary(gr,draw,scale,main){
  if(!scale||scale===1){draw(gr);return;}
  var fonts=FONT,density=ssDensity,padding=M.cpad,art=M.artSz,header=M.headH;
  var scaled=ssLibraryFonts.get(scale);
  if(!scaled){
    scaled={};
    // Reserve room for two text lines without scaling every row like a page heading.
    for(var name in fonts)scaled[name]=ssFsFont(fonts[name],/^row/.test(name)?Math.min(scale,1.10):scale);
    ssLibraryFonts.set(scale,scaled);
  }
  FONT=scaled;ssDensity=scale;
  if(main){
    M.cpad=Math.round(padding*scale);
    M.artSz=Math.round(art*scale);
    M.headH=SHEAD=Math.round(header*scale);
  }
  try{draw(gr);}
  finally{FONT=fonts;ssDensity=density;M.cpad=padding;M.artSz=art;M.headH=SHEAD=header;}
}
function drawLibraryNav(gr){
  if(R.navW===0){
    HB_PL=[];HB_PERSONAL=[];HB_ADDPL=HB_SEARCH=HB_HOME=HB_ALLSONGS=HB_ALBUMS=HB_ARTISTS_NAV=HB_STATS_NAV=HB_SMART_NAV=SBN=null;
    return;
  }
  ssDrawScaledLibrary(gr,function(g){ssDrawPaneLabels(g,drawNav,COL.black);},R.libraryScales&&R.libraryScales.nav,false);
}
function drawScaledQueue(gr){
  ssDrawScaledLibrary(gr,function(g){ssDrawPaneLabels(g,drawQueue,COL.base);},R.libraryScales&&R.libraryScales.nav,false);
}
function drawMainCounted(gr){
  ssMeterCell=null;shimCount=0;if(typeof shimRects!=='undefined')shimRects=[]; gateWaiting=0;
  var scales=R.libraryScales;
  var scale=scales&&['home','songs','playlist','artist','album','albums','stats','settings','smart_collections','favorites','history','later'].indexOf(view)>=0?scales.main:1;
  if(view==='search'&&typeof ssSearchScale==='function')scale=ssSearchScale(R.main);
  ssDrawScaledLibrary(gr,function(g){ssDrawPaneLabels(g,drawMain,COL.base);},scale,view!=='search'); roundTop(gr,R.main.x,R.main.y,R.main.w);
  if(typeof ssDrawPersonalRowActions==='function')ssDrawPersonalRowActions(gr);
  roundBottom(gr,R.main.x,R.main.y,R.main.w,R.main.h);
  shimSettle();
}
function drawDesktopBar(gr){
  ssDrawScaledLibrary(gr,drawBar,R.barScale,false);
}
function ssDrawBase(gr){
  HB_DOTS=[];gr.FillSolidRect(0,0,W,H,COL.black);
  drawTitleBar(gr);drawMainCounted(gr);drawLibraryNav(gr);drawScaledQueue(gr);drawDesktopBar(gr);ssDrawResizers(gr);
}
var ssWebOnly=false;
function on_paint(gr){
  if(typeof ssWebVisible==='function'&&ssWebVisible()){
    clearDirty();
    if(!ssState||!ssState.web_frontend||!ssState.web_frontend.visible){
      gr.FillSolidRect(0,0,W,H,COL.base);
      if(ssState&&ssState.web_frontend&&ssState.web_frontend.error)
        tC(gr,'播放器加载失败，请检查 WebView2 后重启',FONT.pl,COL.text,0,0,W,H);
    }
    ssWebTitle(gr);return;
  }
  if(typeof ssMiniPlayerActive==='function'){
    ssSyncMiniWindow();
    if(ssMiniWaiting){
      gr.FillSolidRect(0,0,W,H,COL.base);
      var title=ssModal?'随机偏好':view==='settings'?'设置':fsMode?'全屏播放':
        ssMiniConflict?'正在还原窗口…':'迷你播放器';
      tC(gr,title,FONT.sect2,COL.text,0,0,W,H);
      ssDrawToast(gr);return;
    }
    if(ssMiniPlayerActive()){
      clearDirty();ssDrawMiniPlayer(gr);ssDrawToast(gr);return;
    }
  }
  var meterOnly=ssPaintFrame(gr);
  ssSyncMeterTimer();
  if(meterOnly){
    if(typeof ssDrawToast==='function')ssDrawToast(gr);
    var box=ssMeterFocusBox;
    if(ssKeyboardFocus&&box&&ssTouchesMeter({x:box.x0,y:box.y0,w:box.x1-box.x0,h:box.y1-box.y0}))ssPaintFocusBox(gr,box);
    return;
  }
  ssMeterFocusBox=null;
  if(typeof ssScheduleAccessibility==='function')ssScheduleAccessibility();
  if(ssKeyboardFocus&&ssKeyboardAvailable()){
    var focus=ssKeyboardTargets().find(function(t){return t.id===ssKeyboardFocus;});
    if(focus){ssMeterFocusBox=focus.box;ssPaintFocusBox(gr,focus.box);}
  }
  if(!ssModal&&!ssPopup&&!fsMode&&!confirmDel&&!renameEdit&&!dupPrompt&&!rgPrompt&&!(typeof ssTrackInfo!=='undefined'&&ssTrackInfo))ssDrawResizers(gr);
  if(typeof ssTrackInfo!=='undefined'&&ssTrackInfo&&typeof drawTrackInfo==='function')drawTrackInfo(gr);
  if(typeof ssDrawToast==='function')ssDrawToast(gr);
}
var ssMeterFocusBox=null;
function ssPaintFocusBox(gr,b){
  var rSm=typeof ssRad==='function'?ssRad('sm'):4;
  ssStrokeContinuousRect(gr,b.x0+1,b.y0+1,b.x1-b.x0-2,b.y1-b.y0-2,rSm,rSm,2,COL.green);
}
function ssPaintFrame(gr){
  if(!fsMode&&typeof ssPaneSuppressed==='function'){
    if(ssPaneOverride&&view!==ssPaneOverride)ssPaneOverride='';
    if(!!R.suppressed!==ssPaneSuppressed()){
      layout(true);ssDropSceneImage();dirtyAll=true;
    }
  }
  if(gr&&typeof gr.SetInterpolationMode==='function')gr.SetInterpolationMode(5);
  if(gr&&typeof gr.SetSmoothingMode==='function')gr.SetSmoothingMode(2);
  var hasTrackInfo=typeof ssTrackInfo!=='undefined'&&!!ssTrackInfo;
  // Overlay pixels and hit targets must be restored together, even for unrelated timer damage.
  var modal=ssPopup||ssModal||renameEdit||confirmDel||dupPrompt||rgPrompt||hasTrackInfo||sgMenuOpen||plSortMenuOpen;
  if(typeof ssFooterMarqueeDirty!=='undefined'&&ssFooterMarqueeDirty&&
      (modal||fsMode||ssPopupRestore||ssTransDirty||ssHasOtherPendingDamage()||
       (typeof shimDirty!=='undefined'&&shimDirty))){
    ssFooterMarqueeDirty=false;dirtyAll=true;
  }
  if(!modal&&!ssPopupRestore&&!fsMode){
    if(typeof ssPaintSettingsDamage==='function'&&ssPaintSettingsDamage(gr))return true;
    if(typeof ssPaintTransitionDamage==='function'&&ssPaintTransitionDamage(gr))return true;
    if(typeof ssPaintControlDamage==='function'&&ssPaintControlDamage(gr))return;
    if(typeof ssPaintShimDamage==='function'&&ssPaintShimDamage(gr))return true;
    if(typeof ssPaintMarqueeDamage==='function'&&ssPaintMarqueeDamage(gr))return true;
    if(ssPaintMeterDamage(gr))return true;
    if(ssSelectionDirty&&!dirtyAll&&!anyDirty()&&!ssTransDirty&&!(typeof ssFadeStart!=='undefined'&&ssFadeStart)&&ssSceneImage&&!ssModal&&!ssPopup&&!fsMode){
      ssPaintInteractions(gr);return;
    }
    if(ssHoverDirty&&!dirtyAll&&!anyDirty()&&!ssTransDirty&&!(typeof ssFadeStart!=='undefined'&&ssFadeStart)&&ssSceneImage&&!fsMode){
      ssPaintInteractions(gr);return;
    }
  }
  if(!ssPopup)ssSyncLyricPanel();
  visPlCache=null;   // one playlist scan per frame, shared by drawNav and drawHome
  gr.SetSmoothingMode(2);
  gr.SetInterpolationMode(5);   // NearestNeighbor: every DrawImage here is 1:1, so filtering is pure cost
  if(ssPopupRestore){
    ssPopupRestore=false;
    if(!dirtyAll&&!anyDirty()&&!fsMode&&!modal&&ssSceneImage){
      gr.DrawImage(ssSceneImage,0,0,W,H,0,0,W,H);
      ssPaintInteractions(gr,true);
      ssDrawResizers(gr);
      return;
    }
  }
  if(ssModal){var modalFull=dirtyAll||anyDirty();clearDirty();ssPaintModal(gr,modalFull);return ssDragging;}
  if(ssPopup){clearDirty();ssPaintPopup(gr);return;}
  var stale=anyDirty() && (Date.now()-dirtySince)>DIRTY_STALE_MS;   // see markDirty
  if(fsMode&&!ssModal){
    /* A visualizer frame changes only the bars. Redrawing the cover, the title, the seek bar and
       the whole transport underneath them 30 times a second was most of the frame's cost, so a
       frame flagged ONLY by the viz repaints just that band. Any other flag (or a paint we did not
       ask for) still takes the full path, so nothing can be left stale behind the bars. */
    var vizOnly=dirtyViz && !stale && fsView==='viz' && !dirtyAll && !dirtyBar && !dirtyMain
                && !dirtyNav && !dirtyQueue && !dirtySearch && !dirtyTitle && !dirtyFsLyrics;
    var lyricsOnly=dirtyFsLyrics && !stale && fsView==='lyrics' && !dirtyAll && !dirtyBar && !dirtyMain
                && !dirtyNav && !dirtyQueue && !dirtySearch && !dirtyTitle && !dirtyViz;
    clearDirty();
    if(typeof ssFsTransFrom!=='undefined'&&(ssFsTransFrom||Date.now()<ssFsFullPaintUntil))vizOnly=lyricsOnly=false;
    if(vizOnly){ drawVizBand(gr); return; }
    if(lyricsOnly){
      var lr=ssFsLyricsRect(W,H,ssFsStageBottom(W,H));
      if(lr&&lr.w>0&&lr.h>0){ ssPaintFsBg(gr,lr.x,lr.y,lr.w,lr.h); drawFsLyricsStage(gr,lr); return; }
    }
    HB_DOTS=[]; drawFullscreen(gr); return;
  }
  var anyPartial=dirtyBar||dirtyQueue||dirtySearch||dirtyMain||dirtyNav||dirtyTitle||dirtyPanes;
  // A partial paint skips drawOverlays, so a modal's dim backdrop would not be reapplied over the
  // region it redraws (the bar's 1 Hz repaint would flash back to full brightness). While an
  // overlay owns the screen, every paint takes the full path.
  if(hasTrackInfo&&ssSceneImage&&!dirtyAll&&!anyPartial&&!stale&&!(ssPopup||renameEdit||confirmDel||dupPrompt||rgPrompt)){
    gr.DrawImage(ssSceneImage,0,0,W,H,0,0,W,H);
    drawOverlays(gr);
    ssDrawTransitions(gr);
    return;
  }
  if(dirtyAll || !anyPartial || modal || stale || !ssSceneImage){ // full paint, or an OS/stale paint we can't scope
    clearDirty();
    if(!modal&&typeof ssCaptureTransition==='function')ssCaptureTransition();
    var baseGraphics=ssBeginScene();ssDrawBase(baseGraphics);ssEndScene(gr,baseGraphics);ssPaintInteractions(gr,true);
    if(typeof ssPaintShimOverlay==='function')ssPaintShimOverlay(gr);
    drawOverlays(gr);
    ssDrawTransitions(gr);ssDrawPopup(gr);
    return;
  }
  // partial composite: only the regions actually flagged (each drawn over live content)
  var regions=[];
  if(dirtyTitle)regions.push({x:0,y:0,w:W,h:TBH});
  if(dirtyPanes)regions.push({x:0,y:R.top.y,w:W,h:R.top.bottom-R.top.y});
  else{
    if(dirtyMain||dirtySearch)regions.push(R.main);
    if(dirtyNav)regions.push({x:R.navTop.x,y:R.navTop.y,w:R.navLib.w,h:R.navLib.y+R.navLib.h-R.navTop.y});
    if(dirtyQueue)regions.push(R.queue);
  }
  if(dirtyBar)regions.push({x:0,y:R.barY,w:W,h:M.barH});
  if(typeof ssFadeStart!=='undefined'&&ssFadeStart&&typeof ssTransRect!=='undefined'&&ssTransRect)regions.push(ssTransRect);
  if(typeof ssCaptureTransition==='function')ssCaptureTransition();
  var targetGraphics=gr;gr=ssBeginScene();
  if(dirtyTitle){ dirtyTitle=false; drawTitleBar(gr); }
  if(dirtyMain||dirtyNav||dirtyPanes) HB_DOTS=[];   // these rebuild their hover targets
  if(dirtyPanes){
    dirtyPanes=dirtyMain=dirtyNav=dirtyQueue=dirtySearch=false;
    gr.SetSmoothingMode(3);gr.FillSolidRect(0,R.top.y,W,R.top.bottom-R.top.y,COL.black);gr.SetSmoothingMode(2);
    drawMainCounted(gr);drawLibraryNav(gr);drawScaledQueue(gr);
  }
  if(dirtyMain){ dirtyMain=false; drawMainCounted(gr); }
  if(dirtyNav){ dirtyNav=false; drawLibraryNav(gr); }
  if(dirtyQueue){ dirtyQueue=false; drawScaledQueue(gr); }
  if(dirtySearch){
    dirtySearch=false;
    if(view==='search')ssDrawScaledLibrary(gr,function(g){drawSearchBox(g,R.main);},ssSearchScale(R.main),false);
  }
  if(dirtyBar){ dirtyBar=false; drawDesktopBar(gr); }
  // When multiple regions or an active transition coalesced in one Win32 paint tick,
  // blit full ssSceneImage so JSplitter's unioned rcPaint clear can NEVER show black gaps.
  ssEndScene(targetGraphics,gr,regions.length>1?null:regions);gr=targetGraphics;ssPaintInteractions(gr,regions.length>1?true:regions);
  if(typeof ssPaintShimOverlay==='function')ssPaintShimOverlay(gr);
  ssDrawTransitions(gr);
  ssDrawResizers(gr);
}

function drawMain(gr){
  if(typeof ssScrollGeometry!=='undefined'){delete ssScrollGeometry.scroll;delete ssScrollGeometry.scrollh;}
  if(typeof HB_PERSONAL_ACTIONS!=='undefined')HB_PERSONAL_ACTIONS=[];
  HB_PLPLAY=[];HB_PLAYLIST_PLAY=null;HB_SONGS_PLAY=null;HB_ARTIST_PLAY=null;HB_ALBUM_BACK=null;
  HB_CARD=[]; HB_TR=[]; SB=null; SBH=null;SS_ARTIST_HB=null;   // clear stale click targets from the previous view
  if(view!=='songs'){ HB_SG=null; SG_HB=[]; HB_RGNORM=null; }
  if(view!=='playlist'){ HB_PLSORT=null; HB_PLSORTDIR=null; PL_SORT_HB=[]; }
  applyKeyMode();
  if(view==='search') startCaret(); else stopCaret();
  var r=R.main; panelBg(gr,r,COL.base);
  if(view==='home'){ drawHome(gr,r); return; }
  if(view==='search'){ drawSearch(gr,r); return; }
  if(view==='stats'){drawStats(gr,r);return;}
  if(view==='settings'&&typeof drawSettings==='function'){drawSettings(gr,r);return;}
  if(view==='smart_collections'&&typeof drawSmartCollections==='function'){drawSmartCollections(gr,r);return;}
  if(view==='artist'||view==='album'){ssSyncCollection();drawArtist(gr,r);return;}
  if(view==='albums'){drawAlbums(gr,r);return;}
  if(view==='songs'){ drawSongs(gr,r); return; }
  if(typeof ssIsPersonal==='function'&&ssIsPersonal(view)){drawPersonal(gr,r);return;}
  drawPlaylist(gr,r);
}

/* ------------------------- input ------------------------- */
function seekFrac(x){ return HB_SEEK?clamp01((x-HB_SEEK.x)/HB_SEEK.w):0; }
function applyVol(x){ if(HB_VOL){ fb.Volume=pos2vol(clamp01((x-HB_VOL.x)/HB_VOL.w)); repaintBar(); } }
function setQueueScroll(y){if(!SS_QUEUE_SB)return;var s=SS_QUEUE_SB;ssQueueScroll=ssQueueScrollT=Math.round(sbFrac(y,s.top,s.h,s.thumbH)*s.maxPx);repaintQueue();}
function ssActivateHeaderPlay(target){
    if(target.album!==undefined)playAlbum(target.album);
    else if(target.artist!==undefined)playArtist(target.artist);
    else if(target.library)playLibrary(target.mode);
    else if(target.mode==='playlistOptions'||target.mode==='playlistQueue')ssActivatePlaylistQueue(target);
  else if(target.guid===undefined||ssPlaylistActionValid(target))playPlaylist(target.pl,target.mode);
}
function ssHeaderPlayAt(x,y){
  if(HB_ARTIST_PLAY&&inRect(x,y,HB_ARTIST_PLAY))return HB_ARTIST_PLAY;
  var button=HB_SONGS_PLAY||HB_PLAYLIST_PLAY;
  if(button&&button.options&&inRect(x,y,button.options))return button.options;
  if(button&&button.queue&&inRect(x,y,button.queue))return button.queue;
  if(button&&inRect(x,y,button))return button;
  if(button&&button.shuffle&&inRect(x,y,button.shuffle))return button.shuffle;
  return hit(HB_PLPLAY,x,y);
}
function ssRowPlayAt(x,y){
  var row=hit(HB_TR,x,y);
  if(!row||!(row.playVisible||row.playOnHover)||!(row.pgx1>row.pgx0)||x<row.pgx0||x>=row.pgx1)return null;
  if(!row.playVisible&&row.rowH!==undefined&&(row.rowY!==row.y0||row.rowY+row.rowH!==row.y1))return null;
  return row;
}
function ssRowMoreAt(x,y){
  var row=hit(HB_TR,x,y),b=row&&row.more;
  return b&&b.y0>=row.y0&&b.y1<=row.y1&&inRect(x,y,b)?row:null;
}
function ssTrackButtonPress(row){
  return {view:view,id:row.playId,pl:row.pl,item:row.item,ti:row.ti};
}
function ssSameTrackButton(press,row){
  return row&&view===press.view&&row.playId===press.id&&row.pl===press.pl&&row.item===press.item&&row.ti===press.ti;
}
function ssRepaintPressedButton(key){
  if(fsMode){
    var h=Math.round(120*ssFsTransportScale(W,H));
    window.RepaintRect(0,H-h,W,h,false);
  }else if(key==='play')repaintBar();
  else repaintMain(true);
}
function on_mouse_lbtn_down(x,y){
  if(typeof ssWebVisible==='function'&&ssWebVisible())return;
  if(typeof ssSuppressSelectionUp!=='undefined')ssSuppressSelectionUp=false;
  if(ssSearchSelected){ssSearchSelected=false;if(view==='search')repaintMain();}
  if(fsMode&&typeof ssFsWakeControls==='function')ssFsWakeControls();
  if(ssMiniWaiting)return;
  if(typeof ssMiniPlayerActive==='function'&&ssMiniPlayerActive()){
    var miniHit=hit(HB_MINI,x,y);ssMiniPressed=miniHit?miniHit.act:'';return;
  }
  if(ssKeyboardFocus){ssKeyboardFocus='';applyKeyMode();repaintAll();}
  ssPlaylistPlayDown=ssTrackPlayDown=ssRowMoreDown=null;
  ssPlaylistPickDown=null;
  ssLyricPlayDown=false;
  if(ssPopup){
    if(ssPopup.request&&!ssPopup.token){
      var menuDown=ssPopupHit(x,y);
      ssPopup.loadingPress=menuDown&&menuDown.item||null;
    }
    return;
  }
  if(typeof ssTrackInfo!=='undefined'&&ssTrackInfo)return;
  if(view==='settings'&&typeof ssSettingsMouseDown==='function'&&ssSettingsMouseDown(x,y))return;
  if(ssPointerDown(x,y)) return;
  if(fsMode){
    if(fsView==='stats'&&ssStatsPointerDown(x,y))return;
    var fsPlay=hit(HB_CTRL,x,y);
    if(fsPlay&&fsPlay.act==='play'&&typeof ssBtnPressed!=='undefined'){ssBtnPressed='play';ssRepaintPressedButton(ssBtnPressed);}
    if(HB_SEEK&&inRect(x,y,HB_SEEK)){drag='seek';dragFrac=seekFrac(x);repaintBar();}
    else if(HB_VOL&&inRect(x,y,HB_VOL)){drag='vol';applyVol(x);}
    else if(fsView==='stats'&&SB&&inRect(x,y,SB)){drag='scroll';setScroll(y);}
    return;
  }
  var barHit=hit(HB_CTRL,x,y);
  if(barHit&&barHit.act==='play'&&typeof ssBtnPressed!=='undefined'){ssBtnPressed='play';repaintBar();}
  if(confirmDel||renameEdit||sgMenuOpen||plSortMenuOpen||dupPrompt||rgPrompt) return;
  if(view==='playlist'&&typeof ssBtnPressed!=='undefined'){
    var addPill=hit([HB_PLADD_FILES,HB_PLADD_FOLDER].filter(Boolean),x,y);
    if(addPill&&addPill.animKey){ssBtnPressed=addPill.animKey;ssRepaintPressedButton(ssBtnPressed);return;}
  }
  if(view==='stats'&&ssStatsPointerDown(x,y))return;
  if(!fsMode&&view==='smart_collections'&&typeof ssSmartPointerDown==='function'&&ssSmartPointerDown(x,y))return;
  if(!fsMode&&typeof ssPersonalPointerDown==='function'&&ssPersonalPointerDown(x,y))return;
  if(!fsMode){var playTarget=ssHeaderPlayAt(x,y);if(playTarget){ssPlaylistPlayDown=playTarget;return;}}
  if(ssResizeBegin(x,y))return;
  if(!fsMode&&rightTab==='lyrics'&&typeof SS_LYRIC_PLAY!=='undefined'&&SS_LYRIC_PLAY&&inRect(x,y,SS_LYRIC_PLAY)){ssLyricPlayDown=true;return;}
  if(HB_SEEK && inRect(x,y,HB_SEEK)){ drag='seek'; dragFrac=seekFrac(x); repaintBar(); return; }
  if(HB_VOL && inRect(x,y,HB_VOL)){ drag='vol'; applyVol(x); return; }
  if(SS_QUEUE_SB&&inRect(x,y,SS_QUEUE_SB)){drag='scrollq';setQueueScroll(y);return;}
  var qHdr=!fsMode&&typeof ssQueueHeaderAt==='function'?ssQueueHeaderAt(x,y):null;if(qHdr){ssQueueHdrDown=qHdr;return;}
  var qRem=!fsMode&&typeof ssQueueRemoveAt==='function'?ssQueueRemoveAt(x,y):null;if(qRem){ssQueueRemoveDown=qRem;return;}
  var qAct=fsMode?null:ssQueueActionAt(x,y);if(qAct){ssQueueActionDown=qAct;return;}
  if(SBH && inRect(x,y,SBH)){ drag='scrollh'; setScrollH(x); return; }
  if(SBN && inRect(x,y,SBN)){ drag='scrolln'; setScrollN(y); return; }
  if(SB && inRect(x,y,SB)){ drag='scroll'; setScroll(y); return; }
  var card=hit(HB_CARD,x,y);if(card&&card.kind==='album')return;
  var moreRow=fsMode?null:ssRowMoreAt(x,y);
  if(moreRow){ssRowMoreDown=ssTrackButtonPress(moreRow);return;}
  var trackButton=fsMode?null:ssRowPlayAt(x,y);
  if(trackButton&&!utils.IsKeyPressed(17)){ssTrackPlayDown=ssTrackButtonPress(trackButton);return;}
  var navRow=!fsMode&&utils.IsKeyPressed(17)&&!hit(HB_DOTS,x,y)&&hit(HB_PL,x,y);
  if(navRow){ssPlaylistPickDown=ssPlaylistInfo(navRow.i)||{};return;}
  ssSelectionDown(x,y);
}
function on_mouse_rbtn_up(x,y){
  if(typeof ssWebVisible==='function'&&ssWebVisible())return true;
  if(ssMiniWaiting)return true;
  if(typeof ssMiniPlayerActive==='function'&&ssMiniPlayerActive())return true;
  if(ssPopup){ssClosePopup();return true;}
  if(ssModal||fsMode||typeof ssTrackInfo!=='undefined'&&ssTrackInfo) return true;
  if(confirmDel||renameEdit||dupPrompt||rgPrompt) return true;   // a modal is open: swallow
  if(NP&&rightTab==='lyrics'&&R.queue&&R.queue.w>0&&x>=R.queue.x&&x<R.queue.x+R.queue.w&&
     y>=R.queue.y&&y<R.queue.y+R.queue.h&&typeof ssState!=='undefined'&&ssState&&ssState.lyrics_policy)
    return ssLyricPolicyMenu(x,y);
  var footer=hit(HB_CTRL,x,y);
  if(footer&&footer.act==='desktop_lyrics'&&typeof ssOpenDesktopLyricsMenu==='function')return ssOpenDesktopLyricsMenu(x,y);
  var i;
  for(i=0;i<HB_TR.length;i++)if(inRect(x,y,HB_TR[i])){
    var row=HB_TR[i];
    return ssBatchTrackMenu(row,x,y);
  }
  for(i=0;i<HB_CARD.length;i++)if(HB_CARD[i].kind==='artist'&&inRect(x,y,HB_CARD[i])){ssArtistMenu(HB_CARD[i].id,x,y);ssSetContextTargets([HB_CARD[i]]);return true;}
  for(i=0;i<HB_Q.length;i++)if(inRect(x,y,HB_Q[i])&&HB_Q[i].track_id){ssOpenQueueMenu(HB_Q[i],x,y);return true;}
  for(i=0;i<HB_PL.length;i++){ if(inRect(x,y,HB_PL[i])){ openPlaylistMenu(HB_PL[i].i,x,y); return true; } }
  if(HB_ADDPL && inRect(x,y,HB_ADDPL) && typeof ssOpenNewPlaylistMenu==='function'){ ssOpenNewPlaylistMenu(x,y); return true; }
  for(i=0;i<HB_CARD.length;i++){ if(inRect(x,y,HB_CARD[i]) && HB_CARD[i].kind==='pl'){ openPlaylistMenu(HB_CARD[i].id,x,y); return true; } }
  if(typeof HB_BAR_TRACK!=='undefined'&&HB_BAR_TRACK&&inRect(x,y,HB_BAR_TRACK)&&typeof ssOpenNowPlayingMenu==='function')return ssOpenNowPlayingMenu(x,y);
  if(view==='playlist'&&typeof ssTrackClipboard!=='undefined'&&ssTrackClipboard&&
     x>=R.main.x&&x<R.main.x+R.main.w&&y>=R.main.y&&y<R.main.y+R.main.h){
    var paste=ssPasteEntry(ssPlaylistInfo(plman.ActivePlaylist));
    if(paste){ssShowPopup([paste],x,y,'',false,'context');return true;}
  }
  return false;   // elsewhere: let JSplitter's own panel menu through (Reload / Configure / Properties)
}
function playHandleList(handles,idx,route){
  var arr=[]; for(var i=0;i<handles.length;i++) arr.push(handles[i]);
  var hl=fb.CreateHandleList();
  for(i=0;i<arr.length;i++) hl.Add(arr[i]);
  var pi=plman.FindOrCreatePlaylist(route||ROUTE,true);
  try{ plman.ClearPlaylist(pi); }catch(e){}
  plman.InsertPlaylistItems(pi,0,hl,false);
  plman.ActivePlaylist=pi; invalidateItems();
  if(route===LIBRARY_ROUTE)ssSend('play',{playlist:pi,item:idx});
  else playPlaylistItem(pi,idx);
}
function playArtistTrack(block,idx){
  var al=artistAlbums[block]; if(!al) return;
  var hs=[]; for(var i=0;i<al.tracks.length;i++) hs.push(al.tracks[i].handle);
  playHandleList(hs,idx);
}
function getSearchIdx(){
  if(searchIdx)return searchIdx;
  var list=ssCatalogHandles(),i;
  var out=[];
  if(list.Count){
    var titles=TF.title.EvalWithMetadbs(list),artists=TF.artist.EvalWithMetadbs(list),albums=TF.album.EvalWithMetadbs(list),lengths=TF.len.EvalWithMetadbs(list),ly=[];
    try{ly=fb.TitleFormat('$if2(%lyrics%,$if2(%unsynced lyrics%,$if2(%unsyncedlyrics%,%syncedlyrics%)))').EvalWithMetadbs(list);}catch(e){}
    for(i=0;i<list.Count;i++)out.push({id:ssTrackID(list[i]),h:list[i],title:titles[i],artist:artists[i],album:albums[i],len:lengths[i],lyrics:ly[i]||'',key:(titles[i]+' '+artists[i]+' '+albums[i]).toLowerCase()});
  }
  searchIdx=out;return out;
}

function computeSearch(){
  var q=searchQuery.trim().toLowerCase();
  if(q===searchQ2) return;
  searchQ2=q; searchArts=[]; searchTrks=[];ssScheduleSearch(q);
  if(!q) return;
  var arts=getArtistList(), i;
  for(i=0;i<arts.length && searchArts.length<24;i++){ if(arts[i].name.toLowerCase().indexOf(q)>=0) searchArts.push(arts[i]); }
  var idx=getSearchIdx(), cnt=0;
  for(i=0;i<idx.length && cnt<150;i++){ if(idx[i].key.indexOf(q)>=0){ searchTrks.push(idx[i]); cnt++; } }
}
function ssSeekPlayback(frac){
  if((fb.IsPlaying||fb.IsPaused)&&fb.PlaybackLength>0){fb.PlaybackTime=fb.PlaybackLength*frac;return;}
  var res=typeof ssResumeTrack==='function'?ssResumeTrack():null;
  if(!res||!res.id)return;
  var dur=Number(res.duration)||0,sec=Math.max(0,Math.min(dur,dur*frac));
  res.seconds=sec;
  var request={track_id:res.id,tracks:[res.id],seconds:sec,resume:true};
  if(typeof res.playlist==='string'&&res.playlist){
    request.source_guid=res.playlist;
    if(Number.isInteger(res.item)&&res.item>=0)request.source_item=res.item;
  }
  ssSend('play_match',request);
}
function doCtrl(act,button){
  if(act==='show_source'){ssSetRightPane('queue',true);return;}
  if(fsMode&&(act==='lyrics'||act==='viz')){doFsAct(act);return;}
  if(act==='lyrics'||act==='queue'){ssSetRightPane(act,!(ssRightOpen&&rightTab===act&&R.queue&&R.queue.w>0));return;}
  if(act==='desktop_lyrics'){ssDesktopLyricsToggle('enabled');return;}
  else if(act==='favorite')ssPersonalNow('favorites');
  else if(act==='later')ssPersonalNow('later');
  else if(act==='play') ssPlayOrPause();
  else if(act==='next') ssSend('next');
  else if(act==='prev'){
    var resPrev=!NP&&typeof ssResumeTrack==='function'?ssResumeTrack():null;
    if(resPrev&&resPrev.id){
      var prevPl=ssState&&ssState.playlists&&ssState.playlists.find(function(p){return p.guid===resPrev.playlist;});
      if((Number(resPrev.seconds)||0)>3)ssSeekPlayback(0);
      else if(prevPl&&typeof resPrev.item==='number'&&resPrev.item>0&&!(typeof isHiddenPl==='function'&&isHiddenPl(prevPl.name)))ssSend('play',{playlist:prevPl.index,item:resPrev.item-1});
      else ssSend('previous');
    }else ssSend('previous');
  }
  else if(act==='playback_mode') ssShowPlaybackModes(Math.max(8,W-320),R.barY,button);
  else if(act==='preference') ssOpen();
  else if(act==='output') ssShowOutputs(Math.max(0,W-350),R.barY,button);
  else if(act==='scan_pause') ssSend('scan_pause',{paused:!(ssState&&ssState.scan&&ssState.scan.paused)});
  else if(act==='scan_retry') ssSend('scan_retry');
  else if(act==='restart') ssSend('restart');
  else if(act==='mini_player'){
    if(view==='settings'){
      if(typeof ssSettingsAnimStop==='function')ssSettingsAnimStop();
      view=typeof ssSettingsBackView==='string'&&ssSettingsBackView?ssSettingsBackView:'home';
    }
    ssSend('mini_player',{enabled:true});return;
  }
  else if(act==='fullscreen'){if(fsMode)exitFullscreen();else enterFullscreen();return;}
  repaintAll();
}
var ssQueueHdrDown=null;
function on_mouse_lbtn_up(x,y){
  if(typeof ssWebVisible==='function'&&ssWebVisible()){
    var caption=hit(HB_CAP,x,y);
    if(caption)ssWindowControl(caption.act);
    return;
  }
  if(typeof ssSuppressSelectionUp!=='undefined'&&ssSuppressSelectionUp){ssSuppressSelectionUp=false;return;}
  if(ssMiniWaiting)return;
  if(typeof ssMiniPlayerActive==='function'&&ssMiniPlayerActive()){
    var miniHit=hit(HB_MINI,x,y),pressed=ssMiniPressed;
    ssMiniPressed='';
    if(pressed==='seek'||(miniHit&&miniHit.act===pressed))ssMiniAction(pressed,x);
    ssMiniProbe=-1;ssRepaintMiniSeek();
    return;
  }
  var prevBtnPressed=typeof ssBtnPressed!=='undefined'?ssBtnPressed:'';
  if(prevBtnPressed){ssBtnPressed='';ssRepaintPressedButton(prevBtnPressed);}
  var playlistPressed=ssPlaylistPlayDown,trackPressed=ssTrackPlayDown,queuePressed=ssQueueActionDown,queueRemovePressed=typeof ssQueueRemoveDown!=='undefined'?ssQueueRemoveDown:null,queueHdrPressed=ssQueueHdrDown,morePressed=ssRowMoreDown;
  var playlistPick=ssPlaylistPickDown;ssPlaylistPickDown=null;
  var lyricPlay=ssLyricPlayDown;ssLyricPlayDown=false;
  ssPlaylistPlayDown=ssTrackPlayDown=ssQueueActionDown=ssQueueHdrDown=ssRowMoreDown=null;
  if(typeof ssQueueRemoveDown!=='undefined')ssQueueRemoveDown=null;
  if(ssRecycleClick(x,y))return;
  if(typeof ssTrackInfoClick==='function'&&ssTrackInfoClick(x,y))return;
  if(!fsMode&&!trackPressed&&!ssPopup&&!ssModal&&SS_ARTIST_HB&&inRect(x,y,SS_ARTIST_HB)){ssArtistMenu(viewArtist,x,y);return;}
  if(ssResizeEnd(x,y))return;
  if(ssPopupClick(x,y))return;
  if(ssPointerUp(x,y)) return;
  if(typeof ssStatsPointerUp==='function'&&ssStatsPointerUp(x,y))return;
  var t;
  if(fsMode){
    if(drag==='seek'){ssSeekPlayback(dragFrac);drag=null;repaintAll();return;}
    if(drag==='vol'||drag==='scroll'){drag=null;return;}
    if(HB_VIZ&&inRect(x,y,HB_VIZ)){ssShowVizStyles(HB_VIZ);return;}
    if((t=hit(HB_FS,x,y)))doFsAct(t.act,t.album);
    else if((t=hit(HB_CTRL,x,y)))doCtrl(t.act,t);
    return;
  }
  if(typeof ssSmartPointerUp==='function'&&ssSmartPointerUp(x,y))return;
  if(typeof ssPersonalPointerUp==='function'&&ssPersonalPointerUp(x,y))return;
  if(lyricPlay){
    if(!fsMode&&!NP&&rightTab==='lyrics'&&R.queue&&R.queue.w>0&&SS_LYRIC_PLAY&&inRect(x,y,SS_LYRIC_PLAY))doCtrl('play');
    return;
  }
  if(playlistPick){
    var navRow=!fsMode&&!ssModal&&!drag&&hit(HB_PL,x,y), info=navRow&&ssPlaylistInfo(navRow.i);
    if(info&&info.guid===playlistPick.guid&&!hit(HB_DOTS,x,y)){
      if(ssPickedPlaylists.has(info.guid))ssPickedPlaylists.delete(info.guid);
      else ssPickedPlaylists.add(info.guid);
      repaintNav();
    }
    return;
  }
  if(morePressed){
    var moreAgain=fsMode?null:ssRowMoreAt(x,y);
    if(!drag&&!ssModal&&!ssPopup&&ssSameTrackButton(morePressed,moreAgain))ssBatchTrackMenu(moreAgain,moreAgain.more.x0,moreAgain.more.y1);
    return;
  }
  if(queueHdrPressed){
    var hdrAgain=!fsMode&&typeof ssQueueHeaderAt==='function'?ssQueueHeaderAt(x,y):null;
    if(!drag&&!ssModal&&hdrAgain&&hdrAgain.act===queueHdrPressed.act&&typeof ssActivateQueueHeader==='function')ssActivateQueueHeader(hdrAgain);
    return;
  }
  if(queueRemovePressed){
    var remAgain=!fsMode&&typeof ssQueueRemoveAt==='function'?ssQueueRemoveAt(x,y):null;
    if(!drag&&!ssModal&&remAgain&&remAgain.scope===queueRemovePressed.scope&&
       remAgain.queueIndex===queueRemovePressed.queueIndex&&remAgain.track_id===queueRemovePressed.track_id&&
       typeof ssRemoveQueueRow==='function'&&ssRemoveQueueRow(remAgain))repaintQueue();
    return;
  }
  if(queuePressed){
    var again=fsMode?null:ssQueueActionAt(x,y);
    if(!drag&&!ssModal&&again&&again.scope===queuePressed.scope&&
       again.queueIndex===queuePressed.queueIndex&&again.track_id===queuePressed.track_id)ssOpenQueueMenu(again,again.more.x0,again.more.y1);
    return;
  }
  if(typeof ssSelectOwner!=='undefined'&&ssSelectOwner&&ssSelectionUp(x,y))return;
  if(playlistPressed){
    if(drag||fsMode||ssPopup||ssModal||!inRect(x,y,playlistPressed))return;
    var target=ssHeaderPlayAt(x,y);
    if(!target||target.mode!==playlistPressed.mode||target.guid!==playlistPressed.guid||target.pl!==playlistPressed.pl||target.library!==playlistPressed.library||
       target.artist!==playlistPressed.artist||target.album!==playlistPressed.album)return;
    ssActivateHeaderPlay(target);
    return;
  }
  if(ssSelectionUp(x,y))return;
  if(trackPressed){
    var rowButton=ssRowPlayAt(x,y);
    if(!fsMode&&!drag&&!ssModal&&!ssPopup&&!utils.IsKeyPressed(17)&&ssSameTrackButton(trackPressed,rowButton))playRow(rowButton);
    return;
  }
  // ---- modal overlays first ----
  if(dupPrompt){
    if(DUP_HB && inRect(x,y,DUP_HB.skip)) dupSkip(); else dupKeep();   // "Add anyway"/outside: leave as-is
    return;
  }
  if(rgPrompt){
    if(RG_HB && inRect(x,y,RG_HB.scan)){ rgConfirmScan(); return; }
    rgPrompt=null; repaintAll(); return;      // cancel / click outside
  }
  if(confirmDel){
    if(CONF_HB && inRect(x,y,CONF_HB.del)){ doDeletePlaylist(confirmDel.pl); return; }
    confirmDel=null; repaintAll(); return;   // cancel / click outside
  }
  if(renameEdit){
    if(RENAME_HB){
      if(inRect(x,y,RENAME_HB.save)){ if(RENAME_HB.canSave) commitRename(); return; }
      if(inRect(x,y,RENAME_HB.cancel)){ cancelRename(); return; }
      if(inRect(x,y,RENAME_HB.panel)) return;     // click inside the dialog: keep it open
    }
    cancelRename(); return;                        // click on backdrop: dismiss
  }
  if((t=hit(HB_DOTS,x,y))){ openPlaylistMenu(t.pl,t.mx,t.my); return; }
  if(drag==='seek'){ ssSeekPlayback(dragFrac); drag=null; repaintAll(); return; }
  if(drag==='vol'){ drag=null; return; }
  if(drag==='scroll'||drag==='scrollh'||drag==='scrolln'||drag==='scrollq'){
    var wasH=(drag==='scrollh'); drag=null;
    if(wasH){ plScrollT=snapShelf(plScroll); startScrollAnim(); }   // release the thumb -> settle on a boundary
    repaintAll(); return;
  }
  // an open dropdown is modal-ish: any click either picks an item or closes it
  if(sgMenuOpen){
    if((t=hit(SG_HB,x,y))){ setSongsGroup(t.v); return; }
    sgMenuOpen=false; repaintAll(); return;
  }
  if(HB_SG && inRect(x,y,HB_SG)){ sgMenuOpen=true; repaintAll(); return; }
  if(HB_RGNORM && inRect(x,y,HB_RGNORM)){ rgToggle(); return; }
  if(plSortMenuOpen){
    if((t=hit(PL_SORT_HB,x,y))){ setPlSort(t.v); return; }
    plSortMenuOpen=false; repaintAll(); return;
  }
  if(HB_PLSORT && inRect(x,y,HB_PLSORT)){ plSortMenuOpen=true; repaintAll(); return; }
  if(HB_PLSORTDIR && inRect(x,y,HB_PLSORTDIR)){ togglePlSortDir(); return; }
  if(y<TBH){
    if(typeof HB_TOP_ACTIONS!=='undefined'&&(t=hit(HB_TOP_ACTIONS,x,y))){
      if(t.act==='appearance'){var nextMode=(typeof SS_APPEARANCE!=='undefined'&&SS_APPEARANCE==='dark')?'light':'dark';ssSend('theme_appearance',{appearance:nextMode});}
      else if(t.act==='mini')ssSend('mini_player',{enabled:true});
      else if(t.act==='resumeWeb')ssWebResume();
      else if(t.act==='settings'&&typeof ssOpenSettings==='function')ssOpenSettings(false);
      return;
    }
    if((t=hit(HB_MENU,x,y))){ openMenu(t.root,t.mx,TBH); return; }
    if((t=hit(HB_CAP,x,y)))ssWindowControl(t.act);
    return;
  }
  if(view==='settings'&&typeof ssSettingsClick==='function'){if(ssSettingsClick(x,y))return;if(typeof ssSettingsDown!=='undefined'&&ssSettingsDown){ssSettingsDown='';if(typeof repaintMain==='function')repaintMain();}}
  if(typeof ssLyricStatusBox!=='undefined'&&ssLyricStatusBox&&NP&&rightTab==='lyrics'&&inRect(x,y,ssLyricStatusBox)){
    ssLyricPolicyMenu(x,y);return;
  }
  if((t=hit(HB_TABS,x,y))){ssSetRightPane(t.tab,true);return;}
  if((t=hit(HB_CTRL,x,y))){ doCtrl(t.act,t); return; }
  if(HB_HOME && inRect(x,y,HB_HOME)){ ssAdvanceHomeRecommendation(); view='home'; repaintAll(); return; }
  if(view==='home'&&typeof ssHomeActionAt==='function'&&(t=ssHomeActionAt(x,y))){ssActivateHomeAction(t);return;}
  if(ssActivateLibraryAt(x,y))return;
  if((t=hit(HB_PL,x,y))){ ssPickedPlaylists.clear(); plman.ActivePlaylist=t.i; firstRow=firstRowT=0; view='playlist'; repaintAll(); return; }
  if((t=hit(HB_Q,x,y)))return;
  // Keep the lyric hit and legacy row action for lists with a hover-only play glyph.
  if((t=hit(HB_TR,x,y))){
    if(utils.IsKeyPressed(17))return;
    if((t.srch&&searchTrks[t.idx].reason==='歌词')||(!t.playVisible&&!t.playOnHover&&t.pgx1!==undefined&&x>=t.pgx0&&x<t.pgx1))playRow(t);
    return;
  }
}
function ssSearchBrowseAt(x,y){
  return view==='search'&&typeof HB_SEARCH_BROWSE!=='undefined'&&HB_SEARCH_BROWSE&&inRect(x,y,HB_SEARCH_BROWSE);
}
function ssActivateLibraryAt(x,y){
  if(ssSearchBrowseAt(x,y)){ssActivateHomeAction(HB_SEARCH_BROWSE);applyKeyMode();return true;}
  var t;
  if(typeof HB_ARTISTS_NAV!=='undefined'&&HB_ARTISTS_NAV&&inRect(x,y,HB_ARTISTS_NAV)){view='songs';setSongsGroup('artist');songsScroll=songsScrollT=0;repaintAll();return true;}
  if(typeof HB_STATS_NAV!=='undefined'&&HB_STATS_NAV&&inRect(x,y,HB_STATS_NAV)){ssStatsOpen();return true;}
  if(typeof HB_SMART_NAV!=='undefined'&&HB_SMART_NAV&&inRect(x,y,HB_SMART_NAV)){if(typeof ssOpenSmartCollections==='function')ssOpenSmartCollections();return true;}
  if(HB_SEARCH && inRect(x,y,HB_SEARCH)){ view='search'; repaintAll(); return true; }
  if(HB_ALBUMS&&inRect(x,y,HB_ALBUMS)){if(view!=='albums'){view='albums';artScroll=artScrollT=0;}repaintAll();return true;}
  if(HB_ALBUM_BACK&&inRect(x,y,HB_ALBUM_BACK)){ssBackFromAlbum();repaintAll();return true;}
  if(HB_ALLSONGS && inRect(x,y,HB_ALLSONGS)){ if(view!=='songs'){ view='songs'; songsScroll=songsScrollT=0; } if(songsGroup==='artist')setSongsGroup('none'); repaintAll(); return true; }
  if(typeof HB_PERSONAL!=='undefined'&&(t=hit(HB_PERSONAL,x,y))){ssOpenPersonal(t.kind);return true;}
  if(HB_ADDPL && inRect(x,y,HB_ADDPL)){
    if(typeof ssCreateSmartFolderPlaylist==='function'&&typeof ssState!=='undefined'&&ssState&&ssState.version===1){
      ssCreateSmartFolderPlaylist();return true;
    }
    var np=createNewPlaylist(); plman.ActivePlaylist=np; revealPlaylist(np); firstRow=firstRowT=0; view='playlist'; repaintAll(); return true;
  }
  if(HB_PLADD_FILES && inRect(x,y,HB_PLADD_FILES)){ addFilesToPl(plman.ActivePlaylist); return true; }
  if(HB_PLADD_FOLDER && inRect(x,y,HB_PLADD_FOLDER)){ addFolderToPl(plman.ActivePlaylist); return true; }
  if((t=hit(HB_CARD,x,y))){
    if(t.kind==='pl'){ plman.ActivePlaylist=t.id; firstRow=firstRowT=0; view='playlist'; }
    else if(t.kind==='home-track'){ssPlayCollection('play_album',[{tracks:[t.track]}]);return true;}
    else if(t.kind==='album')ssOpenAlbum(t.id);
    else loadArtist(t.id);
    repaintAll(); return true;
  }
  return false;
}
function playRow(t){
  if(t.personal){ssEnqueueRow(t);}
  else if(t.srch){ssPlaySearchHit(t.idx);}
  else if(t.songs) playSongsRow(t.ti);
  else if(t.lib) playArtistTrack(t.block,t.idx);
  else playPlaylistItem(t.pl,t.item);
  repaintAll();
}
// Double-click inserts this song at the head of the user queue and starts it.
function on_mouse_lbtn_dblclk(x,y){
  if(typeof ssWebVisible==='function'&&ssWebVisible())return;
  if(ssMiniWaiting)return;
  if(typeof ssMiniPlayerActive==='function'&&ssMiniPlayerActive())return;
  if(typeof ssTrackInfo!=='undefined'&&ssTrackInfo)return;
  if(ssPopup||ssModal||fsMode||utils.IsKeyPressed(17)||ssRowPlayAt(x,y))return;
  if(view==='settings'&&typeof ssSettingsMouseDown==='function'&&ssSettingsMouseDown(x,y))return;
  if(ssRowMoreAt(x,y)||ssQueueActionAt(x,y)||(typeof ssQueueRemoveAt==='function'&&ssQueueRemoveAt(x,y))||(typeof ssQueueHeaderAt==='function'&&ssQueueHeaderAt(x,y)))return;
  if(fsMode||confirmDel||renameEdit||sgMenuOpen||plSortMenuOpen||dupPrompt||rgPrompt) return;
  if(typeof ssPersonalActionAt==='function'&&ssPersonalActionAt(x,y))return;
  var t=hit(HB_TR,x,y);
  if(t&&!(t.srch&&searchTrks[t.idx].reason==='歌词')) ssEnqueueRow(t);
  else if(!t&&(t=hit(HB_Q,x,y))){rightTab='queue';if(t.scope==='priority')playQueueItem(t.queueIndex);else if(t.track_id)ssSend('play_id',{track_id:t.track_id});else playQueueNext(t.pl,t.item);repaintAll();}
}
function hoverSig(x,y){
  if(!fsMode){
    if(view==='home'&&typeof ssHomeActionAt==='function'){var homeAction=ssHomeActionAt(x,y);if(homeAction)return homeAction.focus;}
    if(typeof HB_ARTISTS_NAV!=='undefined'&&HB_ARTISTS_NAV&&inRect(x,y,HB_ARTISTS_NAV))return 'artists-nav';
    if(typeof HB_STATS_NAV!=='undefined'&&HB_STATS_NAV&&inRect(x,y,HB_STATS_NAV))return 'stats-nav';
    if(typeof HB_SMART_NAV!=='undefined'&&HB_SMART_NAV&&inRect(x,y,HB_SMART_NAV))return 'smart-nav';
  }
  if(!fsMode){
    var header=HB_SONGS_PLAY||HB_PLAYLIST_PLAY;
    if(header&&header.options&&inRect(x,y,header.options))return 'playlist-options-header';
    if(header&&header.queue&&inRect(x,y,header.queue))return 'playlist-queue-header';
    if(header&&header.shuffle&&inRect(x,y,header.shuffle))return 'shuffle-play-header';
    if(HB_ARTIST_PLAY&&inRect(x,y,HB_ARTIST_PLAY))return 'artist-play-header';
    if(HB_SONGS_PLAY&&inRect(x,y,HB_SONGS_PLAY))return 'library-play-header';
    if(HB_PLAYLIST_PLAY&&inRect(x,y,HB_PLAYLIST_PLAY))return 'playlist-play-header';
    var playlistPlay=hit(HB_PLPLAY,x,y);
    if(playlistPlay)return 'playlist-play-'+playlistPlay.pl;
  }
  var i;
  if(fsMode){
    if(HB_VIZ && inRect(x,y,HB_VIZ)) return 'vzb';
    if((i=hitIdx(HB_FS,x,y))>=0) return 'f'+i;      // fullscreen icons: hover feedback, same as anywhere
    if((i=hitIdx(HB_CTRL,x,y))>=0)return 'ctrl'+i;
    if(fsView==='stats'&&(i=hitIdx(HB_STATS,x,y))>=0)return 'stats'+i;
    return '';
  }
  if(typeof ssTrackInfo!=='undefined'&&ssTrackInfo){ i=hitIdx(HB_TRACK_INFO,x,y); return i<0?'ti':('ti'+i); }
  if(dupPrompt){ if(DUP_HB){ if(inRect(x,y,DUP_HB.skip)) return 'dps'; if(inRect(x,y,DUP_HB.keep)) return 'dpk'; } return 'dp'; }
  if(renameEdit){ if(RENAME_HB){ if(inRect(x,y,RENAME_HB.save)) return 'rns'; if(inRect(x,y,RENAME_HB.cancel)) return 'rnc'; } return 'rn'; }
  if(rgPrompt){ if(RG_HB){ if(inRect(x,y,RG_HB.scan)) return 'rgs'; if(inRect(x,y,RG_HB.cancel)) return 'rgc'; } return 'rg'; }
  if(confirmDel){ if(CONF_HB && inRect(x,y,CONF_HB.del)) return 'cfd'; if(CONF_HB && inRect(x,y,CONF_HB.cancel)) return 'cfc'; return 'cf'; }
  if(sgMenuOpen){ i=hitIdx(SG_HB,x,y); return (i<0)?'sg':('sg'+i); }
  if(plSortMenuOpen){ i=hitIdx(PL_SORT_HB,x,y); return (i<0)?'ps':('ps'+i); }
  if((i=hitIdx(HB_DOTS,x,y))>=0) return 'd'+i;
  if(y<TBH){
    if(typeof HB_TOP_ACTIONS!=='undefined'&&(i=hitIdx(HB_TOP_ACTIONS,x,y))>=0) return 'topa'+i;
    if((i=hitIdx(HB_MENU,x,y))>=0) return 'mnu'+i;
    if((i=hitIdx(HB_CAP,x,y))>=0)return 'cap'+i;
    return '';
  }
  if(view==='settings'&&typeof HB_SETTINGS!=='undefined'&&(i=hitIdx(HB_SETTINGS,x,y))>=0) return 'set'+i;
  if(typeof SS_QUEUE_SB!=='undefined'&&SS_QUEUE_SB&&inRect(x,y,SS_QUEUE_SB))return 'sbq';
  if(SBH && inRect(x,y,SBH)) return 'sbh';
  if(SBN && inRect(x,y,SBN)) return 'sbn';
  if(HB_ADDPL && inRect(x,y,HB_ADDPL)) return 'addpl';
  if(HB_PLADD_FILES && inRect(x,y,HB_PLADD_FILES)) return 'pladdf';
  if(HB_PLADD_FOLDER && inRect(x,y,HB_PLADD_FOLDER)) return 'pladdd';
  if(HB_ALLSONGS && inRect(x,y,HB_ALLSONGS)) return 'als';
  if(HB_ALBUMS&&inRect(x,y,HB_ALBUMS))return 'albums-nav';
  if(HB_ALBUM_BACK&&inRect(x,y,HB_ALBUM_BACK))return 'album-back';
  if(typeof HB_PERSONAL!=='undefined'&&(i=hitIdx(HB_PERSONAL,x,y))>=0)return 'personal-nav-'+i;
  if(SS_ARTIST_HB && inRect(x,y,SS_ARTIST_HB))return 'artistverify';
  if(HB_SG && inRect(x,y,HB_SG)) return 'sgb';
  if(HB_RGNORM && inRect(x,y,HB_RGNORM)) return 'nzb';
  if(HB_PLSORT && inRect(x,y,HB_PLSORT)) return 'psb';
  if(HB_PLSORTDIR && inRect(x,y,HB_PLSORTDIR)) return 'psd';
  if(view==='stats'){var iStats=hitIdx(HB_STATS,x,y);if(iStats>=0)return 'stats-'+iStats;}
  if(view==='smart_collections'&&typeof HB_SMART_ACTIONS!=='undefined'){var iSmart=hitIdx(HB_SMART_ACTIONS,x,y);if(iSmart>=0)return 'smart-'+iSmart;}
  if(SB && inRect(x,y,SB)) return 'sb';
  if((i=hitIdx(HB_CTRL,x,y))>=0) return 'c'+i;
  if((i=hitIdx(HB_TABS,x,y))>=0) return 't'+i;
  if(!fsMode&&rightTab==='lyrics'){
    if(typeof SS_LYRIC_PLAY!=='undefined'&&SS_LYRIC_PLAY&&inRect(x,y,SS_LYRIC_PLAY))return 'lyrics-play';
    if(typeof ssLyricStatusBox!=='undefined'&&ssLyricStatusBox&&inRect(x,y,ssLyricStatusBox))return 'lyrics-status';
    if(typeof SS_LYRIC_BTN!=='undefined'&&SS_LYRIC_BTN&&inRect(x,y,SS_LYRIC_BTN))return 'lyrics-component';
  }
  if(HB_HOME && inRect(x,y,HB_HOME)) return 'h';
  if(ssSearchBrowseAt(x,y))return 'search-browse';
  if(HB_SEARCH && inRect(x,y,HB_SEARCH)) return 's';
  if((i=hitIdx(HB_CARD,x,y))>=0) return 'k'+i;
  if((i=hitIdx(HB_PL,x,y))>=0) return 'p'+HB_PL[i].i;
  if(rightTab==='queue'&&typeof HB_QUEUE_HDR!=='undefined'&&(i=hitIdx(HB_QUEUE_HDR,x,y))>=0)return 'qhdr-'+i;
  if((i=hitIdx(HB_Q,x,y))>=0){
    var row=HB_Q[i];
    return 'q'+i+(row.remove&&inRect(x,y,row.remove)?'-remove':row.more&&inRect(x,y,row.more)?'-more':'');
  }
  if((i=hitIdx(HB_TR,x,y))>=0){
    if(ssRowMoreAt(x,y))return 'r'+i+'-more';
    if(ssRowPlayAt(x,y))return 'r'+i+'-play';
    var favorite=HB_TR[i].favoriteAction;
    return 'r'+i+(favorite&&inRect(x,y,favorite)?'-favorite':'');
  }
  return '';
}
function on_mouse_move(x,y,mask){
  if(typeof ssWebVisible==='function'&&ssWebVisible()){mx=x;my=y;window.RepaintRect(0,0,W,ssWebTitleHeight());return;}
  if(ssMiniWaiting)return;
  mx=x; my=y;
  if(ssModal&&ssDragging){ssPointerMove(x,y);return;}
  if(fsMode&&typeof ssFsWakeControls==='function')ssFsWakeControls();
  if(typeof ssMiniPlayerActive==='function'&&ssMiniPlayerActive()){ssMiniMove(x,y);return;}
  if(ssResizeMove(x,y))return;
  if(ssPopupMove(x,y))return;
  if(ssPointerMove(x,y)) return;
  if(drag==='seek'){ dragFrac=seekFrac(x); repaintBar(); return; }
  if(drag==='vol'){ applyVol(x); return; }
  if(drag==='scroll'){ setScroll(y); return; }
  if(drag==='scrollh'){ setScrollH(x); return; }
  if(drag==='scrolln'){ setScrollN(y); return; }
  if(drag==='scrollq'){setQueueScroll(y);return;}
  if(fsMode){
    var fullSig=hoverSig(x,y);
    if(fullSig!==hoverKey){hoverKey=fullSig;repaintAll();}
    return;
  }
  if(typeof ssTrackInfo!=='undefined'&&ssTrackInfo){
    var tiSig=hoverSig(x,y);
    if(tiSig!==hoverKey){
      hoverKey=tiSig;
      if(typeof ssTrackInfoRepaint==='function')ssTrackInfoRepaint(true);
    }
    return;
  }
  if(ssSelectionMove(x,y,mask))return;
  if(typeof ssUpdateControlHover==='function')ssUpdateControlHover();
  var sig=hoverSig(x,y), sk=scrollSection(x,y), z=hoverZone(x,y);
  if(sig!==hoverKey || sk!==scrollKey){   // sk change reveals/hides the section scrollbar
    var localSig=/^(r\d+(?:-(?:favorite|more|play))?|q\d+(?:-(?:more|remove))?|sb[hqn]?|)$/;
    var localOnly=localSig.test(sig)&&localSig.test(hoverKey);
    var rowChanged=sig!==hoverKey&&(/^[rq]\d/.test(sig)||/^[rq]\d/.test(hoverKey));
    var skChanged=sk!==scrollKey; hoverKey=sig; scrollKey=sk; var settingsHandled=view==='settings'&&!skChanged&&z==='main'&&hoverZoneKey==='main'&&typeof ssSettingsHoverChange==='function'&&ssSettingsHoverChange(sig); if(view==='settings'&&!settingsHandled&&typeof ssSettingsHoverChange==='function')ssSettingsHoverChange(z==='main'?sig:'');

    // an overlay owns the whole screen and on_paint forces a full paint while one is open
    if(fsMode||renameEdit||confirmDel||dupPrompt||rgPrompt||sgMenuOpen||plSortMenuOpen||(typeof ssTrackInfo!=='undefined'&&ssTrackInfo)) repaintAll();
    else if(settingsHandled){}
    else if(localOnly&&!fsMode&&ssSceneImage){if(rowChanged)ssRequestRowHover();}
    else { repaintZone(hoverZoneKey); if(z!==hoverZoneKey) repaintZone(z); }   // clear the old highlight, then draw the new
  }
  hoverZoneKey=z;
}
// which scrollable section the cursor is over (so entering/leaving reveals the hover scrollbar even over gaps)
function scrollSection(x,y){
  if(R.queue&&rightTab==='queue'&&x>=R.queue.x&&x<R.queue.x+R.queue.w&&y>=R.queue.y&&y<R.queue.y+R.queue.h)return 'queue';
  if(R.navLib && x>=R.navLib.x && x<R.navLib.x+R.navLib.w && y>=R.navLib.y && y<R.navLib.y+R.navLib.h) return 'nav';
  if(R.main && x>=R.main.x && x<R.main.x+R.main.w+16 && y>=R.main.y && y<R.main.y+R.main.h){
    if(view==='home') return (y>=HOME_SHELF_Y0 && y<HOME_SHELF_Y1+16)?'shelf':'arts';
    if(view==='playlist') return 'pl';
    if(view==='songs') return 'songs';
    if(view==='search') return 'srch';
    if(view==='stats')return 'stats';
    if(view==='artist'||view==='albums'||view==='album')return 'collection';
    if(view==='smart_collections')return 'smart';
    if(typeof ssIsPersonal==='function'&&ssIsPersonal(view))return 'personal';
  }
  return '';
}
function on_mouse_leave(){
  if(typeof ssMiniPlayerActive==='function'&&ssMiniPlayerActive()){mx=my=-1;ssMiniMove(-1,-1);return;}
  if(typeof ssTrackInfo!=='undefined'&&ssTrackInfo){
    mx=-1;my=-1;
    if(hoverKey!==''){hoverKey='';if(typeof ssTrackInfoRepaint==='function')ssTrackInfoRepaint(true);}
    return;
  }
  ssMenuLeave();
  if(typeof ssBtnPressed!=='undefined'&&ssBtnPressed){var button=ssBtnPressed;ssBtnPressed='';ssRepaintPressedButton(button);}
  mx=-1; my=-1; if(typeof ssSettingsMouseLeave==='function')ssSettingsMouseLeave();
  if(typeof ssUpdateControlHover==='function')ssUpdateControlHover();
  if(fsMode){if(hoverKey){hoverKey='';repaintAll();}return;}
  if(hoverKey!==''||scrollKey!==''){
    var wasRow=/^(?:r\d+(?:-favorite)?|q\d+)$/.test(hoverKey),wasRail=/^(?:sb[hqn]?)?$/.test(hoverKey);hoverKey=''; scrollKey='';
    if(renameEdit||confirmDel||dupPrompt||rgPrompt||sgMenuOpen||plSortMenuOpen||(typeof ssTrackInfo!=='undefined'&&ssTrackInfo)) repaintAll();
    else if(wasRow&&ssSceneImage&&!fsMode)ssRequestRowHover();
    else if(!wasRail||!ssSceneImage)repaintZone(hoverZoneKey);
  }
  hoverZoneKey='';
}
var ssKeyboardFocus='';
function ssKeyboardTargets(){
  var targets=[],occurrences=new Map();
  function add(kind,box,id){
    if(!box||box.x1<=box.x0||box.y1<=box.y0)return;
    var key=kind+':'+id,count=occurrences.get(key)||0;
    occurrences.set(key,count+1);
    targets.push({kind:kind,box:box,id:count?key+'#'+count:key});
  }
  if(typeof ssMiniPlayerActive==='function'&&ssMiniPlayerActive()){
    for(var mini of HB_MINI)if(mini.act!=='seek')add('mini',mini,mini.act);
    return targets;
  }
  if(fsMode){for(var b of HB_FS)add('stage',b,b.act);add('viz',HB_VIZ,'styles');}
  else{
    for(var menu of HB_MENU)add('topMenu',menu,menu.root);
    for(var cap of HB_CAP)add('window',cap,cap.act);
    if(typeof HB_TOP_ACTIONS!=='undefined')for(var top of HB_TOP_ACTIONS)if(top.act==='mini')add('miniEntry',top,top.act);
    add('libraryHome',HB_HOME,'home');
    add('library',HB_SEARCH,'search');
    add('library',HB_ALLSONGS,'songs');
    add('library',HB_ALBUMS,'albums');
    if(typeof HB_ARTISTS_NAV!=='undefined')add('library',HB_ARTISTS_NAV,'artists');
    if(typeof HB_STATS_NAV!=='undefined')add('library',HB_STATS_NAV,'stats');
    if(typeof HB_SMART_NAV!=='undefined')add('library',HB_SMART_NAV,'smart_collections');
    if(typeof HB_PERSONAL!=='undefined')for(var personal of HB_PERSONAL)add('library',personal,personal.kind);
    add('library',HB_ADDPL,'newPlaylist');
    if(view==='playlist'){
      add('library',HB_PLADD_FILES,'files');
      add('library',HB_PLADD_FOLDER,'folder');
    }
    if(view==='search'&&typeof HB_SEARCH_BROWSE!=='undefined'&&HB_SEARCH_BROWSE)add('library',HB_SEARCH_BROWSE,'browse');
    for(var card of HB_CARD)add('library',card,'card:'+card.kind+':'+card.id);
    for(var nav of HB_PL)add('playlist',nav,nav.i);
    if(view==='home'){add('home',HB_HOME_CONTINUE,'primary');if(typeof HB_HOME_LISTEN!=='undefined'&&HB_HOME_LISTEN)add('home',HB_HOME_LISTEN,HB_HOME_LISTEN.focus);add('home',HB_HOME_ALBUMS,'albums');}
    add('library',HB_ALBUM_BACK,'albumBack');
    add('headerPlay',HB_PLAYLIST_PLAY,'playlist');
    add('headerPlay',HB_ARTIST_PLAY,'artist');
    add('headerPlay',HB_SONGS_PLAY,'songs');
    var header=HB_SONGS_PLAY||HB_PLAYLIST_PLAY;
    if(header&&header.options)add('headerPlay',header.options,'playlistOptions');
    if(header&&header.queue)add('headerPlay',header.queue,'playlistQueue');
    if(header&&header.shuffle)add('headerPlay',header.shuffle,'shuffle');
    for(var b of HB_TR){
      if(view==='playlist')add('track',b,b.pl+':'+b.item+':'+b.playId);
      else add('playRow',b,[b.playId,b.block,b.idx,b.ti,b.track_id].join(':'));
      if(b.more)add('rowMenu',b.more,[b.pl,b.item,b.block,b.idx,b.ti].join(':'));
    }
    if(view==='settings'&&typeof HB_SETTINGS!=='undefined')for(var setting of HB_SETTINGS)add('settings',setting,setting.id);
    if(R.queue.w>0)for(var tab of HB_TABS)add('tab',tab,tab.tab);
    if(rightTab==='queue'&&R.queue.w>0&&typeof HB_QUEUE_HDR!=='undefined')for(var qh of HB_QUEUE_HDR)add('queueHdr',qh,qh.act);
    if(rightTab==='queue'&&R.queue.w>0)for(var b of HB_Q)add('queue',b,ssQueueRowKey(b)+':'+(b.queueIndex===undefined?b.item:b.queueIndex)+':'+b.track_id);
  }
  if((fsMode?fsView:view)==='stats'){
    for(var stat of HB_STATS){
      if(!stat.hoverOnly)add('stat',stat,stat.label||stat.tab||stat.action);
    }
  }
  if(!fsMode)for(var action of HB_PERSONAL_ACTIONS)add('personalAction',action,[action.kind,action.page,action.track_id,action.settings,action.retry].join(':'));
  if(!fsMode&&view==='smart_collections'&&typeof HB_SMART_ACTIONS!=='undefined')for(var sa of HB_SMART_ACTIONS)add('smartAction',sa,[sa.act,sa.id,sa.val].join(':'));
  for(var b of HB_CTRL)add('control',b,b.act);
  if(fb.PlaybackLength>0)add('slider',HB_SEEK,'seek');
  add('slider',HB_VOL,'volume');
  return targets;
}
function ssKeyboardAvailable(){
  return !(ssModal||ssPopup||confirmDel||renameEdit||dupPrompt||rgPrompt||sgMenuOpen||plSortMenuOpen||drag);
}
function ssFocusKey(key){
  var contextKey=key===93||key===121&&utils.IsKeyPressed(16);
  if(!ssKeyboardAvailable()||!contextKey&&![9,13,37,38,39,40].includes(key))return false;
  if((fsMode?fsView:view)==='stats'&&ssStats.edit)return false;
  var list=ssKeyboardTargets(),i=list.findIndex(function(t){return t.id===ssKeyboardFocus;}),target=list[i];
  if(key===9&&list.length){
    var back=utils.IsKeyPressed(16);
    ssKeyboardFocus=list[((i<0?(back?0:-1):i)+(back?-1:1)+list.length)%list.length].id;
    applyKeyMode();repaintAll();return true;
  }
  if(!target)return false;
  var b=target.box;
  if(contextKey)return target.kind==='control'&&b.act==='desktop_lyrics'&&ssOpenDesktopLyricsMenu(b.x0,b.y0);
  if(target.kind==='slider'&&key>=37&&key<=40){
    var step=key===38||key===39?1:-1;
    if(b===HB_SEEK)fb.PlaybackTime=Math.max(0,Math.min(fb.PlaybackLength,fb.PlaybackTime+5*step));
    else fb.Volume=pos2vol(clamp01(vol2pos(fb.Volume)+step*0.04));
    repaintBar();return true;
  }
  if(key===13){
    if(target.kind==='miniEntry')ssSend('mini_player',{enabled:true});
    else if(target.kind==='mini')ssMiniAction(b.act);
    else if(target.kind==='stage')doFsAct(b.act,b.album);
    else if(target.kind==='control')doCtrl(b.act,b);
    else if(target.kind==='topMenu')openMenu(b.root,b.mx,TBH);
    else if(target.kind==='window')ssWindowControl(b.act);
    else if(target.kind==='viz')ssShowVizStyles(b);
    else if(target.kind==='settings')ssSettingsClick((b.x0+b.x1)/2,(b.y0+b.y1)/2);
    else if(target.kind==='rowMenu'){
      var row=HB_TR.find(function(r){return r.more===b;});
      if(row)ssBatchTrackMenu(row,b.x0,b.y1);
    }
    else if(target.kind==='stat'||target.kind==='personalAction'||target.kind==='smartAction'){
      var x=(b.x0+b.x1)/2,y=(b.y0+b.y1)/2;
      if(target.kind==='stat'){ssStatsPointerDown(x,y);ssStatsPointerUp(x,y);}
      else if(target.kind==='smartAction'){ssSmartPointerDown(x,y);ssSmartPointerUp(x,y);}
      else{ssPersonalPointerDown(x,y);ssPersonalPointerUp(x,y);}
    }
    else if(target.kind==='playRow')playRow(b);
    else if(target.kind==='headerPlay')ssActivateHeaderPlay(b);
    else if(target.kind==='libraryHome'){ssAdvanceHomeRecommendation();view='home';repaintAll();}
    else if(target.kind==='library')ssActivateLibraryAt((b.x0+b.x1)/2,(b.y0+b.y1)/2);
    else if(target.kind==='playlist'){ssPickedPlaylists.clear();plman.ActivePlaylist=b.i;firstRow=firstRowT=0;view='playlist';repaintAll();}
    else if(target.kind==='tab')ssSetRightPane(b.tab,true);
    else if(target.kind==='home')ssActivateHomeAction(b);
    else if(target.kind==='track')ssSend('play',{playlist:b.pl,item:b.item});
    else if(target.kind==='queueHdr'){if(typeof ssActivateQueueHeader==='function')ssActivateQueueHeader(b);}
    else if(target.kind==='queue')ssOpenQueueMenu(b,b.x0,b.y1);
    return true;
  }
  if((key===38||key===40)&&utils.IsKeyPressed(18)&&(target.kind==='track'||target.kind==='queue')){
    var track=target.kind==='track',delta=key===38?-1:1;
    if(track)ssMainSelectionContext();else ssQueueSelectionContext(b);
    var source=track?ssMainRows:ssQueueRows,at=track?ssMainRowIndex(b):b.queueIndex,to=at+delta;
    if(!ssSelectContext.writable||!Number.isInteger(at)||to<0||to>=source.length||ssFlight||ssOut.length)return true;
    ssCommitSelectionOrder(track?ssMainSelect:ssQueueSelect,{key:ssSelectContext.key,indices:[at],targetIndex:to});
    ssKeyboardFocus=track?'track:'+b.pl+':'+to+':'+b.playId:'queue:'+ssQueueRowKey(b)+':'+to+':'+b.track_id;
    var visible=track?HB_TR:HB_Q.filter(function(r){return r.scope===b.scope;});
    if(visible.length&&(delta<0&&visible[0]===b||delta>0&&visible[visible.length-1]===b)){
      if(track)firstRow=firstRowT=clampPx(firstRow+delta*b.rowH,PL_MAXPX);
      else ssQueueScroll=ssQueueScrollT=clampPx(ssQueueScroll+delta*b.rowH,SS_QUEUE_MAX);
    }
    repaintAll();return true;
  }
  return false;
}
function on_key_down(key){
  if(typeof ssWebVisible==='function'&&ssWebVisible())return;
  if(fsMode&&typeof ssFsWakeControls==='function')ssFsWakeControls();
  if(ssMiniWaiting&&key!==27)return;
  if(typeof ssSettingsShortcutKey==='function'&&ssSettingsShortcutKey(key))return;
  if(ssRecycleKey(key)||ssPopupKey(key)||ssKeyDown(key))return;
  if(typeof ssTrackInfoKey==='function'&&ssTrackInfoKey(key))return;
  var compact=typeof ssMiniPlayerActive==='function'&&ssMiniPlayerActive();
  if(!compact&&typeof ssPlaylistClipboardKey==='function'&&ssPlaylistClipboardKey(key))return;
  if(key===76&&utils.IsKeyPressed(17)&&!utils.IsKeyPressed(16)&&!utils.IsKeyPressed(18)&&
      (compact||view!=='search')&&ssKeyboardAvailable()&&!((fsMode?fsView:view)==='stats'&&ssStats.edit)){
    ssToggleCurrentFavorite();return;
  }
  if(!fsMode&&!compact&&view==='search'&&!renameEdit&&!ssPopup&&!ssModal&&!confirmDel){
    if(key===65&&utils.IsKeyPressed(17)){on_char(1);return;}
    if(key===86&&utils.IsKeyPressed(17)&&typeof utils.GetClipboardText==='function'){
      var paste='';
      try{paste=String(utils.GetClipboardText()||'').replace(/[\r\n\t]+/g,' ').slice(0,4096);}catch(e){}
      if(paste)ssSetSearchInput((ssSearchSelected?'':searchQuery)+paste);
      return;
    }
    if(key===46&&ssSearchSelected){on_char(8);return;}
    if(key===27){on_char(27);return;}
  }
  if(ssFocusKey(key)||compact)return;
  if(fsMode){
    if(key===27){
      if(fsView==='stats'){if(!ssStatsInput(key))doFsAct('stats-back');}
      else exitFullscreen();
    }
    return;
  }

  if(key===27&&view==='settings'){
    if(typeof ssSettingsAnimStop==='function')ssSettingsAnimStop();
    view=typeof ssSettingsBackView==='string'&&ssSettingsBackView?ssSettingsBackView:'home';
    if(typeof ssWebOrigin!=='undefined'&&ssWebOrigin.indexOf('settings:')===0)ssWebResume();
    repaintAll();return;
  }
  if(typeof ssHomeKey==='function')ssHomeKey(key);
}
function on_key_up(key){
  if(key===16&&typeof ssSelectOwner!=='undefined'&&ssSelectOwner===ssMainSelect)ssSelectionRepaint();
}
function on_focus(focused){
  if(!focused&&typeof ssSelectOwner!=='undefined'&&ssSelectOwner)ssCancelSelectionGesture();
  ssMeterFocused=focused;ssSyncMeterTimer();if(!focused&&ssKeyboardFocus){ssKeyboardFocus='';applyKeyMode();repaintAll();}if(!focused&&typeof ssHomeFocus!=='undefined'&&ssHomeFocus){ssHomeFocus='';if(view==='home')repaintMain();}}
function on_char(code){
  if(ssMiniWaiting)return;
  if(typeof ssShortcutCapture==='string'&&ssShortcutCapture)return;
  if(ssPopup)return;
  if(ssModal) return;
  if(confirmDel)return;
  if(typeof ssTrackInfo!=='undefined'&&ssTrackInfo){ssTrackInfoChar(code);return;}
  if(typeof ssMiniPlayerActive==='function'&&ssMiniPlayerActive()){if(code===32)ssMiniAction('play');return;}
  if((fsMode?fsView:view)==='stats'&&ssStatsInput(code))return;
  if(fsMode){if(code===32)ssPlayOrPause();return;}
  if(renameEdit){
    if(code===8) renameEdit.text=renameEdit.text.slice(0,-1);
    else if(code===27){ cancelRename(); return; }              // Esc = cancel
    else if(code===13){ commitRename(); return; }              // Enter = commit
    else if(code>=32) renameEdit.text+=String.fromCharCode(code);
    caretOn=true; repaintAll(); return;
  }
  if(view==='search'){
    if(code===1){ssSearchSelected=!!searchQuery;repaintMain();return;}
    if(code===13&&ssSearchError){searchQ2=null;computeSearch();repaintMain();return;}
    if(code===8)searchQuery=ssSearchSelected?'':searchQuery.replace(/[\uD800-\uDBFF][\uDC00-\uDFFF]$|.$/,'');
    else if(code===27)searchQuery='';
    else if(code>=32)searchQuery=(ssSearchSelected?'':searchQuery)+String.fromCharCode(code);
    else return;
    ssSetSearchInput(searchQuery);
    return;
  }
  /* Space = play/pause, the way every media player behaves. Deliberately after the two cases
     above: in Search and while renaming a playlist a space is a character the user meant to
     type, not a transport command. A modal owns the keyboard while it is open, so Space must
     not reach playback from underneath one either. */
  if(code===32 && !confirmDel && !dupPrompt && !rgPrompt &&
     !sgMenuOpen && !plSortMenuOpen){
    try{ ssPlayOrPause(); }catch(e){}
  }
}
function ssWheelStep(){return Math.max(20,Math.round(WHEEL_PX*ssDensity));}
function on_mouse_wheel(step){
  if(typeof ssWebVisible==='function'&&ssWebVisible())return;
  if(fsMode&&typeof ssFsWakeControls==='function')ssFsWakeControls();
  if(ssMiniWaiting)return;
  if(ssPopupWheel(step))return;
  if(typeof ssTrackInfoWheel==='function'&&ssTrackInfoWheel(step))return;
  if(typeof ssMiniPlayerActive==='function'&&ssMiniPlayerActive()){
    if(ssMiniHover==='volume'||(ssMiniVolume&&ssMiniHover==='seek')){
      fb.Volume=pos2vol(clamp01(vol2pos(fb.Volume)+step*.04));ssRepaintMiniSeek();
    }
    return;
  }
  if(ssModal) return;
  if(fsMode){
    if(fsView==='stats'){ssStatsScrollT=clampPx(ssStatsScrollT-step*ssWheelStep(),ssStatsMax);startScrollAnim();return;}
    // lyrics with no timestamps don't roll themselves, so here the wheel scrolls them; with nothing
    // to scroll (synced, short enough to fit, or another view) it stays the volume control
    if(fsView==='lyrics' && !ssLyricVisible && lyStWheel(step)){ repaintAll(); return; }
    fb.Volume=pos2vol(clamp01(vol2pos(fb.Volume)+step*0.04)); repaintAll(); return;
  }
  // right pane: same deal on the Lyrics tab. Consume the wheel either way -- it belongs to this
  // panel, and falling through would scroll the playlist behind the pointer.
  if(R.queue && rightTab==='lyrics' && mx>=R.queue.x && mx<R.queue.x+R.queue.w && my>=R.queue.y && my<R.queue.y+R.queue.h){
    if(lyStWheel(step)) repaintQueue();
    return;
  }
  if(R.queue&&rightTab==='queue'&&mx>=R.queue.x&&mx<R.queue.x+R.queue.w&&my>=R.queue.y&&my<R.queue.y+R.queue.h){ssQueueScrollT=clampPx(ssQueueScrollT-step*ssWheelStep(),SS_QUEUE_MAX);startScrollAnim();return;}
  if(R.navLib && mx>=R.navLib.x && mx<R.navLib.x+R.navLib.w && my>=R.navLib.y && my<R.navLib.y+R.navLib.h){
    navScrollT=clampPx(navScrollT-step*ssWheelStep(),NAV_MAX); startScrollAnim(); return;
  }
  if(mx<R.main.x || mx>=R.main.x+R.main.w) return;
  if(view==='home'){
    if(HOME_PLMAX>0&&my>=HOME_SHELF_Y0&&my<HOME_SHELF_Y1){
      var nextShelf=snapShelf(plScrollT-step*Math.max(ssWheelStep(),HOME_STRIDE||0));
      if(nextShelf!==plScrollT){plScrollT=nextShelf;startScrollAnim();return;}
    }
    homeScrollT=clampPx(homeScrollT-step*Math.round(ssWheelStep()*1.7),HOME_MAXROW);
    startScrollAnim();
    return;
  }
  else if(view==='stats'){ssStatsScrollT=clampPx(ssStatsScrollT-step*ssWheelStep(),ssStatsMax);startScrollAnim();return;}
  else if(view==='settings'&&typeof ssSettingsScrollT!=='undefined'){ssSettingsScrollT=clampPx(ssSettingsScrollT-step*ssWheelStep(),SS_SETTINGS_MAX);startScrollAnim();return;}
  else if(view==='songs'){ songsScrollT=clampPx(songsScrollT-step*ssWheelStep(),SONGS_MAXPX); startScrollAnim(); return; }
  else if(view==='search'){ searchScrollT=clampPx(searchScrollT-step*ssWheelStep(),SEARCH_MAXPX); startScrollAnim(); return; }
  else if(view==='artist'||view==='albums'||view==='album'){artScrollT=clampPx(artScrollT-step*ssWheelStep(),SS_COLLECTION_SCROLL_MAX);startScrollAnim();return;}
  else if(view==='smart_collections'&&typeof ssSmartScrollT!=='undefined'){ssSmartScrollT=clampPx(ssSmartScrollT-step*ssWheelStep(),SS_SMART_MAX);startScrollAnim();return;}
  else if(typeof ssIsPersonal==='function'&&ssIsPersonal(view)){ssPersonalScrollT=clampPx(ssPersonalScrollT-step*ssWheelStep(),SS_PERSONAL_MAX);startScrollAnim();return;}
  firstRowT=clampPx(firstRowT-step*ssWheelStep(),PL_MAXPX); startScrollAnim();
}
/* ---- drag & drop external files: two targets, the library section (-> new playlist) and the
   playlist view body (-> appends to it); everywhere else denies. We never see the dropped paths
   (DropTargetAction is write-only), so we name a destination and the component does the insert. */
function overLib(x,y){ return !!R.navLib && x>=R.navLib.x && x<R.navLib.x+R.navLib.w && y>=R.navLib.y && y<R.navLib.y+R.navLib.h; }
// body of the playlist view -> index of the playlist to append to, or -1 if that's not a valid target
function plDropTarget(x,y){
  if(fsMode || view!=='playlist' || !R.main) return -1;
  if(x<R.main.x || x>=R.main.x+R.main.w || y<R.main.y || y>=R.main.y+R.main.h) return -1;
  var i=plman.ActivePlaylist;
  if(i<0 || plman.IsPlaylistLocked(i)) return -1;   // autoplaylists etc. can't take manual inserts
  return i;
}
function ssDesktopDropBlocked(){
  return ssMiniWaiting||(typeof ssMiniPlayerActive==='function'&&ssMiniPlayerActive())||
    ssModal||ssPopup||fsMode||(typeof ssTrackInfo!=='undefined'&&ssTrackInfo);
}
function dragUpdate(action,x,y){
  if(ssDesktopDropBlocked()){ action.Effect=0; setDropHover(false,false); return; }
  var ext=!action.IsInternal;                        // ignore drags started inside the skin
  var onLib=ext && overLib(x,y), onPl=!onLib && ext && plDropTarget(x,y)>=0;
  if(onLib||onPl) action.Effect=(action.Effect&1)?1:((action.Effect&4)?4:0);  // prefer copy, else link
  else action.Effect=0;                                                        // deny elsewhere
  setDropHover(onLib,onPl);
}
// repaint only the section whose cue changed -- drag-over fires on every mouse move
function setDropHover(onLib,onPl){
  if(onLib!==navDropHover){ navDropHover=onLib; repaintNav(); }
  if(onPl!==plDropHover){ plDropHover=onPl; repaintMain(); }
}
function on_drag_enter(action,x,y,mask){
  ssMeterFileDrag=true;ssStopMeterTimer();dragUpdate(action,x,y);
}
function on_drag_over(action,x,y,mask){ dragUpdate(action,x,y); }
function on_drag_leave(){ssMeterFileDrag=false;setDropHover(false,false);ssSyncMeterTimer();}
function on_drag_drop(action,x,y,mask){
  ssMeterFileDrag=false;
  if(ssDesktopDropBlocked()){ action.Effect=0; setDropHover(false,false); return; }
  var ext=!action.IsInternal, hit=ext&&(action.Effect&5), pi=hit?plDropTarget(x,y):-1;   // 5 = copy|link
  if(hit && overLib(x,y)){
    var np=createNewPlaylist();
    action.Playlist=np; action.Base=0; action.ToSelect=true;            // component drops the files into it
    action.Effect=(action.Effect&1)?1:4;
    plman.ActivePlaylist=np; revealPlaylist(np); firstRow=firstRowT=0; view='playlist';
  } else if(pi>=0){
    plman.UndoBackup(pi);                                              // so ctrl+Z undoes the import
    armDupWatch(pi);                                                   // snapshot before the component inserts
    action.Playlist=pi; action.Base=plman.PlaylistItemCount(pi); action.ToSelect=true;   // append at end
    action.Effect=(action.Effect&1)?1:4;
  } else action.Effect=0;
  navDropHover=false; plDropHover=false; repaintAll();
}
function on_script_unload(){
  if(typeof ssClearPaneLabelCaches==='function')ssClearPaneLabelCaches();
  if(typeof ssReleasePaletteFrame==='function')ssReleasePaletteFrame();
  if(typeof ssStopQueueTabAnimation==='function')ssStopQueueTabAnimation();
  if(typeof ssFsStopIdle==='function')ssFsStopIdle();
  if(typeof ssMiniStopScroll==='function')ssMiniStopScroll();
  if(typeof ssToastTick==='function')ssToastTick();
  ssMeterFocused=false;ssStopMeterTimer();
  ssStopFooterMarquee();ssInvalidateSelections();ssAbortResize();
  ssStopCovers();ssStatsStop();
  ssHideLyrics();
  ssStop();if(typeof ssStopPersonal==='function')ssStopPersonal();if(typeof ssSettingsAnimStop==='function')ssSettingsAnimStop();if(ssSearchTimer)window.ClearTimeout(ssSearchTimer);
  stopLyAnim(); stopCaret(); stopViz(); stopScrollAnim(); stopShimAnim(); stopMemWatch();
  if(typeof ssAnimStopAll==='function')ssAnimStopAll();
  if(typeof ssStopScrollFadeTimers==='function')ssStopScrollFadeTimers();
  if(typeof ssStopFsTransition==='function')ssStopFsTransition();

  if(dupWatch && dupWatch.timer) window.ClearTimeout(dupWatch.timer);
}
function invalidateLibrary(){
  if(typeof ssInvalidateSearch==='function')ssInvalidateSearch();
  ssInvalidateCatalog(); coverPickCache={}; warmed={}; searchIdx=null; searchQ2=null;
  songsIdx=null; songsRows=null; songsTracks=null; libCovCache=null; libCount_=-1;
  libItems_=null; libTFCache={};   // everything above is derived from these
  rgStat=null; rgScanFailed=false;
  warmJob=null; jobs={};           // anything in flight refers to the old library
  gates={}; rowGate={}; shelfHandles=null; artsGating=false;   // every section re-gates
}
function libChanged(){ invalidateLibrary(); artCardCache={}; artCardN=0; repaintAll(); }
function on_library_items_added(handles){ libChanged();ssQueueMedia(handles||libItems(),false,true); }
function on_library_items_removed(){ libChanged(); }
function on_library_items_changed(handles){ libChanged();if(handles)ssQueueMedia(handles,true,true); }

/* ------------------------- playback callbacks ------------------------- */
function on_playback_new_track(){
  var entering=!NP;
  updateNP();
  if(entering&&NP&&!fsMode)ssBeginPlaybackReveal();
  if(entering&&NP&&fsMode&&typeof ssFsPlaybackStarted==='function')ssFsPlaybackStarted();
  repaintAll();
}
function npChanged(){ updateNP(); repaintAll(); }
function on_playback_dynamic_info_track(){ npChanged(); }
function on_playback_stop(reason){ if(reason===2)return;ssHideLyrics();npChanged(); }
function on_playback_pause(){
  if(fsMode&&typeof ssFsWakeControls==='function')ssFsWakeControls();
  npChanged();
}
function on_playback_time(){
  if(typeof ssMiniPlayerActive==='function'&&ssMiniPlayerActive()){
    if(typeof ssRepaintMiniSeek==='function')ssRepaintMiniSeek();
    else window.RepaintRect(0,Math.max(0,H-Math.max(16,Math.round(14*UISCALE))),W,Math.min(H,Math.max(16,Math.round(14*UISCALE))),false);
    return;
  }
  repaintBar();
  var lyricsShown=fsMode?fsView==='lyrics':rightTab==='lyrics'&&R.queue&&R.queue.w>0;
  if(lyricsShown && !ssLyricVisible && lyrics && lyrics!=='none' && lyrics.synced){ var c=currentLyricLine(); if(c!==lyCur)startLyAnim(); }
}
function on_playback_seek(){ lySnap=true;repaintAll(); }
function on_playback_order_changed(){ syncOrderFromFb(); repaintAll(); }
function on_playback_queue_changed(){ repaintAll(); }
function on_volume_change(){ repaintBar(); }
// ReplayGain can also be switched from foobar's own Playback menu -- keep the pill honest
function on_replaygain_mode_changed(){ repaintMain(); }
// rgStat included: a ReplayGain scan lands as a tag write, so this is how the pill learns it finished
function on_metadb_changed(handles,fromhook){ if(fromhook) return;qMetaCache={};ssInvalidateSearch(); ssInvalidateCatalog(); invalidateItems(); albKeyCache={}; hueCache={}; artistCandCache={}; coverPickCache={}; songsIdx=null; songsRows=null; songsTracks=null; rgStat=null; updateNP(); repaintAll(); }
/* A switch changes which playlist is ACTIVE, not what any playlist contains -- and every cache
   invalidateItems() drops is keyed by playlist index, so none of them went stale here. Dropping
   them meant each switch re-derived covers and re-ran the art gates against an artCache that had
   since evicted those albums: the view fell back to its skeleton and the artwork reloaded. The
   caches that genuinely depend on playlist CONTENT are still cleared by the callbacks that mean
   content changed (items added/removed/reordered, playlists changed). */
function on_playlist_switch(){ firstRow=firstRowT=0; repaintAll(); }
function on_playlists_changed(){ ssInvalidateSelections();ssInvalidateSearch();ssInvalidateCatalog();invalidateItems(); repaintAll(); }
function on_playlist_items_added(pl){
  if(typeof ssTransferItemsChanged==='function')ssTransferItemsChanged(pl);
  ssInvalidateSelections();ssInvalidateSearch();invalidateItems();
  if(!isHiddenPl(plName(pl))){
    ssInvalidateCatalog();
    ssQueueMedia(plman.GetPlaylistItems(pl),false,true);
  }
  if(dupWatch&&dupWatch.pl===pl)scheduleDupScan();
  repaintAll();
}
function on_playlist_items_removed(pl){
  if(typeof ssTransferItemsChanged==='function')ssTransferItemsChanged(pl);
  ssInvalidateSelections();ssInvalidateSearch();invalidateItems();if(!(pl>=0&&pl<plman.PlaylistCount)||!isHiddenPl(plName(pl)))ssInvalidateCatalog();repaintAll(); }
function on_playlist_items_reordered(pl){
  if(typeof ssTransferItemsChanged==='function')ssTransferItemsChanged(pl);
  ssInvalidateSelections();invalidateItems(); repaintAll(); }
function on_item_focus_change(){ repaintAll(); }

layout();
updateNP();
syncOrderFromFb();   // Mode is owned by the native component; loading a theme never changes it.
capVolume();       // pull a remembered volume back under the slider's ceiling
startMemWatch();   // caches grow into the component's spare memory and back off as it fills
drpSync();         // make foo_verdant agree with the Discord property before anything plays

ssLoadArtists();ssStart();
ssStartCovers();
// A full install with an embedded player owns the surface from its first paint.
try{ssWebOnly=typeof utils.IsFile==='function'&&utils.IsFile(fb.ProfilePath+'verdant\\web\\index.html');}catch(e){}
if(ssWebOnly)ssSend('web_frontend',{enabled:true,top:ssWebTitleHeight(),reduce:!ssAnimEnabled()});
console.log('Smart Shuffle Chinese Verdant 1.0.33 ready');
