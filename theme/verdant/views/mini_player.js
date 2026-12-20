/* Compact shell. Membership and transport are owned by the native engine. */
var HB_MINI=[],ssMiniPressed='',ssMiniHover='',ssMiniScroll=null,ssMiniTimer=0;
function ssMiniDesktopOpen(){
  return fsMode||view==='settings'||ssModal||ssPopup||ssTrackInfo||confirmDel||renameEdit||rgPrompt||dupPrompt;
}
function ssMiniRestorePending(){
  function restores(r){return r&&r.op==='mini_player'&&r.enabled===false;}
  return restores(ssFlight)||ssOut.some(restores);
}
function ssMiniBelowDesktopSize(){
  var size=ssDesktopWindowMinimum();
  return window.Width<size.width||window.Height<size.height;
}
function ssMiniPlayerActive(){
  return !!(ssState&&ssState.mini_player&&ssState.mini_player.enabled&&!ssMiniDesktopOpen()&&
    !(ssMiniRestorePending()&&!ssMiniBelowDesktopSize()));
}
function ssMiniStopScroll(){
  if(ssMiniTimer)window.ClearInterval(ssMiniTimer);
  ssMiniTimer=0;ssMiniScroll=null;
}
function ssMiniText(gr,title,artist,x,y,w,h,s){
  var titleW=Math.ceil(ssMeasureText(gr,title,FONT.npTitle,h)),artistW=Math.ceil(ssMeasureText(gr,artist,FONT.npArtist,h));
  var travel=Math.max(titleW,artistW)-w;
  if(travel<=0||ssReducedMotion){
    ssMiniStopScroll();
    tL(gr,title,FONT.npTitle,COL.text,x,y,w,h);
    tL(gr,artist,FONT.npArtist,COL.textSecondary||COL.text2,x,y+h,w,h);
    return;
  }
  var key=[title,x,y,w,h].join('|');
  if(!ssMiniScroll||ssMiniScroll.key!==key){
    ssMiniStopScroll();
    ssMiniScroll={key:key,start:Date.now()};
    ssMiniTimer=window.SetInterval(function(){
      if(!ssMiniPlayerActive()){ssMiniStopScroll();return;}
      window.RepaintRect(x,y,w,h*2,false);
    },40);
  }
  var layer=ssBeginViewport('mini-text',gr,x,y,w,2*h);
  var elapsed=(Date.now()-ssMiniScroll.start)/1000;
  function line(text,width,font,color,top){
    var distance=Math.max(0,width-w),speed=24*s,leg=distance/speed+1;
    var phase=elapsed%(2*leg);
    var offset=Math.round(speed*Math.max(0,Math.min(distance/speed,phase-1,2*leg-phase)));
    tL(layer.gr,text,font,color,x-offset,top,Math.max(w,width+2),h);
  }
  try{
    if(typeof ssMiniBlurImg!=='undefined'&&ssMiniBlurImg&&typeof layer.gr.DrawImage==='function')
      layer.gr.DrawImage(ssMiniBlurImg,x,y,w,2*h,x,y,w,2*h,0,255);
    else layer.gr.FillSolidRect(x,y,w,2*h,COL.base);
    line(title,titleW,FONT.npTitle,COL.text,y);
    line(artist,artistW,FONT.npArtist,COL.textSecondary||COL.text2,y+h);
  }finally{layer.finish();}
}
var ssMiniBlurImg=null,ssMiniBlurKey='';
function ssDropMiniBlur(){
  if(ssMiniBlurImg&&typeof ssMiniBlurImg.Dispose==='function')try{ssMiniBlurImg.Dispose();}catch(e){}
  ssMiniBlurImg=null;ssMiniBlurKey='';
}
function ssEnsureMiniBlur(cover){
  if((typeof ssReducedMotion!=='undefined'&&ssReducedMotion)||!cover||!(W>0&&H>0)||
     typeof getArt!=='function'||typeof gdi==='undefined'||!gdi||typeof gdi.CreateImage!=='function'){
    ssDropMiniBlur();return null;
  }
  var art=null;
  try{art=getArt(cover);}catch(e){art=null;}
  if(!art||typeof art.Resize!=='function'){ssDropMiniBlur();return null;}
  var mode=(typeof SS_APPEARANCE!=='undefined'&&SS_APPEARANCE==='dark')?'dark':'light';
  var artId=typeof coverVisualKey==='function'?coverVisualKey(art,typeof albKey==='function'?albKey(cover):''):(typeof albKey==='function'?albKey(cover):'mini');
  var key=W+'|'+H+'|'+mode+'|'+artId;
  if(ssMiniBlurImg&&ssMiniBlurKey===key)return ssMiniBlurImg;
  ssDropMiniBlur();
  var tiny=null,img=null;
  try{
    tiny=art.Resize(12,12,1);
    img=gdi.CreateImage(W,H);
    var bg=img.GetGraphics();
    try{
      bg.SetSmoothingMode(2);
      if(typeof bg.SetInterpolationMode==='function')bg.SetInterpolationMode(7);
      bg.DrawImage(tiny,0,0,W,H,1,1,10,10,0,255);
      var isDark=mode==='dark';
      var topVeil=isDark?RGBA(18,19,24,195):RGBA(250,251,254,210);
      var botVeil=isDark?RGBA(20,21,25,238):RGBA(255,255,255,246);
      if(typeof bg.FillGradRect==='function')bg.FillGradRect(0,0,W,H,90,topVeil,botVeil);
      else bg.FillSolidRect(0,0,W,H,isDark?RGBA(20,21,25,220):RGBA(252,253,255,230));
    }finally{img.ReleaseGraphics(bg);}
    ssMiniBlurImg=img;ssMiniBlurKey=key;
  }catch(e){
    if(img&&typeof img.Dispose==='function')try{img.Dispose();}catch(e2){}
    ssDropMiniBlur();
  }finally{
    if(tiny&&typeof tiny.Dispose==='function')try{tiny.Dispose();}catch(e3){}
  }
  return ssMiniBlurImg;
}
var ssMiniVolume=false,ssMiniProbe=-1,ssMiniTextBox=null;
function ssMiniSeekGeometry(seekHot){
  var s=Math.min(UISCALE,W/260,H/72);
  var pad=Math.round(8*s),railPad=Math.round(pad/2),railW=Math.max(1,W-railPad*2);
  var idleRail=Math.max(5,Math.round(5*s)),hotRail=Math.max(idleRail,Math.round(6*s/2)*2);
  var rail=seekHot?hotRail:idleRail;
  var marginBot=Math.max(2,Math.round(2*s));
  var railY=H-rail-marginBot,hotY=H-hotRail-marginBot;
  var knob=Math.max(8,Math.round(9*s));
  var knobTop=Math.floor(hotY+(hotRail-knob)/2);
  var bandY=Math.max(0,Math.min(Math.floor(hotY),knobTop,H-Math.max(16,Math.round(16*s))));
  return {s:s,pad:pad,rail:rail,railY:railY,railPad:railPad,railW:railW,railR:Math.floor(rail/2),knob:knob,bandY:bandY};
}
function ssRepaintMiniSeek(){
  window.RepaintRect(0,0,W,H,false);
}
function ssDrawMiniPlayer(gr){
  if(gr&&typeof gr.SetSmoothingMode==='function')gr.SetSmoothingMode(2);
  var seekHot=ssMiniHover==='seek'||ssMiniPressed==='seek',sk=ssMiniSeekGeometry(seekHot);
  var s=sk.s,pad=sk.pad;
  var isDark=typeof SS_APPEARANCE!=='undefined'&&SS_APPEARANCE==='dark';
  var seekBandH=Math.max(Math.round(8*s),H-sk.bandY);
  var controls=Math.min(H*.40,Math.round(36*s));
  var body=Math.max(1,H-controls-seekBandH),size=Math.max(1,Math.min(Math.round(60*s),body-pad)),x=pad+size+pad;
  var resume=ssResumeTrack(),cover=ssFooterCoverHandle(resume),length=NP?fb.PlaybackLength:resume&&resume.duration;
  var time=NP?fb.PlaybackTime:resume&&resume.seconds,hasTrack=!!(NP||resume&&resume.id);
  HB_MINI=[];HB_CTRL=[];HB_TOP_ACTIONS=[];
  var blurBg=ssEnsureMiniBlur(cover);
  if(blurBg&&typeof gr.DrawImage==='function')gr.DrawImage(blurBg,0,0,W,H,0,0,W,H,0,255);
  else gr.FillSolidRect(0,0,W,H,COL.base);
  var cy=Math.round((body-size)/2),covRad=ssRad('sm',s);
  if(cover){
    drawCover(gr,pad,cy,size,covRad,cover,'np');
    if(typeof strokeRound==='function'&&typeof ssInk==='function')strokeRound(gr,pad,cy,size,size,covRad,1,ssInk(isDark?36:20));
  }else ssDrawIdleRecord(gr,pad,cy,size);
  var lineH=Math.max(15,Math.min(Math.round(22*s),Math.floor(body/2)));
  var title=NP?npTitleStr:resume?resume.title:'尚未播放',artist=NP?npArtistStr:resume?resume.artist:'';
  var textW=Math.max(1,Math.round(W-x-pad)),textY=Math.max(0,Math.round((body-2*lineH)/2));
  ssMiniTextBox={x0:x,x1:W-pad,y0:0,y1:body};
  var preview=seekHot&&ssMiniProbe>=0,level=preview&&ssMiniVolume?ssMiniProbe:clamp01(vol2pos(fb.Volume));
  var stamp=length>0?fmtTime(preview&&!ssMiniVolume?ssMiniProbe*length:time||0)+' / '+fmtTime(length):'';
  var detail=ssMiniVolume||ssMiniHover==='volume'?'音量 '+Math.round(level*100)+'% · 点击音量键切换滑条':
    [stamp,artist].filter(Boolean).join('  ·  ');
  if(ssMiniHover==='title'&&typeof ssTitlePrefix==='function'&&ssMeasureText(gr,title,FONT.npTitle)>textW){
    ssMiniStopScroll();
    var rows=body>=54?3:2,rest=title,small=rows===3?FONT.rowArtist:FONT.rowCell;
    for(var n=0;rest&&n<rows;n++){
      var first=n===rows-1?rest:ssTitlePrefix(gr,rest,textW,small);
      if(!first)break;
      tL(gr,first,small,COL.text,x,Math.round(n*body/rows),textW,Math.floor(body/rows));
      rest=rest.slice(first.length).trimStart();
    }
  }else ssMiniText(gr,title,detail,Math.round(x),textY,textW,lineH,s);
  var favored=ssCurrentFavorite(NP,ssCurrentTrackId(NP));
  var actions=['prev','play','next','favorite','volume','pin','restore'];
  var icons=['prev',NP&&!fb.IsPaused?'pause':'play','next',favored?'heartFilled':'heart','volume',null,'expand'];
  var labels=['上一首','播放 / 暂停','下一首','收藏','音量 · 滚轮调节',ssState.mini_player.always_on_top?'取消置顶':'置顶','还原窗口'];
  var width=(W-2*pad)/actions.length;
  var btnRad=ssRad('sm',s);
  for(var i=0;i<actions.length;i++){
    var left=Math.round(pad+i*width),right=Math.round(pad+(i+1)*width),act=actions[i];
    var b={x0:left,x1:right,y0:body,y1:body+controls,act:act,label:labels[i]};
    HB_MINI.push(b);
    var active=act==='volume'&&ssMiniVolume||act==='pin'&&ssState.mini_player.always_on_top||act==='favorite'&&favored;
    var hovered=ssMiniHover===act;
    if(active&&!hovered){
      ssFillContinuousRect(gr,left+2,body+2,Math.max(1,right-left-4),Math.max(1,controls-4),btnRad,btnRad,COL.accentTint||(typeof ssAccent==='function'?ssAccent(isDark?36:18):COL.rowActive));
    }else if(hovered){
      ssFillContinuousRect(gr,left+2,body+2,Math.max(1,right-left-4),Math.max(1,controls-4),btnRad,btnRad,COL.rowHover);
    }
    var color=i<4&&!hasTrack?(COL.onDisabled||COL.text3):active?(COL.accentText||COL.green):COL.text;
    if(act==='pin'){
      if(typeof STROKE_ICONS!=='undefined'&&STROKE_ICONS.pin)drawIcon(gr,'pin',color,left,body,right-left,controls,Math.round(17*s));
      else{
        var cx=(left+right)/2,mid=body+controls/2;
        gr.FillPolygon(color,0,[cx-4*s,mid-7*s,cx+4*s,mid-7*s,cx+3*s,mid-s,
          cx+6*s,mid+2*s,cx-6*s,mid+2*s,cx-3*s,mid-s]);
        gr.DrawLine(cx,mid+2*s,cx,mid+8*s,1.5*s,color);
      }
    }else drawIcon(gr,icons[i],color,left,body,right-left,controls,Math.round(18*s));
    if(ssKeyboardFocus==='mini:'+act)ssPaintFocusBox(gr,b);
  }
  var rail=sk.rail,railY=sk.railY,railPad=sk.railPad,railW=sk.railW,railR=sk.railR;
  if(typeof gr.FillRoundRect==='function'&&railW>=rail)gr.FillRoundRect(railPad,railY,railW,rail,railR,railR,COL.seekbg);
  else gr.FillSolidRect(railPad,railY,railW,rail,COL.seekbg);
  if(length>0||ssMiniVolume){
    var frac=ssMiniVolume?level:preview?ssMiniProbe:clamp01((time||0)/length),fw=Math.round(railW*frac);
    if(fw>0){
      var pw=Math.min(railW,Math.max(rail,fw));
      if(typeof gr.FillRoundRect==='function'&&pw>=rail)gr.FillRoundRect(railPad,railY,pw,rail,railR,railR,COL.green);
      else gr.FillSolidRect(railPad,railY,fw,rail,COL.green);
    }
    if(seekHot&&typeof gr.FillEllipse==='function'){
      var knob=sk.knob,kx=Math.max(railPad,Math.min(railPad+railW-knob,railPad+fw-Math.round(knob/2))),ky=Math.max(0,railY+Math.round((rail-knob)/2));
      gr.FillEllipse(kx,ky,knob,knob,COL.green);
    }
    HB_MINI.push({x0:0,x1:W,y0:sk.bandY,y1:H,act:'seek',label:ssMiniVolume?'音量':'播放进度'});
  }
  if(typeof strokeRound==='function'&&typeof ssInk==='function')strokeRound(gr,0,0,Math.max(1,W),Math.max(1,H),ssRad('sm',s),1,ssInk(isDark?28:18));
  else if(typeof gr.DrawRect==='function')gr.DrawRect(0,0,Math.max(1,W-1),Math.max(1,H-1),1,COL.line);
}
function ssMiniAction(act,x){
  if(act==='restore'){ssMiniVolume=false;ssSend('mini_player',{enabled:false});}
  else if(act==='volume'){ssMiniVolume=!ssMiniVolume;ssMiniProbe=-1;ssRepaintMiniSeek();}
  else if(act==='seek'&&ssMiniVolume&&isFinite(x)){
    var rail=ssMiniSeekGeometry(false);
    fb.Volume=pos2vol(clamp01((x-rail.railPad)/rail.railW));ssRepaintMiniSeek();
  }
  else if(act==='pin')ssSend('mini_player',{enabled:true,always_on_top:!ssState.mini_player.always_on_top});
  else if(act==='favorite')ssToggleCurrentFavorite();
  else if(ssCurrentTrackId()){
    if(act==='seek'&&isFinite(x)){
      var sk=ssMiniSeekGeometry(false);
      ssSeekPlayback(clamp01((x-sk.railPad)/sk.railW));
    }
    else if(act==='play')ssPlayOrPause();
    else if(act==='prev'||act==='next')doCtrl(act);
  }
}
function ssMiniMove(x,y){
  var b=hit(HB_MINI,x,y),next=b?b.act:'';
  if(ssMiniPressed==='seek')next='seek';
  else if(!b&&ssMiniTextBox&&inRect(x,y,ssMiniTextBox))next='title';
  if(next==='seek'){
    var sk=ssMiniSeekGeometry(true);
    ssMiniProbe=clamp01((x-sk.railPad)/sk.railW);
  }else ssMiniProbe=-1;
  if(ssMiniHover===next){if(next==='seek')ssRepaintMiniSeek();return;}
  var prev=ssMiniHover;
  ssMiniHover=next;
  if(/^(seek|volume|title)$/.test(prev)||/^(seek|volume|title)$/.test(next))ssRepaintMiniSeek();
  HB_MINI.forEach(function(box){
    if(box.act!=='seek'&&(box.act===prev||box.act===next))window.RepaintRect(box.x0,box.y0,box.x1-box.x0,box.y1-box.y0,false);
  });
}
