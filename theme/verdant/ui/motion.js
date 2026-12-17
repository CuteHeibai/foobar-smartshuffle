/* Frame-coalesced interaction; modal background is painted once, never per pointer event. */
var ssFrame=0,ssModalImage=null,ssModalImageW=0,ssModalImageH=0,ssTrail=[],ssSceneKey='',ssFadeStart=0,ssFadeZone='main';
var ssTransImg=null,ssTransRect=null,ssTransDirty=false,ssModalOpenAt=0,ssModalFadeTimer=0,ssModalOpenT=1;
var ssTransPaintedRemaining=1;
var ssPopupImage=null,ssPopupImageOwned=false,ssSceneImage=null,ssSceneW=0,ssSceneH=0,ssPopupRestore=false;
var ssPreferenceFrame=0,ssPreferenceFrameAt=0,ssPreferenceImage=null,ssPreferenceKey='',ssPreferencePartial=false;
function ssDropTransition(){
  if(typeof ssAnimUnregister==='function')ssAnimUnregister('view:transition');
  if(ssFrame>0){try{window.ClearTimeout(ssFrame);}catch(e){}}
  ssFrame=0;
  if(ssTransImg&&typeof ssTransImg.Dispose==='function')try{ssTransImg.Dispose();}catch(e){}
  ssTransImg=null;ssTransRect=null;ssFadeStart=0;ssTransDirty=false;ssTransPaintedRemaining=1;
}
function ssDropSceneImage(){ssDropTransition();if(typeof ssInvalidateRowRasters==='function')ssInvalidateRowRasters();ssDropPopupImage();if(ssSceneImage)try{ssSceneImage.Dispose();}catch(e){}ssSceneImage=null;ssPopupRestore=false;ssHoverPainted=null;ssHoverDirty=false;ssInteractionPainted=[];ssInteractionDamage=[];}
// Transfer ownership of the last complete frame until the new palette has actually painted.
var ssPaletteFrame=null;
function ssReleasePaletteFrame(){
  if(ssPaletteFrame){try{ssPaletteFrame.Dispose();}catch(e){}ssPaletteFrame=null;}
}
function ssKeepPaletteFrame(){
  if(!ssHasDesktopBackdrop()||ssModal||ssPopup||typeof ssAnimEnabled!=='function'||!ssAnimEnabled())return;
  ssReleasePaletteFrame();
  ssPaletteFrame=ssSceneImage;ssSceneImage=null;
}
function ssBeginScene(){
  if(!ssSceneImage||ssSceneW!==W||ssSceneH!==H){ssDropSceneImage();ssSceneImage=gdi.CreateImage(Math.max(1,W),Math.max(1,H));ssSceneW=W;ssSceneH=H;}
  ssQuietRows=true;var g=ssSceneImage.GetGraphics();g.SetSmoothingMode(2);g.SetInterpolationMode(5);return g;
}
function ssEndScene(gr,g,regions){
  ssSceneImage.ReleaseGraphics(g);ssQuietRows=false;
  if(ssPaletteFrame){
    if(ssPaletteFrame.Width===W&&ssPaletteFrame.Height===H&&ssAnimEnabled()){
      ssDropTransition();ssTransImg=ssPaletteFrame;ssPaletteFrame=null;
      ssTransRect={x:0,y:0,w:W,h:H};ssFadeZone='palette';ssFadeStart=Date.now();
      ssSceneKey=ssSceneTransitionKey();
    }else ssReleasePaletteFrame();
  }
  if(!regions){gr.DrawImage(ssSceneImage,0,0,W,H,0,0,W,H);return;}
  for(var i=0;i<regions.length;i++){var r=regions[i];if(r&&r.w>0&&r.h>0)gr.DrawImage(ssSceneImage,r.x,r.y,r.w,r.h,r.x,r.y,r.w,r.h);}
}
function ssDropPopupImage(){if(ssPopupImage&&ssPopupImageOwned){try{ssPopupImage.Dispose();}catch(e){}}ssPopupImage=null;ssPopupImageOwned=false;}
function ssHasDesktopBackdrop(){return !fsMode&&ssSceneImage&&ssSceneW===W&&ssSceneH===H;}
function ssDrawOverlayBackdrop(gr){
  if(ssHasDesktopBackdrop()){gr.DrawImage(ssSceneImage,0,0,W,H,0,0,W,H);return;}
  gr.SetSmoothingMode(2);gr.SetInterpolationMode(5);
  if(fsMode)drawFullscreen(gr);else ssDrawBase(gr);
}
function ssPaintPopup(gr){
  var localRect=typeof ssPopupDirtyRect!=='undefined'?ssPopupDirtyRect:null;
  if(typeof ssPopupDirtyRect!=='undefined')ssPopupDirtyRect=null;
  if(fsMode){
    ssDrawOverlayBackdrop(gr);
    ssDrawPopup(gr);
    if(fsView==='lyrics')ssSyncLyricPanel();
    return;
  }
  if(!ssPopupImage){
    if(ssHasDesktopBackdrop()){ssPopupImage=ssSceneImage;ssPopupImageOwned=false;}
    else{
      ssPopupImage=gdi.CreateImage(Math.max(1,W),Math.max(1,H));ssPopupImageOwned=true;
      var background=ssPopupImage.GetGraphics();ssDrawOverlayBackdrop(background);ssPopupImage.ReleaseGraphics(background);
    }
  }
  gr.DrawImage(ssPopupImage,0,0,W,H,0,0,W,H);
  if(!localRect||localRect.y<TBH)drawTitleBar(gr);
  ssDrawContextTargets(gr);
  ssDrawPopup(gr);
  if(rightTab==='lyrics')ssSyncLyricPanel();
}
function ssDropModalImage(){
  if(typeof ssAnimCancel==='function'){ssAnimCancel('modal:open');ssAnimCancel('pref:ballX');ssAnimCancel('pref:ballY');}
  if(ssModalImage){try{ssModalImage.Dispose();}catch(e){}}ssModalImage=null;if(ssPreferenceImage)try{ssPreferenceImage.Dispose();}catch(e){}ssPreferenceImage=null;ssPreferenceKey='';ssTrail=[];if(ssPreferenceFrame)window.ClearTimeout(ssPreferenceFrame);ssPreferenceFrame=0;ssPreferencePartial=false;if(ssModalFadeTimer){try{window.ClearTimeout(ssModalFadeTimer);}catch(e){}ssModalFadeTimer=0;}ssModalOpenAt=0;ssModalOpenT=1;
}
function ssRepaintPreference(){
  // A single outstanding host invalidation always paints the latest pointer.
  if(ssDragging&&typeof SS_GRID!=='undefined'&&SS_GRID&&ssModal){
    if(ssPreferenceFrame){window.ClearTimeout(ssPreferenceFrame);ssPreferenceFrame=0;}
    if(!ssPreferencePartial){
      var m=ssGeometry(W,H);ssPreferencePartial=true;
      window.RepaintRect(m.x-2,m.y-2,m.w+4,m.h+4,false);
    }
    return;
  }
  if(ssPreferenceFrame) return;
  ssPreferenceFrame=window.SetTimeout(function(){
    ssPreferenceFrame=0;ssPreferenceFrameAt=Date.now();ssPreferencePartial=true;
    if(ssModal&&typeof ssGeometry==='function'){
      var r=ssGeometry(W,H);
      if(typeof SS_GRID!=='undefined'&&SS_GRID&&SS_GRID.withPreview!==r.withPreview){repaintAll();return;}
      window.RepaintRect(r.x-2,r.y-2,r.w+4,r.h+4,false);
    }else repaintAll();
  },Math.max(0,14-(Date.now()-ssPreferenceFrameAt)));
}
function ssRecordTrail(point){
  if(!ssDragging){ssTrail=[];return;}
  var now=Date.now(),last=ssTrail.length?ssTrail[ssTrail.length-1]:null;
  if(last&&last.x===point.x&&last.y===point.y)return;
  var sample={x:point.x,y:point.y,time:now};
  if(last&&(now===last.time||ssTrail.length>1&&now-ssTrail[ssTrail.length-2].time<6))ssTrail[ssTrail.length-1]=sample;
  else ssTrail.push(sample);
  while(ssTrail.length>2&&ssTrail[1].time<now-140)ssTrail.shift();
}
function ssTrailSamples(now){
  var out=[],last=ssTrail.length?ssTrail[ssTrail.length-1]:null;if(!last||now-last.time>=120){ssTrail=[];return out;}
  for(var age=100;age>=20;age-=16){var t=now-age;if(t<ssTrail[0].time)continue;var a=ssTrail[0],b=last;
    for(var i=1;i<ssTrail.length;i++){b=ssTrail[i];if(b.time>=t)break;a=b;}
    var f=Math.max(0,Math.min(1,(t-a.time)/Math.max(1,b.time-a.time))),x=a.x+(b.x-a.x)*f,y=a.y+(b.y-a.y)*f;
    if(Math.abs(x-ssDraft.x)+Math.abs(y-ssDraft.y)>.025)out.push({x:x,y:y,fade:1-age/120});
  }return out;
}
function ssPreferenceCacheKey(){
  if(typeof ssDragging!=='undefined'&&ssDragging)return 'drag:'+W+'x'+H+'|'+(typeof SS_APPEARANCE==='undefined'?'':SS_APPEARANCE);
  var hot=-1;if(!(typeof ssDragging!=='undefined'&&ssDragging)&&typeof SS_HB!=='undefined')for(var i=0;i<SS_HB.length;i++){var b=SS_HB[i];if(mx>=b.x0&&mx<=b.x1&&my>=b.y0&&my<=b.y1){hot=i;break;}}
  var state=ssState||{};
  var withPreview=typeof ssGeometry==='function'&&ssGeometry(W,H).withPreview;
  return JSON.stringify([W,H,withPreview,typeof SS_APPEARANCE==='undefined'?'dark':SS_APPEARANCE,ssPreferenceLabel(),state.shuffle_strategy,state.preference_signals,ssApplyId,ssError,ssMessage,state.error,state.source,state.preview_pending,ssReady(),state.preview&&state.preview.tracks,hot]);
}
function ssPaintModal(gr,forceFull){
  if(typeof ssWithStageColors==='function')return ssWithStageColors(function(){ssPaintPreferenceStage(gr,forceFull);});
  ssPaintPreferenceStage(gr,forceFull);
}
function ssPaintPreferenceStage(gr,forceFull){
  var animOn=typeof ssAnimEnabled==='function'?ssAnimEnabled():!(typeof ssReducedMotion!=='undefined'&&ssReducedMotion);
  var firstOpen=!ssModalOpenAt;
  if(firstOpen){
    ssModalOpenAt=Date.now();
    if(animOn&&!fsMode&&ssSceneImage&&ssSceneW===W&&ssSceneH===H&&typeof ssAnimSpring==='function'){
      ssModalOpenT=0;
      ssAnimSpring('modal:open',1,{from:0,omega:44,damping:1,epsilon:0.003,zone:'rect',rect:{x:0,y:0,w:W,h:H},onUpdate:function(v){ssModalOpenT=v;},onDone:function(){ssModalOpenT=1;}});
    }else ssModalOpenT=1;
  }
  if(!ssModalImage||ssModalImageW!==W||ssModalImageH!==H){
    var openAt=ssModalOpenAt,openT=ssModalOpenT;
    if(ssModalImage){try{ssModalImage.Dispose();}catch(e){}}ssModalImage=null;
    if(ssPreferenceImage){try{ssPreferenceImage.Dispose();}catch(e){}}ssPreferenceImage=null;
    ssPreferenceKey='';ssModalOpenAt=openAt;ssModalOpenT=openT;
    ssModalImage=gdi.CreateImage(Math.max(1,W),Math.max(1,H));ssModalImageW=W;ssModalImageH=H;
    var background=ssModalImage.GetGraphics();
    try{
      ssDrawOverlayBackdrop(background);
      background.FillSolidRect(0,0,W,H,COL.modalScrim);
    }finally{ssModalImage.ReleaseGraphics(background);}
  }
  // Static typography and controls do not participate in the pointer render loop.
  var key=typeof ssPreferenceLabel==='function'?ssPreferenceCacheKey():'fallback',fresh=!ssPreferenceImage;
  if(fresh||key!==ssPreferenceKey){
    if(ssPreferenceImage&&(ssPreferenceImage.Width!==W||ssPreferenceImage.Height!==H)){
      try{ssPreferenceImage.Dispose();}catch(e){}ssPreferenceImage=null;
    }
    if(!ssPreferenceImage)ssPreferenceImage=gdi.CreateImage(Math.max(1,W),Math.max(1,H));
    var fg=ssPreferenceImage.GetGraphics();
    try{
      fg.SetSmoothingMode(2);fg.SetInterpolationMode(5);
      fg.DrawImage(ssModalImage,0,0,W,H,0,0,W,H);
      var prefScale=(typeof R!=='undefined'&&R&&R.libraryScales)?R.libraryScales.main:1;
      if(typeof ssDrawScaledLibrary==='function'&&prefScale&&prefScale!==1)ssDrawScaledLibrary(fg,function(g){drawPreference(g,true);},prefScale,false);
      else drawPreference(fg,true);
    }finally{ssPreferenceImage.ReleaseGraphics(fg);}
    ssPreferenceKey=key;
  }
  var useAnim=typeof ssAnimSpring==='function';
  var elapsed=Math.max(0,Date.now()-ssModalOpenAt),fadeDur=120;
  var p=useAnim?ssModalOpenT:Math.min(1,elapsed/fadeDur);
  var entering=animOn&&!(typeof ssDragging!=='undefined'&&ssDragging)&&!fsMode&&(p!==1||(useAnim&&ssAnimHas('modal:open')))&&ssSceneImage&&ssSceneW===W&&ssSceneH===H;
  if(entering){
    var ease=useAnim?p:(1-Math.pow(1-p,4));
    gr.DrawImage(ssSceneImage,0,0,W,H,0,0,W,H);
    if(typeof ssAlpha==='function'&&COL.modalScrim){
      var scrimA=Math.round(((COL.modalScrim>>>24)||160)*Math.max(0,Math.min(1,ease)));
      if(scrimA>0)gr.FillSolidRect(0,0,W,H,ssAlpha(COL.modalScrim,scrimA));
    }
    var panelAlpha=Math.max(0,Math.min(255,Math.round(255*ease)));
    if(typeof ssGeometry==='function'){
      var pr=ssGeometry(W,H);
      if(panelAlpha>2)gr.DrawImage(ssPreferenceImage,pr.x,pr.y,pr.w,pr.h,pr.x,pr.y,pr.w,pr.h,0,panelAlpha);
    }else if(panelAlpha>2){
      gr.DrawImage(ssPreferenceImage,0,0,W,H,0,0,W,H,0,panelAlpha);
    }
    if(!useAnim&&!ssModalFadeTimer)ssModalFadeTimer=window.SetTimeout(function(){ssModalFadeTimer=0;if(ssModal)repaintAll();},8);
  }else{
    // RepaintRect is only a damage request. The host can hand us a fresh full surface.
    gr.DrawImage(ssPreferenceImage,0,0,W,H,0,0,W,H);
  }
  ssPreferencePartial=false;
  if(!entering&&typeof ssDrawGlassBall==='function'&&typeof ssGeometry==='function'){var grid=ssGeometry(W,H).grid;ssDrawGlassBall(gr,grid.x,grid.y,grid.size);}
}
function ssSceneTransitionKey(){
  var active=view==='playlist'&&typeof plman!=='undefined'?plman.ActivePlaylist:-1;
  var album=typeof viewAlbum!=='undefined'?viewAlbum:'';
  // Settings animates its own indicator. Keep the page and its hit targets stationary.
  var smartSel=view==='smart_collections'&&typeof ssSmartCollections!=='undefined'&&ssSmartCollections?ssSmartCollections.selected:'';
  var statTab=view==='stats'&&typeof ssStats!=='undefined'&&ssStats?ssStats.tab:'';
  var rOpen=typeof ssRightOpen!=='undefined'?ssRightOpen:false;
  return [view,active,viewArtist,album,rightTab,fsMode,smartSel,statTab,rOpen].map(function(v){return String(v).replace(/\|/g,'%7C');}).join('|');
}
var SS_TRANS_SLIDE=4,SS_TRANS_REMAINING=0.035;
function ssTransitionRemaining(now){
  // Short settling time keeps the outgoing page from obscuring new targets.
  var wt=(ssFadeZone==='palette'?42:48)*Math.max(0,now-ssFadeStart)/1000;
  return (1+wt)*Math.exp(-wt);
}
function ssCaptureTransition(){
  var off=typeof ssAnimEnabled==='function'?!ssAnimEnabled():(typeof ssReducedMotion!=='undefined'&&ssReducedMotion);
  if(off||fsMode){ssDropTransition();return;}
  var key=ssSceneTransitionKey();
  if(ssSceneKey===key)return;
  var prevKey=ssSceneKey;ssSceneKey=key;
  if(!prevKey||!ssSceneImage||ssSceneW!==W||ssSceneH!==H||typeof gdi==='undefined'||!gdi||typeof gdi.CreateImage!=='function'){
    ssDropTransition();return;
  }
  var prevParts=prevKey.split('|'),nextParts=key.split('|');
  // Switching right-pane open state changes column geometry; skip stale-rect fade.
  if(prevParts[8]!==nextParts[8]){ssDropTransition();return;}
  // The drawer animates its own thumb. Do not crossfade two competing indicators.
  if(prevParts[4]!==nextParts[4]){ssDropTransition();return;}
  ssFadeZone='main';
  var r=ssFadeZone==='queue'?R.queue:R.main;
  if(!r||r.w<=0||r.h<=0){ssDropTransition();return;}
  var rx=Math.max(0,Math.floor(r.x)),ry=Math.max(0,Math.floor(r.y));
  var rw=Math.min(W-rx,Math.ceil(r.w)),rh=Math.min(H-ry,Math.ceil(r.h));
  if(rw<=0||rh<=0){ssDropTransition();return;}
  var active=ssFadeStart&&ssTransRect,source=null;
  if(active){
    // Keep both panes covered when a second action changes a different pane.
    var right=Math.max(rx+rw,ssTransRect.x+ssTransRect.w),bottom=Math.max(ry+rh,ssTransRect.y+ssTransRect.h);
    rx=Math.min(rx,ssTransRect.x);ry=Math.min(ry,ssTransRect.y);rw=right-rx;rh=bottom-ry;
  }
  try{
    if(typeof ssSceneImage.Clone==='function'&&!Array.isArray(ssSceneImage.draws)){
      source=ssSceneImage.Clone(rx,ry,rw,rh);
      if(active&&source){
        // The cached scene already holds the previous destination. Add the layers from its last painted frame.
        var g=source.GetGraphics();
        try{
          g.SetInterpolationMode(5);
          ssPaintTransitionLayers(g,ssTransPaintedRemaining,rx,ry);
        }finally{source.ReleaseGraphics(g);}
      }
    }
  }catch(e){
    if(source&&typeof source.Dispose==='function')try{source.Dispose();}catch(disposeError){}
    ssDropTransition();return;
  }
  ssDropTransition();
  if(!source&&typeof ssSceneImage.Clone==='function'&&!Array.isArray(ssSceneImage.draws))return;
  ssTransImg=source;ssTransRect={x:rx,y:ry,w:rw,h:rh};ssFadeStart=Date.now();
}
function ssScheduleTransitionFrame(){
  if(ssFrame||!ssFadeStart||!ssTransRect)return;
  if(typeof ssAnimRegister==='function'){
    ssFrame=-1;
    ssAnimRegister('view:transition',function(dt,now){
      if(!ssFadeStart||!ssTransRect){ssDropTransition();return;}
      if(!ssAnimEnabled()||ssTransitionRemaining(now)<SS_TRANS_REMAINING){
        // Request the final paint below even if the window has not painted the previous frames.
        ssAnimUnregister('view:transition');ssFrame=0;
      }
      if(ssTransImg){
        ssTransDirty=true;
        window.RepaintRect(ssTransRect.x,ssTransRect.y,ssTransRect.w,ssTransRect.h,false);
      }else if(ssFadeZone==='queue')repaintQueue(true);
      else repaintMain(true);
    });
    return;
  }
  ssFrame=window.SetTimeout(function(){
    ssFrame=0;if(!ssFadeStart||!ssTransRect)return;
    if(ssTransImg){
      ssTransDirty=true;
      window.RepaintRect(ssTransRect.x,ssTransRect.y,ssTransRect.w,ssTransRect.h,false);
    }else if(ssFadeZone==='queue')repaintQueue(true);
    else repaintMain(true);
  },16);
}
function ssHasOtherPendingDamage(){
  return !!(dirtyAll||(typeof anyDirty==='function'&&anyDirty())||
    (typeof ssControlDamage!=='undefined'&&ssControlDamage)||
    (typeof ssHoverDirty!=='undefined'&&ssHoverDirty)||
    (typeof ssSelectionDirty!=='undefined'&&ssSelectionDirty)||
    (typeof ssMeterDirty!=='undefined'&&ssMeterDirty)||
    (typeof ssSettingsDamage!=='undefined'&&ssSettingsDamage&&ssSettingsDamage.length));
}
function ssPaintTransitionDamage(gr){
  if(!ssTransDirty)return false;
  ssTransDirty=false;
  if(!ssFadeStart||!ssTransImg||!ssTransRect||!ssSceneImage||ssSceneW!==W||ssSceneH!==H||fsMode||
     ssHasOtherPendingDamage()||ssModal||ssPopup||renameEdit||confirmDel||dupPrompt||rgPrompt||sgMenuOpen||plSortMenuOpen)return false;
  // Always blit full ssSceneImage (1:1 NearestNeighbor <0.5ms) so coalesced Windows paint rects
  // can NEVER expose an unpainted black JSplitter backbuffer outside ssTransRect.
  gr.DrawImage(ssSceneImage,0,0,W,H,0,0,W,H);
  if(typeof ssPaintInteractions==='function')ssPaintInteractions(gr,true);
  ssDrawTransitions(gr);
  return true;
}
function ssPaintTransitionLayers(gr,remaining,ox,oy){
  var r=ssTransRect,x=r.x-ox,y=r.y-oy;
  if(ssTransImg&&gr&&typeof gr.DrawImage==='function'){
    var slide=ssFadeZone==='main'&&r.h>24?Math.round(SS_TRANS_SLIDE*remaining):0;
    var hasScene=ssSceneImage&&ssSceneW===W&&ssSceneH===H;
    if(slide>0&&hasScene){
      gr.DrawImage(ssTransImg,x,y,r.w,r.h,0,0,r.w,r.h,0,255);
      var newAlpha=Math.max(0,Math.min(255,Math.round(255*(1-remaining))));
      if(newAlpha>2)gr.DrawImage(ssSceneImage,x,y+slide,r.w,r.h-slide,r.x,r.y,r.w,r.h-slide,0,newAlpha);
    }else{
      var alpha=Math.max(0,Math.min(255,Math.round(255*remaining)));
      if(alpha>3)gr.DrawImage(ssTransImg,x,y,r.w,r.h,0,0,r.w,r.h,0,alpha);
    }
  }else if(gr&&typeof gr.FillSolidRect==='function'&&typeof ssAlpha==='function'){
    var veil=Math.max(0,Math.round(90*remaining));
    if(veil>2)gr.FillSolidRect(x,y,r.w,r.h,ssAlpha(COL.base,veil));
  }
}
function ssDrawTransitions(gr){
  var off=typeof ssAnimEnabled==='function'?!ssAnimEnabled():(typeof ssReducedMotion!=='undefined'&&ssReducedMotion);
  if(off){ssDropTransition();return;}
  if(!ssFadeStart){
    var key=ssSceneTransitionKey();
    if(ssSceneKey!==key){ssSceneKey=key;}
    return;
  }
  var remaining=ssTransitionRemaining(Date.now());
  if(remaining<SS_TRANS_REMAINING||!ssTransRect){ssDropTransition();return;}
  ssPaintTransitionLayers(gr,remaining,0,0);
  ssTransPaintedRemaining=remaining;
  ssScheduleTransitionFrame();
}
