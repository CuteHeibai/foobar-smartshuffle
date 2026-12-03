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
  var key=[title,artist,x,y,w,h].join('|');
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
    layer.gr.FillSolidRect(x,y,w,2*h,COL.base);
    line(title,titleW,FONT.npTitle,COL.text,y);
    line(artist,artistW,FONT.npArtist,COL.textSecondary||COL.text2,y+h);
  }finally{layer.finish();}
}
function ssDrawMiniPlayer(gr){
  var s=Math.min(UISCALE,W/260,H/72);
  var pad=Math.round(8*s),controls=Math.min(H*.42,Math.round(38*s));
  var body=H-controls-5*s,size=Math.max(1,Math.min(Math.round(60*s),body-pad)),x=pad+size+pad;
  var resume=ssResumeTrack(),cover=ssFooterCoverHandle(resume),length=NP?fb.PlaybackLength:resume&&resume.duration;
  var time=NP?fb.PlaybackTime:resume&&resume.seconds,hasTrack=!!(NP||resume&&resume.id);
  HB_MINI=[];HB_CTRL=[];HB_TOP_ACTIONS=[];
  gr.FillSolidRect(0,0,W,H,COL.base);
  var cy=Math.round((body-size)/2);
  if(cover)drawCover(gr,pad,cy,size,ssRad('sm',s),cover,'np');
  else ssDrawIdleRecord(gr,pad,cy,size);
  var lineH=Math.min(Math.round(22*s),Math.floor(body/2));
  ssMiniText(gr,NP?npTitleStr:resume?resume.title:'尚未播放',NP?npArtistStr:resume?resume.artist:'',
    x,Math.round((body-2*lineH)/2),W-x-pad,lineH,s);
  var favored=ssCurrentFavorite(NP,ssCurrentTrackId(NP));
  var actions=['prev','play','next','favorite','pin','restore'];
  var icons=['prev',NP&&!fb.IsPaused?'pause':'play','next',favored?'heartFilled':'heart',null,'expand'];
  var labels=['上一首','播放 / 暂停','下一首','收藏',ssState.mini_player.always_on_top?'取消置顶':'置顶','还原窗口'];
  var width=(W-2*pad)/actions.length;
  for(var i=0;i<actions.length;i++){
    var left=Math.round(pad+i*width),right=Math.round(pad+(i+1)*width),act=actions[i];
    var b={x0:left,x1:right,y0:body,y1:body+controls,act:act,label:labels[i]};
    HB_MINI.push(b);
    var active=act==='pin'&&ssState.mini_player.always_on_top||act==='favorite'&&favored;
    if(ssMiniHover===act)ssFillContinuousRect(gr,left,body,right-left,controls,ssRad('sm',s),ssRad('sm',s),COL.rowHover);
    var color=i<4&&!hasTrack?(COL.onDisabled||COL.text3):active?(COL.accentText||COL.green):COL.text;
    if(act==='pin'){
      var cx=(left+right)/2,mid=body+controls/2;
      gr.FillPolygon(color,0,[cx-4*s,mid-7*s,cx+4*s,mid-7*s,cx+3*s,mid-s,
        cx+6*s,mid+2*s,cx-6*s,mid+2*s,cx-3*s,mid-s]);
      gr.DrawLine(cx,mid+2*s,cx,mid+8*s,1.5*s,color);
    }else drawIcon(gr,icons[i],color,left,body,right-left,controls,Math.round(18*s));
    if(ssKeyboardFocus==='mini:'+act)ssPaintFocusBox(gr,b);
  }
  var rail=Math.max(2,Math.round(3*s));
  gr.FillSolidRect(0,H-rail,W,rail,COL.seekbg);
  if(length>0){
    gr.FillSolidRect(0,H-rail,W*clamp01((time||0)/length),rail,COL.green);
    HB_MINI.push({x0:0,x1:W,y0:body+controls,y1:H,act:'seek',label:'播放进度'});
  }
}
function ssMiniAction(act,x){
  if(act==='restore')ssSend('mini_player',{enabled:false});
  else if(act==='pin')ssSend('mini_player',{enabled:true,always_on_top:!ssState.mini_player.always_on_top});
  else if(act==='favorite')ssToggleCurrentFavorite();
  else if(ssCurrentTrackId()){
    if(act==='seek'&&isFinite(x))ssSeekPlayback(clamp01(x/W));
    else if(act==='play')ssPlayOrPause();
    else if(act==='prev'||act==='next')doCtrl(act);
  }
}
function ssMiniMove(x,y){
  var b=hit(HB_MINI,x,y),next=b?b.act:'';
  if(ssMiniHover===next)return;
  HB_MINI.forEach(function(box){
    if(box.act===ssMiniHover||box.act===next)window.RepaintRect(box.x0,box.y0,box.x1-box.x0,box.y1-box.y0,false);
  });
  ssMiniHover=next;
}
