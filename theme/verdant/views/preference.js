/* Random preference modal: native preview is the only source of proposed tracks. */
var SS_HB=[], SS_GRID=null, SS_LYRIC_BTN=null, SS_LYRIC_PLAY=null;
var ssLyricChild=null, ssLyricTried=false, ssLyricVisible=false, ssLyricShown=null, ssLyricBounds='';
var ssNativeLyricKey='';
function ssStartLyricDrag(){
  ssPlaceLyrics(null);
}
function ssDrawerDragging(){
  return typeof ssResizing!=='undefined'&&ssResizing&&ssResizing.key==='right'&&!fsMode&&rightTab==='lyrics';
}
var ssGridImage=null,ssGridSize=0,ssGridRadius=0,ssPrefGlide=null,ssBallVis=null;
function ssCancelBallSpring(){
  if(typeof ssAnimCancel==='function'){ssAnimCancel('pref:ballX');ssAnimCancel('pref:ballY');}
  ssPrefGlide=null;ssBallVis=null;
}
function ssGradientGrid(size,rad){
  rad=Math.max(4,Math.round(rad||8));
  if(ssGridImage&&ssGridSize===size&&ssGridRadius===rad)return ssGridImage;
  if(ssGridImage)try{ssGridImage.Dispose();}catch(e){}
  ssGridSize=size;ssGridRadius=rad;ssGridImage=gdi.CreateImage(size,size);var g=ssGridImage.GetGraphics();
  if(typeof g.SetSmoothingMode==='function')g.SetSmoothingMode(2);
  function mix(a,b,t){return RGB(Math.round(a[0]+(b[0]-a[0])*t),Math.round(a[1]+(b[1]-a[1])*t),Math.round(a[2]+(b[2]-a[2])*t));}
  var light=typeof SS_APPEARANCE!=='undefined'&&SS_APPEARANCE==='light';
  var topLeft=light?[229,224,252]:[62,46,66],bottomLeft=light?[220,234,246]:[46,56,64];
  var topRight=light?[214,230,252]:[74,50,74],bottomRight=light?[206,240,228]:[44,68,62];
  // 2px smooth gradient stops (zero visible 4px banding) + continuous rounded mask so corners never poke out.
  for(var y=0;y<size;y+=2){
    var t=y/Math.max(1,size-1);
    g.FillGradRect(0,y,size,Math.min(2,size-y),0,mix(topLeft,bottomLeft,t),mix(topRight,bottomRight,t));
  }
  if(typeof g.DrawLine==='function')for(var j=1;j<=3;j++){
    var p=Math.round(j*size/4);
    var line=j===2?ssInk(light?68:72):ssInk(light?26:24);
    g.DrawLine(p+.5,1,p+.5,size-1,j===2?1.2:1,line);
    g.DrawLine(1,p+.5,size-1,p+.5,j===2?1.2:1,line);
  }
  ssGridImage.ReleaseGraphics(g);
  if(typeof ssGridImage.ApplyMask==='function'){
    try{
      var mk=gdi.CreateImage(size,size),mg=mk.GetGraphics();
      mg.FillSolidRect(0,0,size,size,RGB(255,255,255));mg.SetSmoothingMode(2);
      ssFillContinuousRect(mg,0,0,size,size,rad,rad,RGB(0,0,0));
      mk.ReleaseGraphics(mg);ssGridImage.ApplyMask(mk);
      if(typeof mk.Dispose==='function')mk.Dispose();
    }catch(e){}
  }
  return ssGridImage;
}
function ssGlideDraftTo(tx,ty){
  var animOn=typeof ssAnimEnabled==='function'?ssAnimEnabled():!(typeof ssReducedMotion!=='undefined'&&ssReducedMotion);
  var startX=(ssBallVis&&ssBallVis.active)?ssBallVis.x:ssDraft.x;
  var startY=(ssBallVis&&ssBallVis.active)?ssBallVis.y:ssDraft.y;
  // Always update ssDraft & schedule preview debounce immediately (never delayed by spring motion).
  ssSetDraft(tx,ty);
  if(!animOn||!ssModal){ssCancelBallSpring();return;}
  if(typeof ssAnimSpring==='function'){
    ssPrefGlide=null;
    ssBallVis={x:startX,y:startY,active:true};
    var checkDone=function(){
      if(ssBallVis&&!ssAnimHas('pref:ballX')&&!ssAnimHas('pref:ballY'))ssBallVis.active=false;
    };
    ssAnimSpring('pref:ballX',tx,{from:startX,omega:22,damping:0.82,epsilon:0.002,zone:'pref',
      onUpdate:function(v){if(ssBallVis)ssBallVis.x=v;},
      onDone:function(){if(ssBallVis)ssBallVis.x=tx;checkDone();}
    });
    ssBallVis.active=true;
    ssAnimSpring('pref:ballY',ty,{from:startY,omega:22,damping:0.82,epsilon:0.002,zone:'pref',
      onUpdate:function(v){if(ssBallVis)ssBallVis.y=v;},
      onDone:function(){if(ssBallVis)ssBallVis.y=ty;checkDone();}
    });
    return;
  }
  ssPrefGlide={fx:startX,fy:startY,tx:tx,ty:ty,t0:Date.now(),dur:115};
  if(typeof ssRepaintPreference==='function')ssRepaintPreference();
}
function ssDrawGlassBall(gr,gx,gy,size){
  var now=Date.now(),samples=ssTrailSamples(now),previous=null;
  var s=(typeof R!=='undefined'&&R&&R.libraryScales)?R.libraryScales.main:1;
  if(typeof ssDragging!=='undefined'&&ssDragging&&(ssBallVis||ssPrefGlide))ssCancelBallSpring();
  var dx=ssDraft.x,dy=ssDraft.y;
  if(ssBallVis&&ssBallVis.active){
    dx=ssBallVis.x;dy=ssBallVis.y;
  }else if(ssPrefGlide){
    var p=(now-ssPrefGlide.t0)/ssPrefGlide.dur;
    if(p>=1){ssPrefGlide=null;}
    else{
      var ease=1-Math.pow(1-p,4);
      dx=ssPrefGlide.fx+(ssPrefGlide.tx-ssPrefGlide.fx)*ease;
      dy=ssPrefGlide.fy+(ssPrefGlide.ty-ssPrefGlide.fy)*ease;
      ssRepaintPreference();
    }
  }
  for(var i=0;i<samples.length;i++){
    var pt=samples[i],a=pt.fade,r=(2+5*a)*s;
    var tx=gx+(pt.x+1)*size/2,ty=gy+(1-pt.y)*size/2;
    if(previous)gr.DrawLine(previous.x,previous.y,tx,ty,r*2,ssAccent(Math.round(28*a)));
    gr.FillEllipse(tx-r,ty-r,r*2,r*2,ssAccent(Math.round(32*a)));previous={x:tx,y:ty};
  }
  var bx=Math.round(gx+(dx+1)*size/2),by=Math.round(gy+(1-dy)*size/2);
  var halo=Math.round(22*s),outer=Math.round(14*s),core=Math.round(9*s);
  gr.FillEllipse(bx-halo,by-halo,halo*2,halo*2,ssAccent(24));
  gr.FillEllipse(bx-outer,by-outer+2,outer*2,outer*2,RGBA(0,0,0,36));
  gr.FillEllipse(bx-outer,by-outer,outer*2,outer*2,RGBA(255,255,255,244));
  gr.FillEllipse(bx-core,by-core,core*2,core*2,ssAccent(232));
  if(typeof gr.DrawEllipse==='function')gr.DrawEllipse(bx-outer,by-outer,outer*2,outer*2,1,ssAccent(90));
  if(ssTrail.length)ssRepaintPreference();
}
function ssDrawerLyricsRect(){
  var r=R.queue;
  if(!r||r.w<=80||r.h<=88) return null;
  return {x:r.x+18,y:r.y+68,w:r.w-36,h:r.h-88};
}
function ssRequestNativeLyrics(visible,r,fontSize,exclude){
  var parent=Number(window.ID)||0;
  if(!parent) return false;
  var p={parent:parent,visible:!!visible,appearance:typeof SS_APPEARANCE!=='undefined'?SS_APPEARANCE:'dark'};
  if(visible){
    r=r||ssDrawerLyricsRect();
    if(!r) return false;
    p.x=r.x; p.y=r.y; p.w=r.w; p.h=r.h;
    if(fontSize)p.font_size=fontSize;
    if(fontSize||(exclude&&exclude.length))p.exclude=exclude||[];
  }
  var key=JSON.stringify(p);
  if(key!==ssNativeLyricKey){ ssNativeLyricKey=key; ssSend('lyrics_panel',p); }
  return true;
}
function ssPlaceLyrics(r,fontSize,exclude){
  if(!ssLyricTried){
    ssLyricTried=true;
    try{ ssLyricChild=window.GetPanel('ESLyric'); }catch(e){ ssLyricChild=null; }
  }
  var state=ssState&&ssState.lyrics_panel;
  var nativeClip=state&&state.region_clip===true&&!ssLyricChild;
  if(r&&exclude&&exclude.length&&!nativeClip)r=ssLyricsClearOfMenu(r,exclude);
  var visible=!!r;
  if(ssLyricChild){
    try{
      if(visible){
        var key=[r.x,r.y,r.w,r.h].join(',');
        if(key!==ssLyricBounds){ ssLyricChild.Move(r.x,r.y,r.w,r.h,true); ssLyricBounds=key; }
      }
      if(ssLyricShown!==visible){ ssLyricChild.Show(visible); ssLyricShown=visible; }
      ssLyricVisible=visible;
      return;
    }catch(e){
      try{ ssLyricChild.Show(false); }catch(ignored){}
      ssLyricChild=null; ssLyricShown=null; ssLyricBounds='';
    }
  }
  ssLyricVisible=false;
  if(visible){
    ssLyricVisible=!!(ssRequestNativeLyrics(true,r,fontSize,nativeClip?exclude:[])&&state&&state.ready&&state.visible&&!state.error);
  }else if(ssNativeLyricKey||(state&&state.ready)) ssRequestNativeLyrics(false);
}
function ssLyricsMenuExclusions(){
  var levels=ssPopup.levels,out=[];
  for(var i=ssPopupFirstVisible();i<levels.length;i++){
    var r=levels[i].rect;
    if(r){
      var x=Math.floor(r.x)-SS_SUBMENU_EDGE,y=Math.floor(r.y)-SS_SUBMENU_EDGE;
      out.push({x:x,y:y,w:Math.ceil(r.x+r.w)+SS_SUBMENU_EDGE-x,h:Math.ceil(r.y+r.h)+SS_SUBMENU_EDGE-y});
    }
  }
  return out;
}
// Older components and named JSplitter children cannot apply window regions.
function ssLyricsClearOfMenu(r,exclude){
  for(var i=0;i<exclude.length;i++){
    var cut=exclude[i],right=r.x+r.w,bottom=r.y+r.h;
    if(cut.x>=right||cut.x+cut.w<=r.x||cut.y>=bottom||cut.y+cut.h<=r.y)continue;
    var choices=[
      {x:r.x,y:r.y,w:cut.x-r.x,h:r.h},
      {x:cut.x+cut.w,y:r.y,w:right-cut.x-cut.w,h:r.h},
      {x:r.x,y:r.y,w:r.w,h:cut.y-r.y},
      {x:r.x,y:cut.y+cut.h,w:r.w,h:bottom-cut.y-cut.h}
    ];
    r=choices.filter(function(p){return p.w>0&&p.h>0;}).sort(function(a,b){return b.w*b.h-a.w*a.h;})[0];
    if(!r)return null;
  }
  return r;
}
function ssSyncLyricPanel(){
  if(ssDrawerDragging())return;
  var r=null,fontSize=0,exclude=[];
  var liveLyrics=fsMode&&fsView==='lyrics';
  if((typeof NP==='undefined'||NP)&&(liveLyrics||!ssModal)&&
     !(typeof confirmDel!=='undefined'&&confirmDel)&&!(typeof renameEdit!=='undefined'&&renameEdit)&&
     !(typeof dupPrompt!=='undefined'&&dupPrompt)&&!(typeof rgPrompt!=='undefined'&&rgPrompt)){
    if(fsMode){
      if(fsView==='lyrics'){
        r=ssFsLyricsRect(W,H,ssFsStageBottom(W,H));
        fontSize=Math.max(26,Math.round(28*ssFsScale(W,H)));
        if(ssModal){
          var panel=ssGeometry(W,H);
          exclude.push({x:panel.x-4,y:panel.y-4,w:panel.w+8,h:panel.h+8});
        }
      }
    }else if(rightTab==='lyrics') r=ssDrawerLyricsRect();
  }
  if(r&&ssPopup)exclude=exclude.concat(ssLyricsMenuExclusions());
  ssPlaceLyrics(r,fontSize,exclude);
}
function ssLyricPanelAvailable(){
  if(ssLyricChild) return true;
  if(!Number(window.ID)) return false;
  var state=ssState&&ssState.lyrics_panel;
  if(state&&state.ready&&!state.error) return true;
  function showsLyrics(request){ return request&&request.op==='lyrics_panel'&&request.visible; }
  return !!(showsLyrics(ssFlight)||ssOut.some(showsLyrics));
}
function ssHideLyrics(){
  if(ssLyricTried)ssPlaceLyrics(null);else ssLyricVisible=false;
}
function ssButton(gr,x,y,w,h,label,act,enabled,primary){
  var hot=enabled&&hv(x,y,x+w,y+h),color=primary?(enabled?(hot?(COL.accentFillHover||COL.greenHover):(COL.accentFill||COL.green)):COL.seekbg):(hot?COL.hover:COL.elev),radius=Math.min(typeof ssRad==='function'?ssRad('md'):8,h/2);
  ssFillContinuousRect(gr,x,y,w,h,radius,radius,color);
  if(!primary)strokeRound(gr,x,y,w,h,radius,1,COL.line);
  tC(gr,label,FONT.pl,primary&&enabled?(COL.onAccentFill||COL.onAccent):(enabled?COL.text:(COL.onDisabled||COL.text3)),x,y,w,h);
  SS_HB.push({x0:x,y0:y,x1:x+w,y1:y+h,act:act,enabled:enabled});
}
function ssPreferenceLabel(){
  var x=ssDraft.x, y=ssDraft.y;
  return (x<-.2?'少听探索':x>.2?'常听优先':'均衡聆听')+' · '+(y>.2?'风格跳跃':y<-.2?'风格相似':'风格均衡');
}
function ssPreferenceSignalHint(){
  var ps=ssState&&ssState.preference_signals;
  var fav=!ps||ps.favorites!==false, lis=!ps||ps.listening!==false;
  if(fav&&lis)return '已启用收藏/评分联动';
  if(fav)return '已启用收藏加成';
  if(lis)return '已启用评分联动';
  return '未启用收藏/评分联动';
}
function ssGeometry(w,h){
  var s=(typeof R!=='undefined'&&R&&R.libraryScales)?R.libraryScales.main:1;
  var tracks=ssState&&ssState.preview&&ssState.preview.tracks;
  var withPreview=SS_GRID&&ssDragging?SS_GRID.withPreview:!!(tracks&&tracks.length);
  var mw=Math.min(Math.round((withPreview?940:540)*s),w-32),mh=Math.min(Math.round(600*s),h-32),x=Math.round((w-mw)/2),y=Math.round((h-mh)/2);
  var left=withPreview?Math.round(mw*.49):0,top=y+Math.round((withPreview?104:126)*s),areaH=mh-Math.round(236*s);
  var rightX=x+(withPreview?left+Math.round(28*s):Math.round(24*s)),rightW=x+mw-Math.round(24*s)-rightX,labelW=Math.ceil(48*UISCALE*s);
  var presetY=y+mh-Math.round(118*s),gridY=top+Math.round(32*s);
  var size=Math.max(1,Math.min(Math.round(300*s),presetY-gridY-Math.round(36*s),rightW-labelW*2-12));
  return {x:x,y:y,w:mw,h:mh,s:s,left:left,top:top,areaH:areaH,rightX:rightX,rightW:rightW,labelW:labelW,withPreview:withPreview,presetY:presetY,
    grid:{x:Math.round(rightX+(rightW-size)/2),y:Math.round(gridY),size:Math.round(size),withPreview:withPreview}};
}
function drawPreference(gr,staticOnly){
  if(!ssModal) return;
  SS_HB=[];
  var m=ssGeometry(W,H), s=m.s||1, x=m.x,y=m.y,w=m.w,h=m.h, gx=m.grid.x,gy=m.grid.y,size=m.grid.size;
  SS_GRID=m.grid;
  var rLg=typeof ssRad==='function'?ssRad('lg',s):12,rMd=typeof ssRad==='function'?ssRad('md',s):8;
  if(typeof ssDrawPopoverSurface==='function')ssDrawPopoverSurface(gr,x,y,w,h,rLg);
  else{
    ssFillContinuousRect(gr,x-4,y+6,w+8,h+6,rLg+4,rLg+4,COL.shadow);
    ssFillContinuousRect(gr,x,y,w,h,rLg,rLg,COL.popup||COL.base);
    strokeRound(gr,x,y,w,h,rLg,1,COL.line);
  }
  var strat=(ssState&&ssState.shuffle_strategy==='free')?'free':'round';
  var sMaxLbl=typeof ssMeasureText==='function'?Math.ceil(Math.max(ssMeasureText(gr,'整轮不重复',FONT.plSub,Math.round(30*s)),ssMeasureText(gr,'自由偏好',FONT.plSub,Math.round(30*s)))):0;
  var segNeed=sMaxLbl>0?(sMaxLbl+Math.round(20*s))*2+Math.round(8*s):Math.round(196*s);
  var segW=Math.min(Math.floor(w*.46),Math.max(Math.round(188*s),segNeed)),segH=Math.round(30*s),segX=x+w-Math.round(24*s)-segW,segY=y+Math.round(19*s);
  tL(gr,'随机偏好',FONT.sect2,COL.text,x+Math.round(24*s),y+Math.round(18*s),Math.max(80,segX-x-Math.round(34*s)),Math.round(34*s));
  var isDark=typeof SS_APPEARANCE!=='undefined'&&SS_APPEARANCE==='dark';
  var wellBg=typeof ssInk==='function'?ssInk(isDark?20:11):COL.elev,pad=3,rIn=Math.max(3,rMd-pad);
  ssFillContinuousRect(gr,segX,segY,segW,segH,rMd,rMd,wellBg);
  var sItems=[{label:'整轮不重复',act:'strategy-round',on:strat==='round'},{label:'自由偏好',act:'strategy-free',on:strat==='free'}];
  var sw=(segW-pad*2)/2;
  for(var si=0;si<2;si++){
    var sx=Math.round(segX+pad+si*sw),sww=si===1?(segX+segW-pad-sx):Math.round(sw),sy=segY+pad,sh=segH-pad*2;
    var sHot=!ssApplyId&&hv(sx,sy,sx+sww,sy+sh);
    if(sItems[si].on){
      if(!isDark&&typeof RGBA==='function')ssFillContinuousRect(gr,sx,sy+1,sww,sh,rIn,rIn,RGBA(0,0,0,18));
      ssFillContinuousRect(gr,sx,sy,sww,sh,rIn,rIn,isDark?COL.hover:COL.base);
      strokeRound(gr,sx,sy,sww,sh,rIn,1,isDark?COL.submenuLine:(typeof RGBA==='function'?RGBA(0,0,0,14):COL.line));
    }else if(sHot)ssFillContinuousRect(gr,sx,sy,sww,sh,rIn,rIn,COL.rowHover);
    tC(gr,sItems[si].label,FONT.plSub,sItems[si].on?COL.text:(sHot?COL.text:COL.text2),sx+2,sy,Math.max(1,sww-4),sh);
    SS_HB.push({x0:sx,y0:sy,x1:sx+sww,y1:sy+sh,act:sItems[si].act,enabled:!ssApplyId});
  }
  var cd=ssState&&typeof ssState.cooldown==='number'?ssState.cooldown:25;
  var sigHint=ssPreferenceSignalHint();
  var subHint=strat==='free'?(ssPreferenceLabel()+'  ·  冷却 '+cd+' 首平滑回归  ·  '+sigHint):(ssPreferenceLabel()+'  ·  整轮全覆盖  ·  '+sigHint);
  tL(gr,subHint,FONT.meta,COL.text2,x+Math.round(24*s),y+Math.round(56*s),w-Math.round(48*s),Math.round(26*s));
  var px=x+Math.round(24*s),pw=m.left-Math.round(12*s), available=Math.max(0,m.areaH-Math.round(34*s)), tracks=(ssState&&ssState.preview&&ssState.preview.tracks)||[];
  var minRowH=Math.ceil(24*UISCALE*s),capacity=Math.min(8,Math.floor(available/minRowH));
  var rowH=Math.floor(available/Math.max(1,capacity));
  var count=m.withPreview?Math.min(tracks.length,capacity):0,hasSource=!!(ssState&&ssState.source);
  var pending=!!(ssState&&ssState.preview_pending);
  var notice=pending?'正在生成预览…':hasSource?'暂无可预览的歌曲':'播放歌单后即可生成预览';
  if(m.withPreview){
    tL(gr,count?'播放顺序预览 · 前 '+count+' 首':'播放顺序预览',FONT.sect,COL.text,px,m.top,pw,Math.round(28*s));
    if(count){
      ssFillContinuousRect(gr,px,m.top+Math.round(34*s),pw,count*rowH,rMd,rMd,COL.elev);
      strokeRound(gr,px,m.top+Math.round(34*s),pw,count*rowH,rMd,1,COL.line);
    }
  }
  else tL(gr,notice,FONT.pl,COL.text,px,y+Math.round(88*s),w-Math.round(48*s),Math.round(28*s));
  if(m.withPreview&&!tracks.length){
    var emptyY=m.top+Math.round(m.areaH*.33);
    drawIcon(gr,'queue',COL.text2,px,emptyY,pw,Math.round(36*s),Math.round(24*s));
    tC(gr,notice,FONT.pl,COL.text2,px+12,emptyY+Math.round(44*s),pw-24,Math.round(30*s));
  }
  for(var i=0;i<count;i++){
    var ry=m.top+Math.round(34*s)+i*rowH, tr=tracks[i];
    if(i>0)gr.DrawLine(px+10,ry,px+pw-10,ry,1,COL.line);
    tL(gr,String(i+1),FONT.rowNum,COL.text3,px+10,ry,Math.round(26*s),rowH);
    var label=(tr.title||'未知曲目')+(tr.artist?' · '+tr.artist:'');
    var unanalyzed=tr.analyzed===false,badgeW=unanalyzed?Math.round(52*s):0;
    tL(gr,label,FONT.qName,COL.text,px+Math.round(38*s),ry,Math.max(20,pw-Math.round(48*s)-badgeW),rowH);
    if(unanalyzed){
      var bh0=Math.round(18*s),by0=ry+Math.round((rowH-bh0)/2),bx0=px+pw-badgeW-Math.round(8*s);
      ssFillContinuousRect(gr,bx0,by0,badgeW,bh0,Math.round(4*s),Math.round(4*s),COL.hover);
      tC(gr,'待分析',FONT.plSub,COL.text3,bx0,by0,badgeW,bh0);
    }
  }
  tC(gr,'风格跳跃',FONT.pl,COL.text2,m.rightX,m.top,m.rightW,Math.round(26*s));
  gr.DrawImage(ssGradientGrid(size,rMd),gx,gy,size,size,0,0,size,size);
  strokeRound(gr,gx,gy,size,size,rMd,1,COL.line);
  tC(gr,'极少听',FONT.pl,COL.text2,gx-m.labelW-4,Math.round(gy+size/2-18*s),m.labelW,Math.round(36*s));
  tC(gr,'最常听',FONT.pl,COL.text2,gx+size+4,Math.round(gy+size/2-18*s),m.labelW,Math.round(36*s));
  tC(gr,'风格相似',FONT.pl,COL.text2,m.rightX,gy+size+Math.round(5*s),m.rightW,Math.round(26*s));
  if(!staticOnly)ssDrawGlassBall(gr,gx,gy,size);
  var fy=m.presetY,gap=Math.round(8*s),btnW=Math.floor((m.rightW-gap*2)/3),bh=Math.round(34*s);
  ssButton(gr,m.rightX,fy,btnW,bh,'均衡','balanced',!ssApplyId,false);
  ssButton(gr,m.rightX+btnW+gap,fy,btnW,bh,'常听优先','familiar',!ssApplyId,false);
  ssButton(gr,m.rightX+(btnW+gap)*2,fy,btnW,bh,'少听探索','explore',!ssApplyId,false);
  var ready=ssReady(), waiting=ssApplyId?'正在应用…':ready?'应用后按此预览顺序播放':count?'正在更新预览…':'';
  var error=ssError||ssMessage||(ssState&&ssState.error)||'';
  var cancelW=Math.round(108*s),applyW=Math.round(118*s),actH=Math.round(38*s);
  tL(gr,error||waiting,FONT.plSub,error?COL.error:COL.text2,x+Math.round(24*s),fy+Math.round(44*s),Math.max(40,w-cancelW-applyW-Math.round(72*s)),Math.round(28*s));
  ssButton(gr,x+w-Math.round(24*s)-applyW-Math.round(12*s)-cancelW,fy+Math.round(46*s),cancelW,actH,'取消','cancel',!ssApplyId,false);
  ssButton(gr,x+w-Math.round(24*s)-applyW,fy+Math.round(46*s),applyW,actH,ssApplyId?'应用中…':'应用','apply',ready,true);
}
function ssPointerDown(x,y){
  if(!ssModal) return false;
  if(!ssApplyId&&SS_GRID&&x>=SS_GRID.x-14&&x<=SS_GRID.x+SS_GRID.size+14&&y>=SS_GRID.y-14&&y<=SS_GRID.y+SS_GRID.size+14){
    ssDragging=true; var p=ssMapPoint(x,y,SS_GRID); ssSetDraft(p.x,p.y);
  }
  return true;
}
function ssPointerMove(x,y){
  if(!ssModal) return false;
  if(ssDragging){ var p=ssMapPoint(x,y,SS_GRID); ssSetDraft(p.x,p.y); }
  else ssRepaintPreference();
  return true;
}
function ssPointerUp(x,y){
  if(!ssModal) return false;
  if(ssDragging){ var p=ssMapPoint(x,y,SS_GRID); ssSetDraft(p.x,p.y); ssDragging=false; return true; }
  var b=hit(SS_HB,x,y); if(!b||!b.enabled) return true;
  if(b.act==='apply') ssApply(); else if(b.act==='cancel') ssCancel();
  else if(b.act==='strategy-round'||b.act==='strategy-free'){
    var nextStrat=b.act==='strategy-free'?'free':'round';
    if(ssState)ssState.shuffle_strategy=nextStrat;
    ssSend('shuffle_strategy',{strategy:nextStrat});
    if(typeof ssDropModalImage==='function')ssDropModalImage();
    repaintAll();
  }
  else if(b.act==='familiar') ssGlideDraftTo(.75,0); else if(b.act==='explore') ssGlideDraftTo(-.75,0); else ssGlideDraftTo(0,0);
  return true;
}
// Bridge snapshots replace the arrays. Reuse the counts while scrolling the same queue.
var ssQueueCountCache=null;
function ssQueueSongCounts(priority,following){
  var trunc=!!(ssState&&(typeof pbShuffle!=='undefined'&&pbShuffle?ssState.remaining_truncated:ssState.native_next_truncated));
  var exactAuto=trunc&&ssState?Number(pbShuffle?ssState.remaining_count:ssState.native_next_count):0;
  if(ssQueueCountCache&&ssQueueCountCache.priority===priority&&ssQueueCountCache.following===following&&ssQueueCountCache.exactAuto===exactAuto)return ssQueueCountCache;
  var manualIds=new Set(priority.map(function(row){return row.id;}));
  var followingIds=new Set(following.map(function(row){return row.id;}));
  var total=manualIds.size;
  for(var id of followingIds)if(!manualIds.has(id))total++;
  var automatic=followingIds.size;
  if(trunc&&exactAuto>automatic){total+=(exactAuto-automatic);automatic=exactAuto;}
  ssQueueCountCache={priority:priority,following:following,exactAuto:exactAuto,manual:manualIds.size,automatic:automatic,total:total};
  return ssQueueCountCache;
}
var HB_QUEUE_HDR=[];
function ssQueueSourceSummary(){
  if(!ssState)return {label:'未选择播放来源',temp:false,kind:'none'};
  var src=ssState.source_name||'';
  if(src==='__smartshuffle_radio__'){
    var title=ssState.radio&&ssState.radio.title?ssState.radio.title:'';
    return {label:title?('相似电台 · '+title):'相似电台',temp:true,kind:'radio'};
  }
  if(src==='__smartshuffle_smart__'){
    var stitle=ssState.smart_collection&&ssState.smart_collection.title?ssState.smart_collection.title:'';
    return {label:stitle?('智能合集 · '+stitle):'智能合集',temp:true,kind:'smart'};
  }
  if(src&&!(typeof isHiddenPl==='function'&&isHiddenPl(src))){
    return {label:'来源 · '+src,temp:false,kind:'playlist'};
  }
  return {label:ssState.source?'临时歌曲列表':'未选择播放来源',temp:!!ssState.source,kind:'temp'};
}
function ssOpenSourcePicker(box){
  if(!ssState||typeof ssShowPopup!=='function')return;
  var items=[],sum=ssQueueSourceSummary(),ret=ssState.return_source;
  if(sum.temp){
    if(ret&&ret.name){
      items.push({label:'返回原歌单「'+ret.name+'」',primary:true,icon:'back',run:function(){ssSend('return_source',{play:false});repaintAll();}});
      items.push({label:'立即切回并播放「'+ret.name+'」',icon:'play',run:function(){ssSend('return_source',{play:true});repaintAll();}});
    }
    items.push({label:'将当前列表另存为新歌单',icon:'add',run:function(){ssSend('save_source_playlist',{});repaintAll();}});
    items.push({separator:true});
  }
  var playlists=(ssState.playlists||[]).filter(function(p){return p&&p.name&&!(typeof isHiddenPl==='function'&&isHiddenPl(p.name));});
  if(playlists.length){
    items.push({heading:true,label:'切换后续待播来源（不打断当前曲）'});
    for(var i=0;i<playlists.length;i++){
      (function(p){
        items.push({label:p.name,checked:p.guid===ssState.source,run:function(){ssSend('set_source',{playlist_guid:p.guid,play:false});repaintAll();}});
      })(playlists[i]);
    }
    items.push({separator:true});
    var playNowChildren=playlists.map(function(p){
      return {label:p.name,checked:p.guid===ssState.source,run:function(){ssSend('set_source',{playlist_guid:p.guid,play:true});repaintAll();}};
    });
    items.push({label:'立即切换并播放歌单',icon:'play',children:playNowChildren});
  }else{
    items.push({label:'暂无可切换的用户歌单',disabled:true});
  }
  ssShowPopup(items,box.x0,box.y1+4,'',false,'playback',box,true);
}
function ssQueueHeaderAt(x,y){
  for(var i=HB_QUEUE_HDR.length-1;i>=0;i--)if(inRect(x,y,HB_QUEUE_HDR[i]))return HB_QUEUE_HDR[i];
  return null;
}
function ssActivateQueueHeader(act){
  if(!act)return false;
  if(act.act==='source-picker'){ssOpenSourcePicker(act);return true;}
  if(act.act==='return-source'){ssSend('return_source',{play:false});repaintAll();return true;}
  if(act.act==='clear-priority'){ssSend('queue_clear',{scope:'priority'});repaintAll();return true;}
  if(act.act==='reshuffle'){ssSend('restart');repaintAll();return true;}
  return false;
}
function ssDrawNativeQueue(gr,r,x,qy,bottom){
  if(!ssState) return false;
  HB_QUEUE_HDR=[];
  var list=(pbShuffle?ssState.remaining:ssState.native_next)||[], priority=ssState.queue||[], rowCount=priority.length+list.length;
  var counts=ssQueueSongCounts(priority,list);
  var metrics=ssTrackTextMetrics(ssDensity,true);
  var rh=Math.max(56,metrics.height+metrics.title+4);
  var headerH=Math.round(30*ssDensity),act=Math.max(34,Math.round(32*ssDensity)),width=r.w-36;
  var s=ssDensity,rSm=typeof ssRad==='function'?ssRad('sm',s):Math.round(4*s),rMd=typeof ssRad==='function'?ssRad('md',s):Math.round(8*s);
  var source=ssState.source_name,showSource=source&&!isHiddenPl(source);
  var radio=source==='__smartshuffle_radio__'&&ssState.radio&&ssState.radio.title?ssState.radio:null;
  var smartCol=source==='__smartshuffle_smart__'&&ssState.smart_collection&&ssState.smart_collection.title?ssState.smart_collection:null;
  var autoLabel=radio?('相似电台 · '+radio.title):smartCol?('智能合集 · '+smartCol.title):(source==='__smartshuffle_radio__'?'相似电台':source==='__smartshuffle_smart__'?'智能合集':pbShuffle?(ssState.shuffle_strategy==='free'?'智能随机 · 自由偏好':'智能随机 · 本轮剩余'):showSource?'歌单 · '+source:'歌单后续');

  // Compact Active Playback Source selector bar (always visible at top of Queue pane)
  var sum=ssQueueSourceSummary(),srcH=Math.round(28*s);
  var srcBox={x0:x,y0:qy,x1:x+width,y1:qy+srcH,act:'source-picker',label:'切换播放来源：'+sum.label};
  var srcHot=hv(srcBox.x0,srcBox.y0,srcBox.x1,srcBox.y1);
  ssFillContinuousRect(gr,srcBox.x0,srcBox.y0,width,srcH,rMd,rMd,srcHot?COL.rowHover:COL.elev);
  if(typeof strokeRound==='function')strokeRound(gr,srcBox.x0,srcBox.y0,width,srcH,rMd,1,sum.temp?COL.green:COL.line);
  if(typeof drawIcon==='function'){
    drawIcon(gr,sum.temp?'sparkle':'equalizer',sum.temp?COL.green:COL.text2,srcBox.x0+Math.round(8*s),srcBox.y0,Math.round(14*s),srcH,Math.round(13*s));
    drawIcon(gr,'chevron',COL.text2,srcBox.x1-Math.round(20*s),srcBox.y0,Math.round(14*s),srcH,Math.round(13*s));
  }
  tL(gr,sum.label,FONT.plSub,sum.temp?COL.text:COL.text2,srcBox.x0+Math.round(26*s),srcBox.y0,Math.max(20,width-Math.round(48*s)),srcH);
  HB_QUEUE_HDR.push(srcBox);
  qy+=srcH+Math.round(6*s);

  // One-click Return to Previous Playlist pill when in temporary Radio / Smart Collection
  var ret=sum.temp&&ssState.return_source&&ssState.return_source.name?ssState.return_source:null;
  if(ret){
    var retH=Math.round(26*s),retText='返回 '+ret.name;
    var retBox={x0:x,y0:qy,x1:x+width,y1:qy+retH,act:'return-source',label:'返回原歌单 '+ret.name};
    var retHot=hv(retBox.x0,retBox.y0,retBox.x1,retBox.y1);
    ssFillContinuousRect(gr,retBox.x0,retBox.y0,width,retH,rMd,rMd,retHot?(COL.accentFillHover||COL.greenHover||COL.rowHover):(COL.accentTint||(typeof ssAccent==='function'?ssAccent(24):COL.rowActive)));
    if(typeof strokeRound==='function')strokeRound(gr,retBox.x0,retBox.y0,width,retH,rMd,1,COL.green);
    var retFg=retHot?(COL.onAccentFill||COL.onAccent):(COL.accentText||COL.green);
    if(typeof drawIcon==='function')drawIcon(gr,'back',retFg,retBox.x0+Math.round(8*s),retBox.y0,Math.round(14*s),retH,Math.round(13*s));
    tL(gr,retText,FONT.plSub,retFg,retBox.x0+Math.round(26*s),retBox.y0,Math.max(20,width-Math.round(34*s)),retH);
    HB_QUEUE_HDR.push(retBox);
    qy+=retH+Math.round(8*s);
  }

  var sections=[];
  if(priority.length)sections.push({label:'手动待播',scope:'priority',items:priority,songs:counts.manual});
  if(list.length)sections.push({label:autoLabel,scope:pbShuffle?'remaining':'native',items:list,songs:counts.automatic});
  var queued=null;
  tL(gr,NP?'接下来':'待播放',FONT.sect,COL.text,x,qy,width,28); qy+=29;
  if(rowCount){
    var canSort=priority.length>1||(list.length>1&&(pbShuffle||ssCanReorder(ssPlaylistInfo(list[0].playlist))));
    var sortW=canSort?Math.min(width,Math.round(114*ssDensity)):0;
    tL(gr,counts.total+' 首',FONT.qArtist,COL.text2,x,qy,width-sortW,24);
    if(canSort)tR(gr,'长按拖动排序',FONT.pl,COL.text2,x+width-sortW,qy,sortW,24);
  }else{
    tL(gr,pbShuffle?(ssState.source?'本轮已播完，可重新开始一轮。':'播放歌单后查看待播曲目。'):'已到歌单末尾',FONT.plSub,COL.text2,x,qy,width,32);
  }
  qy+=30;
  var viewport=Math.max(0,bottom-qy),contentH=rowCount*rh+sections.length*headerH;
  SS_QUEUE_MAX=Math.max(0,contentH-viewport);ssQueueScroll=clampPx(ssQueueScroll,SS_QUEUE_MAX);ssQueueScrollT=clampPx(ssQueueScrollT,SS_QUEUE_MAX);
  if(viewport<1||!rowCount)return true;
  var drawScroll=Math.round(ssQueueScroll),top=qy,sectionY=top-drawScroll;
  var parentGr=gr,layer=ssBeginViewport('queue-list',gr,r.x,top,r.w,viewport);
  gr=layer.gr;
  try{
    for(var section of sections){
      if(sectionY>=bottom)break;
      var rowTop=sectionY+headerH,first=Math.max(0,Math.floor((top-rowTop)/rh));
      if(rowTop>top){
        gr.FillSolidRect(x,sectionY,width,1,COL.line);
        var secAction=section.scope==='priority'?{act:'clear-priority',text:'清空',label:'清空手动待播队列'}:
          (section.scope==='remaining'&&pbShuffle&&source!=='__smartshuffle_radio__'?{act:'reshuffle',text:'换一批',label:'重排待播队列'}:null);
        var countText=section.songs+' 首';
        var countW=typeof ssMeasureText==='function'?Math.ceil(ssMeasureText(gr,countText,FONT.qArtist))+Math.round(8*s):Math.round(44*s);
        var actBtnW=secAction?(typeof ssMeasureText==='function'?Math.ceil(ssMeasureText(gr,secAction.text,FONT.plSub))+Math.round(14*s):Math.round(48*s)):0;
        var rightReserve=countW+(actBtnW?actBtnW+Math.round(6*s):0);
        tL(gr,section.label,FONT.pl,COL.text,x,sectionY+1,Math.max(24,width-rightReserve-Math.round(6*s)),headerH-1);
        var countX=x+width-countW-(actBtnW?actBtnW+Math.round(6*s):0);
        tR(gr,countText,FONT.qArtist,COL.text2,countX,sectionY+1,countW,headerH-1);
        if(secAction&&sectionY>=top-2&&rowTop<=bottom){
          var abH=Math.round(20*s),abX=x+width-actBtnW,abY=sectionY+Math.round((headerH-abH)/2);
          var abHot=hv(abX,abY,abX+actBtnW,abY+abH);
          ssFillContinuousRect(gr,abX,abY,actBtnW,abH,rSm,rSm,abHot?COL.rowHover:COL.elev);
          if(typeof strokeRound==='function')strokeRound(gr,abX,abY,actBtnW,abH,rSm,1,COL.line);
          tC(gr,secAction.text,FONT.plSub,abHot?COL.text:COL.text2,abX,abY,actBtnW,abH);
          HB_QUEUE_HDR.push({x0:abX,y0:Math.max(top,abY),x1:abX+actBtnW,y1:Math.min(bottom,abY+abH),act:secAction.act,label:secAction.label});
        }
      }
      for(var i=first;i<section.items.length;i++){
        var rowY=rowTop+i*rh;
        if(rowY>=bottom)break;
        var tr=section.items[i],next=section===sections[0]&&i===0;
        if(queued===null&&ssQueueNeedsMetadata(tr)){
          try{queued=plman.GetPlaybackQueueContents()||[];}catch(e){queued=[];}
        }
        var meta=ssQueueDisplayMeta(tr,queued||[]);
        var hb={x0:x-8,y0:Math.max(top,rowY),x1:r.x+r.w-18,y1:Math.min(bottom,rowY+rh),rowY:rowY,rowH:rh,next:next};
        hb.title=meta.t;hb.artist=meta.a;hb.track_id=tr.id;hb.scope=section.scope;hb.queueIndex=section.scope==='native'?tr.item:i;
        if(tr.playlist!==undefined){hb.pl=tr.playlist;hb.item=tr.item;}
        var right=r.x+r.w-18,actionY=rowY+Math.round((rh-act)/2);
        hb.more={x0:right-act,y0:actionY,x1:right,y1:actionY+act};
        if(section.scope==='priority'||section.scope==='remaining'){
          var rmW=Math.max(26,Math.round(28*s));
          hb.remove={x0:hb.more.x0-rmW-2,y0:actionY,x1:hb.more.x0-2,y1:actionY+act};
        }
        HB_Q.push(hb);
        ssDrawCachedRow(gr,'queue:'+section.scope+':'+i+':'+tr.id+':'+meta.t+':'+meta.a+(next?':next':''),r.x,rowY,r.w,rh,function(gr){
          ssDrawQueueTrackLabels(gr,meta.t,meta.a,x,rowY,hb.more.x0-x-Math.round(6*ssDensity),rh,metrics,next);
          ssDrawQueueAction(gr,hb.more);
        });
      }
      sectionY=rowTop+section.items.length*rh;
    }
  }finally{layer.finish();}
  gr=parentGr;
  SS_QUEUE_SB=drawSBV(gr,r.x+r.w-10,top,viewport,ssQueueScroll,SS_QUEUE_MAX,viewport,contentH,[r.x,top,r.x+r.w,bottom],SB_QUEUE);
  return true;
}
function ssNativeLyrics(){
  if(ssLyricChild){ rightTab='lyrics'; ssSyncLyricPanel(); repaintAll(); return; }
  if(Number(window.ID)>0){ rightTab='lyrics'; ssNativeLyricKey=''; ssSyncLyricPanel(); repaintAll(); return; }
  // ESLyric's own menu remains available, independent of local timed lyrics.
  var cmds=['View/ESLyric/显示歌词面板','View/ESLyric/Show lyric panel','View/ESLyric/桌面歌词','View/ESLyric/Desktop lyric'];
  for(var i=0;i<cmds.length;i++){ try{ if(fb.RunMainMenuCommand(cmds[i])) return; }catch(e){} }
  openMenu('view',R.queue.x+16,R.queue.y+50);
}
