function ssQueueLyricHighlight(){return SS_APPEARANCE==='light'?RGB(0,82,190):RGB(112,181,255);}
/* verdant/views/queue.js -- right sidebar: queue and lyrics tabs
   Part of Verdant, an Apple Music-style theme for foobar2000. Loaded by main.js;
   every module shares one global scope, so load order is set there. */

/* Manually-queued rows have no playlist behind them, so their title/artist are formatted per
   handle rather than read from a playlist's meta. Cached by path: the queue redraws on every
   hover inside the panel, and two EvalWithMetadb calls per row per frame is pure interop. */
var qMetaCache={};
var ssQueueScroll=0,ssQueueScrollT=0,SS_QUEUE_MAX=0,SS_QUEUE_SB=null;
var ssQueueTabAnim={tab:'',from:0,to:0,t0:0,timer:0};
function ssStopQueueTabAnimation(){
  if(ssQueueTabAnim.timer)window.ClearTimeout(ssQueueTabAnim.timer);
  ssQueueTabAnim.timer=0;ssQueueTabAnim.t0=0;
}
function ssQueueTabPos(qOn){
  var target=qOn?1:0,reduced=typeof ssAnimEnabled==='function'?!ssAnimEnabled():(typeof ssReducedMotion!=='undefined'&&ssReducedMotion);
  if(reduced){ssStopQueueTabAnimation();ssQueueTabAnim.tab=qOn?'q':'l';ssQueueTabAnim.to=target;return target;}
  var key=qOn?'q':'l',now=Date.now(),dur=140;
  if(ssQueueTabAnim.tab&&ssQueueTabAnim.tab!==key){
    var p0=ssQueueTabAnim.t0?Math.min(1,(now-ssQueueTabAnim.t0)/dur):1;
    ssQueueTabAnim.from=ssQueueTabAnim.t0?(ssQueueTabAnim.from+(ssQueueTabAnim.to-ssQueueTabAnim.from)*(1-Math.pow(1-p0,4))):ssQueueTabAnim.to;
    ssQueueTabAnim.to=target;ssQueueTabAnim.tab=key;ssQueueTabAnim.t0=now;
  }else if(!ssQueueTabAnim.tab){
    ssQueueTabAnim.tab=key;ssQueueTabAnim.from=ssQueueTabAnim.to=target;ssQueueTabAnim.t0=0;
  }
  if(!ssQueueTabAnim.t0)return target;
  var p=(now-ssQueueTabAnim.t0)/dur;
  if(p>=1){ssStopQueueTabAnimation();return target;}
  if(!ssQueueTabAnim.timer&&typeof window!=='undefined'&&typeof window.SetTimeout==='function'){
    ssQueueTabAnim.timer=window.SetTimeout(function(){ssQueueTabAnim.timer=0;if(typeof repaintQueue==='function')repaintQueue(true);},16);
  }
  return ssQueueTabAnim.from+(ssQueueTabAnim.to-ssQueueTabAnim.from)*(1-Math.pow(1-p,4));
}
function qRowMeta(h){
  var p=ssTrackID(h), e=qMetaCache[p];
  if(!e) e=qMetaCache[p]={t:TF.title.EvalWithMetadb(h), a:TF.artist.EvalWithMetadb(h)};
  return e;
}
function ssQueueNeedsMetadata(row){
  return !row.title||row.title===row.id||/^file:\/\//i.test(row.title);
}
function ssQueueDisplayMeta(row,contents){
  if(!ssQueueNeedsMetadata(row))return {t:row.title,a:row.artist||''};
  for(var i=0;i<contents.length;i++){
    var handle=contents[i].Handle;
    if(handle&&ssTrackID(handle)===row.id){
      var meta=qRowMeta(handle);
      return {t:meta.t||'未知曲目',a:meta.a||row.artist||''};
    }
  }
  return {t:'未知曲目',a:row.artist||''};
}
function ssQueueTitlePrefix(gr,text,width,font){
  var prefix=ssTitlePrefix(gr,text,width,font),space=prefix.lastIndexOf(' ');
  return space>prefix.length*.72?prefix.slice(0,space):prefix;
}
// A delayed, paint-only label leaves the queue's play, drag and remove targets in place.
var ssQueuePeekState=null;
function ssQueueTitlePeek(gr,hover){
  var row=hover&&hover.queueItem,panel=row&&R.queue;
  var eligible=row&&row.titleWidth>0&&row.title&&mx<(row.remove||row.more).x0&&
    !ssModal&&!ssPopup&&!fsMode&&!(typeof drag!=='undefined'&&drag);
  var key=eligible?[row.track_id,row.title,row.y0,row.y1,row.titleWidth,panel.x,panel.y,panel.w,panel.h].join('|'):'';
  if(ssQueuePeekState&&key===ssQueuePeekState.key)return ssQueuePeekState.ready?ssQueuePeekState.box:null;
  if(ssQueuePeekState&&ssQueuePeekState.timer)window.ClearTimeout(ssQueuePeekState.timer);
  ssQueuePeekState=null;
  if(!key)return null;
  var state=ssQueuePeekState={key:key},font=row.titleFont,title=row.title;
  if(ssMeasureText(gr,title,font)<=row.titleWidth)return null;
  var prefix=ssQueueTitlePrefix(gr,title,row.titleWidth,font);
  if(ssMeasureText(gr,title.slice(prefix.length).trimStart(),font)<=row.titleWidth)return null;
  var pad=12,width=panel.w-16,lh=ssFontLineHeight(FONT.plSub)+3;
  var above=row.y0-panel.y-6,below=panel.y+panel.h-row.y1-6;
  var limit=Math.floor((Math.max(above,below)-2*pad)/lh),lines=[];
  if(limit<1||width<=2*pad)return null;
  while(title&&lines.length<limit){
    var line=lines.length===limit-1||ssMeasureText(gr,title,FONT.plSub)<=width-2*pad?
      title:ssQueueTitlePrefix(gr,title,width-2*pad,FONT.plSub);
    if(!line)return null;
    lines.push(line);title=title.slice(line.length).trimStart();
  }
  var height=lines.length*lh+2*pad;
  state.box={x:panel.x+8,y:below>=height?row.y1+6:row.y0-6-height,w:width,h:height,lines:lines,lh:lh,pad:pad};
  state.timer=window.SetTimeout(function(){
    if(ssQueuePeekState!==state)return;
    state.ready=true;state.timer=0;
    if(!fsMode&&!ssPopup&&!ssModal)repaintQueue();
  },460);
  return null;
}
function ssDrawQueuePeek(gr,b){
  var radius=ssRad('md');
  ssFillContinuousRect(gr,b.x,b.y,b.w,b.h,radius,radius,COL.elev);
  strokeRound(gr,b.x,b.y,b.w,b.h,radius,1,COL.line);
  for(var i=0;i<b.lines.length;i++)
    tL(gr,b.lines[i],FONT.plSub,COL.text,b.x+b.pad,b.y+b.pad+i*b.lh,b.w-2*b.pad,b.lh);
}
function ssDrawQueueTrackLabels(gr,title,artist,x,y,w,h,metrics,next){
  var first=title,second='',titleColor=next?(COL.accentText||COL.green):COL.text;
  if(ssMeasureText(gr,title,FONT.rowTitle)>w){
    var prefix=ssQueueTitlePrefix(gr,title,w,FONT.rowTitle);
    if(prefix){first=prefix;second=title.slice(prefix.length).trimStart();}
  }
  var height=(second?2:1)*metrics.title+(artist||next?metrics.detail:0);
  var top=y+Math.round((h-height)/2);
  ssDrawFixedLabel(gr,first,FONT.rowTitle,titleColor,x,top,w,metrics.title);
  top+=metrics.title;
  if(second){
    ssDrawFixedLabel(gr,second,FONT.rowTitle,titleColor,x,top,w,metrics.title);
    top+=metrics.title;
  }
  var inset=0;
  if(next){
    var nextLabel=typeof next==='string'?next:'下一首';
    var nextWidth=Math.ceil(ssMeasureText(gr,nextLabel,FONT.qArtist))+2;
    ssDrawFixedLabel(gr,nextLabel,FONT.qArtist,COL.accentText||COL.green,x,top,nextWidth,metrics.detail);
    inset=nextWidth+Math.round(8*ssDensity);
  }
  if(artist)ssDrawFixedLabel(gr,artist,FONT.rowArtist,COL.text2,x+inset,top,w-inset,metrics.detail);
}
function ssDrawQueueAction(gr,box){
  var w=box.x1-box.x0,h=box.y1-box.y0,rSm=typeof ssRad==='function'?ssRad('sm'):4;
  var hot=!ssQuietRows&&hv(box.x0,box.y0,box.x1,box.y1);
  if(hot)ssFillContinuousRect(gr,box.x0+1,box.y0+1,w-2,h-2,rSm,rSm,COL.buttonHover);
  drawIcon(gr,'more',hot?COL.text:COL.text2,box.x0,box.y0,w,h,Math.round(h*.64));
}
function ssDrawQueueRemove(gr,box){
  if(!box)return;
  var w=box.x1-box.x0,h=box.y1-box.y0,rSm=typeof ssRad==='function'?ssRad('sm'):4;
  var hot=!(typeof ssQuietRows!=='undefined'&&ssQuietRows)&&hv(box.x0,box.y0,box.x1,box.y1);
  ssFillContinuousRect(gr,box.x0+1,box.y0+1,w-2,h-2,rSm,rSm,hot?COL.buttonHover:COL.elev);
  drawIcon(gr,'close',hot?(COL.dangerHover||COL.text):COL.text2,box.x0,box.y0,w,h,Math.round(h*.48));
}
// hover cue + click target for one queue row; rows are rh apart so the boxes tile exactly
function qRow(gr,r,x,qy,rh){
  var x0=x-8, y0=qy-6, x1=r.x+r.w-10, y1=qy+rh-6, rSm=typeof ssRad==='function'?ssRad('sm'):4;
  if(ssRowHover(x0,y0,x1,y1)) ssFillContinuousRect(gr,x0,y0,x1-x0,y1-y0,rSm,rSm,COL.rowHover);
  return {x0:x0,y0:y0,x1:x1,y1:y1};
}
function ssDrawQueueNext(gr,r,y,h){
  var s=ssDensity,w=Math.round(55*s),x=r.x+r.w-24-w;
  tR(gr,'下一首',FONT.plSub,COL.accentText||COL.green,x,y,w,h);
  return w+Math.round(8*s);
}
// cover + title + artist, the layout every queue entry shares
function qEntry(gr,r,x,y,cs,h,seed,key,title,artist,tcol,next){
  drawCover(gr,x,y,cs,typeof ssRad==='function'?ssRad('sm'):4,h,seed,key);
  var tx=x+cs+12,tw=r.w-36-cs-12,textH=Math.max(cs,ssTrackTextMetrics(ssDensity,true).height);
  if(next)tw-=ssDrawQueueNext(gr,r,y,textH);
  ssDrawTrackLabels(gr,title,artist,next?(COL.accentText||COL.green):tcol,tx,y,tw,textH,ssDensity,true);
}
function ssDrawLyricsNotice(gr,r,title,description,detail,canPlay){
  var x=r.x+18,w=r.w-36,y=r.y+64,rMd=typeof ssRad==='function'?ssRad('md'):8;
  var h=Math.min(canPlay?154:detail?122:96,Math.max(0,r.h-76));
  if(h<76)return;
  ssFillContinuousRect(gr,x,y,w,h,rMd,rMd,COL.elev);
  drawIcon(gr,'lyric',COL.green,x+12,y+12,24,28,18);
  tL(gr,title,FONT.sect,COL.text,x+44,y+11,w-56,30);
  tL(gr,description,FONT.meta,COL.text2,x+14,y+47,w-28,26);
  if(detail&&h>=107)tL(gr,detail,FONT.plSub,COL.text2,x+14,y+74,w-28,28);
  if(canPlay&&h>=130){
    var playLbl='播放音乐',playTextW=typeof ssMeasureText==='function'?Math.ceil(ssMeasureText(gr,playLbl,FONT.action||FONT.pl,36))+8:76;
    var bx=x+14,by=y+94,bw=Math.min(w-28,Math.max(118,38+playTextW+8)),bh=36,hot=hv(bx,by,bx+bw,by+bh);
    ssFillContinuousRect(gr,bx,by,bw,bh,rMd,rMd,hot?(COL.accentFillHover||COL.greenHover):(COL.accentFill||COL.green));
    var qFg=COL.onAccentFill||COL.onAccent;
    drawIcon(gr,'play',qFg,bx+6,by,28,bh,16);
    tL(gr,playLbl,FONT.action||FONT.pl,qFg,bx+38,by,Math.max(1,bw-42),bh);
    SS_LYRIC_PLAY={x0:bx,y0:by,x1:bx+bw,y1:by+bh};
  }
}
var ssReleasedLyricFrame=null;
function ssDrawResizeLyrics(gr,r,drag){
  var h=Math.max(1,r.h-88);
  if(!drag.lyricFrame||drag.lyricTrack!==NP){
    var width=Math.max(1,drag.startWidth-36);
    var image=gdi.CreateImage(width,h),g=image.GetGraphics();
    try{
      g.FillSolidRect(0,0,width,h,COL.base);
      if(noLyrics())tC(g,'松开后继续显示歌词',FONT.meta,COL.text2,0,Math.floor(h/2)-13,width,26);
      else if(lyrics.synced){
        stopLyAnim();lySnap=true;
        drawRollingLyrics(g,0,0,width,h,FONT.lyric,ssQueueLyricHighlight(),'c',COL.text,FONT.plSub);
      }else drawStaticLyrics(g,0,width,6,h,FONT.lyric,0.45);
    }finally{image.ReleaseGraphics(g);}
    drag.lyricFrame=image;drag.lyricTrack=NP;
  }
  var frame=drag.lyricFrame,w=Math.min(frame.Width,Math.max(0,r.w-36));
  if(w>0)gr.DrawImage(frame,r.x+r.w-18-w,r.y+68,w,h,frame.Width-w,0,w,h);
}
var ssLyricStatusBox=null;
function drawQueue(gr){
  ssLyricStatusBox=null;
  if(typeof ssScrollGeometry!=='undefined')delete ssScrollGeometry.scrollq;
  if(!R.queue||R.queue.w<=0){HB_TABS=[];HB_Q=[];if(typeof HB_QUEUE_HDR!=='undefined')HB_QUEUE_HDR=[];SS_LYRIC_BTN=SS_LYRIC_PLAY=null;SS_QUEUE_SB=null;return;}
  ssDrawQueueContent(gr);
  var r=R.queue;roundBottom(gr,r.x,r.y,r.w,r.h);
}
function ssDrawQueueContent(gr){
  ssLyricStatusBox=null;
  HB_TABS=[]; HB_Q=[]; if(typeof HB_QUEUE_HDR!=='undefined')HB_QUEUE_HDR=[]; SS_LYRIC_BTN=SS_LYRIC_PLAY=null;SS_QUEUE_SB=null;
  var r=R.queue; panelBg(gr,r,COL.base);
  var x=r.x+18,s=typeof ssDensity==='number'?ssDensity:1;
  var qOn=rightTab==='queue';
  var isDark=typeof SS_APPEARANCE!=='undefined'&&SS_APPEARANCE==='dark';
  var segPad=Math.max(2,Math.round(3*s)),segH=Math.round(30*s),segY=r.y+Math.round(12*s);
  var tabW=Math.max(Math.round(58*s),typeof ssMeasureText==='function'?Math.ceil(Math.max(ssMeasureText(gr,'歌词',FONT.pl,segH),ssMeasureText(gr,'队列',FONT.pl,segH)))+Math.round(24*s):Math.round(64*s));
  var maxSegW=Math.max(Math.round(92*s),r.w-36);
  if(tabW*2+segPad*2>maxSegW)tabW=Math.max(Math.round(44*s),Math.floor((maxSegW-segPad*2)/2));
  var segW=tabW*2+segPad*2,tab2X=x+segPad+tabW;
  var rSeg=typeof ssRad==='function'?ssRad('md',s):8,rThumb=Math.max(4,rSeg-2);
  var wellBg=typeof ssInk==='function'?ssInk(isDark?18:10):COL.elev;
  if(typeof ssFillContinuousRect==='function')ssFillContinuousRect(gr,x,segY,segW,segH,rSeg,rSeg,wellBg);
  else gr.FillSolidRect(x,segY,segW,segH,wellBg);
  var tabPos=ssQueueTabPos(qOn);
  var thumbX=Math.round(x+segPad+tabW*tabPos),thumbBg=isDark?(COL.popupAlt||COL.hover):COL.base;
  if(!isDark&&typeof RGBA==='function'&&typeof ssFillContinuousRect==='function')
    ssFillContinuousRect(gr,thumbX,segY+segPad+1,tabW,segH-segPad*2,rThumb,rThumb,RGBA(0,0,0,18));
  if(typeof ssFillContinuousRect==='function')ssFillContinuousRect(gr,thumbX,segY+segPad,tabW,segH-segPad*2,rThumb,rThumb,thumbBg);
  else gr.FillSolidRect(thumbX,segY+segPad,tabW,segH-segPad*2,thumbBg);
  if(typeof strokeRound==='function'&&typeof ssInk==='function')strokeRound(gr,thumbX,segY+segPad,tabW,segH-segPad*2,rThumb,1,ssInk(isDark?24:14));
  var c0=typeof blend==='function'?blend(COL.text2,COL.text,1-tabPos):(qOn?COL.text2:COL.text);
  var c1=typeof blend==='function'?blend(COL.text2,COL.text,tabPos):(qOn?COL.text:COL.text2);
  tC(gr,'歌词',FONT.pl,c0,x+segPad,segY,tabW,segH);
  tC(gr,'队列',FONT.pl,c1,tab2X,segY,tabW,segH);

  HB_TABS.push({x0:x,y0:segY-2,x1:x+segPad+tabW,y1:segY+segH+4,tab:'lyrics'});
  HB_TABS.push({x0:tab2X,y0:segY-2,x1:x+segW,y1:segY+segH+4,tab:'queue'});

  if(!qOn){
    if(typeof NP!=='undefined'&&!NP){
      ssDrawLyricsNotice(gr,r,'尚未播放','播放后在此显示歌词','',ssHasTransportSource());
      return;
    }
    if(typeof ssState!=='undefined'&&ssState&&typeof ssLyricStatus==='function'){
      var sx=x+segW+8,sw=r.x+r.w-18-sx;
      if(sw>=56*s){
        var status=ssLyricStatus(ssState);
        if(typeof ssMeasureText==='function'&&ssMeasureText(gr,status+' · 来源与同步 ›',FONT.meta,segH)<=sw)status+=' · 来源与同步';
        if(typeof ssMeasureText==='function'&&ssMeasureText(gr,status+' ›',FONT.meta,segH)>sw)
          status=ssState.lyrics_search&&ssState.lyrics_search.state==='running'?'搜索中':ssMeasureText(gr,'来源与同步 ›',FONT.meta,segH)<=sw?'来源与同步':'同步';
        tR(gr,status+' ›',FONT.meta,COL.accentText||COL.green,sx,segY,sw,segH);
        ssLyricStatusBox={x0:sx,x1:sx+sw,y0:segY,y1:segY+segH};
      }
    }
    if(ssLyricVisible){ssReleasedLyricFrame=null;return;}
    if(ssReleasedLyricFrame){
      if(!ssResizing&&ssReleasedLyricFrame.lyricTrack===NP&&
         ((ssFlight&&ssFlight.op==='lyrics_panel')||ssOut.some(function(q){return q.op==='lyrics_panel';}))){
        ssDrawResizeLyrics(gr,r,ssReleasedLyricFrame);return;
      }
      ssReleasedLyricFrame=null;
    }
    loadLyrics();
    if(typeof ssDrawerDragging==='function'&&ssDrawerDragging()){
      ssDrawResizeLyrics(gr,r,ssResizing);return;
    }
    if(noLyrics()){
      if(typeof ssInstrumentalStage==='function'&&ssInstrumentalStage()){
        ssDrawLyricsNotice(gr,r,'纯音乐','本曲已跳过自动搜索','右键可以调整歌词选项',false);return;
      }
      if(typeof ssState!=='undefined'&&ssState&&ssState.lyrics_policy==='hide'){
        ssDrawLyricsNotice(gr,r,'已隐藏本曲歌词','右键可恢复自动识别','',false);return;
      }
      if(typeof ssLyricWaiting==='function'&&ssLyricWaiting()){
        ssDrawLyricsNotice(gr,r,'正在查找歌词…','找到后会自动显示','',false);return;
      }
      if(typeof ssLyricsIssue!=='undefined'&&ssLyricsIssue){ssDrawLyricsNotice(gr,r,ssLyricsIssue,ssCanReadLyricDocument()?'右键可重试，播放不受影响':'后台仍在查找，找到后自动显示','',false);return;}
      ssDrawLyricsNotice(gr,r,'未找到歌词','将 .lrc 保存到歌曲旁，','或播放器的 lyrics 文件夹。',false);
      return;
    }
    var viewTop=r.y+68, viewBot=r.y+r.h-20, maxW=r.w-36;
    if(lyrics.synced) drawRollingLyrics(gr,r.x+18,viewTop,maxW,viewBot,FONT.lyric,ssQueueLyricHighlight(),'c',COL.text,FONT.plSub);
    else drawStaticLyrics(gr,r.x+18,maxW,viewTop+6,viewBot,FONT.lyric,0.45);
    return;
  }

  var qy=r.y+64,compactH=ssTrackTextMetrics(ssDensity,true).height;
  if(!NP&&typeof ssState!=='undefined'&&ssState&&ssState.resume){
    var saved=ssState.resume;
    tL(gr,'上次播放 · '+fmtTime(saved.seconds),FONT.plSub,COL.text2,x,qy,r.w-36,24);
    tL(gr,saved.title,FONT.rowTitle,COL.text,x,qy+26,r.w-36,30);
    qy+=62;
  }
  if(NP){
    drawIcon(gr,fb.IsPaused?'pause':'equalizer',COL.green,x,qy,18,24,15);
    tL(gr,fb.IsPaused?'已暂停':'播放中',FONT.plSub,COL.text2,x+23,qy,r.w-59,24);
    qy+=35;
  }

  var rh=Math.max(typeof ssListRowHeight==='function'?ssListRowHeight(ssDensity):56,compactH+6), bottom=r.y+r.h-8, shown=0, qi;
  if(pbRepeat!==2 && ssDrawNativeQueue(gr,r,x,qy,bottom)) return;
  if(pbRepeat===2&&typeof ssState!=='undefined'&&ssState&&ssState.return_source)
    qy=ssDrawQueueSourceHeader(gr,r,x,qy);
  // real manual queue (explicitly-queued tracks) first, if any
  var mq=null; try{ mq=plman.GetPlaybackQueueHandles(); }catch(e){ mq=null; }
  if(mq && mq.Count){
    tL(gr,'优先播放',FONT.sect,COL.text,x,qy,r.w-110,24); qy+=36;
    for(qi=0;qi<mq.Count && shown<18;qi++){
      if(qy+rh>bottom) break;
      var qh=mq[qi]; if(!qh) continue;
      var qhb=qRow(gr,r,x,qy,rh); qhb.q=qi;qhb.scope='priority';qhb.queueIndex=qi;qhb.track_id=ssTrackID(qh);qhb.next=shown===0; HB_Q.push(qhb);
      var qm=qRowMeta(qh);qhb.title=qm.t;qhb.artist=qm.a;
      qEntry(gr,r,x,qy,44,qh,'mq'+qi,undefined,qm.t,qm.a,COL.text,qhb.next);
      qy+=rh; shown++;
    }
    qy+=10;
  }
  // loop-one: playback just repeats the current song, so show only that
  if(pbRepeat===2){
    if(NP && qy+rh+30<bottom){
      tL(gr,shown?'单曲循环':'下一首 · 单曲循环',FONT.sect,COL.text,x,qy,r.w-36,24); qy+=36;
      qEntry(gr,r,x,qy,44,NP,'np',undefined,npTitleStr,npArtistStr,COL.green);
    }
    return;
  }
  // "Next up" from the playing playlist
  var loc=playingLoc();
  var pli=(loc&&loc.IsValid)?loc.PlaylistIndex:plman.ActivePlaylist;
  var start=(loc&&loc.IsValid)?loc.PlaylistItemIndex+1:0;
  var rawnm=(pli>=0)?plName(pli):'';
  var pnm=rawnm===SHUF?(ssState?ssState.source_name:''):rawnm;
  if(isHiddenPl(pnm))pnm='';   // Show the source without exposing internal playlist names.
  if(qy+30<bottom){
    tL(gr,pnm?('来自歌单：'+pnm):'接下来',FONT.sect,COL.text,x,qy,r.w-110,24); qy+=36;
    // The playing playlist's metadata is built on ticks like everywhere else -- this runs on the
    // first paint whatever view you are in, so calling getMeta() inline stalled startup on a large
    // playlist even when you were nowhere near it.
    if(pli>=0 && !ensureBuilt('meta'+pli,function(){ return metaReady(pli); },function(){ return metaSteps(pli); })){
      if(skelVisible('meta'+pli)) skelRows(gr,x,qy,r.w-36,Math.min(bottom-qy,rh*4),rh);
    }
    else if(pli>=0){
      var items=getItems(pli), qmeta=getMeta(pli), cnt=plCount(pli);
      for(var k=start;k<cnt&&shown<20;k++){
        if(qy+rh>bottom) break;
        var h=items[k]; if(!h) continue;
        var nhb=qRow(gr,r,x,qy,rh); nhb.title=qmeta.title[k];nhb.artist=qmeta.artist[k];nhb.pl=pli;nhb.item=k;nhb.track_id=ssTrackID(h);nhb.next=shown===0; HB_Q.push(nhb);
        qEntry(gr,r,x,qy,44,h,qmeta.album[k]||String(k),qmeta.artkey[k],qmeta.title[k],qmeta.artist[k],COL.text,nhb.next);
        qy+=rh; shown++;
      }
      if(shown===0) tL(gr,'已到歌单末尾',FONT.qArtist,COL.text3,x,qy,r.w-36,18);
    }
  }
}
