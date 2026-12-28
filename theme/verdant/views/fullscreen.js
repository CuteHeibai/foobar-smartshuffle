/* verdant/views/fullscreen.js -- fullscreen chill mode and the spectrum visualizer
   Part of Verdant, an Apple Music-style theme for foobar2000. Loaded by main.js;
   every module shares one global scope, so load order is set there. */

/* ------------------------- fullscreen "chill" mode ------------------------- */
var ssRestoreAfterFullscreen=null;
var ssFsIdleTimer=0,ssFsLastInput=0,ssFsIdle=false,ssFsViewChosen=false;
function ssFsStopIdle(){
  if(ssFsIdleTimer)window.ClearTimeout(ssFsIdleTimer);
  ssDropFsBlur();
  ssFsIdleTimer=0;ssFsIdle=false;
}
function ssFsPlaybackStarted(){
  if(!ssFsViewChosen&&fsView==='default')setFsView('lyrics');
  else ssFsWakeControls();
}
function ssFsControlsHidden(){
  return ssFsIdle&&fsMode&&(fsView==='lyrics'||fsView==='default')&&!!NP&&!fb.IsPaused;
}
function ssFsIdleCheck(){
  ssFsIdleTimer=0;
  if(!fsMode||!(fsView==='lyrics'||fsView==='default'))return;
  var remaining=3200-(Date.now()-ssFsLastInput);
  if(remaining>0){ssFsIdleTimer=window.SetTimeout(ssFsIdleCheck,remaining);return;}
  if(!NP||fb.IsPaused)return;
  if((typeof drag!=='undefined'&&drag)||(typeof ssPopup!=='undefined'&&ssPopup)||
     (typeof ssModal!=='undefined'&&ssModal)){
    ssFsWakeControls();return;
  }
  ssFsIdle=true;repaintAll();
}
function ssFsWakeControls(){
  if(ssFsIdle){ssFsIdle=false;repaintAll();}
  ssFsLastInput=Date.now();
  if(!ssFsIdleTimer&&fsMode&&(fsView==='lyrics'||fsView==='default')&&typeof window!=='undefined'&&window.SetTimeout)
    ssFsIdleTimer=window.SetTimeout(ssFsIdleCheck,3200);
}
var ssFsTransFrom=null,ssFsTransT=1,ssFsFullPaintUntil=0;
function ssStopFsTransition(){
  if(typeof ssAnimCancel==='function')ssAnimCancel('fs:enter');
  ssFsTransFrom=null;ssFsTransT=1;
}
function ssStartFsEnterTransition(fromRect){
  ssStopFsTransition();
  if(!fsMode||!fromRect||!(fsView==='default'||(fsView==='lyrics'&&NP&&ssFsSplitGeometry(W,H,ssFsStageBottom(W,H)))))return;
  if(typeof ssAnimSpring!=='function'||typeof ssAnimEnabled!=='function'||!ssAnimEnabled())return;
  var relBottom=(fromRect.h||H)-fromRect.y;
  ssFsTransFrom={x:fromRect.x,y:Math.max(0,H-relBottom),size:fromRect.size};
  ssFsTransT=0;
  ssAnimSpring('fs:enter',1,{from:0,omega:48,epsilon:0.015,zone:'all',
    onUpdate:function(v){ssFsTransT=Math.max(0,Math.min(1,v));},
    onDone:function(){ssFsTransT=1;ssFsTransFrom=null;}
  });
}
function enterFullscreen(){
  if(fsMode)return;
  ssAbortResize();
  ssStopFsTransition();
  if(typeof ssHideLyrics==='function')ssHideLyrics();
  if(typeof ssStopFooterMarquee==='function')ssStopFooterMarquee();
  if(typeof ssDropTransition==='function')ssDropTransition();
  ssFsFullPaintUntil=Date.now()+360;
  fsMode=true;
  if(!ssFsViewChosen&&fsView==='default'&&typeof NP!=='undefined'&&NP)fsView='lyrics';
  ssFsWakeControls();
  try{
    if(UIWizard && UIWizard.WindowState!==1){
      var rect={x:UIWizard.WindowX,y:UIWizard.WindowY,w:UIWizard.WindowWidth,h:UIWizard.WindowHeight};
      UIWizard.ToggleMaximize();ssRestoreAfterFullscreen=rect;
    }
  }catch(e){}
  applyCaption();applyKeyMode();
  if(fsView==='viz')startViz();
  if(fsView==='lyrics'){loadLyrics();lySnap=true;}
  repaintAll();
}
function exitFullscreen(){
  ssFsStopIdle();
  ssStopFsTransition();
  if(typeof ssHideLyrics==='function')ssHideLyrics();
  if(fsView==='stats'){
    ssStatsStop();
    fsView=ssFsStatsPrevious;
  }
  fsMode=false;stopViz();
  if(ssRestoreAfterFullscreen){
    var rect=ssRestoreAfterFullscreen;ssRestoreAfterFullscreen=null;
    try{
      if(UIWizard && UIWizard.WindowState===1){
        UIWizard.ExitMaximize();
        if(rect.w>0 && rect.h>0){
          if(UIWizard.WindowWidth!==rect.w||UIWizard.WindowHeight!==rect.h)UIWizard.SetWindowSize(rect.w,rect.h);
          if(UIWizard.WindowX!==rect.x||UIWizard.WindowY!==rect.y)UIWizard.SetWindowPosition(rect.x,rect.y);
        }
      }
    }catch(e){}
  }
  applyCaption();
  if(view==='stats')ssStatsStart();
  applyKeyMode();repaintAll();
}
// One rounded pixel rectangle drives painting, text clearance and interrupted moves.
function ssFsCoverFrame(bot){
  var split=fsView==='lyrics'&&NP&&ssFsSplitGeometry(W,H,bot);
  if(!split&&fsView!=='default')return null;
  var s=ssFsScale(W,H),m=split||ssFsDefaultGeometry(W,bot,s,ssFsCoverScale(W,H));
  var from=ssFsTransFrom||m,t=ssFsTransFrom?Math.max(0,Math.min(1,ssFsTransT)):1;
  var x=Math.round(from.x+(m.x-from.x)*t),y=Math.round(from.y+(m.y-from.y)*t);
  var size=Math.max(1,Math.round(from.size+(m.size-from.size)*t));
  // Wait for the caption and lyric viewport even on short stages.
  var statusBottom=m.y-Math.round(29*s)+Math.round(22*s);
  var below=(m.textY-y-size)/(m.textY-m.y-m.size);
  var beside=split?(split.panel.x-x-size)/(split.panel.x-m.x-m.size):(y-statusBottom)/(m.y-statusBottom);
  var reveal=Math.max(0,Math.min(1,(t-.58)/.41,below,beside));
  return {x:x,y:y,size:size,target:m.size,scale:split?s*1.4:s,reveal:reveal};
}
function setFsView(v){
  var from=null;
  if(typeof NP!=='undefined'&&NP&&v!==fsView&&
     ((v==='lyrics'&&fsView==='default')||(v==='default'&&fsView==='lyrics'))){
    var bot=ssFsStageBottom(W,H),split=ssFsSplitGeometry(W,H,bot);
    if(split&&!(typeof ssInstrumentalStage==='function'&&ssInstrumentalStage()))from=ssFsCoverFrame(bot);
  }
  if(v!==fsView)ssStopFsTransition();
  if(fsView==='stats')ssStatsStop();
  if(typeof ssHideLyrics==='function')ssHideLyrics();
  fsView=v;ssFsViewChosen=true;ssFsWakeControls();
  if(from)ssStartFsEnterTransition(from);
  if(v==='viz')startViz();else stopViz();
  if(v==='lyrics'){loadLyrics();lySnap=true;}
  applyKeyMode();repaintAll();
}
function doFsAct(act,album){
  if(act==='retry-lyrics'){
    if(typeof ssLyricsIssue!=='undefined'&&ssLyricsIssue&&ssCanReadLyricDocument()){lyricsFor=null;loadLyrics();repaintAll();}
  }else if(act==='browse'){view='songs';songsScroll=songsScrollT=0;exitFullscreen();}
  else if(act==='featured'&&album)ssPlayCollection('play_album',[album]);
  else if(act==='fs-default')setFsView('default');
  else if(act==='fs-lyrics')setFsView('lyrics');
  else if(act==='fs-viz')setFsView('viz');
  else if(act==='lyrics') setFsView(fsView==='lyrics'?'default':'lyrics');
  else if(act==='viz') setFsView(fsView==='viz'?'default':'viz');
  else if(act==='stats-back')setFsView(ssFsStatsPrevious);
}
/* ---- audio spectrum visualizer: real PCM via fb.GetAudioChunk -> FFT bars ----
   Three things separate a spectrum that looks designed from one that merely twitches, and all
   three live here rather than in the drawing:
     - bands spaced in HERTZ, not in FFT bin index. The chunk carries its own SampleRate, so band
       edges are derived from it once per rate and cached. Spacing by index quietly put the bands
       in the wrong place on anything that was not 44.1k.
     - a treble tilt. Music is bass-heavy, so an untilted spectrum is a wall on the left and a flat
       line on the right. Everything above VIZ_TILT_HZ is lifted and everything below it trimmed.
     - dB, mapped from a floor to a ceiling. Loudness is logarithmic; the old log(1+m*8)/3.5 was a
       curve chosen to look plausible rather than to mean anything.
   Dynamics are asymmetric on top of that: a transient has to arrive instantly and leave slowly. */
var VIZ_N=72, VIZ_FFT=2048, VIZ_MS=33, VIZ_TOP=200;
var VIZ_ATK=0.62, VIZ_REL=0.14;              // per frame: fast attack, slow release
/* The dB window mapped onto 0..1, and the main tuning knob here. A pure full-scale sine lands one
   bin at -6 dB, and the tilt adds up to +14 on top, so a window ending at -8 pinned ordinary music
   against the ceiling with every bar at maximum. Ending at 0 leaves the top of the range for what
   is actually a peak. Raise the floor to make quiet passages calmer, lower it to make them busier. */
var VIZ_DB_FLOOR=-52, VIZ_DB_CEIL=0;
var VIZ_TILT_HZ=250, VIZ_TILT=0.42;          // treble lift, as an exponent on (f/VIZ_TILT_HZ)
var VIZ_F0=32;                               // lowest band edge; the top edge follows the rate
var vizRe=null, vizIm=null, vizWin=null, vizBand=null;

function vizBuffers(){ if(!vizRe){ vizRe=new Float64Array(VIZ_FFT); vizIm=new Float64Array(VIZ_FFT); } }
// Hann window, built once per size: 2048 cosines every frame is pure waste
function vizWindow(n){
  if(vizWin && vizWin.n===n) return vizWin.w;
  var w=new Float64Array(n);
  for(var i=0;i<n;i++) w[i]=0.5-0.5*Math.cos(2*Math.PI*i/(n-1));
  vizWin={n:n,w:w}; return w;
}
/* Band edges in Hz -> bin ranges, plus each band's tilt gain. Cached per (rate, size), both of
   which only change when the output format does. The lowest bands can land on the same bin --
   2048 points at 44.1k is ~21 Hz -- and that is fine: neighbouring bass bars moving together is
   what bass actually looks like. */
function vizBands(sr,n){
  if(vizBand && vizBand.sr===sr && vizBand.n===n) return vizBand;
  var half=n>>1, hz=sr/n, top=Math.min(16000,sr*0.45), i;
  var lo=[], hi=[], tilt=[];
  for(i=0;i<VIZ_N;i++){
    var fa=VIZ_F0*Math.pow(top/VIZ_F0,i/VIZ_N), fz=VIZ_F0*Math.pow(top/VIZ_F0,(i+1)/VIZ_N);
    var b0=Math.max(1,Math.round(fa/hz)), b1=Math.max(b0+1,Math.round(fz/hz));
    if(b0>=half) b0=half-1;
    if(b1>half) b1=half;
    var g=Math.pow(Math.sqrt(fa*fz)/VIZ_TILT_HZ,VIZ_TILT);
    lo.push(b0); hi.push(b1); tilt.push(g<0.45?0.45:(g>5?5:g));
  }
  vizBand={sr:sr,n:n,lo:lo,hi:hi,tilt:tilt}; return vizBand;
}
// one band's envelope: instant rise, slow fall
function vizStep(i,val){
  var cur=vizBars[i]||0;
  cur+=(val-cur)*((val>cur)?VIZ_ATK:VIZ_REL);
  if(cur<0.0008) cur=0;
  vizBars[i]=cur;
}
function vizDecay(){ for(var i=0;i<VIZ_N;i++) vizStep(i,0); }
/* Oscilloscope trace, captured from the same chunk as the spectrum. Three details do the work:
   buckets are AVERAGED rather than point-sampled, so the trace is anti-aliased instead of aliased;
   it starts at a rising zero crossing, so a steady tone stands still instead of sliding across the
   screen frame after frame; and the level is tracked, so a quiet passage still draws a wave rather
   than a flat line. */
var VIZ_WAVE_N=260, vizWave=[], vizWaveEnv=0.15;
function vizCapture(d,cc,sc){
  var span=Math.min(sc,2048), base=(sc-span)*cc, i, k, c, v;
  var scan=Math.floor(span/3), t=0, prev=0;
  for(i=0;i<scan;i++){                            // trigger: first rising zero crossing
    v=d[base+i*cc]||0;
    if(prev<0 && v>=0){ t=i; break; }
    prev=v;
  }
  var step=(span-t)/VIZ_WAVE_N, peak=0, acc, cnt, s, e, mono;
  for(i=0;i<VIZ_WAVE_N;i++){
    s=t+Math.floor(i*step); e=t+Math.floor((i+1)*step); if(e<=s) e=s+1;
    acc=0; cnt=0;
    for(k=s;k<e && k<span;k++){
      mono=0;
      for(c=0;c<cc;c++) mono+=d[base+k*cc+c]||0;
      acc+=mono/cc; cnt++;
    }
    v=cnt?acc/cnt:0;
    if(v>peak) peak=v; else if(-v>peak) peak=-v;
    vizWave[i]=(vizWave[i]||0)+(v-(vizWave[i]||0))*0.55;
  }
  vizWaveEnv+=(peak-vizWaveEnv)*((peak>vizWaveEnv)?0.5:0.03);
}
function vizWaveDecay(){
  for(var i=0;i<VIZ_WAVE_N;i++) vizWave[i]=(vizWave[i]||0)*0.80;
  vizWaveEnv+=(0.15-vizWaveEnv)*0.05;
}
function vizAnalyse(ch){
  var d=ch.Data, cc=ch.ChannelCount||2, sc=ch.SampleCount, sr=ch.SampleRate||44100;
  if(!d || !sc) return false;
  var n=VIZ_FFT; while(n>256 && n>sc) n>>=1;      // a short chunk gets a smaller transform, not none
  if(n<256) return false;
  if(vizStyle==='wave') vizCapture(d,cc,sc);      // before the FFT: it destroys the input buffer
  vizBuffers();
  var re=vizRe, im=vizIm, w=vizWindow(n), i, c;
  var start=(sc-n)*cc; if(start<0) start=0;       // the MOST RECENT n samples, not a decimated scan
  for(i=0;i<n;i++){
    var si=start+i*cc, v=0;
    for(c=0;c<cc;c++) v+=d[si+c]||0;
    re[i]=(v/cc)*w[i]; im[i]=0;
  }
  fftMag(re,im,n);
  var B=vizBands(sr,n), half=n>>1, scale=2/n, k, m, pw;
  for(i=0;i<VIZ_N;i++){
    m=0;
    for(k=B.lo[i];k<B.hi[i] && k<half;k++){ pw=re[k]*re[k]+im[k]*im[k]; if(pw>m) m=pw; }
    m=Math.sqrt(m)*scale*B.tilt[i];
    var db=20*Math.log(m+1e-9)/Math.LN10;
    vizStep(i,clamp01((db-VIZ_DB_FLOOR)/(VIZ_DB_CEIL-VIZ_DB_FLOOR)));
  }
  return true;
}
function vizIdle(){
  for(var i=0;i<VIZ_N;i++) if((vizBars[i]||0)>0) return false;
  if(vizStyle==='wave') for(i=0;i<VIZ_WAVE_N;i++) if(Math.abs(vizWave[i]||0)>0.0005) return false;
  return true;
}
var vizWasIdle=false;
function vizUpdate(){
  if(!fsMode || fsView!=='viz'){ stopViz(); return; }
  if(!fsMode||fsView!=='viz')return;
  var ch=null, ok=false;
  try{ ch=fb.GetAudioChunk(0.06); }catch(e){ ch=null; }
  if(ch && ch.SampleCount>0){ try{ ok=vizAnalyse(ch); }catch(e){ ok=false; } }
  if(ok) vizWasIdle=false;
  else {
    vizDecay();                                    // paused, stopped, or no visualisation stream
    if(vizStyle==='wave') vizWaveDecay();
    // once everything has decayed to nothing there is no reason to keep repainting an empty band
    var idle=vizIdle();
    if(idle && vizWasIdle) return;
    vizWasIdle=idle;
  }
  repaintViz();
}
function fftMag(re,im,n){
  var i,j=0,k,l,t; for(i=1;i<n;i++){ var bit=n>>1; for(;j&bit;bit>>=1) j^=bit; j^=bit; if(i<j){ t=re[i];re[i]=re[j];re[j]=t; t=im[i];im[i]=im[j];im[j]=t; } }
  for(l=2;l<=n;l<<=1){ var ang=-2*Math.PI/l, wr=Math.cos(ang), wi=Math.sin(ang); for(i=0;i<n;i+=l){ var cr=1,ci=0; for(k=0;k<l/2;k++){ var pr=re[i+k], pi=im[i+k], qr=cr*re[i+k+l/2]-ci*im[i+k+l/2], qi=cr*im[i+k+l/2]+ci*re[i+k+l/2]; re[i+k]=pr+qr; im[i+k]=pi+qi; re[i+k+l/2]=pr-qr; im[i+k+l/2]=pi-qi; var ncr=cr*wr-ci*wi; ci=cr*wi+ci*wr; cr=ncr; } } }
}
function startViz(){ if(!vizTimer){ vizTimer=window.SetInterval(vizUpdate,VIZ_MS); } }
function stopViz(){ if(vizTimer){ window.ClearInterval(vizTimer); vizTimer=null; } }
// name of the real playlist driving playback, or null (e.g. playing from library/search/artist)
function npPlaylistSrc(){
  var loc=playingLoc(), pli=(loc&&loc.IsValid)?loc.PlaylistIndex:-1;
  if(pli<0) return null;
  var rnm=plName(pli);
  if(rnm===SHUF) return ssState?ssState.source_name:null;
  if(rnm && !isHiddenPl(rnm)) return rnm;
  return null;
}
function fsMiniNP(gr){   // small cover + title + artist, top-left (lyrics/viz views)
  var sc=typeof ssFsScale==='function'?ssFsScale(W,H):1;
  var ink=NP?COL.fsInk:COL.text,secondary=NP?ssAlpha(COL.fsInk,215):COL.text2;
  var padX=Math.round(64*sc),s=Math.round(64*sc),src=npPlaylistSrc();
  if(src){
    var lbl='正在播放歌单  ',srcFont=ssFsFont(FONT.fsSrc,sc),srcNameFont=ssFsFont(FONT.fsSrcName,sc),srcH=Math.round(20*sc),srcY=Math.round(50*sc);
    tL(gr,lbl,srcFont,secondary,padX,srcY,W/2,srcH);
    var lw=ssMeasureText(gr,lbl,srcFont,srcH);
    tL(gr,src,srcNameFont,ink,padX+lw,srcY,Math.max(0,W/2-lw),srcH);
  }
  var rMiniMd=typeof ssRad==='function'?ssRad('md',sc):8,resMini=typeof ssResumeTrack==='function'?ssResumeTrack():null;
  var miniCov=NP||(resMini&&typeof ssFooterCoverHandle==='function'?ssFooterCoverHandle(resMini):null),covY=Math.round(74*sc);
  if(miniCov){
    drawRounded(gr,padX,covY,s,rMiniMd,miniCov,'np');
    if(typeof strokeRound==='function'&&typeof ssInk==='function')strokeRound(gr,padX,covY,s,s,rMiniMd,1,ssInk(typeof SS_APPEARANCE!=='undefined'&&SS_APPEARANCE==='dark'?36:18));
  }else ssDrawIdleRecord(gr,padX,covY,s);
  var tx=padX+s+Math.round(18*sc),tw=Math.max(80,Math.round(W/2));
  tL(gr,NP?(npTitleStr||'尚未播放'):resMini?(resMini.title||'尚未播放'):'尚未播放',ssFsFont(FONT.sect2,sc),ink,tx,covY+Math.round(6*sc),tw,Math.round(28*sc));
  tL(gr,NP?npArtistStr:(resMini?resMini.artist:''),ssFsFont(FONT.qName,sc),secondary,tx,covY+Math.round(38*sc),tw,Math.round(22*sc));
}
// Fullscreen renders the release's centred stage at the available desktop scale.
function ssFsTransportScale(w,h){return Math.max(.75,Math.min(1.7,Math.round(Math.min(w/1180,h/780)*40)/40));}
function ssFsScale(w,h){return Math.min(1.4,ssFsTransportScale(w,h));}
function ssFsCoverScale(w,h){return Math.min(1.65,ssFsTransportScale(w,h));}
function ssFsStageBottom(w,h){return h-Math.round((w>=920&&h>=560?156:172)*ssFsTransportScale(w,h));}
var ssFsFonts=new Map();
function ssFsFont(font,s){
  if(s===1)return font;
  var size=Math.max(ssFontFloor(font.Name),Math.round(font.Size*s)),key=[font.Name,size,font.Style||0].join('|');
  if(!ssFsFonts.has(key)){
    var face=gdi.Font(font.Name,size,font.Style||0);
    SS_FONT_META.push({font:face,name:font.Name,size:size,style:font.Style||0});
    ssFsFonts.set(key,face);
  }
  return ssFsFonts.get(key);
}
function ssFsDefaultGeometry(width,bot,s,coverScale){
  var top=Math.round(56*s),gap=Math.round(20*s),caption=Math.round(126*s);
  var size=Math.max(1,Math.min(Math.round(420*coverScale),width-Math.round(64*s),bot-top-gap-caption));
  var y=top+Math.max(0,Math.round((bot-top-size-gap-caption)*.60));
  var textW=Math.max(1,width-Math.round(Math.max(48*s,width*.16)));
  return {x:Math.round((width-size)/2),y:y,size:size,textX:Math.round((width-textW)/2),textY:y+size+gap,textW:textW};
}
function ssFsTextInk(opacity,alpha){
  var a=alpha===undefined?255:alpha;
  if(opacity<1)a=Math.round(a*opacity);
  return a===255?COL.fsInk:ssAlpha(COL.fsInk,a);
}
function drawFsDefault(gr,bot,opacity){
  var s=ssFsScale(W,H);
  var resume=typeof ssResumeTrack==='function'?ssResumeTrack():null;
  var album=!NP&&!resume&&W>=530&&bot>=278?ssHomeAlbumSelection(getAlbumCatalog().albums)[0]:null;
  var bw=128,bx=Math.round((W-bw)/2),by=Math.max(30,Math.round((bot-100)/2))+48;
  if(NP||resume||album){
    var m=ssFsDefaultGeometry(W,bot,s,ssFsCoverScale(W,H));
    var status=NP?(fb.IsPaused?'已暂停':'正在播放'):resume?('上次播放 · '+fmtTime(resume.seconds)):'推荐专辑';
    if(typeof fsView!=='undefined'&&fsView==='lyrics'&&typeof ssInstrumentalStage==='function'&&ssInstrumentalStage())status='纯音乐';
    var ink=NP?ssFsTextInk(opacity):COL.text,secondary=NP?ink:COL.text2;
    tCE(gr,status,ssFsFont(FONT.fsSrc,s),secondary,m.textX,m.y-Math.round(29*s),m.textW,Math.round(22*s));
    var title=NP?(npTitleStr||'尚未播放'):resume?(resume.title||'尚未播放'):album.album;
    var artist=NP?npArtistStr:resume?(resume.artist||''):ssArtistName(album.artist),src=NP?npPlaylistSrc():null;
    var source=src?'歌单 · '+src:'';
    var rFsLg=typeof ssRad==='function'?ssRad('lg',s):Math.round(12*s);
    var coverHandle=NP||(resume&&typeof ssFooterCoverHandle==='function'?ssFooterCoverHandle(resume):null)||(album&&album.handle);
    if(!ssFsTransFrom)drawRounded(gr,m.x,m.y,m.size,rFsLg,coverHandle,NP?'np':resume?resume.title:album.album);
    var fsDark=typeof SS_APPEARANCE!=='undefined'&&SS_APPEARANCE==='dark';
    if(!ssFsTransFrom&&gr&&typeof gr.DrawPolygon==='function'&&typeof strokeRound==='function'&&typeof ssInk==='function')
      strokeRound(gr,m.x,m.y,m.size,m.size,rFsLg,1,NP?ssAlpha(COL.fsInk,42):ssInk(fsDark?42:22));
    tCE(gr,title,ssFsFont(FONT.fsTitle,s),ink,m.textX,m.textY,m.textW,Math.round(45*s));
    tCE(gr,artist,ssFsFont(FONT.fsArtist,s),secondary,m.textX,m.textY+Math.round(44*s),m.textW,Math.round(30*s));
    if(NP||resume){
      if(source)tCE(gr,source,ssFsFont(FONT.fsSrc,s),secondary,m.textX,m.textY+Math.round(83*s),m.textW,Math.round(26*s));
      return;
    }
    var buttonH=Math.round(42*s),buttonY=Math.round(m.textY+79*s);
    var play=ssDrawAlbumPlayAction(gr,Math.round(W/2-166*s),buttonY,Math.round(175*s),buttonH,'播放这张专辑',ssFsFont(FONT.pl,s),true);
    play.album=album;HB_FS.push(play);
    var libraryX=Math.round(W/2+24*s),libraryW=Math.round(122*s);
    var hot=hv(libraryX,buttonY,libraryX+libraryW,buttonY+buttonH),rFsSm=typeof ssRad==='function'?ssRad('sm',s):Math.round(4*s);
    if(hot)ssFillContinuousRect(gr,libraryX,buttonY,libraryW,buttonH,rFsSm,rFsSm,COL.rowHover);
    tC(gr,'浏览音乐库',ssFsFont(FONT.fsSrc,s),hot?COL.text:COL.text2,libraryX,buttonY,libraryW,buttonH);
    HB_FS.push({x0:libraryX,y0:buttonY,x1:libraryX+libraryW,y1:buttonY+buttonH,act:'browse'});
    return album;
  }

  var fill=hv(bx,by,bx+bw,by+36)?(COL.accentFillHover||COL.greenHover):(COL.accentFill||COL.green),rIdleMd=typeof ssRad==='function'?ssRad('md',s):Math.round(8*s);
  ssFillContinuousRect(gr,bx,by,bw,36,rIdleMd,rIdleMd,fill);
  tC(gr,'浏览音乐库',FONT.action||FONT.pl,COL.onAccentFill||COL.onPlay,bx,by,bw,36);
  HB_FS.push({x0:bx,y0:by,x1:bx+bw,y1:by+36,act:'browse'});

}
function ssFsSplitGeometry(w,h,bot){
  if(w<920||h<560)return null;
  var s=ssFsScale(w,h),top=Math.round(67*s),caption=Math.round(96*s);
  var span=Math.min(w,Math.round(1960*s)),left=Math.round((w-span)/2);
  var size=Math.min(Math.round(span*.344),Math.round(540*ssFsCoverScale(w,h)),bot-top-caption);
  if(size<200)return null;
  var x=left+Math.round(span*.247-size/2),y=Math.round((top+bot-size-caption)/2);
  var lx=left+Math.round(span*.49);
  return {x:x,y:y,size:size,textY:y+size+Math.round(15*s),
    panel:{x:lx,y:top,w:w-left-lx-Math.round(span*.065),h:bot-top}};
}
function ssFsLyricsRect(w,h,bot){
  var m=ssFsSplitGeometry(w,h,bot);
  if(m)return m.panel;
  var s=ssFsScale(w,h),x=Math.round(140*s),y=Math.max(158,Math.round(165*s));
  return w>2*x&&bot>y?{x:x,y:y,w:w-2*x,h:bot-y}:null;
}
function drawFsLyrics(gr,bot,opacity){
  if(typeof ssInstrumentalStage==='function'&&ssInstrumentalStage()){drawFsDefault(gr,bot);return;}
  var m=ssFsSplitGeometry(W,H,bot),s=ssFsScale(W,H);
  if(m&&NP){
    var personal=typeof ssPersonalEnabled==='function'&&ssPersonalEnabled();
    var textW=m.size-(personal?Math.round(52*s):0);
    if(!ssFsTransFrom)drawRounded(gr,m.x,m.y,m.size,ssRad('lg',s*1.4),NP,'np');
    tL(gr,npTitleStr||'尚未播放',ssFsFont(FONT.fsTitle,s*1.24),ssFsTextInk(opacity),m.x,m.textY,textW,Math.round(44*s));
    tL(gr,npArtistStr,ssFsFont(FONT.fsArtist,s*1.23),ssFsTextInk(opacity,222),m.x,m.textY+Math.round(44*s),textW,Math.round(31*s));
    if(personal&&!(opacity<1)&&!ssFsControlsHidden()){
      var liked=ssState&&ssState.personal&&ssState.personal.now_favorite;
      ssFsIcon(gr,'favorite',liked?'heartFilled':'heart',m.x+m.size-20*s,m.textY+36*s,40*s,30*s);
    }
  }else fsMiniNP(gr);
  var r=ssFsLyricsRect(W,H,bot);
  if(r)drawFsLyricsStage(gr,r,opacity);
}
function drawFsLyricsStage(gr,r,opacity){
  // Partial lyric repaints reuse the rest of the fullscreen controls.
  if(typeof HB_FS!=='undefined')for(var b=HB_FS.length-1;b>=0;b--)
    if(HB_FS[b].act==='retry-lyrics')HB_FS.splice(b,1);
  if(!NP||ssLyricVisible)return;
  loadLyrics();
  if(noLyrics()){
    var waiting=typeof ssLyricWaiting==='function'&&ssLyricWaiting();
    var issue=typeof ssLyricsIssue!=='undefined'&&ssLyricsIssue;
    var canRetry=issue&&ssCanReadLyricDocument();
    var notice=typeof ssState!=='undefined'&&ssState&&ssState.lyrics_policy==='hide'?'已隐藏本曲歌词':'未找到歌词';
    if(waiting)notice='正在查找歌词…';
    else if(issue)notice=issue+(canRetry?' · 点击重新读取':' · 后台仍在查找');
    tC(gr,notice,FONT.sect2,ssFsTextInk(opacity),r.x,r.y,r.w,r.h);
    if(canRetry){
      var half=Math.min(r.w/2,190);
      HB_FS.push({act:'retry-lyrics',x0:r.x+r.w/2-half,x1:r.x+r.w/2+half,y0:r.y+r.h/2-24,y1:r.y+r.h/2+24});
    }
    return;
  }
  var s=ssFsScale(W,H),font=ssFsFont(FONT.fsLyric,s);
  if(lyrics.synced){
    var wide=!!ssFsSplitGeometry(W,H,ssFsStageBottom(W,H));
    // Size the largest line for this lyric viewport, independently of transport scaling.
    var active=wide?ssFsFont(FONT.fsCurrent,s):font;
    var lineHeight=(typeof gr.CalcTextHeight==='function'?gr.CalcTextHeight('Ag',active):active.Height||active.Size*1.3||1)+4;
    var fit=Math.min(1,Math.max(.72,r.h/(9.6*lineHeight)));
    active=ssFsFont(active,fit);
    drawRollingLyrics(gr,r.x,r.y,r.w,r.y+r.h,active,COL.fsInk,wide?'l':'c',COL.fsInk,
      ssFsFont(active,.68),ssFsFont(active,.83),opacity);
  }
  else drawStaticLyrics(gr,r.x,r.w,r.y+Math.round(15*s),r.y+r.h,font,0.4,ssFsTextInk(opacity));
}
function vizAlpha(c,a){ return RGBA((c>>16)&255,(c>>8)&255,c&255,a); }
/* One colour ramp, shared by every style: the shared accent, brightening toward white as a band gets
   louder. Shared rather than repeated, because two call sites matching each other by eye is how
   they drift apart in the first place -- change this and every visualizer changes with it.
   (An earlier version tinted the bars with the cover's dominant colour. It is gone: the styles now
   read as part of the theme rather than as a per-track accent.) */
var VIZ_PEAK=blend(COL.green,COL.text,0.22);
function vizCol(v){ return blend(COL.greenC,VIZ_PEAK,clamp01(v*1.3)); }
/* ---- proportions -------------------------------------------------------------
   Two rules, one borrowed and one the theme's own.
   Borrowed, from Stephen Few's "Bar Widths and the Spaces in Between": the gap between bars should
   be 50-75% of a bar's width -- wider than that and it reads as exaggerated, wasting space without
   adding anything -- and the longest bar wants a length-to-width ratio of at least about 10:1,
   below which bars look stubby and their width distracts from the one dimension that carries the
   meaning. The bars were at the loose end of the first rule; the radial spokes broke the spirit of
   the second in the other direction, running to 140% of the inner radius, so the ring was longer
   than the disc it was supposed to wrap.
   The theme's own: everything else in fullscreen -- the seek bar, the mini now-playing block, the
   transport row -- lives in a 72px margin column. The visualizer used its own 150px inset, which is
   why it read as a strip floating in the middle of the screen rather than as part of the page.
   Each style now shares that column, and none of them uses the full height of the band: leaving air
   above and below is what stops a visualizer looking like a test pattern. */
var VIZ_MARGIN=72;                 // the fullscreen content column, shared with the seek bar
var VIZ_GAPR=0.55;                 // gap as a fraction of bar width (Few's preferred end)
var VIZ_SWING=0.62;                // share of the band's half-height the loudest bar may use
/* Radial is measured from the OUTER radius inwards, because that is the edge the eye reads first:
   the ring takes VIZ_R_FILL of the band's half-height, the cover disc gets VIZ_R_INNER of that, and
   the spokes get everything left over. Sizing it the other way round -- cover first, spokes as
   whatever fitted -- is what produced a 418px disc wearing a 119px fringe, an assembly using two
   thirds of the band with the rest of the screen empty around it. */
var VIZ_R_FILL=0.96;               // ring outer radius as a share of the band's half-height
var VIZ_R_INNER=0.44;              // inner radius as a share of the outer; spokes get the other 56%
var VIZ_ART_GAP=26;                // clearance between the cover and where the spokes start
var VIZ_SPOKE=0.645;               // spoke width as a share of its slot, so the gap lands at ~55%
/* Spokes per half-circle, and deliberately fewer than the linear style's bands. A circle gives
   every bar the same slice of a much smaller perimeter, so matching Bars one-for-one would leave
   6px hairs; folding the analysis down to a coarser count buys the width back. The bands that
   share a spoke are combined by max, so nothing quietly disappears -- a peak in either still
   shows. VIZ_N stays a multiple of this. */
var VIZ_RN=36;
var VIZ_WAVE_AMP=0.42;             // waveform: share of the half-height at full scale
var VIZ_AXIS=ssInk(14); // the hairline the mirrored halves meet on

// ---- style 1: mirrored pill bars, the shared accent (the original, on the rebuilt analysis) ----
function drawVizBars(gr,top,bot){
  var cy=Math.round((top+bot)/2), n=VIZ_N, i;
  var w=W-VIZ_MARGIN*2, cell=w/n, bw=Math.max(3,Math.round(cell/(1+VIZ_GAPR)));
  var x0=Math.round(VIZ_MARGIN+(cell-bw)/2);
  var hh=Math.round((bot-top)/2*VIZ_SWING);
  gr.DrawLine(VIZ_MARGIN,cy,W-VIZ_MARGIN,cy,1,VIZ_AXIS);
  for(i=0;i<n;i++){
    var v=vizBars[i]||0, bh=Math.max(2,Math.round(v*hh)), bx=Math.round(x0+i*cell);
    var rad=Math.min(bw>>1,bh);   // GDI+ needs 2*rad <= both width and height, so floor -- never round
    gr.FillRoundRect(bx,cy-bh,bw,bh*2,rad,rad,vizCol(v));
  }
}
/* ---- style 2: radial ring ----
   The spectrum wrapped around the cover, which is the form modern players reach for and the one
   that suits a fullscreen layout with artwork already in it. Mirrored left and right rather than
   run once around the circle: a continuous sweep puts a visible seam where the top band meets the
   bottom one, while a mirrored ring is symmetric wherever you look at it. Bass sits at the top,
   treble meets at the bottom. */
// the ring's coarser bands: the loudest of the analysis bands folded into each spoke
function vizRadialLevel(i){
  var per=VIZ_N/VIZ_RN, k=Math.floor(i*per), e=Math.floor((i+1)*per), m=0, v;
  if(e<=k) e=k+1;
  for(;k<e && k<VIZ_N;k++){ v=vizBars[k]||0; if(v>m) m=v; }
  return m;
}
function drawVizRadial(gr,top,bot){
  var cx=Math.round(W/2), cy=Math.round((top+bot)/2);
  var half=Math.min((bot-top)/2,(W-VIZ_MARGIN*2)/2);
  var R=Math.round(half*VIZ_R_FILL);
  if(R<90) return;
  var r0=Math.round(R*VIZ_R_INNER), len=R-r0, art=Math.max(40,(r0-VIZ_ART_GAP)*2);
  drawCircle(gr,Math.round(cx-art/2),Math.round(cy-art/2),art,NP,npTitleStr||'np');
  /* Each spoke is the SAME primitive as a bar in the linear style -- a fully rounded FillRoundRect
     pill -- drawn straight up at twelve o'clock and then rotated into its slot. Rotate() takes an
     explicit centre, so the pill lands on the ring without any trigonometry of its own, and the
     rounded ends come for free instead of the flat caps a DrawLine leaves. Width is sized from the
     slot so the gap between spokes stays in the 50-75% range the bars use. */
  var wgt=Math.max(3,Math.round(Math.PI*r0/VIZ_RN*VIZ_SPOKE)), i, s;
  for(i=0;i<VIZ_RN;i++){
    var v=vizRadialLevel(i), L=Math.max(wgt,Math.round(v*len));   // never shorter than round: a dot
    var col=vizCol(v), rad=Math.min(wgt>>1,L>>1), deg=(i+0.5)*180/VIZ_RN;
    for(s=-1;s<=1;s+=2){
      gr.PushTransform();
      gr.Rotate(s*deg,cx,cy);
      gr.FillRoundRect(cx-wgt/2,cy-r0-L,wgt,L,rad,rad,col);
      gr.PopTransform();
    }
  }
}
/* ---- style 3: waveform ----
   The raw wave rather than the spectrum, so it moves with the sound instead of with the beat --
   the one style here that is not an FFT. A translucent body under the trace stops it reading as a
   bare hairline on a big screen. */
function drawVizWave(gr,top,bot){
  var cy=Math.round((top+bot)/2), x0=VIZ_MARGIN, w=W-VIZ_MARGIN*2, i;
  var hh=Math.round((bot-top)/2*VIZ_WAVE_AMP);
  var g=0.92/Math.max(0.06,vizWaveEnv); if(g>9) g=9;
  var body=vizCol(0.9), fill=vizAlpha(body,54);
  var px=[], py=[], poly=[x0,cy];
  for(i=0;i<VIZ_WAVE_N;i++){
    var v=(vizWave[i]||0)*g; if(v>1) v=1; else if(v<-1) v=-1;
    px.push(Math.round(x0+w*i/(VIZ_WAVE_N-1))); py.push(Math.round(cy-v*hh));
    poly.push(px[i],py[i]);
  }
  poly.push(x0+w,cy);
  try{ gr.FillPolygon(fill,0,poly); }catch(e){}
  gr.DrawLine(x0,cy,x0+w,cy,1,VIZ_AXIS);
  for(i=1;i<VIZ_WAVE_N;i++) gr.DrawLine(px[i-1],py[i-1],px[i],py[i],3,body);
}
// ---- style dispatch + the picker ----
/* The waveform is parked, not deleted: it is off the picker on request, and its capture is gated
   on the style below so it costs nothing while it is out. Putting it back is this one line. */
var VIZ_STYLES=[['频谱','bars'],['环形频谱','radial']];
var HB_VIZ=null;
function setVizStyle(v){
  vizStyle=v;
  repaintAll();
}
function ssShowVizStyles(anchor){
  var items=VIZ_STYLES.map(function(style){
    return {label:style[0],checked:style[1]===vizStyle,run:function(){setVizStyle(style[1]);}};
  });
  ssShowPopup(items,anchor.x0,anchor.y1,'',false,'viz',anchor,true);
}
function drawVizBody(gr,top,bot){
  if(vizStyle==='radial') drawVizRadial(gr,top,bot);
  else if(vizStyle==='wave') drawVizWave(gr,top,bot);
  else drawVizBars(gr,top,bot);              // also the landing place for an unknown property value
}
function ssFsVizRect(w,h){
  var top=Math.round(VIZ_TOP*ssFsScale(w,h));
  return {x:0,y:top,w:w,h:Math.max(0,ssFsStageBottom(w,h)-top)};
}
/* ---- True GDI+ blurred album-art fullscreen backdrop (cached once per cover/size/appearance) ----
   Downscales the real album art to 14x14 and upscales the inner 12x12 crop via HighQualityBicubic (mode 7)
   under a calibrated studio veil -- silky multi-hue Apple Music atmosphere with zero banding or edge seams. */
var ssFsBlurImg=null, ssFsBlurKey='';
function ssDropFsBlur(){
  if(ssFsBlurImg&&typeof ssFsBlurImg.Dispose==='function')try{ssFsBlurImg.Dispose();}catch(e){}
  ssFsBlurImg=null;ssFsBlurKey='';
}
function ssFsCoverArt(coverHandle){
  if(!coverHandle||typeof getArt!=='function')return null;
  try{return getArt(coverHandle);}catch(e){return null;}
}
function ssEnsureFsBlur(coverHandle){
  if(!(W>0&&H>0)||typeof gdi==='undefined'||!gdi||typeof gdi.CreateImage!=='function'){
    ssDropFsBlur();return null;
  }
  var art=ssFsCoverArt(coverHandle);
  if(!art||typeof art.Resize!=='function'){ssDropFsBlur();return null;}
  var artId=typeof coverVisualKey==='function'?coverVisualKey(art,typeof albKey==='function'?albKey(coverHandle):''):(typeof albKey==='function'?albKey(coverHandle):'art');
  var key=W+'|'+H+'|'+artId;
  if(ssFsBlurImg&&ssFsBlurKey===key)return ssFsBlurImg;
  ssDropFsBlur();
  // A 12-pixel source carries very little detail. Shade it at a bounded size, then
  // expand once with a one-pixel inset. Partial paints still use exact 1:1 copies.
  var tiny=null,img=null,shaded=null;
  var scale=Math.min(1,640/Math.max(W,H)),bw=Math.max(4,Math.round(W*scale)),bh=Math.max(4,Math.round(H*scale));
  try{
    tiny=art.Resize(14,14,1);
    img=gdi.CreateImage(bw,bh);
    var bg=img.GetGraphics();
    try{
      // Bicubic samples can carry fractional transparency even with the inset.
      if(typeof bg.FillSolidRect==='function')bg.FillSolidRect(0,0,bw,bh,COL.fsBase);
      bg.SetSmoothingMode(2);
      if(typeof bg.SetInterpolationMode==='function')bg.SetInterpolationMode(7);
      // Crop 1px inward from 14x14 so bicubic never samples outside bitmap borders.
      bg.DrawImage(tiny,0,0,bw,bh,1,1,12,12,0,255);
      // Keep colour around the cover, with deeper shade behind lyrics and transport.
      if(typeof bg.FillGradRect==='function'){
        bg.FillGradRect(0,0,bw,bh,0,ssAlpha(COL.fsVeil,115),ssAlpha(COL.fsVeil,211));
        bg.FillGradRect(0,0,bw,bh,90,ssAlpha(COL.fsVeil,50),ssAlpha(COL.fsVeil,122));
      }else bg.FillSolidRect(0,0,bw,bh,ssAlpha(COL.fsVeil,165));
    }finally{img.ReleaseGraphics(bg);}
    if(scale<1){
      shaded=img;
      img=gdi.CreateImage(W,H);
      var full=img.GetGraphics();
      try{
        // Nearest sampling can leave the final half-texel transparent on this host.
        // Overscan by one source pixel so the cached background is opaque edge to edge.
        var pad=Math.ceil(Math.max(W/(bw-2),H/(bh-2)));
        if(typeof full.SetInterpolationMode==='function')full.SetInterpolationMode(5);
        full.DrawImage(shaded,-pad,-pad,W+2*pad,H+2*pad,1,1,bw-2,bh-2,0,255);
      }finally{img.ReleaseGraphics(full);}
    }
    ssFsBlurImg=img;ssFsBlurKey=key;
  }catch(e){
    if(img&&img!==shaded&&typeof img.Dispose==='function')try{img.Dispose();}catch(e2){}
    ssDropFsBlur();
  }finally{
    if(shaded&&typeof shaded.Dispose==='function')try{shaded.Dispose();}catch(e4){}
    if(tiny&&typeof tiny.Dispose==='function')try{tiny.Dispose();}catch(e3){}
  }
  return ssFsBlurImg;
}
function ssFsUseBlurBg(){
  return fsView!=='stats'&&typeof NP!=='undefined'&&!!NP;
}
function ssPaintFsBg(gr,x,y,w,h){
  if(ssFsUseBlurBg()&&ssFsBlurImg&&gr&&typeof gr.DrawImage==='function'){
    gr.DrawImage(ssFsBlurImg,x,y,w,h,x,y,w,h,0,255);
  }
  else if(gr&&typeof gr.FillSolidRect==='function')gr.FillSolidRect(x,y,w,h,ssFsUseBlurBg()?COL.fsBase:COL.base);
}
function drawFsModeSwitcher(gr){
  if(fsView==='stats')return;
  if(NP){
    var scale=ssFsScale(W,H),cy=31*scale,pad=36*scale,named=W>=1060*scale,step=(named?122:54)*scale;
    if(ssFsIcon(gr,'fullscreen','chevronDown',pad,cy,44*scale,39*scale,false,null,named?52*scale:0)||named){
      tL(gr,named?'返回':'退出全屏',ssFsFont(FONT.fsSrc,scale),COL.fsInk,62*scale,19*scale,100*scale,24*scale);
    }
    var modes=[['default','album','正在播放'],['lyrics','lyric','歌词'],['viz','equalizer','频谱']];
    for(var j=0;j<modes.length;j++){
      var name=modes[j][0],cx=W-pad-(named?54*scale:0)-(2-j)*step;
      ssFsIcon(gr,'fs-'+name,modes[j][1],cx,cy,38*scale,23*scale,fsView===name,HB_FS,named?(j?46:78)*scale:0);
      if(named)tL(gr,modes[j][2],ssFsFont(FONT.fsSrc,scale),COL.fsInk,cx+22*scale,cy-12*scale,74*scale,24*scale);
    }
    return;
  }
  if(W<520)return;
  var s=ssFsScale(W,H),isDark=typeof SS_APPEARANCE!=='undefined'&&SS_APPEARANCE==='dark';
  var items=[['封面','default','fs-default'],['歌词','lyrics','fs-lyrics'],['频谱','viz','fs-viz']];
  var pillH=Math.round(32*s),itemW=Math.round(58*s),pad=3,totalW=itemW*items.length+pad*2;
  var x=W-Math.round(64*s)-totalW,y=Math.round(24*s);
  var wellBg=typeof ssInk==='function'?ssInk(isDark?18:10):COL.elev;
  var rOut=pillH/2,rIn=(pillH-pad*2)/2;
  if(typeof ssFillCapsule==='function')ssFillCapsule(gr,x,y,totalW,pillH,wellBg);
  else if(typeof ssFillContinuousRect==='function')ssFillContinuousRect(gr,x,y,totalW,pillH,rOut,rOut,wellBg);
  if(typeof ssStrokeCapsule==='function'&&typeof ssInk==='function')ssStrokeCapsule(gr,x,y,totalW,pillH,1,ssInk(isDark?22:14));
  var font=ssFsFont(FONT.plSub,Math.min(1.15,s));
  for(var i=0;i<items.length;i++){
    var ix=x+pad+i*itemW,iy=y+pad,ih=pillH-pad*2;
    var active=fsView===items[i][1],hot=hv(ix,iy,ix+itemW,iy+ih);
    if(active){
      var actBg=isDark?(typeof ssInk==='function'?ssInk(30):COL.hover):COL.base;
      if(typeof ssFillCapsule==='function')ssFillCapsule(gr,ix,iy,itemW,ih,actBg);
      else if(typeof ssFillContinuousRect==='function')ssFillContinuousRect(gr,ix,iy,itemW,ih,rIn,rIn,actBg);
    }else if(hot){
      if(typeof ssFillCapsule==='function')ssFillCapsule(gr,ix,iy,itemW,ih,COL.rowHover);
    }
    var fg=active?COL.text:(hot?COL.text:(COL.textSecondary||COL.text2));
    tC(gr,items[i][0],font,fg,ix,iy,itemW,ih);
    HB_FS.push({x0:ix,y0:iy,x1:ix+itemW,y1:iy+ih,act:items[i][2]});
  }
}
function drawFsViz(gr){
  fsMiniNP(gr);
  var s=ssFsScale(W,H);
  drawVizBand(gr);
  var pw=Math.round(196*s),ph=Math.round(36*s),px=W-Math.round(64*s)-pw,py=Math.round(66*s);
  HB_VIZ=drawDropPill(gr,px,py,pw,ph,labelOf(VIZ_STYLES,vizStyle,'频谱'),!!(ssPopup&&ssPopup.kind==='viz'));
}
// The repaint request and the opaque band must cover the same pixels at every scale.
function drawVizBand(gr){
  var r=ssFsVizRect(W,H);
  if(!r.h)return;
  // Clear edge pixels fully before restoring smoothing for the spectrum shapes.
  gr.SetSmoothingMode(3);
  ssPaintFsBg(gr,r.x,r.y,r.w,r.h);
  gr.SetSmoothingMode(2);
  drawVizBody(gr,r.y,r.y+r.h);
}
function ssFsIcon(gr,act,icon,cx,cy,box,size,active,targets,extra){
  var half=box/2,x=cx-half,y=cy-half,end=x+box+(extra||0),hot=hv(x,y,end,y+box);
  var light=typeof ssBtnAnim==='function'?ssBtnAnim('fs:'+act,hot?1:0,120,'all'):(hot?1:0);
  if(light>.01||active)gr.FillEllipse(x,y,box,box,ssAlpha(COL.fsInk,Math.round((active?36:0)+Math.min(1,light)*42)));
  drawIcon(gr,icon,COL.fsInk,x,y,box,box,size);
  (targets||HB_CTRL).push({x0:x,y0:y,x1:end,y1:y+box,act:act});
  return hot;
}
function ssFsPlaybackBar(gr){
  var s=Math.min(ssFsTransportScale(W,H),W/760),ink=COL.fsInk;
  var cx=Math.round(W/2),cy=H-Math.round(62*s),railY=H-Math.round(123*s);
  var len=Number(fb.PlaybackLength),pad=Math.round(Math.max(82*s,W*.076));
  var th=Math.max(4,Math.round(5*s)),track=ssAlpha(ink,100),timeFont=ssFsFont(FONT.fsSrc,s*1.18);
  HB_SEEK=null;
  if(len>0){
    var pos=drag==='seek'?dragFrac:clamp01(fb.PlaybackTime/len);
    HB_SEEK=drawTrackBar(gr,pad,railY,W-2*pad,th,track,pos,ink,ink,'seek');
    var ty=railY+th/2-12*s,tw=pad-22*s;
    tR(gr,fmtTime(pos*len),timeFont,ink,8*s,ty,tw,24*s);
    tL(gr,fmtTime(len),timeFont,ink,W-pad+14*s,ty,tw,24*s);
  }else ssFillRailBar(gr,pad,railY,W-2*pad,th,track);
  var size=66*s,side=99*s,mode=ssPlaybackModeIndicator();
  var prefHot=ssFsIcon(gr,'preference','sparkle',cx-184*s,cy,46*s,26*s);
  ssFsIcon(gr,'prev','prev',cx-side,cy,58*s,47*s);
  var pressed=typeof ssBtnPressed!=='undefined'&&ssBtnPressed==='play';
  var hot=hv(cx-size/2,cy-size/2,cx+size/2,cy+size/2);
  var target=hot?(pressed?0.96:1.06):1;
  var zoom=typeof ssBtnAnim==='function'?ssBtnAnim('play',target,120,'rect',{x:cx-size,y:cy-size,w:size*2,h:size*2}):target;
  size*=zoom;
  ssFsIcon(gr,'play',fb.IsPlaying&&!fb.IsPaused?'pause':'play',cx,cy,size,45*s*zoom);
  gr.DrawEllipse(cx-size/2,cy-size/2,size,size,Math.max(1.6,2*s),ink);
  ssFsIcon(gr,'next','next',cx+side,cy,58*s,47*s);
  var modeHot=ssFsIcon(gr,'playback_mode',mode.icon,cx+184*s,cy,46*s,26*s,mode.active);
  var outputHot=ssFsIcon(gr,'output','volume',W-139*s,cy,40*s,29*s);
  HB_VOL=drawTrackBar(gr,Math.round(W-112*s),Math.round(cy-th/2),Math.round(76*s),th,track,clamp01(vol2pos(fb.Volume)),ink,ink,'vol');
  var desktop=typeof ssDesktopLyricsConfig==='function'&&ssDesktopLyricsConfig(ssState);
  var desktopHot=desktop&&ssFsIcon(gr,'desktop_lyrics','mic',48*s,cy,40*s,28*s,desktop.enabled);
  var hint=modeHot?mode.title:prefHot?'随机偏好':outputHot?'音频输出':desktopHot?'桌面歌词':'';
  if(typeof ssOutputError!=='undefined'&&ssOutputError)hint=ssOutputError;
  else if(typeof ssError!=='undefined'&&ssError)hint=ssError;
  if(hint)tCE(gr,hint,ssFsFont(FONT.fsSrc,s),ink,0,H-25*s,W,22*s);
}
function drawFsBar(gr,featured){
  if(NP&&fsView!=='stats'){ssFsPlaybackBar(gr);return;}
  var scale=ssFsTransportScale(W,H),s=scale*56/48,height=Math.round(120*scale),by=H-height,tools=ssFooterToolLayout(s,true);
  var isDark=typeof SS_APPEARANCE!=='undefined'&&SS_APPEARANCE==='dark';
  if(gr&&typeof gr.FillSolidRect==='function'&&typeof ssInk==='function'){
    var inset=Math.round(64*Math.min(1.2,scale));
    if(W>inset*2)gr.FillSolidRect(inset,by,W-inset*2,1,ssInk(isDark?20:14));
  }
  tools.modeFont=ssFsFont(FONT.fsSrc,scale);
  if(W>=1720)tools.panelLabelFont=ssFsFont(FONT.fsSrc,ssFsScale(W,H));
  var action=!NP&&ssHasTransportSource()?'开始播放':'';
  if(action&&pbShuffle&&ssState){
    if(ssState.queue&&ssState.queue.length)action='播放待播队列';
    else if(ssState.source_name&&!isHiddenPl(ssState.source_name))action='播放歌单「'+ssState.source_name+'」';
  }
  var transport={center:Math.round(W/2),seekWidth:Math.min(Math.round(W-200*scale),Math.round(920*scale)),hideIdleSeek:true,
    secondaryPlay:!!featured,startLabel:action,timeColor:COL.text};
  ssDrawTransport(gr,by,height,s,transport,COL.base,ssFsFont(FONT.fsSrc,ssFsScale(W,H)));
  ssDrawFooterTools(gr,by,height,s,tools,true);
}
function drawFullscreen(gr){
  if(typeof ssWithStageColors==='function')return ssWithStageColors(function(){return ssDrawFullscreenScene(gr);});
  return ssDrawFullscreenScene(gr);
}
function ssDrawFullscreenScene(gr){
  HB_PLPLAY=[];HB_PLAYLIST_PLAY=null;
  HB_CTRL=[]; HB_SEEK=null; HB_VOL=null; HB_FS=[]; HB_VIZ=null; SB=null; SBH=null; SBN=null;
  var bot=ssFsStageBottom(W,H),featured;
  var resume=typeof ssResumeTrack==='function'?ssResumeTrack():null;
  var bgCover=NP||(resume&&typeof ssFooterCoverHandle==='function'?ssFooterCoverHandle(resume):null);
  if(ssFsUseBlurBg())ssEnsureFsBlur(bgCover);
  else if(ssFsBlurImg)ssDropFsBlur();
  ssPaintFsBg(gr,0,0,W,H);
  var frame=ssFsTransFrom&&ssFsCoverFrame(bot);
  if(ssFsTransFrom&&(!frame||!bgCover||(fsView==='lyrics'&&typeof ssInstrumentalStage==='function'&&ssInstrumentalStage()))){
    ssStopFsTransition();frame=null;
  }
  // Fade the ink itself. Blending an extra blurred background is expensive even for a small crop.
  var opacity=frame?frame.reveal:1;
  if(opacity>0){
    if(fsView==='lyrics')drawFsLyrics(gr,bot,opacity);
    else if(fsView==='viz')drawFsViz(gr);
    else if(fsView==='stats')drawFsStats(gr,bot);
    else featured=drawFsDefault(gr,bot,opacity);
  }
  if(frame){
    var radius=typeof ssRad==='function'?ssRad('lg',frame.scale):Math.round(12*frame.scale);
    if(typeof drawRounded==='function')drawRounded(gr,frame.x,frame.y,frame.size,radius,bgCover,NP?'np':resume.title,frame.target);
    else if(typeof ssDrawIdleRecord==='function')ssDrawIdleRecord(gr,frame.x,frame.y,frame.size);
  }
  if(!ssFsControlsHidden()){
    drawFsModeSwitcher(gr);
    drawFsBar(gr,featured);
  }
}
