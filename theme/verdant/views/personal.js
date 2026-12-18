/* verdant/views/personal.js -- Apple Music-style History, Favorites, and Listen Later views
   Part of Verdant, an Apple Music-style theme for foobar2000. Loaded by main.js;
   every module shares one global scope, so load order is set there. */
function ssPersonalDate(value){
  var n=Number(value);if(!isFinite(n)||n<=0)return '时间未知';var d=new Date(n<100000000000?n*1000:n);
  function pad(v){return v<10?'0'+v:String(v);}return d.getFullYear()+'-'+pad(d.getMonth()+1)+'-'+pad(d.getDate())+' '+pad(d.getHours())+':'+pad(d.getMinutes());
}
function ssPersonalOutcome(item,wide){
  var labels={playing:'正在播放',completed:'已播完',skipped:'已跳过',switched:'未播完切走',replayed:'重新播放',failed:'播放失败',stopped:'已停止',interrupted:'播放中断'};
  return (labels[item.outcome]||'未知状态')+(wide?' · '+(item.qualified?'有效收听':'未达有效收听'):'')+' · 已听 '+fmtTime(Math.max(0,Number(item.listened)||0));
}
function ssDrawPersonalHeart(gr,x,y,size,active,hovered){
  var rSm=typeof ssRad==='function'?ssRad('sm'):4;
  if(hovered)ssFillContinuousRect(gr,x,y,size,size,rSm,rSm,COL.rowHover);
  drawIcon(gr,active?'heartFilled':'heart',active?COL.green:hovered?COL.text:COL.text2,x,y,size,size,size*.65);
}
function ssDrawPersonalRowActions(gr){
  if(!ssPersonalEnabled()){
    for(var i=0;i<HB_TR.length;i++)delete HB_TR[i].favoriteAction;
    HB_PERSONAL_ACTIONS=HB_PERSONAL_ACTIONS.filter(function(action){return action.settings&&ssIsPersonal(view);});
    return;
  }
  var ids=[],prefetch=ssPersonalPrefetchRows(HB_TR);
  for(var i=0;i<HB_TR.length;i++){
    var row=HB_TR[i],index=ssPersonalPrefetchIndex(row),cachedID=prefetch&&index>=prefetch.start&&index<prefetch.end?prefetch.byIndex[index-prefetch.start]:'';
    delete row.favoriteAction;
    var id=row.track_id||cachedID||ssPersonalRowID(row);if(!id)continue;ids.push(id);
    if(row.favoriteX===undefined)continue;
    var size=28*ssDensity,y=(row.rowY===undefined?row.y0:row.rowY)+((row.actionH||row.rowH||row.y1-row.y0)-size)/2;
    if(y<row.y0||y+size>row.y1)continue;
    var action={x0:row.favoriteX,y0:y,x1:row.favoriteX+size,y1:y+size,kind:'favorites',track_id:id,active:ssPersonalFlag(id).favorite};
    if(action.active||!row.playOnHover||row.playVisible)ssDrawPersonalHeart(gr,row.favoriteX,y,size,action.active);
    row.favoriteAction=action;HB_PERSONAL_ACTIONS.push(action);
  }
  ssPersonalVisible(ids,prefetch?prefetch.ids:[]);
}
function drawPersonal(gr,r){
  HB_TR=[];
  var s=ssDensity,isDark=typeof SS_APPEARANCE!=='undefined'&&SS_APPEARANCE==='dark';
  var rSm=typeof ssRad==='function'?ssRad('sm',s):Math.round(4*s),rMd=typeof ssRad==='function'?ssRad('md',s):Math.round(8*s);
  var lx=r.x+M.cpad,rx=r.x+r.w-M.cpad,w=rx-lx,p=ssPersonal;
  var enabled=ssPersonalEnabled(),history=view==='history',later=view==='later';
  var titleY=r.y+Math.round(16*s),titleH=Math.round(40*s),bottom=r.y+r.h;
  gr.FillSolidRect(r.x,r.y,r.w,Math.min(r.h,Math.round(112*s)),COL.base);
  tL(gr,ssPersonalTitle(view),FONT.title,COL.text,lx,titleY,w,titleH);
  if(!enabled||!p.loading&&!p.error&&!p.items.length&&!p.total){
    SS_PERSONAL_MAX=ssPersonalScroll=ssPersonalScrollT=0;
    var status=history?'播放历史已关闭':later?'稍后听已关闭':'收藏已关闭',detail=history?'查找最近播放过的歌曲。':later?'把想听的歌曲留到以后播放。':'保存喜欢的歌曲，随时再听。';
    var paused=enabled&&history&&ssState.personal.history_enabled===false;
    if(enabled){
      status=history?'还没有播放记录':later?'暂时没有稍后听的歌曲':'还没有收藏的歌曲';
      detail=history?(paused?'在插件设置中开启「记录听歌统计」。':'播放歌曲后，记录会显示在这里。'):
        later?'右键点击歌曲并选择「添加到稍后听」。':'点击歌曲旁的爱心即可收藏。';
    }
    var pad=Math.round(22*s),boxY=titleY+titleH+Math.round(18*s),boxW=Math.min(w,Math.round(468*s)),showSettings=!enabled||paused;
    var px=lx+pad,pw=boxW-2*pad,y=boxY+pad,iconBox=Math.round(32*s),offset=iconBox+Math.round(12*s);
    var by=y+Math.round((enabled?70:94)*s),bh=Math.round(38*s),end=showSettings?by+bh:y+Math.round(64*s);
    var boxH=Math.min(bottom-boxY,end+pad-boxY);
    if(boxH<=0)return;
    ssFillContinuousRect(gr,lx,boxY,boxW,boxH,rMd,rMd,COL.elev);
    if(typeof strokeRound==='function')strokeRound(gr,lx,boxY,boxW,boxH,rMd,1,COL.line);
    gr.FillEllipse(px,y,iconBox,iconBox,typeof ssAccent==='function'?ssAccent(isDark?28:16):COL.rowActive);
    drawIcon(gr,history?'order':later?'bookmark':'heart',COL.green,px,y,iconBox,iconBox,Math.round(18*s));
    tL(gr,status,FONT.sect2,COL.text,px+offset,y,pw-offset,iconBox);
    tL(gr,detail,FONT.meta,COL.text2,px,y+Math.round(38*s),pw,Math.round(24*s));
    if(!enabled)tL(gr,'勾选「启用播放历史、收藏和稍后听」。',FONT.meta,COL.text2,px,y+Math.round(62*s),pw,Math.round(24*s));
    if(showSettings&&by+bh<=bottom)HB_PERSONAL_ACTIONS.push(ssDrawSettingsButton(gr,px,by,pw,bh));
    return;
  }
  var subY=titleY+titleH+Math.round(4*s),headY=subY+Math.round(38*s),rowsTop=Math.round(headY+28*s);
  var footerH=Math.round(46*s),cropY=Math.max(rowsTop,Math.floor(bottom-footerH)),viewH=cropY-rowsTop;
  var countStr=String(p.total)+(history?' 次播放':' 首歌曲');
  var countW=Math.min(Math.round(112*s),Math.max(Math.round(74*s),Math.round(countStr.length*8.5*s)+Math.round(22*s))),countH=Math.round(24*s);
  if(w>=Math.round(300*s)){
    var cx=rx-countW,cy=titleY+Math.round((titleH-countH)/2);
    if(typeof ssFillCapsule==='function'){
      ssFillCapsule(gr,cx,cy,countW,countH,COL.elev);
      if(typeof ssStrokeCapsule==='function')ssStrokeCapsule(gr,cx,cy,countW,countH,1,COL.line);
    }else ssFillContinuousRect(gr,cx,cy,countW,countH,countH/2,countH/2,COL.elev);
    tC(gr,countStr,FONT.plSub,COL.text2,cx+4,cy,Math.max(1,countW-8),countH);
  }
  tL(gr,history?'由听歌统计设置记录 · 最近 90 天，最多 10000 次播放':later?'手动管理，播放后仍会保留':'收藏按歌曲去重，不改写音乐文件',FONT.plSub,COL.text2,lx,subY,w,Math.round(22*s));
  if(w<Math.round(300*s))tL(gr,countStr,FONT.plSub,COL.text2,lx,subY+Math.round(20*s),w,Math.round(18*s));

  var bw=Math.min(Math.round(82*s),Math.max(Math.round(52*s),Math.floor(w*.23))),midW=Math.min(Math.round(76*s),Math.max(Math.round(44*s),w-bw*2-Math.round(16*s)));
  var pGap=Math.round(8*s),totalPW=bw*2+midW+pGap*2,px0=lx+Math.max(0,Math.floor((w-totalPW)/2));
  var pbH=Math.round(28*s),fy=cropY+Math.round((footerH-pbH)/2);
  gr.FillSolidRect(lx,cropY,w,1,COL.line);
  function pageButton(label,x,delta,canGo){
    var pHot=canGo&&hv(x,fy,x+bw,fy+pbH);
    ssFillContinuousRect(gr,x,fy,bw,pbH,rMd,rMd,canGo?(pHot?COL.rowHover:COL.elev):COL.base);
    if(typeof strokeRound==='function')strokeRound(gr,x,fy,bw,pbH,rMd,1,canGo?(pHot?COL.text3:COL.line):COL.line);
    tC(gr,label,FONT.plSub,canGo?COL.text:COL.text3,x,fy,bw,pbH);
    if(canGo)HB_PERSONAL_ACTIONS.push({x0:x,y0:fy,x1:x+bw,y1:fy+pbH,page:delta});
  }
  pageButton('上一页',px0,-1,!p.loading&&p.offset>0);
  tC(gr,(Math.floor(p.offset/p.limit)+1)+' / '+Math.max(1,Math.ceil(p.total/p.limit)),FONT.plSub,COL.text2,px0+bw+pGap,fy,midW,pbH);
  pageButton('下一页',px0+bw+pGap+midW+pGap,1,!p.loading&&p.offset+p.limit<p.total);

  if(viewH<=0)return;
  if((p.loading&&!p.items.length)||p.error||(!p.loading&&!p.items.length)){
    tC(gr,p.loading?'正在加载…':p.error||(history?'还没有播放记录':view==='favorites'?'还没有收藏的歌曲':'暂时没有稍后听的歌曲'),FONT.pl,COL.text2,lx,rowsTop+Math.round(20*s),w,Math.round(28*s));
    if(p.error)HB_PERSONAL_ACTIONS.push({x0:lx,y0:rowsTop,x1:rx,y1:cropY,retry:true});return;
  }
  var wide=w>580*s,rh=!history&&typeof ssListRowHeight==='function'?ssListRowHeight(s):Math.max(M.rowH,Math.round((history?(wide?78:100):66)*s)),contentH=p.items.length*rh,maxPx=Math.max(0,contentH-viewH);
  SS_PERSONAL_MAX=maxPx;ssPersonalScroll=clampPx(ssPersonalScroll,maxPx);ssPersonalScrollT=clampPx(ssPersonalScrollT,maxPx);
  var heartX=rx-Math.round(28*s),laterX=heartX-Math.round(32*s),durationX=laterX-Math.round(54*s);
  var timeW=wide?Math.round(148*s):0,timeX=durationX-timeW-Math.round(10*s),titleX=lx+Math.round(38*s),titleW=Math.max(20,(wide?timeX:durationX)-titleX-Math.round(12*s));
  tR(gr,'#',FONT.head,COL.text2,lx,headY,Math.round(28*s),Math.round(22*s));
  tL(gr,'歌曲',FONT.head,COL.text2,titleX,headY,titleW,Math.round(22*s));
  if(wide)tL(gr,history?'播放时间':'添加时间',FONT.head,COL.text2,timeX,headY,timeW,Math.round(22*s));
  drawIcon(gr,'clock',COL.text2,durationX+Math.round(32*s),headY,Math.round(16*s),Math.round(22*s),Math.round(14*s));
  gr.DrawLine(lx,headY+Math.round(25*s),rx,headY+Math.round(25*s),1,COL.line);

  var parent=gr,layer=ssBeginViewport('main-list',gr,r.x,rowsTop,r.w,viewH);gr=layer.gr;
  for(var i=Math.floor(ssPersonalScroll/rh);i<p.items.length;i++){
    var row=p.items[i],y=rowsTop+i*rh-Math.round(ssPersonalScroll);if(y>=cropY)break;
    var y0=Math.max(y,rowsTop),y1=Math.min(y+rh,cropY),handle=ssPersonalHandle(row.id),flag=ssPersonalFlag(row.id);
    ssDrawCachedRow(gr,'personal:'+view+':'+p.revision+':'+(row.event_id||row.id)+':'+i,r.x,y,r.w,rh,function(gr){
      var hov=ssRowHover(lx,y0,rx,y1);
      if(hov||(wide&&i%2===1))ssFillContinuousRect(gr,lx-Math.round(6*s),y+1,w+Math.round(12*s),rh-2,rMd,rMd,hov?COL.rowHover:(typeof ssInk==='function'?ssInk(isDark?6:4):COL.elev));
      if(hov)drawIcon(gr,'play',COL.green,lx,y,Math.round(28*s),rh,Math.round(14*s));
      else tR(gr,String(p.offset+i+1),FONT.rowNum,COL.text2,lx,y,Math.round(28*s),rh);
      // SDK handles are optional and never synthesized from JSON metadata.
      var cover=handle&&titleW>180*s?Math.min(rh-6,Math.round(38*s)):0,tx=titleX+(cover?cover+Math.round(10*s):0),tw=titleW-(cover?cover+Math.round(10*s):0);
      if(cover){
        drawCover(gr,titleX,y+(history?Math.round(9*s):Math.round((rh-cover)/2)),cover,rSm,handle,row.album||row.title);
        if(typeof strokeRound==='function')strokeRound(gr,titleX,y+(history?Math.round(9*s):Math.round((rh-cover)/2)),cover,cover,rSm,1,typeof ssInk==='function'?ssInk(isDark?20:14):COL.line);
      }
      tL(gr,row.title||'未知歌曲',FONT.rowTitle,COL.text,tx,y+Math.round(8*s),tw,Math.round(22*s));
      tL(gr,(row.artist||'未知歌手')+(wide&&row.album?' · '+row.album:''),FONT.rowArtist,COL.text2,tx,y+Math.round(31*s),tw,Math.round(18*s));
      var date=ssPersonalDate(history?row.started_at:row.added_at);
      if(history){
        var good=row.outcome==='playing'||(row.outcome==='completed'&&row.qualified);
        var dotSz=Math.max(5,Math.round(6*s)),outY=y+Math.round(53*s),outH=Math.round(19*s);
        if(wide){
          gr.FillEllipse(titleX,outY+Math.round((outH-dotSz)/2),dotSz,dotSz,good?COL.green:COL.text3);
          tL(gr,ssPersonalOutcome(row,wide),FONT.plSub,good?COL.text2:COL.text3,titleX+dotSz+Math.round(6*s),outY,Math.max(20,durationX-titleX-dotSz-Math.round(10*s)),outH);
        }else{
          tL(gr,ssPersonalOutcome(row,wide),FONT.plSub,good?COL.text2:COL.text3,titleX,outY,Math.max(20,rx-titleX-Math.round(4*s)),outH);
          tL(gr,date,FONT.plSub,COL.text3,titleX,y+Math.round(75*s),Math.max(20,rx-titleX),Math.round(19*s));
        }
      }
      else if(!wide)tL(gr,date,FONT.plSub,COL.text3,titleX,y+Math.round(48*s),Math.max(20,durationX-titleX-Math.round(8*s)),Math.round(17*s));
      if(wide)tL(gr,date,FONT.rowCell,COL.text2,timeX,y,timeW,rh);
      var actionH=history&&!wide?Math.round(50*s):rh;
      tR(gr,fmtTime(Number(row.duration)||0),FONT.rowCell,COL.text2,durationX,y,Math.round(48*s),actionH);
      var lBy=y+Math.round((actionH-Math.round(28*s))/2),lHot=hv(laterX,lBy,laterX+Math.round(28*s),lBy+Math.round(28*s));
      if(lHot)ssFillContinuousRect(gr,laterX,lBy,Math.round(28*s),Math.round(28*s),rSm,rSm,COL.rowHover);
      drawIcon(gr,flag.later?'bookmarkFilled':'bookmark',flag.later?COL.green:(lHot?COL.text:COL.text2),laterX,lBy,Math.round(28*s),Math.round(28*s),Math.round(17*s));
    });
    var hb={x0:lx-Math.round(6*s),y0:y0,x1:rx+Math.round(6*s),y1:y1,rowY:y,rowH:rh,actionH:history&&!wide?Math.round(50*s):rh,personal:true,idx:i,track_id:row.id,pgx0:lx,pgx1:lx+Math.round(28*s),favoriteX:heartX};HB_TR.push(hb);
    var by=y+Math.round((hb.actionH-Math.round(28*s))/2);if(by>=y0&&by+Math.round(28*s)<=y1)HB_PERSONAL_ACTIONS.push({x0:laterX,y0:by,x1:laterX+Math.round(28*s),y1:by+Math.round(28*s),kind:'later',track_id:row.id});
  }
  layer.finish();gr=parent;
  drawScrollbar(gr,rx+Math.round(8*s),rowsTop,viewH,ssPersonalScroll,maxPx,viewH,contentH,[r.x,rowsTop,r.x+r.w,cropY]);
}

function ssSmartTint(hex,alpha){
  if(typeof RGBA==='function')return RGBA((hex>>16)&255,(hex>>8)&255,hex&255,alpha);
  return COL.rowActive;
}
var ssSmartMoodAnim={mood:'',from:0,to:0,t0:0,timer:0};
function ssSmartMoodPos(mood){
  var target=mood==='chill'?1:0,reduced=typeof ssReducedMotion!=='undefined'&&ssReducedMotion;
  if(reduced){ssSmartMoodAnim.mood=mood;ssSmartMoodAnim.to=target;ssSmartMoodAnim.t0=0;return target;}
  var now=Date.now(),dur=105;
  if(ssSmartMoodAnim.mood&&ssSmartMoodAnim.mood!==mood){
    var p0=ssSmartMoodAnim.t0?Math.min(1,(now-ssSmartMoodAnim.t0)/dur):1;
    ssSmartMoodAnim.from=ssSmartMoodAnim.t0?(ssSmartMoodAnim.from+(ssSmartMoodAnim.to-ssSmartMoodAnim.from)*(1-Math.pow(1-p0,4))):ssSmartMoodAnim.to;
    ssSmartMoodAnim.to=target;ssSmartMoodAnim.mood=mood;ssSmartMoodAnim.t0=now;
  }else if(!ssSmartMoodAnim.mood){
    ssSmartMoodAnim.mood=mood;ssSmartMoodAnim.from=ssSmartMoodAnim.to=target;ssSmartMoodAnim.t0=0;
  }
  if(!ssSmartMoodAnim.t0)return target;
  var p=(now-ssSmartMoodAnim.t0)/dur;
  if(p>=1){ssSmartMoodAnim.t0=0;return target;}
  if(!ssSmartMoodAnim.timer&&typeof window!=='undefined'&&typeof window.SetTimeout==='function'){
    ssSmartMoodAnim.timer=window.SetTimeout(function(){ssSmartMoodAnim.timer=0;if(view==='smart_collections'&&typeof repaintMain==='function')repaintMain(true);},8);
  }
  return ssSmartMoodAnim.from+(ssSmartMoodAnim.to-ssSmartMoodAnim.from)*(1-Math.pow(1-p,4));
}
function ssSmartMeasure(gr,text,font){
  if(!text)return 0;
  if(typeof ssMeasureText==='function')return Math.ceil(ssMeasureText(gr,text,font));
  if(gr&&typeof gr.CalcTextWidth==='function')return Math.ceil(gr.CalcTextWidth(text,font));
  return Math.ceil(String(text).length*10);
}
function drawSmartCollections(gr,r){
  HB_TR=[];HB_SMART_ACTIONS=[];
  var s=ssDensity,isDark=typeof SS_APPEARANCE!=='undefined'&&SS_APPEARANCE==='dark';
  var rSm=typeof ssRad==='function'?ssRad('sm',s):Math.round(4*s);
  var rMd=typeof ssRad==='function'?ssRad('md',s):Math.round(8*s);
  var rLg=typeof ssRad==='function'?ssRad('lg',s):Math.round(12*s);
  var lx=r.x+M.cpad,rx=r.x+r.w-M.cpad,w=Math.max(120,rx-lx),bottom=r.y+r.h;
  var sc=ssSmartCollections;
  gr.FillSolidRect(r.x,r.y,r.w,r.h,COL.base);

  var titleY=r.y+Math.round(16*s),titleH=Math.round(40*s);
  var refLabel=sc.loading?'计算中…':'刷新';
  var refIco=Math.round(14*s);
  var refW=Math.max(Math.round(74*s),refIco+Math.round(6*s)+ssSmartMeasure(gr,refLabel,FONT.plSub)+Math.round(24*s)),refH=Math.round(30*s);
  var refX=rx-refW,refY=titleY+Math.round((titleH-refH)/2);
  tL(gr,'智能合集',FONT.title,COL.text,lx,titleY,Math.max(60,refX-lx-Math.round(12*s)),titleH);
  var refHot=!sc.loading&&hv(refX,refY,refX+refW,refY+refH);
  ssFillContinuousRect(gr,refX,refY,refW,refH,rMd,rMd,refHot?COL.buttonHover:COL.elev);
  if(typeof strokeRound==='function')strokeRound(gr,refX,refY,refW,refH,rMd,1,COL.line);
  drawIcon(gr,'refresh',sc.loading?COL.text3:(refHot?COL.text:COL.text2),refX+Math.round(10*s),refY,refIco,refH,refIco);
  tL(gr,refLabel,FONT.plSub,sc.loading?COL.text3:COL.text,refX+Math.round(10*s)+refIco+Math.round(6*s),refY,Math.max(20,refW-refIco-Math.round(22*s)),refH);
  if(!sc.loading)HB_SMART_ACTIONS.push({x0:refX,y0:refY,x1:refX+refW,y1:refY+refH,act:'refresh',label:'刷新智能合集'});

  var subY=titleY+titleH+Math.round(2*s);
  var hasFb=sc.feedback&&(Date.now()-sc.feedbackAt)<3500;
  var subText=hasFb?sc.feedback:('按本地聆听记录、收藏与音频特征实时生成 · 已分析 '+sc.analyzed_count+' / '+sc.catalog_count+' 首');
  tL(gr,subText,FONT.plSub,hasFb?COL.green:COL.text2,lx,subY,w,Math.round(20*s));

  // 4 Apple Music-style summary cards (4 columns on wide desktop, 2x2 on narrower layouts)
  var colTop=ssSmartCollectionById('top_recent'),colFav=ssSmartCollectionById('forgotten_favorites');
  var colGem=ssSmartCollectionById('hidden_gems'),colEn=ssSmartCollectionById('energetic'),colCh=ssSmartCollectionById('chill');
  var nTop=colTop&&colTop.tracks?colTop.tracks.length:0;
  var nFav=colFav&&colFav.tracks?colFav.tracks.length:0;
  var nGem=colGem&&colGem.tracks?colGem.tracks.length:0;
  var nEn=colEn&&colEn.tracks?colEn.tracks.length:0;
  var nCh=colCh&&colCh.tracks?colCh.tracks.length:0;
  var moodActiveCol=sc.mood==='chill'?colCh:colEn;
  var cards=[
    {id:'top_recent',playId:'top_recent',title:'最近高分常听',sub:'近 30 天高评分与高完播',icon:'stats',accent:0x0A6EF0,count:nTop,badge:nTop+' 首',shortBadge:nTop+' 首'},
    {id:'forgotten_favorites',playId:'forgotten_favorites',title:'收藏久未听',sub:'收藏夹近 30 天未播放',icon:'heart',accent:0xE13B5E,count:nFav,badge:nFav+' 首',shortBadge:nFav+' 首'},
    {id:'hidden_gems',playId:'hidden_gems',title:'曲库遗珠',sub:'未听过或极少播放曲目',icon:'songs',accent:0x1E9E63,count:nGem,badge:nGem+' 首',shortBadge:nGem+' 首'},
    {id:'mood',playId:sc.mood,title:'动感 / 舒缓',sub:'音频能量与节奏分区',icon:'equalizer',accent:sc.mood==='chill'?0x5856D6:0x0A84FF,
      count:(moodActiveCol&&moodActiveCol.tracks?moodActiveCol.tracks.length:0),badge:'动感 '+nEn+' · 舒缓 '+nCh,shortBadge:'动 '+nEn+' / 舒 '+nCh}
  ];
  var cols=w>=Math.round(800*s)?4:2,cGap=Math.round(12*s);
  var cardW=Math.floor((w-cGap*(cols-1))/cols),cardH=Math.round((cols===4?114:102)*s);
  var cardsY=subY+Math.round(28*s),cardRows=Math.ceil(cards.length/cols);
  for(var ci=0;ci<cards.length;ci++){
    var cd=cards[ci],col=ci%cols,rowIdx=Math.floor(ci/cols);
    var cx=lx+col*(cardW+cGap),cy=cardsY+rowIdx*(cardH+cGap);
    var active=sc.selected===cd.id,cHot=hv(cx,cy,cx+cardW,cy+cardH);
    var accentRgb=typeof RGB==='function'?RGB((cd.accent>>16)&255,(cd.accent>>8)&255,cd.accent&255):COL.green;
    var baseTint=typeof blend==='function'?blend(COL.elev,accentRgb,active?(isDark?0.18:0.11):(cHot?(isDark?0.10:0.06):(isDark?0.05:0.03))):COL.elev;
    if((active||cHot)&&typeof RGBA==='function')ssFillContinuousRect(gr,cx,cy+2,cardW,cardH,rLg,rLg,RGBA(0,0,0,isDark?38:16));
    ssFillContinuousRect(gr,cx,cy,cardW,cardH,rLg,rLg,baseTint);
    var rimCol=active?accentRgb:(typeof ssInk==='function'?ssInk(isDark?(cHot?32:18):(cHot?22:12)):COL.line);
    if(typeof strokeRound==='function')strokeRound(gr,cx,cy,cardW,cardH,rLg,active?1.5:1,rimCol);
    if(isDark&&typeof strokeRound==='function'&&typeof RGBA==='function')
      strokeRound(gr,cx+1,cy+1,cardW-2,cardH-2,Math.max(3,rLg-1),1,RGBA(255,255,255,active?18:10));
    var cPad=Math.round(13*s),icoSz=Math.round(28*s);
    gr.FillEllipse(cx+cPad,cy+cPad,icoSz,icoSz,ssSmartTint(cd.accent,isDark?54:28));
    drawIcon(gr,cd.icon,ssSmartTint(cd.accent,255),cx+cPad,cy+cPad,icoSz,icoSz,Math.round(15*s));
    var availBdg=Math.max(24,cardW-icoSz-cPad*2-Math.round(8*s));
    var fullBdgW=ssSmartMeasure(gr,cd.badge,FONT.plSub)+Math.round(6*s);
    var showBdg=fullBdgW<=availBdg?cd.badge:cd.shortBadge;
    var bdgW=Math.min(availBdg,ssSmartMeasure(gr,showBdg,FONT.plSub)+Math.round(6*s));
    tR(gr,showBdg,FONT.plSub,active?COL.text:COL.text2,cx+cardW-cPad-bdgW,cy+cPad,bdgW,icoSz);
    var titleFullW=Math.max(40,cardW-cPad*2);
    var cardTitleY=cy+cPad+icoSz+Math.round(8*s);
    var drawCardText=function(tg){
      tL(tg,cd.title,FONT.card,COL.text,cx+cPad,cardTitleY,titleFullW,Math.round(22*s));
      var playBtnSz=Math.round(26*s),playBtnX=cx+cardW-cPad-playBtnSz,playBtnY=cy+cardH-cPad-playBtnSz;
      var subRowW=Math.max(30,(cd.count>0?playBtnX-Math.round(8*s):cx+cardW-cPad)-(cx+cPad));
      tL(tg,cd.sub,FONT.plSub,COL.text2,cx+cPad,cardTitleY+Math.round(23*s),subRowW,Math.round(18*s));
    };
    if(typeof ssDrawPaneLabels==='function')ssDrawPaneLabels(gr,drawCardText,baseTint);
    else drawCardText(gr);
    HB_SMART_ACTIONS.push({x0:cx,y0:cy,x1:cx+cardW,y1:cy+cardH,act:'card',id:cd.id,label:cd.title+'（'+showBdg+'）'});
    if(cd.count>0){
      var playBtnSz=Math.round(26*s),playBtnX=cx+cardW-cPad-playBtnSz,playBtnY=cy+cardH-cPad-playBtnSz;
      var pHot=hv(playBtnX,playBtnY,playBtnX+playBtnSz,playBtnY+playBtnSz);
      if(typeof RGBA==='function')gr.FillEllipse(playBtnX,playBtnY+1,playBtnSz,playBtnSz,RGBA(0,0,0,28));
      gr.FillEllipse(playBtnX,playBtnY,playBtnSz,playBtnSz,pHot?(COL.accentFillHover||COL.greenHover):(active?accentRgb:(COL.accentFill||COL.green)));
      drawIcon(gr,'play',COL.onAccentFill||COL.onAccent,playBtnX+1,playBtnY,playBtnSz,playBtnSz,Math.round(playBtnSz*.46));
      HB_SMART_ACTIONS.push({x0:playBtnX,y0:playBtnY,x1:playBtnX+playBtnSz,y1:playBtnY+playBtnSz,act:'card-play',id:cd.playId,label:'播放 '+cd.title});
    }
  }

  // Active collection action bar: split title/count hierarchy + responsive 2-row wrap on narrow widths
  var barY=cardsY+cardRows*cardH+(cardRows-1)*cGap+Math.round(16*s),barH=Math.round(32*s);
  var activeId=ssSmartActiveId(),activeCol=ssSmartCollectionById(activeId);
  var tracks=activeCol&&activeCol.tracks||[],hasTracks=tracks.length>0;
  var heading=activeCol?activeCol.title:(activeId==='top_recent'?'最近高分常听':activeId==='forgotten_favorites'?'收藏久未听':activeId==='hidden_gems'?'曲库遗珠':activeId==='chill'?'舒缓轻听':'动感节奏');
  var countLabel=tracks.length+' 首';
  var headingW=ssSmartMeasure(gr,heading,FONT.sect2)+Math.round(4*s);
  var countPillW=ssSmartMeasure(gr,countLabel,FONT.plSub)+Math.round(18*s),countPillH=Math.round(22*s);
  var pBtnW=Math.max(Math.round(96*s),ssSmartMeasure(gr,'一键播放',FONT.action||FONT.plSub)+Math.round(42*s));
  var qBtnW=Math.max(Math.round(112*s),ssSmartMeasure(gr,'全部加入队列',FONT.plSub)+Math.round(42*s));
  var actGap=Math.round(8*s),btnH=Math.round(30*s);
  var isMood=sc.selected==='mood';
  var segW=isMood?Math.max(Math.round(104*s),ssSmartMeasure(gr,'动感',FONT.plSub)+ssSmartMeasure(gr,'舒缓',FONT.plSub)+Math.round(44*s)):0;
  var leftNeed=headingW+Math.round(8*s)+countPillW+(isMood?Math.round(10*s)+segW:0);
  var rightNeed=pBtnW+actGap+qBtnW;
  var stackedBar=(leftNeed+Math.round(16*s)+rightNeed)>w;

  // Row 1: bold main heading + muted smaller count capsule + optional mood segmented control
  var row1Limit=stackedBar?w:(w-rightNeed-Math.round(12*s));
  var headDrawW=Math.min(headingW,Math.max(Math.round(64*s),row1Limit-countPillW-(isMood?segW+Math.round(18*s):Math.round(8*s))));
  tL(gr,heading,FONT.sect2,COL.text,lx,barY,headDrawW,barH);
  var pillX=lx+headDrawW+Math.round(8*s),pillY=barY+Math.round((barH-countPillH)/2);
  if(pillX+countPillW<=lx+row1Limit+2){
    if(typeof ssFillCapsule==='function'){
      ssFillCapsule(gr,pillX,pillY,countPillW,countPillH,COL.elev);
      if(typeof ssStrokeCapsule==='function')ssStrokeCapsule(gr,pillX,pillY,countPillW,countPillH,1,COL.line);
    }else ssFillContinuousRect(gr,pillX,pillY,countPillW,countPillH,countPillH/2,countPillH/2,COL.elev);
    tC(gr,countLabel,FONT.plSub,COL.text2,pillX,pillY,countPillW,countPillH);
  }
  if(isMood){
    var segH=Math.round(28*s),segY=barY+Math.round((barH-segH)/2);
    var segX=Math.min(lx+row1Limit-segW,pillX+countPillW+Math.round(10*s));
    segX=Math.max(lx+headDrawW+Math.round(6*s),segX);
    var wellBg=typeof ssInk==='function'?ssInk(isDark?20:11):COL.elev,sPad=3,rIn=Math.max(3,rMd-sPad),halfW=Math.floor((segW-sPad*2)/2);
    ssFillContinuousRect(gr,segX,segY,segW,segH,rMd,rMd,wellBg);
    var moodPos=ssSmartMoodPos(sc.mood),thumbX=Math.round(segX+sPad+halfW*moodPos),thumbY=segY+sPad,thumbH=segH-sPad*2;
    if(!isDark&&typeof RGBA==='function')ssFillContinuousRect(gr,thumbX,thumbY+1,halfW,thumbH,rIn,rIn,RGBA(0,0,0,18));
    ssFillContinuousRect(gr,thumbX,thumbY,halfW,thumbH,rIn,rIn,isDark?COL.hover:COL.base);
    if(typeof strokeRound==='function')strokeRound(gr,thumbX,thumbY,halfW,thumbH,rIn,1,isDark?COL.submenuLine:(typeof RGBA==='function'?RGBA(0,0,0,14):COL.line));
    var moods=[{val:'energetic',label:'动感'},{val:'chill',label:'舒缓'}];
    for(var mi=0;mi<2;mi++){
      var mx0=segX+sPad+mi*halfW,mw0=mi===1?(segX+segW-sPad-mx0):halfW,my0=segY+sPad,mh0=segH-sPad*2;
      var mOn=sc.mood===moods[mi].val,mHot=hv(mx0,my0,mx0+mw0,my0+mh0);
      if(!mOn&&mHot)ssFillContinuousRect(gr,mx0,my0,mw0,mh0,rIn,rIn,COL.rowHover);
      var mProx=Math.max(0,1-Math.abs(moodPos-mi));
      var mCol=typeof blend==='function'?blend(COL.text2,COL.text,mProx):(mOn?COL.text:COL.text2);
      tC(gr,moods[mi].label,FONT.plSub,mCol,mx0,my0,mw0,mh0);
      HB_SMART_ACTIONS.push({x0:mx0,y0:my0,x1:mx0+mw0,y1:my0+mh0,act:'mood',val:moods[mi].val,label:'切换为'+moods[mi].label});
    }
  }

  // Row 1 (wide) or Row 2 (narrow): Primary Play All & Secondary Queue All buttons
  var btnY=stackedBar?(barY+barH+Math.round(8*s)):(barY+Math.round((barH-btnH)/2));
  var pBtnX=stackedBar?lx:(rx-qBtnW-actGap-pBtnW);
  var qBtnX=stackedBar?(lx+pBtnW+actGap):(rx-qBtnW);
  var pAllHot=hasTracks&&hv(pBtnX,btnY,pBtnX+pBtnW,btnY+btnH),btnIco=Math.round(14*s);
  ssFillContinuousRect(gr,pBtnX,btnY,pBtnW,btnH,rMd,rMd,hasTracks?(pAllHot?(COL.accentFillHover||COL.greenHover):(COL.accentFill||COL.green)):COL.seekbg);
  var pFg=hasTracks?(COL.onAccentFill||COL.onAccent):(COL.onDisabled||COL.text3);
  drawIcon(gr,'play',pFg,pBtnX+Math.round(10*s),btnY,btnIco,btnH,btnIco);
  tL(gr,'一键播放',FONT.action||FONT.plSub,pFg,pBtnX+Math.round(10*s)+btnIco+Math.round(5*s),btnY,Math.max(20,pBtnW-btnIco-Math.round(20*s)),btnH);
  if(hasTracks)HB_SMART_ACTIONS.push({x0:pBtnX,y0:btnY,x1:pBtnX+pBtnW,y1:btnY+btnH,act:'play-all',id:activeId,label:'一键播放 '+heading});

  var qAllHot=hasTracks&&hv(qBtnX,btnY,qBtnX+qBtnW,btnY+btnH);
  ssFillContinuousRect(gr,qBtnX,btnY,qBtnW,btnH,rMd,rMd,hasTracks?(qAllHot?COL.buttonHover:COL.elev):COL.base);
  if(typeof strokeRound==='function')strokeRound(gr,qBtnX,btnY,qBtnW,btnH,rMd,1,COL.line);
  var qFg=hasTracks?COL.text:(COL.onDisabled||COL.text3);
  drawIcon(gr,'queue',hasTracks?(qAllHot?COL.text:COL.text2):qFg,qBtnX+Math.round(10*s),btnY,btnIco,btnH,btnIco);
  tL(gr,'全部加入队列',FONT.plSub,qFg,qBtnX+Math.round(10*s)+btnIco+Math.round(5*s),btnY,Math.max(20,qBtnW-btnIco-Math.round(20*s)),btnH);
  if(hasTracks)HB_SMART_ACTIONS.push({x0:qBtnX,y0:btnY,x1:qBtnX+qBtnW,y1:btnY+btnH,act:'queue-all',id:activeId,label:'全部加入待播队列'});

  var barBottom=stackedBar?(btnY+btnH):(barY+barH);
  var headY=barBottom+Math.round(8*s),rowsTop=headY+Math.round(28*s),viewH=Math.max(0,bottom-rowsTop-Math.round(8*s));
  if(viewH<=0)return;
  if(sc.loading&&!sc.collections.length){
    SS_SMART_MAX=ssSmartScroll=ssSmartScrollT=0;
    tC(gr,'正在计算智能合集…',FONT.pl,COL.text2,lx,rowsTop+Math.round(24*s),w,Math.round(28*s));
    return;
  }
  if(sc.error&&!sc.collections.length){
    SS_SMART_MAX=ssSmartScroll=ssSmartScrollT=0;
    tC(gr,sc.error,FONT.pl,COL.text2,lx,rowsTop+Math.round(24*s),w,Math.round(28*s));
    return;
  }
  if(!hasTracks){
    SS_SMART_MAX=ssSmartScroll=ssSmartScrollT=0;
    var emptyMsg=activeId==='top_recent'?'近 30 天还没有足够的高分完播记录，多听几首即可生成':
      activeId==='forgotten_favorites'?'收藏夹中的歌曲近期都听过了，或尚未收藏歌曲':
      activeId==='hidden_gems'?'曲库中的歌曲你几乎都听过了':
      '需要至少 2 首已完成音频特征分析的曲目才能分区（未分析曲目自动跳过）';
    tC(gr,emptyMsg,FONT.pl,COL.text2,lx,rowsTop+Math.round(24*s),w,Math.round(28*s));
    return;
  }

  var wide=w>560*s,rh=typeof ssListRowHeight==='function'?ssListRowHeight(s):Math.max(M.rowH,Math.round(58*s)),contentH=tracks.length*rh,maxPx=Math.max(0,contentH-viewH);
  SS_SMART_MAX=maxPx;ssSmartScroll=clampPx(ssSmartScroll,maxPx);ssSmartScrollT=clampPx(ssSmartScrollT,maxPx);
  var heartX=rx-Math.round(28*s),durationX=heartX-Math.round(54*s);
  var reasonW=wide?Math.round(160*s):0,reasonX=durationX-reasonW-Math.round(10*s);
  var titleX=lx+Math.round(38*s),titleW=Math.max(20,(wide?reasonX:durationX)-titleX-Math.round(12*s));

  tR(gr,'#',FONT.head,COL.text2,lx,headY,Math.round(28*s),Math.round(22*s));
  tL(gr,'歌曲',FONT.head,COL.text2,titleX,headY,titleW,Math.round(22*s));
  if(wide)tL(gr,'入选依据',FONT.head,COL.text2,reasonX,headY,reasonW,Math.round(22*s));
  drawIcon(gr,'clock',COL.text2,durationX+Math.round(32*s),headY,Math.round(16*s),Math.round(22*s),Math.round(14*s));
  gr.DrawLine(lx,headY+Math.round(25*s),rx,headY+Math.round(25*s),1,COL.line);

  var parent=gr,layer=ssBeginViewport('main-list',gr,r.x,rowsTop,r.w,viewH);gr=layer.gr;
  var cropY=rowsTop+viewH;
  for(var i=Math.floor(ssSmartScroll/rh);i<tracks.length;i++){
    var row=tracks[i],y=rowsTop+i*rh-Math.round(ssSmartScroll);if(y>=cropY)break;
    var y0=Math.max(y,rowsTop),y1=Math.min(y+rh,cropY),handle=ssPersonalHandle(row.id);
    ssDrawCachedRow(gr,'smart:'+activeId+':'+sc.generated_at+':'+row.id+':'+i,r.x,y,r.w,rh,function(gr){
      var hov=ssRowHover(lx,y0,rx,y1);
      if(hov||(wide&&i%2===1))ssFillContinuousRect(gr,lx-Math.round(6*s),y+1,w+Math.round(12*s),rh-2,rMd,rMd,hov?COL.rowHover:(typeof ssInk==='function'?ssInk(isDark?6:4):COL.elev));
      if(hov)drawIcon(gr,'play',COL.green,lx,y,Math.round(28*s),rh,Math.round(14*s));
      else tR(gr,String(i+1),FONT.rowNum,COL.text2,lx,y,Math.round(28*s),rh);
      var cover=handle&&titleW>180*s?Math.round(36*s):0,tx=titleX+(cover?cover+Math.round(10*s):0),tw=titleW-(cover?cover+Math.round(10*s):0);
      if(cover){
        drawCover(gr,titleX,y+Math.round((rh-cover)/2),cover,rSm,handle,row.album||row.title);
        if(typeof strokeRound==='function')strokeRound(gr,titleX,y+Math.round((rh-cover)/2),cover,cover,rSm,1,typeof ssInk==='function'?ssInk(isDark?20:14):COL.line);
      }
      tL(gr,row.title||'未知歌曲',FONT.rowTitle,COL.text,tx,y+Math.round(8*s),tw,Math.round(22*s));
      tL(gr,(row.artist||'未知歌手')+(wide&&row.album?' · '+row.album:'')+(!wide&&row.reason?' · '+row.reason:''),FONT.rowArtist,COL.text2,tx,y+Math.round(31*s),tw,Math.round(18*s));
      if(wide&&row.reason)tL(gr,row.reason,FONT.plSub,COL.text2,reasonX,y,reasonW,rh);
      tR(gr,fmtTime(Number(row.duration)||0),FONT.rowCell,COL.text2,durationX,y,Math.round(48*s),rh);
    });
    HB_TR.push({x0:lx-Math.round(6*s),y0:y0,x1:rx+Math.round(6*s),y1:y1,rowY:y,rowH:rh,actionH:rh,personal:true,smart:true,idx:i,track_id:row.id,pgx0:lx,pgx1:lx+Math.round(28*s),favoriteX:heartX});
  }
  layer.finish();gr=parent;
  drawScrollbar(gr,rx+Math.round(8*s),rowsTop,viewH,ssSmartScroll,maxPx,viewH,contentH,[r.x,rowsTop,r.x+r.w,cropY]);
}
