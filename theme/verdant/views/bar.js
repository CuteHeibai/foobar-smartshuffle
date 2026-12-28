/* verdant/views/bar.js -- bottom playback bar
   Part of Verdant, an Apple Music-style theme for foobar2000. Loaded by main.js;
   every module shares one global scope, so load order is set there. */

function ctrlBtn(gr,name,cx,cyc,active,act,rad,isz,enabled){
  rad=rad||18; isz=isz||22;
  drawIcon(gr,name,enabled===false?COL.text3:active?COL.green:(hv(cx-rad,cyc-rad,cx+rad,cyc+rad)?COL.text:COL.text2),cx-rad,cyc-rad,rad*2,rad*2,isz);
  if(enabled!==false)HB_CTRL.push({x0:cx-rad,y0:cyc-rad,x1:cx+rad,y1:cyc+rad,act:act});
}
// seek / volume track: smooth antialiased circular-arc capsule rail on whole pixels
function ssFillRailBar(gr,x,y,w,h,col){
  if(w<=0||h<=0||!gr)return;
  if(h>=2&&w>=h&&typeof ssFillCapsule==='function'&&typeof gr.FillPolygon==='function'){ssFillCapsule(gr,x,y,w,h,col);return;}
  var rx=Math.min(Math.floor(h/2),Math.floor(w/2));
  if(rx>=1&&w>=rx*2&&h>=rx*2&&typeof gr.FillRoundRect==='function')gr.FillRoundRect(x,y,w,h,rx,rx,col);
  else gr.FillSolidRect(x,y,w,h,col);
}
function ssFillRightCapRail(gr,x,y,w,h,col){
  if(w<=0||h<=0||!gr)return;
  if(h>=2&&w>=h/2&&typeof gr.FillPolygon==='function'){
    var r=Math.min(w,h/2),steps=Math.max(10,Math.min(24,Math.ceil(r*1.5)));
    var pts=[x,y],right=x+w,bottom=y+h,i,a,u,v;
    for(i=0;i<=steps;i++){a=i*Math.PI/(2*steps);u=Math.sin(a);v=1-Math.cos(a);pts.push(right-r*(1-u),y+r*v);}
    for(i=0;i<=steps;i++){a=i*Math.PI/(2*steps);u=Math.sin(a);v=1-Math.cos(a);pts.push(right-r*v,bottom-r*(1-u));}
    pts.push(x,bottom);
    gr.FillPolygon(col,0,pts);
    return;
  }
  ssFillRailBar(gr,x,y,w,h,col);
}
function ssDrawCapsuleProgress(gr,x,y,w,th,trackCol,filled,progCol){
  var rx=Math.round(x),ry=Math.round(y),rw=Math.round(w);
  if(rw<=0||th<=0)return;
  if(!(filled>0)){ssFillRailBar(gr,rx,ry,rw,th,trackCol);return;}
  var fw=Math.min(rw,Math.max(th,Math.round(filled)));
  if(fw<rw){
    // Start the unfilled track behind the filled right semicircle so the colored left cap has zero gray halo or seam.
    var tx=Math.max(rx+1,Math.round(rx+fw-th/2)),tw=rx+rw-tx;
    if(tw>0)ssFillRightCapRail(gr,tx,ry,tw,th,trackCol);
  }
  ssFillRailBar(gr,rx,ry,fw,th,progCol);
}
function ssPaintTrackRail(gr,b,hot){
  var d=b.visual,key=d&&d.key;
  var t=(key&&typeof ssRailAnim!=='undefined'&&ssRailAnim[key]!==undefined)?ssRailAnim[key]:(hot?1:0);
  var dens=typeof ssDensity==='number'?ssDensity:1;
  var idleTh=Math.max(2,Math.min(Math.round(d.th*0.67),Math.round(3*dens)));
  if(d.th>=6&&idleTh%2===1&&idleTh>4)idleTh-=1;
  var hotTh=Math.max(idleTh+1,Math.round(d.th));
  var th=Math.max(2,Math.round(idleTh+(hotTh-idleTh)*t));
  var y=Math.round(d.cy-th/2);
  if(gr&&typeof gr.SetSmoothingMode==='function')gr.SetSmoothingMode(2);
  ssDrawCapsuleProgress(gr,b.x,y,b.w,th,d.track,d.filled,d.color);
  if(t>0.04){
    var tr=t>=0.99?d.radius:Math.max(1,Math.round(d.radius*(0.45+0.55*t)));
    var tCol=(t<0.99&&typeof ssAlpha==='function')?ssAlpha(d.color,Math.max(1,Math.round(((d.color>>>24)||255)*t))):d.color;
    gr.FillEllipse(Math.round(b.x)+d.filled-tr,Math.round(d.cy)-tr,tr*2,tr*2,tCol);
  }
}
function drawTrackBar(gr,x,y,w,th,trackCol,pos,progCol,bg,key,minY){
  var cy=y+th/2,r=Math.max(1,Math.round(th*(th>=6?0.92:1.1))),filled=Math.max(0,Math.round(w*pos));
  var b={x0:x,y0:Math.max(y-10,minY===undefined?y-10:minY),x1:x+w,y1:y+10+th,x:x,w:w};
  b.visual={key:key,cy:cy,th:th,radius:r,filled:filled,track:trackCol,color:progCol||COL.text,
    bounds:{x:Math.floor(x-r-1),y:Math.floor(cy-r-1),w:Math.ceil(w+2*r+3),h:Math.ceil(2*r+3)}};
  if(fsMode){
    // The immersive footer keeps its existing thumb and outline, with smooth capsule ends.
    var fsTh=Math.round(th);
    ssDrawCapsuleProgress(gr,x,y,w,fsTh,trackCol,filled,b.visual.color);
    var halo=r+2;
    gr.FillEllipse(Math.round(x)+filled-halo,Math.round(cy)-halo,2*halo,2*halo,bg===undefined?COL.base:bg);
    gr.FillEllipse(Math.round(x)+filled-r,Math.round(cy)-r,2*r,2*r,b.visual.color);
  }else ssPaintTrackRail(gr,b,(typeof ssQuietRows==='undefined'||!ssQuietRows)&&!!key&&(drag===key||hv(b.x0,b.y0,b.x1,b.y1)));
  return b;
}
function ssSeekPreviewSeconds(b,x){
  return Math.floor(b.visual.duration*Math.max(0,Math.min(1,(x-b.x)/b.w)));
}
function ssPaintSeekPreview(gr,b){
  var d=b.visual,p=d.preview;
  if(!p||drag)return;
  // Use the elapsed-time slot so the preview never covers the play button.
  gr.FillSolidRect(p.x,p.y,p.w,p.h,p.bg);
  tR(gr,fmtTime(ssSeekPreviewSeconds(b,mx)),p.font,COL.accentText||COL.green,p.x,p.y,p.w,p.h);
  gr.FillSolidRect(Math.round(mx)-1,Math.round(d.cy)-5,2,10,COL.text);
}
function ssTransportLayout(w,left,right,s,labelled){
  var half=labelled?Math.max(80*s,Math.min(166*s,(right-left)/2)):(w<980*s?Math.max(80*s,Math.min(100*s,(right-left)/2)):80*s),center=Math.round(w/2);
  if(right-left>=half*2)center=Math.round(Math.max(left+half,Math.min(center,right-half)));
  else center=Math.round((left+right)/2);
  var room=Math.max(0,Math.min(center-left,right-center));
  return {center:center,seekWidth:Math.max(24,Math.min(500*s,room*2-112*s))};
}
function ssResumeTrack(){return (typeof NP==='undefined'||!NP)&&typeof ssState!=='undefined'&&ssState?ssState.resume:null;}
function ssHasTransportSource(){
  if(ssResumeTrack()||NP||fb.IsPlaying||fb.IsPaused)return true;
  if(ssState&&ssState.queue&&ssState.queue.length)return true;
  if(typeof plman==='undefined'||typeof plCount!=='function')return false;
  if(pbShuffle&&ssState&&ssState.source){
    var source=(ssState.playlists||[]).find(function(list){return list.guid===ssState.source;});
    if(source)return plCount(source.index)>0;
  }
  return plman.ActivePlaylist>=0&&plCount(plman.ActivePlaylist)>0;
}
function ssDrawTransport(gr,by,height,s,layout,trackBg,timeFont){
  timeFont=timeFont||FONT.time;
  var center=layout.center,cy=by+Math.round(height*.40),side=58*s,enabled=ssHasTransportSource();
  var hot=enabled&&hv(center-27*s,by+7*s,center+27*s,by+61*s);
  var pressed=enabled&&hot&&typeof ssBtnPressed!=='undefined'&&ssBtnPressed==='play';
  var targetScale=!enabled?1:(pressed?0.96:hot?1.06:1);
  var zone=fsMode?'rect':'bar',rect=fsMode?{x:0,y:by,w:W,h:height}:null;
  var playScale=typeof ssBtnAnim==='function'?ssBtnAnim('play',targetScale,120,zone,rect):targetScale;
  var hotT=typeof ssBtnAnim==='function'?ssBtnAnim('play:hot',hot?1:0,120,zone,rect):(hot?1:0);
  var size=48*s*playScale,px=center-size/2,py=cy-size/2;
  ctrlBtn(gr,'prev',center-side,cy,false,'prev',22*s,26*s,enabled);
  var secondary=enabled&&layout.secondaryPlay;
  var baseFill=COL.accentFill||COL.play,hotFill=COL.accentFillHover||COL.greenHover||COL.play;
  var playFill=(typeof blend==='function'&&hotT>0&&hotT<1)?blend(baseFill,hotFill,hotT):(hotT>=0.5?hotFill:baseFill);
  var secFill=(typeof blend==='function'&&hotT>0&&hotT<1)?blend(COL.elev,COL.hover,hotT):(hotT>=0.5?COL.hover:COL.elev);
  var playInk=COL.onAccentFill||COL.onPlay;
  gr.FillEllipse(px,py,size,size,secondary?secFill:enabled?playFill:COL.elev);
  drawIcon(gr,fb.IsPlaying&&!fb.IsPaused?'pause':'play',secondary?COL.text:enabled?playInk:(COL.onDisabled||COL.text3),px,py,size,size,Math.round(size*.5));
  if(enabled)HB_CTRL.push({x0:px,y0:py,x1:px+size,y1:py+size,act:'play'});
  ctrlBtn(gr,'next',center+side,cy,false,'next',22*s,26*s,enabled);

  var w=Math.round(layout.seekWidth),x=Math.round(center-w/2),th=Math.max(6,Math.round(6*s/2)*2),y=by+Math.round(height*.76)-Math.round((th-4*s)/2),len=Number(fb.PlaybackLength);
  HB_SEEK=null;
  var resume=ssResumeTrack();
  if(resume)len=resume.duration;
  if(!NP&&!resume){
    if(layout.startLabel){
      var labelH=Math.round(20*s),labelW=Math.min(360*s,W),labelY=Math.round(py+size+4*s);
      tCE(gr,layout.startLabel,timeFont,secondary?(COL.textSecondary||COL.text2):COL.text,center-labelW/2,labelY,labelW,labelH);
    }
    if(!layout.hideIdleSeek){var idleH=fsMode?th:Math.max(4,Math.round(th*0.67));ssFillRailBar(gr,x,y+(th-idleH)/2,w,idleH,COL.seekbg);}
    return;
  }
  if(!(len>0)){var zeroH=fsMode?th:Math.max(4,Math.round(th*0.67));ssFillRailBar(gr,x,y+(th-zeroH)/2,w,zeroH,COL.seekbg);return;}
  var seconds=resume?resume.seconds:fb.PlaybackTime;
  var pos=drag==='seek'?dragFrac:clamp01(seconds/len);
  HB_SEEK=drawTrackBar(gr,x,y,w,th,COL.seekbg,pos,COL.green,trackBg,'seek',cy+size/2+1);
  if(!fsMode&&HB_SEEK&&HB_SEEK.visual){
    var d=HB_SEEK.visual;
    d.duration=len;
    d.preview={x:x-Math.round(54*s),y:y-Math.round(6*s),w:Math.round(46*s),h:Math.round(17*s),bg:trackBg||(COL.footer||COL.black),font:timeFont};
    var rect=d.bounds,l=Math.min(rect.x,d.preview.x),t=Math.min(rect.y,d.preview.y);
    d.bounds={x:l,y:t,w:rect.x+rect.w-l,h:Math.max(rect.y+rect.h,d.preview.y+d.preview.h)-t};
  }
  var timeColor=layout.timeColor||COL.textSecondary||COL.text2;
  tR(gr,fmtTime(drag==='seek'?len*dragFrac:seconds),timeFont,timeColor,x-Math.round(54*s),y-Math.round(6*s),Math.round(46*s),Math.round(17*s));
  tL(gr,fmtTime(len),timeFont,timeColor,x+w+Math.round(10*s),y-Math.round(6*s),Math.round(46*s),Math.round(17*s));
}
function ssFooterToolEnd(s){return W-Math.round(26*s);}
function ssFooterToolY(by,height){return by+Math.round(height*.50);}
function ssFooterToolLayout(s,fullscreen){
  var end=ssFooterToolEnd(s),gap=Math.max(38,Math.round((fullscreen?(W>=1720?56:42):40)*s));
  var mini=fullscreen?0:end-gap;
  var queue=(fullscreen?end:mini)-gap,lyrics=queue-gap;
  var desktopLyrics=!fullscreen&&typeof ssDesktopLyricsConfig==='function'&&ssDesktopLyricsConfig(ssState)?lyrics-gap:0;
  var room=(W-(R.barInfoW||0))/s;
  var labels=!fullscreen&&room>=935;
  if(labels){
    queue=mini-Math.round(56*s);lyrics=queue-Math.round(68*s);
    if(desktopLyrics)desktopLyrics=lyrics-Math.round(82*s);
  }
  var volW=Math.min(Math.round(74*s),Math.max(44,R.barToolsW-236)),volX=(desktopLyrics||lyrics)-Math.round((labels?54:fullscreen&&W>=1720?34:26)*s)-volW;
  var output=volX-Math.round(24*s),modeWidth=Math.round((W>=1140?(fullscreen?136:126):38)*s);
  var preference=!fullscreen&&room>=690?output-Math.round(39*s):0;
  if(labels)modeWidth=Math.round((room<1030?182:196)*s);
  var modeLeft=(preference||output)-Math.round(20*s)-modeWidth;
  return {infoLimit:Math.max(Math.round(124*s),modeLeft-Math.ceil(202*s)),preference:preference,panelLabelFont:labels?(FONT.plSub||FONT.meta||FONT.pl):null,end:end,mini:mini,queue:queue,lyrics:lyrics,desktopLyrics:desktopLyrics,volW:volW,volX:volX,output:output,modeLeft:modeLeft,modeWidth:modeWidth};
}
function ssOpenDesktopLyricsMenu(x,y){
  var cfg=ssDesktopLyricsConfig(ssState);
  if(!cfg)return false;
  function choices(options,field){
    return options.map(function(option){
      return {label:option[1],checked:cfg[field]===option[0],run:function(){
        var patch={};patch[field]=option[0];ssSend('desktop_lyrics',patch);
      }};
    });
  }
  var font=SS_DESKTOP_LYRICS_STEPS.font_size;
  ssShowPopup([
    {label:cfg.enabled?'关闭桌面歌词':'开启桌面歌词',checked:cfg.enabled,run:function(){ssDesktopLyricsToggle('enabled');}},
    {label:cfg.locked?'解锁鼠标穿透':'锁定鼠标穿透',checked:cfg.locked,run:function(){ssDesktopLyricsToggle('locked');}},
    {separator:true},
    {label:'显示模式',children:choices(SS_DESKTOP_LYRICS_MODES,'mode')},
    {label:'高亮配色',children:choices(SS_DESKTOP_LYRICS_COLORS,'color_preset')},
    {label:'字号减小',disabled:cfg.font_size<=font.min,run:function(){ssDesktopLyricsStep('font_size',-1);}},
    {label:'字号增大',disabled:cfg.font_size>=font.max,run:function(){ssDesktopLyricsStep('font_size',1);}},
    {separator:true},
    {label:'重置桌面歌词位置',run:function(){ssSend('desktop_lyrics',{reset_position:true});}}
  ],x,y,'',false,'context');
  return true;
}
function ssPlaybackModeIndicator(){
  if(pbShuffle)return {icon:'shuffle',title:'智能随机',active:true};
  var order=ssState&&typeof ssState.native_order==='number'?ssState.native_order:(typeof pbRepeat==='number'?pbRepeat:0);
  if(order===1)return {icon:'repeat',title:'列表循环',active:true};
  if(order===2)return {icon:'repeat1',title:'单曲循环',active:true};
  if(order===0)return {icon:'sequence',title:'顺序播放',active:false};
  return {icon:'order',title:'播放模式',active:false};
}
var ssFooterNote='',ssFooterNoteTimer=0,ssFooterSelectionNotice=false;
function ssFlashFooter(text,selection){
  if(ssFooterNoteTimer)window.ClearTimeout(ssFooterNoteTimer);
  ssFooterNote=text;
  ssFooterSelectionNotice=!!selection;
  ssFooterNoteTimer=text?window.SetTimeout(function(){
    ssFooterNoteTimer=0;ssFooterNote='';ssFooterSelectionNotice=false;repaintBar();
  },2200):0;
  repaintBar();
}
function ssDrawFooterTools(gr,by,height,s,tools,fullscreen){
  var y=ssFooterToolY(by,height),mode=ssPlaybackModeIndicator();
  var lyricsOn=fullscreen?fsView==='lyrics':typeof ssRightOpen!=='undefined'&&ssRightOpen&&R.queue&&R.queue.w>0&&rightTab==='lyrics';
  var modeH=Math.round(32*s),modeBox={x0:Math.round(tools.modeLeft),y0:Math.round(y-modeH/2),x1:Math.round(tools.modeLeft+tools.modeWidth),y1:Math.round(y-modeH/2)+modeH,act:'playback_mode'};
  var modeHot=hv(modeBox.x0,modeBox.y0,modeBox.x1,modeBox.y1),rMd=typeof ssRad==='function'?ssRad('md',s):Math.round(8*s);
  var subCol=COL.textSecondary||COL.text2,accCol=COL.accentText||COL.green,barBg=fullscreen?COL.base:(COL.footer||COL.black);
  var isDark=typeof SS_APPEARANCE!=='undefined'&&SS_APPEARANCE==='dark';
  var modeFill=mode.active
    ?(typeof blend==='function'?blend(barBg,COL.green,modeHot?(isDark?0.24:0.15):(isDark?0.16:0.09)):(modeHot?(COL.accentTint||COL.rowActive):COL.rowActive))
    :(modeHot?COL.buttonHover:COL.elev);
  var modeBorder=mode.active?(typeof ssAccent==='function'?ssAccent(modeHot?110:68):COL.green):COL.line;
  ssFillContinuousRect(gr,modeBox.x0,modeBox.y0,tools.modeWidth,modeH,rMd,rMd,modeFill);
  if(typeof strokeRound==='function')strokeRound(gr,modeBox.x0,modeBox.y0,tools.modeWidth,modeH,rMd,1,modeBorder);
  var showModeLabel=tools.modeWidth>Math.round(52*s);
  if(showModeLabel){
    var leftPad=Math.round(9*s),iconSz=Math.round(16*s),iconGap=Math.round(5*s);
    var chevSz=Math.round(11*s),rightPad=Math.round(8*s);
    var textX=modeBox.x0+leftPad+iconSz+iconGap;
    var textW=Math.max(1,modeBox.x1-rightPad-chevSz-Math.round(3*s)-textX);
    drawIcon(gr,mode.icon,mode.active?accCol:(modeHot?COL.text:subCol),modeBox.x0+leftPad,modeBox.y0,iconSz,modeH,iconSz);
    var modeFont=tools.modeFont||FONT.plSub,modeText=mode.title;
    if(tools.panelLabelFont&&!fullscreen){
      var fullMode='当前模式 · '+mode.title,shortMode='当前 · '+mode.title;
      var fits=function(label){return typeof ssMeasureText!=='function'||ssMeasureText(gr,label,modeFont,modeH)+5<=textW;};
      modeText=fits(fullMode)?fullMode:fits(shortMode)?shortMode:mode.title;
    }
    tL(gr,modeText,modeFont,mode.active?accCol:(modeHot?COL.text:subCol),textX,modeBox.y0,textW,modeH);
    drawIcon(gr,'chevronUp',mode.active?accCol:subCol,modeBox.x1-rightPad-chevSz,modeBox.y0,chevSz,modeH,chevSz);
  }else{
    drawIcon(gr,mode.icon,mode.active?accCol:(modeHot?COL.text:subCol),modeBox.x0,modeBox.y0,tools.modeWidth,modeH,Math.round(17*s));
  }
  HB_CTRL.push(modeBox);
  var hint=ssDrawFooterTool(gr,tools.output,y,s,'output','volume',false,'音频输出');
  if(tools.preference)hint=ssDrawFooterTool(gr,tools.preference,y,s,'preference','adjust',false,'调整随机偏好')||hint;
  if(tools.desktopLyrics){
    var dly=ssDesktopLyricsConfig(ssState);
    hint=ssDrawFooterTool(gr,tools.desktopLyrics,y,s,'desktop_lyrics',null,dly.enabled,
      dly.enabled&&dly.locked?'桌面歌词 · 已锁定':'桌面歌词',tools.panelLabelFont)||hint;
  }
  hint=ssDrawFooterTool(gr,tools.lyrics,y,s,'lyrics','lyric',lyricsOn,'歌词',tools.panelLabelFont,fullscreen)||hint;
  if(fullscreen){
    hint=ssDrawFooterTool(gr,tools.queue,y,s,'viz','equalizer',fsView==='viz','频谱',tools.panelLabelFont)||hint;
  }else{
    var queueOn=typeof ssRightOpen!=='undefined'&&ssRightOpen&&R.queue&&R.queue.w>0&&rightTab==='queue';
    hint=ssDrawFooterTool(gr,tools.queue,y,s,'queue','queue',queueOn,'播放队列',tools.panelLabelFont)||hint;
    if(tools.mini)hint=ssDrawFooterTool(gr,tools.mini,y,s,'mini_player','compress',false,'迷你播放器')||hint;
  }
  // Keep the exit toggle aligned on the same centerline as the other fullscreen tools.
  var toggleHint=ssDrawFooterTool(gr,ssFooterToolEnd(s),y,s,'fullscreen',
    fullscreen?'compress':'expand',false,fullscreen?'退出全屏':'全屏');
  hint=toggleHint||hint||ssFooterNote;
  var labelY=by+Math.round(4*s),labelH=Math.round(19*s);
  if(fullscreen&&toggleHint)labelY=Math.floor(HB_CTRL[HB_CTRL.length-1].y0-labelH-5*s);
  if(hint||modeHot)tR(gr,hint||'播放模式 · '+mode.title,FONT.plSub,subCol,tools.modeLeft,labelY,
    tools.end-tools.modeLeft+Math.round(18*s),labelH);
  if(!fullscreen&&tools.panelLabelFont&&!hint&&!modeHot&&typeof ssQueueSourceSummary==='function'){
    var pending=ssState&&ssState.queue?ssState.queue.length:0;
    var caption=pending?'优先待播 · '+pending+' 首':!NP?'尚未播放':ssQueueSourceSummary().label;
    var sourceBox={x0:tools.modeLeft,y0:labelY,x1:tools.output,y1:Math.min(labelY+labelH,modeBox.y0),act:'show_source'};
    if(sourceBox.y1>labelY){
      tL(gr,caption+' ›',FONT.meta,subCol,sourceBox.x0,labelY,sourceBox.x1-sourceBox.x0,sourceBox.y1-labelY);
      HB_CTRL.push(sourceBox);
    }
  }
  var volTh=Math.max(6,Math.round(6*s/2)*2);
  HB_VOL=drawTrackBar(gr,Math.round(tools.volX),Math.round(y-volTh/2),Math.round(tools.volW),volTh,COL.seekbg,clamp01(vol2pos(fb.Volume)),
    null,fullscreen?COL.base:(COL.footer||COL.black),'vol');
  if(ssOutputError||ssError)tL(gr,ssOutputError||ssError,FONT.plSub,COL.error,tools.modeLeft,y+Math.round(20*s),
    Math.max(1,tools.end-tools.modeLeft+Math.round(20*s)),Math.round(20*s));
}
// A title owns only its text viewport. Cache the complete line on the footer's
// opaque background, then copy a moving crop so glyphs can never reach controls.
var ssFooterMarquee=null,ssFooterMarqueeTimer=null,ssFooterMarqueeDirty=false;
function ssFooterMarqueeAllowed(){
  var animOk=typeof ssAnimEnabled==='function'?ssAnimEnabled():!(typeof ssReducedMotion!=='undefined'&&ssReducedMotion);
  return animOk&&!!NP&&(fb.IsPlaying||fb.IsPaused)&&!fsMode&&
    !(typeof ssPopup!=='undefined'&&ssPopup)&&!(typeof ssModal!=='undefined'&&ssModal)&&
    !(typeof renameEdit!=='undefined'&&renameEdit)&&
    !(typeof confirmDel!=='undefined'&&confirmDel)&&!(typeof dupPrompt!=='undefined'&&dupPrompt)&&
    !(typeof rgPrompt!=='undefined'&&rgPrompt)&&!(typeof sgMenuOpen!=='undefined'&&sgMenuOpen)&&
    !(typeof plSortMenuOpen!=='undefined'&&plSortMenuOpen);
}
function ssFooterTrackKey(){return String(NP.RawPath||NP.Path||'')+'|'+String(NP.SubSong||0);}
function ssStopFooterMarquee(){
  if(typeof ssAnimUnregister==='function')ssAnimUnregister('footer:marquee');
  if(ssFooterMarqueeTimer!==null&&ssFooterMarqueeTimer!==true){
    try{window.ClearInterval(ssFooterMarqueeTimer);}catch(e){}
  }
  ssFooterMarqueeTimer=null;ssFooterMarqueeDirty=false;
  if(ssFooterMarquee&&ssFooterMarquee.image)try{ssFooterMarquee.image.Dispose();}catch(e){}
  ssFooterMarquee=null;
}
function ssFooterMarqueeOffset(now){
  var m=ssFooterMarquee,pause=900,travel=m.distance/m.speed*1000;
  var phase=Math.max(0,now-m.started)%(2*pause+2*travel);
  if(phase<pause)return 0;
  if(phase<pause+travel)return Math.round((phase-pause)*m.speed/1000);
  if(phase<2*pause+travel)return m.distance;
  return Math.round(m.distance-(phase-2*pause-travel)*m.speed/1000);
}
function ssDrawMarqueeFade(gr,x,y,w,h,offset,distance){
  if(!gr||typeof gr.FillGradRect!=='function'||typeof ssAlpha!=='function'||w<32)return;
  var dens=typeof ssDensity==='number'?ssDensity:1;
  var fadeW=Math.min(Math.floor(w*0.25),Math.max(16,Math.min(24,Math.round(20*dens))));
  if(fadeW<4)return;
  var opaque=ssAlpha((COL.footer||COL.black),255),clear=ssAlpha((COL.footer||COL.black),0);
  if(offset>0)gr.FillGradRect(x,y,fadeW,h,0,opaque,clear);
  if(offset<distance)gr.FillGradRect(x+w-fadeW,y,fadeW,h,0,clear,opaque);
}
function ssFooterMarqueeTick(){
  if(!ssFooterMarqueeAllowed()){ssStopFooterMarquee();return;}
  var m=ssFooterMarquee;if(!m)return;
  var offset=ssFooterMarqueeOffset(Date.now());
  if(offset!==m.offset){
    m.offset=offset;
    if(typeof ssSceneImage!=='undefined'&&ssSceneImage&&typeof window!=='undefined'&&typeof window.RepaintRect==='function'&&m.x!==undefined){
      ssFooterMarqueeDirty=true;
      window.RepaintRect(m.x,m.y,m.w,m.h,false);
    }else repaintBar();
  }
}
function ssPaintMarqueeDamage(gr){
  if(!ssFooterMarqueeDirty)return false;
  ssFooterMarqueeDirty=false;
  var m=ssFooterMarquee;
  if(!m||!m.image||!ssFooterMarqueeAllowed()||dirtyAll||(typeof anyDirty==='function'&&anyDirty())||
     (typeof ssHoverDirty!=='undefined'&&ssHoverDirty)||(typeof ssSelectionDirty!=='undefined'&&ssSelectionDirty)||
     (typeof ssTransDirty!=='undefined'&&ssTransDirty))return false;
  if(typeof ssSceneImage==='undefined'||!ssSceneImage||ssSceneW!==W||ssSceneH!==H)return false;
  // Keep the cached title current. The host can erase a much larger area
  // than requested when several invalidations share one paint.
  m.offset=ssFooterMarqueeOffset(Date.now());
  var base=ssSceneImage.GetGraphics();
  try{
    base.DrawImage(m.image,m.x,m.y,m.w,m.h,m.offset,0,m.w,m.h);
    ssDrawMarqueeFade(base,m.x,m.y,m.w,m.h,m.offset,m.distance);
  }finally{ssSceneImage.ReleaseGraphics(base);}
  gr.DrawImage(ssSceneImage,0,0,W,H,0,0,W,H);
  ssPaintInteractions(gr,true);
  return true;
}
function ssDrawFooterTitle(gr,text,font,col,x,y,w,h){
  x=Math.round(x);y=Math.round(y);w=Math.max(1,Math.round(w));h=Math.max(1,Math.round(h));
  if(!ssFooterMarqueeAllowed()){ssStopFooterMarquee();tL(gr,text,font,col,x,y,w,h);return;}
  var textW=Math.ceil(ssMeasureText(gr,text,font,h));
  if(textW<=w){ssStopFooterMarquee();tL(gr,text,font,col,x,y,w,h);return;}
  var key=ssFooterTrackKey(),m=ssFooterMarquee;
  if(!m||m.track!==key||m.text!==text||m.font!==font||m.w!==w||m.h!==h||m.col!==col||m.bg!==(COL.footer||COL.black)){
    ssStopFooterMarquee();
    var image=gdi.CreateImage(textW+2,h),g=image.GetGraphics();
    g.FillSolidRect(0,0,textW+2,h,(COL.footer||COL.black));
    ssText(g,text,font,col,0,0,textW+2,h,0,false);image.ReleaseGraphics(g);
    m=ssFooterMarquee={track:key,text:text,font:font,x:x,y:y,w:w,h:h,col:col,bg:(COL.footer||COL.black),image:image,
      distance:textW+2-w,speed:24*ssDensity,started:Date.now(),offset:0};
    if(typeof ssAnimRegister==='function'){
      ssFooterMarqueeTimer=true;
      ssAnimRegister('footer:marquee',ssFooterMarqueeTick);
    }else{
      ssFooterMarqueeTimer=window.SetInterval(ssFooterMarqueeTick,16);
    }
  }
  m.x=x;m.y=y;
  m.offset=ssFooterMarqueeOffset(Date.now());
  gr.DrawImage(m.image,x,y,w,h,m.offset,0,w,h);
  ssDrawMarqueeFade(gr,x,y,w,h,m.offset,m.distance);
}
function ssDrawIdleRecord(gr,x,y,size){
  var rMd=typeof ssRad==='function'?ssRad('md'):8,isDark=typeof SS_APPEARANCE!=='undefined'&&SS_APPEARANCE==='dark';
  ssFillContinuousRect(gr,x,y,size,size,rMd,rMd,COL.elev);
  if(typeof strokeRound==='function'&&typeof ssInk==='function')strokeRound(gr,x,y,size,size,rMd,1,ssInk(isDark?24:14));
  var d=Math.round(size*.68),ix=Math.round(x+(size-d)/2),iy=Math.round(y+(size-d)/2);
  var d2=Math.round(size*.48),ix2=Math.round(x+(size-d2)/2),iy2=Math.round(y+(size-d2)/2);
  var labelD=Math.max(10,Math.round(size*.26)),lx=Math.round(x+(size-labelD)/2),ly=Math.round(y+(size-labelD)/2);
  var dot=Math.max(3,Math.round(size*.08));
  gr.FillEllipse(ix,iy,d,d,typeof ssInk==='function'?ssInk(isDark?18:10):COL.hover);
  gr.DrawEllipse(ix,iy,d,d,1,typeof ssInk==='function'?ssInk(isDark?34:24):COL.line);
  gr.DrawEllipse(ix2,iy2,d2,d2,1,typeof ssInk==='function'?ssInk(isDark?20:14):COL.line);
  gr.FillEllipse(lx,ly,labelD,labelD,typeof ssAccent==='function'?ssAccent(isDark?70:46):COL.rowActive);
  gr.FillEllipse(Math.round(x+(size-dot)/2),Math.round(y+(size-dot)/2),dot,dot,COL.elev);
}
function ssDrawFooterTool(gr,x,y,s,act,icon,active,label,labelFont,fullscreen){
  var panel=act==='queue'||act==='lyrics'||act==='desktop_lyrics'||act==='fullscreen'||act==='viz'||act==='mini_player';
  var size=panel?Math.max(36,Math.round((labelFont?52:38)*s)):Math.max(34,Math.round(34*s)),r=size/2;
  var wide=labelFont&&(act==='desktop_lyrics'||act==='queue'||act==='lyrics'&&!fullscreen);
  var width=wide?Math.round((act==='desktop_lyrics'?92:64)*s):size;
  if(wide){size=Math.round(34*s);r=size/2;}
  var box={x0:x-width/2,y0:y-r,x1:x+width/2,y1:y+r,act:act,label:label};
  var hot=hv(box.x0,box.y0,box.x1,box.y1),rMd=typeof ssRad==='function'?ssRad('md',s):Math.round(8*s);
  if(hot||(panel&&active))ssFillContinuousRect(gr,box.x0,box.y0,width,size,rMd,rMd,panel&&active?(COL.accentTint||COL.rowActive):COL.rowHover);
  var color=active?(COL.accentText||COL.green):hot?COL.text:(COL.textSecondary||COL.text2),iconW=labelFont?Math.round(18*s):size;
  if(wide)tC(gr,act==='desktop_lyrics'?'桌面歌词':act==='queue'?'队列':'歌词',labelFont,color,box.x0,box.y0,width,size);
  else if(act==='desktop_lyrics')tC(gr,'词',FONT.pl,color,box.x0,box.y0,size,size);
  else drawIcon(gr,icon,color,box.x0,box.y0,iconW,size,Math.round((act==='fullscreen'?22:labelFont?15:18)*s));
  if(labelFont&&!wide)tL(gr,label,labelFont,color,box.x0+iconW+Math.round(2*s),box.y0,size-iconW-Math.round(3*s),size);
  HB_CTRL.push(box);
  return (hot||typeof ssKeyboardFocus==='string'&&ssKeyboardFocus==='control:'+act)&&!labelFont?label:'';
}
var ssFooterResumeId='',ssFooterResumeHandle=null;
function ssFooterCoverHandle(resume){
  if(NP)return NP;
  if(!resume)return null;
  if(ssFooterResumeId!==resume.id||!ssFooterResumeHandle){
    ssFooterResumeId=resume.id;
    var playlist=(ssState.playlists||[]).find(function(p){return p.guid===resume.playlist;});
    // At startup a saved occurrence can precede the playlist contents. SDK lists throw on a miss.
    var items=playlist&&playlist.index>=0&&playlist.index<plman.PlaylistCount?getItems(playlist.index):null;
    var item=resume.item;
    var handle=items&&Number.isInteger(item)&&item>=0&&item<items.Count?items[item]:null;
    ssFooterResumeHandle=handle&&ssTrackID(handle)===resume.id?handle:ssCatalogHandle(resume.id);
  }
  return ssFooterResumeHandle;
}
var ssPlaybackRevealAt=0,ssPlaybackRevealTimer=0;
function ssBeginPlaybackReveal(){
  if(typeof ssReducedMotion!=='undefined'&&ssReducedMotion)return;
  ssPlaybackRevealAt=Date.now();
  if(ssPlaybackRevealTimer)return;
  ssPlaybackRevealTimer=window.SetInterval(function(){
    if(!NP||fsMode||Date.now()-ssPlaybackRevealAt>=140){
      window.ClearInterval(ssPlaybackRevealTimer);ssPlaybackRevealTimer=ssPlaybackRevealAt=0;
    }
    repaintBar();
  },24);
}
var HB_BAR_TRACK=null,ssBarCoverRect=null;
function drawBar(gr){
  HB_CTRL=[];HB_BAR_TRACK=null;
  var by=R.barY;
  var s=ssDensity;
  // Reserve the actual tool strip and a usable seek range before measuring title text.
  var tools=ssFooterToolLayout(s);
  var infoW=Math.min(R.barInfoW,tools.infoLimit||R.barInfoW);
  gr.FillSolidRect(0,by,W,M.barH,COL.footer||COL.black);
  gr.FillSolidRect(0,by,W,1,COL.line);
  // left: cover + title/artist
  var compactInfo=infoW<240*s,cs=Math.round((compactInfo?44:70)*s),cx=Math.round((compactInfo?10:16)*s),cy=by+(M.barH-cs)/2;
  ssBarCoverRect={x:cx,y:cy,size:cs,w:W,h:typeof H==='number'?H:(by+M.barH)};
  var resume=ssResumeTrack(),cover=ssFooterCoverHandle(resume),rCovSm=typeof ssRad==='function'?ssRad('md',s):Math.round(8*s);
  if(cover){
    drawCover(gr,cx,cy,cs,rCovSm,cover,'np');
    if(gr&&typeof gr.DrawPolygon==='function'&&typeof strokeRound==='function'&&typeof ssInk==='function'){
      var barDark=typeof SS_APPEARANCE!=='undefined'&&SS_APPEARANCE==='dark';
      strokeRound(gr,cx,cy,cs,cs,rCovSm,1,ssInk(barDark?30:18));
    }
  }else ssDrawIdleRecord(gr,cx,cy,cs);
  var tx=cx+cs+14*s;
  var activeTrack=NP||resume;
  var personalSpace=infoW-tx>=216*s&&activeTrack&&typeof ssPersonalEnabled==='function'&&ssPersonalEnabled()?56*s:0;
  var titleW=Math.max(20,infoW-tx-12*s-personalSpace),idleTitle=!NP&&!resume;
  if(activeTrack)HB_BAR_TRACK={x0:cx,y0:by+Math.round(4*s),x1:Math.max(cx+cs,infoW-personalSpace-Math.round(8*s)),y1:by+M.barH-Math.round(4*s)};
  var titleY=idleTitle?by+Math.round((M.barH-20*s)/2):by+23*s;
  ssDrawFooterTitle(gr,NP?npTitleStr:resume?resume.title:'尚未播放',FONT.npTitle,idleTitle?(COL.textSecondary||COL.text2):COL.text,tx,titleY,titleW,23*s);
  if(!idleTitle)tL(gr,resume?resume.artist:npArtistStr,FONT.npArtist,COL.textSecondary||COL.text2,tx,by+49*s,titleW,21*s);
  if(ssPlaybackRevealAt&&NP){
    var remaining=Math.max(0,1-(Date.now()-ssPlaybackRevealAt)/140);
    gr.FillSolidRect(cx,cy,Math.max(cs,infoW-cx-personalSpace-12*s),cs,ssAlpha((COL.footer||COL.black),Math.round(175*remaining*remaining)));
  }
  if(personalSpace){
    var summary=ssState&&ssState.personal||{},fx=infoW-personalSpace-6*s,fy=by+(M.barH-28*s)/2;
    var favOn=!!summary.now_favorite,laterOn=!!summary.now_later;
    if(!NP&&resume&&resume.id){
      if((typeof summary.resume_favorite!=='boolean'||typeof summary.resume_later!=='boolean')&&typeof ssPersonalFlags!=='undefined'&&ssPersonalFlags&&!ssPersonalFlags[resume.id]&&typeof ssPersonalVisible==='function'){
        var vis=typeof ssPersonalVisibleIDs!=='undefined'&&Array.isArray(ssPersonalVisibleIDs)?ssPersonalVisibleIDs:[];
        ssPersonalVisible(vis.concat([resume.id]));
      }
      if(typeof summary.resume_favorite==='boolean'&&typeof summary.resume_later==='boolean'){
        favOn=summary.resume_favorite;laterOn=summary.resume_later;
      }else if(typeof ssPersonalFlag==='function'){
        var rFlag=ssPersonalFlag(resume.id);
        favOn=!!rFlag.favorite;laterOn=!!rFlag.later;
      }
    }
    var favHot=typeof hv==='function'&&hv(fx,fy,fx+28*s,fy+28*s);
    var laterHot=typeof hv==='function'&&hv(fx+28*s,fy,fx+56*s,fy+28*s);
    ssDrawPersonalHeart(gr,fx,fy,28*s,favOn,favHot);
    HB_CTRL.push({x0:fx,y0:fy,x1:fx+28*s,y1:fy+28*s,act:'favorite'});
    if(laterHot&&typeof ssFillContinuousRect==='function')ssFillContinuousRect(gr,fx+28*s,fy,28*s,28*s,rCovSm,rCovSm,COL.rowHover);
    drawIcon(gr,laterOn?'bookmarkFilled':'bookmark',laterOn?COL.green:(laterHot?COL.text:COL.text2),fx+28*s,fy,28*s,28*s,18*s);
    HB_CTRL.push({x0:fx+28*s,y0:fy,x1:fx+56*s,y1:fy+28*s,act:'later'});
  }
  var transport=ssTransportLayout(W,infoW,tools.modeLeft-Math.round(8*s),s,tools.panelLabelFont);
  R.transport=transport;
  ssDrawTransport(gr,by,M.barH,s,transport,(COL.footer||COL.black));
  ssDrawFooterTools(gr,by,M.barH,s,tools,false);
}
