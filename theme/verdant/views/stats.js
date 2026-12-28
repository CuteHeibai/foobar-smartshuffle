/* verdant/views/stats.js -- Apple Music / macOS Listening Stats view (rankings, overview KPIs, trends, smart progress)
   Part of Verdant, an Apple Music-style theme for foobar2000. Loaded by main.js;
   every module shares one global scope, so load order is set there. */
function ssStatsTime(seconds){
  var n=Math.max(0,Math.round(Number(seconds)||0)),m=Math.floor(n/60);
  return n>=3600?Math.floor(n/3600)+' 小时 '+m%60+' 分':m?m+' 分 '+n%60+' 秒':n+' 秒';
}
function drawFsStats(gr,bottom){
  var s=ssFsScale(W,H),w=Math.min(W-Math.round(100*s),Math.round(960*s)),x=Math.round((W-w)/2);
  var y=Math.round(28*s),h=Math.round(32*s),bw=Math.round(176*s),rMd=typeof ssRad==='function'?ssRad('md',s):Math.round(8*s);
  var bHot=hv(x,y,x+bw,y+h);
  if(bHot)ssFillContinuousRect(gr,x,y,bw,h,rMd,rMd,COL.rowHover);
  drawIcon(gr,'back',bHot?COL.text:COL.text2,x+Math.round(10*s),y,Math.round(16*s),h,Math.round(15*s));
  tL(gr,'返回全屏播放',typeof ssFsFont==='function'?ssFsFont(FONT.pl,Math.min(1.25,s)):FONT.pl,bHot?COL.text:COL.text2,x+Math.round(30*s),y,bw-Math.round(34*s),h);
  HB_FS.push({x0:x,y0:y,x1:x+bw,y1:y+h,act:'stats-back'});
  var top=y+h+Math.round(8*s),rect={x:x,y:top,w:w,h:Math.max(0,bottom-top)};
  if(typeof ssDrawScaledLibrary==='function')ssDrawScaledLibrary(gr,function(g){drawStats(g,rect);},Math.min(1.25,s),false);
  else drawStats(gr,rect);
}
var ssStatsAnim={},ssStatsAnimTimer=0;
function ssStatsAnimVal(key,target){
  var reduced=typeof ssReducedMotion!=='undefined'&&ssReducedMotion;
  if(reduced){delete ssStatsAnim[key];return target;}
  var a=ssStatsAnim[key],now=Date.now(),dur=105;
  if(!a){ssStatsAnim[key]={from:target,to:target,t0:0};return target;}
  if(a.to!==target){
    var p0=a.t0?Math.min(1,(now-a.t0)/dur):1;
    var cur=a.t0?(a.from+(a.to-a.from)*(1-Math.pow(1-p0,4))):a.to;
    a.from=cur;a.to=target;a.t0=now;
  }
  if(!a.t0)return target;
  var p=(now-a.t0)/dur;
  if(p>=1){a.t0=0;a.from=target;return target;}
  if(!ssStatsAnimTimer&&typeof window!=='undefined'&&typeof window.SetTimeout==='function'){
    ssStatsAnimTimer=window.SetTimeout(function(){ssStatsAnimTimer=0;if(typeof ssStatsActive==='function'&&ssStatsActive()&&typeof ssStatsRepaint==='function')ssStatsRepaint();},8);
  }
  return a.from+(a.to-a.from)*(1-Math.pow(1-p,4));
}
function ssDrawStatsSegmented(gr,x,y,w,h,items,s,animKey){
  var isDark=typeof SS_APPEARANCE!=='undefined'&&SS_APPEARANCE==='dark';
  var rOuter=typeof ssRad==='function'?ssRad('md',s):Math.round(8*s),pad=Math.max(2,Math.round(3*s)),rInner=Math.max(3,rOuter-pad);
  var wellBg=typeof ssInk==='function'?ssInk(isDark?20:11):COL.elev;
  ssFillContinuousRect(gr,x,y,w,h,rOuter,rOuter,wellBg);
  var innerX=x+pad,innerW=Math.max(items.length,w-pad*2),sy=y+pad,sh=h-pad*2;
  var activeIdx=-1;
  for(var k=0;k<items.length;k++)if(items[k].active){activeIdx=k;break;}
  var curIdx=activeIdx>=0?(animKey?ssStatsAnimVal(animKey,activeIdx):activeIdx):-1;
  if(curIdx>=0){
    var segW=innerW/items.length,tx=Math.round(innerX+curIdx*segW),tw=Math.max(1,Math.round(segW));
    if(!isDark&&typeof RGBA==='function')ssFillContinuousRect(gr,tx,sy+1,tw,sh,rInner,rInner,RGBA(0,0,0,20));
    ssFillContinuousRect(gr,tx,sy,tw,sh,rInner,rInner,isDark?COL.hover:COL.base);
    if(typeof strokeRound==='function')strokeRound(gr,tx,sy,tw,sh,rInner,1,isDark?COL.submenuLine:(typeof RGBA==='function'?RGBA(0,0,0,14):COL.line));
  }
  for(var i=0;i<items.length;i++){
    var item=items[i];
    var sx0=innerX+Math.round(i*innerW/items.length);
    var sx1=innerX+Math.round((i+1)*innerW/items.length);
    var sw=Math.max(1,sx1-sx0);
    var box={x0:i===0?x:sx0,y0:y,x1:i===items.length-1?x+w:sx1,y1:y+h};
    var hot=!item.disabled&&hv(box.x0,box.y0,box.x1,box.y1);
    if(!item.active&&hot){
      ssFillContinuousRect(gr,sx0,sy,sw,sh,rInner,rInner,COL.rowHover);
    }
    var fg=item.disabled?(COL.onDisabled||COL.text3):item.active?COL.text:(hot?COL.text:(COL.textSecondary||COL.text2));
    tC(gr,item.label,FONT.plSub,fg,sx0+2,sy,Math.max(1,sw-4),sh);
    if(!item.disabled)HB_STATS.push(Object.assign(box,item));
  }
}
function ssDrawMergeToggle(gr,x,y,w,h,active,s,isDark){
  var mHot=hv(x,y,x+w,y+h),t=ssStatsAnimVal('merge',active?1:0);
  var accInk=COL.accentText||COL.green,subInk=COL.textSecondary||COL.text2;
  var fill=active?(COL.accentTint||(typeof ssAccent==='function'?ssAccent(isDark?44:18):COL.rowActive)):(mHot?COL.rowHover:COL.elev);
  var border=active?accInk:COL.line;
  if(typeof ssFillCapsule==='function'){
    ssFillCapsule(gr,x,y,w,h,fill);
    if(typeof ssStrokeCapsule==='function')ssStrokeCapsule(gr,x,y,w,h,1,border);
  }else{
    ssFillContinuousRect(gr,x,y,w,h,h/2,h/2,fill);
    if(typeof strokeRound==='function')strokeRound(gr,x,y,w,h,h/2,1,border);
  }
  var swW=Math.round(24*s),swH=Math.round(14*s),swX=x+Math.round(10*s),swY=y+Math.round((h-swH)/2);
  var trackCol=typeof blend==='function'?blend(COL.seekbg||COL.line,COL.green,t):(active?COL.green:(COL.seekbg||COL.line));
  if(typeof ssFillCapsule==='function')ssFillCapsule(gr,swX,swY,swW,swH,trackCol);
  else ssFillContinuousRect(gr,swX,swY,swW,swH,swH/2,swH/2,trackCol);
  var knobD=Math.max(8,swH-4),knobX=Math.round(swX+2+(swW-knobD-4)*t),knobY=swY+Math.round((swH-knobD)/2);
  var knobCol=typeof RGB==='function'?RGB(255,255,255):(COL.onAccentFill||COL.onAccent||COL.text);
  gr.FillEllipse(knobX,knobY,knobD,knobD,knobCol);
  var tx=swX+swW+Math.round(7*s),tw=Math.max(1,x+w-tx-Math.round(8*s));
  tL(gr,'合并同名曲目',FONT.plSub,active?accInk:(mHot?COL.text:subInk),tx,y,tw,h);
}
function ssHeatmapLevel(sec,maxSec){
  if(!sec||sec<=0||!maxSec||maxSec<=0)return 0;
  var frac=sec/maxSec;
  return frac<=0.25?1:frac<=0.50?2:frac<=0.75?3:4;
}
function ssHeatmapColor(level){
  if(level<=0)return typeof blend==='function'?blend(COL.elev,COL.line,0.55):(COL.line||COL.seekbg);
  var t=[0,0.28,0.50,0.74,1.0][Math.min(4,level)];
  return typeof blend==='function'?blend(COL.elev,COL.green,t):COL.green;
}
function ssDrawCardHeader(g,x,y,innerW,title,rightStr,rightCol,s,stacked){
  var rightText=typeof tRE==='function'?tRE:(typeof tR==='function'?tR:tL);
  if(stacked){
    tL(g,title,FONT.sect,COL.text,x,y,innerW,Math.round(20*s));
    if(rightStr)tL(g,rightStr,FONT.plSub,rightCol,x,y+Math.round(21*s),innerW,Math.round(18*s));
  }else{
    var measuredT=typeof ssMeasureText==='function'?Math.ceil(ssMeasureText(g,title,FONT.sect,Math.round(22*s)))+Math.round(6*s):Math.round(170*s);
    var titleW=Math.min(Math.round(180*s),Math.max(Math.round(80*s),Math.min(measuredT,Math.floor(innerW*0.50)))),gapH=Math.round(8*s);
    var rx=x+titleW+gapH,rw=Math.max(0,x+innerW-rx);
    tL(g,title,FONT.sect,COL.text,x,y,titleW,Math.round(22*s));
    if(rightStr&&rw>=24)rightText(g,rightStr,FONT.plSub,rightCol,rx,y,rw,Math.round(22*s));
  }
}
function drawStats(gr,r){
  HB_STATS=[];ssStatsMax=0;
  var p=ssStats,s=ssDensity,isDark=typeof SS_APPEARANCE!=='undefined'&&SS_APPEARANCE==='dark';
  var rSm=typeof ssRad==='function'?ssRad('sm',s):Math.round(4*s),rMd=typeof ssRad==='function'?ssRad('md',s):Math.round(8*s),rLg=typeof ssRad==='function'?ssRad('lg',s):Math.round(12*s);
  var padX=typeof M!=='undefined'&&M&&M.cpad?M.cpad:Math.round(24*s);
  var x=r.x+padX,right=r.x+r.w-padX,w=Math.max(120,right-x);
  var top=r.y+Math.round(14*s),end=r.y+r.h,ctrlH=Math.round(32*s),gap=Math.round(10*s);
  var data=p.data,rank=p.tab==='rank',emptyRank=rank&&data&&!data.rows.length;
  var pausedEmpty=emptyRank&&data.recording===false&&!data.first&&!data.last&&!p.edit&&!p.error;

  var showPill=data&&!pausedEmpty&&w>=Math.round(320*s),pillW=0;
  if(showPill){
    var stLabel=data.recording?'记录已开启':'记录已暂停';
    var basePillH=Math.round(24*s);
    var stFontH=typeof lineH==='function'?Math.ceil(lineH(gr,FONT.plSub)):Math.round(16*s);
    var pillH=Math.max(basePillH,Math.min(Math.round(34*s),stFontH+Math.round(6*s)));
    var dotSz=Math.max(5,Math.round(6*s)),dotPad=Math.round(10*s),dotGap=Math.round(6*s),rightPad=Math.round(12*s);
    var stTextW=typeof ssMeasureText==='function'?Math.ceil(ssMeasureText(gr,stLabel,FONT.plSub,pillH))+Math.round(4*s):Math.round(80*s);
    pillW=Math.min(Math.max(Math.round(112*s),dotPad+dotSz+dotGap+stTextW+rightPad),Math.max(Math.round(112*s),Math.floor(w*0.52)));
    var pillX=right-pillW,pillY=top+Math.round((Math.round(40*s)-pillH)/2);
    tL(gr,'聆听统计',FONT.title,COL.text,x,top,Math.max(Math.round(80*s),w-pillW-Math.round(12*s)),Math.round(40*s));
    if(typeof ssFillCapsule==='function'){
      ssFillCapsule(gr,pillX,pillY,pillW,pillH,COL.elev);
      if(typeof ssStrokeCapsule==='function')ssStrokeCapsule(gr,pillX,pillY,pillW,pillH,1,COL.line);
    }else ssFillContinuousRect(gr,pillX,pillY,pillW,pillH,pillH/2,pillH/2,COL.elev);
    gr.FillEllipse(pillX+dotPad,pillY+Math.round((pillH-dotSz)/2),dotSz,dotSz,data.recording?COL.green:COL.text3);
    var stX=pillX+dotPad+dotSz+dotGap,stW=Math.max(1,pillX+pillW-rightPad-stX);
    tL(gr,stLabel,FONT.plSub,data.recording?COL.text:(COL.textSecondary||COL.text2),stX,pillY,stW,pillH);
  }else{
    tL(gr,'聆听统计',FONT.title,COL.text,x,top,w,Math.round(40*s));
  }
  top+=Math.round(48*s);

  var tabItems=[
    {label:'歌曲排行',tab:'rank',active:p.tab==='rank'},
    {label:'听歌概览',tab:'overview',active:p.tab==='overview'},
    {label:'智能随机进度',tab:'progress',active:p.tab==='progress'}
  ];
  var maxTabLbl=0;
  if(typeof ssMeasureText==='function'){
    for(var ti=0;ti<tabItems.length;ti++){
      var tlw=Math.ceil(ssMeasureText(gr,tabItems[ti].label,FONT.plSub,ctrlH));
      if(tlw>maxTabLbl)maxTabLbl=tlw;
    }
  }
  var tabsW=Math.min(w,Math.max(Math.round(356*s),maxTabLbl>0?(maxTabLbl+Math.round(22*s))*tabItems.length+Math.round(8*s):Math.round(356*s)));
  ssDrawStatsSegmented(gr,x,top,tabsW,ctrlH,tabItems,s,'tabs');
  if(!pausedEmpty){
    var mergeTextW=typeof ssMeasureText==='function'?Math.ceil(ssMeasureText(gr,'合并同名曲目',FONT.plSub,ctrlH))+Math.round(4*s):Math.round(92*s);
    var mergeW=Math.min(w,Math.max(Math.round(148*s),Math.round(50*s)+mergeTextW)),mergeGap=Math.round(12*s);
    var mergeSameRow=w>=tabsW+mergeW+mergeGap;
    var mx0=mergeSameRow?(right-mergeW):x,my0=mergeSameRow?top:(top+ctrlH+Math.round(8*s));
    ssDrawMergeToggle(gr,mx0,my0,mergeW,ctrlH,!!p.mergeByTrack,s,isDark);
    HB_STATS.push({x0:mx0,y0:my0,x1:mx0+mergeW,y1:my0+ctrlH,mergeToggle:true,label:'合并同名曲目',active:!!p.mergeByTrack});
    top=my0+ctrlH+Math.round(12*s);
  }else{
    top+=ctrlH+Math.round(12*s);
  }

  if(!pausedEmpty){
    var daysItems=[7,30,90].map(function(days){
      var range=ssStatsRange(days);return {label:'近 '+days+' 天',days:days,active:p.from===range[0]&&p.to===range[1]};
    });
    var e=p.edit||p;
    var maxDayLbl=typeof ssMeasureText==='function'?Math.ceil(ssMeasureText(gr,'近 90 天',FONT.plSub,ctrlH)):0;
    var daysW=Math.min(w,Math.max(Math.round(224*s),maxDayLbl>0?(maxDayLbl+Math.round(18*s))*3+Math.round(8*s):Math.round(224*s)));
    var dateW=Math.round(108*s),applyW=Math.min(w,Math.max(Math.round(84*s),typeof ssMeasureText==='function'?Math.ceil(ssMeasureText(gr,'应用日期',FONT.plSub,ctrlH))+Math.round(20*s):Math.round(84*s))),subGap=Math.round(8*s),minDateW=Math.round(48*s);
    var oneLine=w>=daysW+dateW*2+applyW+subGap*4+Math.round(12*s);
    var wrapApply=!oneLine&&w<applyW+subGap*2+minDateW*2;
    ssDrawStatsSegmented(gr,x,top,daysW,ctrlH,daysItems,s,'days');
    var foldDates=!oneLine&&w-daysW>108*s&&!p.edit&&r.h<390*s;
    if(foldDates){
      var toggle={x0:x+daysW+subGap,y0:top,x1:right,y1:top+ctrlH,toggleDates:true,label:p.showDates?'收起日期':'自选日期'};
      tC(gr,toggle.label+(p.showDates?'  −':'  +'),FONT.plSub,COL.accentText||COL.green,toggle.x0,top,right-toggle.x0,ctrlH);
      HB_STATS.push(toggle);
    }
    if(foldDates&&!p.showDates)top+=ctrlH+Math.round(10*s);
    else{
    var dx=oneLine?(x+daysW+Math.round(14*s)):x,dy=oneLine?top:(top+ctrlH+subGap);
    if(!oneLine)dateW=wrapApply?Math.max(24,Math.floor((w-subGap)/2)):Math.min(Math.round(122*s),Math.floor((w-applyW-subGap*2)/2));
    var dateFields=[
      {label:e.from+(p.edit&&e.field==='from'?' ▏':''),field:'from',active:p.edit&&e.field==='from',x:dx,w:dateW},
      {label:e.to+(p.edit&&e.field==='to'?' ▏':''),field:'to',active:p.edit&&e.field==='to',x:dx+dateW+subGap,w:dateW}
    ];
    for(var df=0;df<dateFields.length;df++){
      var f=dateFields[df],fHot=hv(f.x,dy,f.x+f.w,dy+ctrlH);
      var fBg=isDark?COL.input:COL.base;
      ssFillContinuousRect(gr,f.x,dy,f.w,ctrlH,rMd,rMd,fHot?COL.elev:fBg);
      if(typeof strokeRound==='function')strokeRound(gr,f.x,dy,f.w,ctrlH,rMd,f.active?2:1,f.active?COL.green:(fHot?COL.text3:COL.line));
      tC(gr,f.label,FONT.plSub,f.active?COL.text:COL.text2,f.x+4,dy,Math.max(1,f.w-8),ctrlH);
      HB_STATS.push({x0:f.x,y0:dy,x1:f.x+f.w,y1:dy+ctrlH,field:f.field,active:f.active});
    }
    var ax=wrapApply?x:(dx+dateW*2+subGap*2),ay=wrapApply?(dy+ctrlH+subGap):dy;
    var aDisabled=!p.edit,aHot=!aDisabled&&hv(ax,ay,ax+applyW,ay+ctrlH);
    var aBg=aDisabled?COL.elev:(aHot?(COL.accentFillHover||COL.greenHover):(COL.accentFill||COL.green));
    var aFg=aDisabled?(COL.onDisabled||COL.text3):(COL.onAccentFill||COL.onAccent);
    ssFillContinuousRect(gr,ax,ay,applyW,ctrlH,rMd,rMd,aBg);
    if(aDisabled&&typeof strokeRound==='function')strokeRound(gr,ax,ay,applyW,ctrlH,rMd,1,COL.line);
    tC(gr,'应用日期',FONT.plSub,aFg,ax+4,ay,Math.max(1,applyW-8),ctrlH);
    if(!aDisabled)HB_STATS.push({x0:ax,y0:ay,x1:ax+applyW,y1:ay+ctrlH,apply:true});
    top=ay+ctrlH+Math.round(10*s);
    }

    var accInk=COL.accentText||COL.green,subInk=COL.textSecondary||COL.text2,mutedInk=COL.textMuted||COL.text3;
    var rightText=typeof tRE==='function'?tRE:(typeof tR==='function'?tR:tL);
  if(rank){
      var metrics=[['综合分','score'],['有效次数','plays'],['平均时长','average'],['切走次数','switches']];
      var chipH=Math.round(28*s),chipGap=w<Math.round(240*s)?Math.max(2,Math.round(4*s)):Math.round(8*s),cx=x;
      for(var mi=0;mi<metrics.length;mi++){
        var pair=metrics[mi],mAct=p.order===pair[1];
        var mLbl=pair[0]+(mAct?(p.ascending?' ↑':' ↓'):'');
        var needChipW=typeof ssMeasureText==='function'?Math.ceil(ssMeasureText(gr,mLbl,FONT.plSub,chipH))+Math.round(20*s):Math.round(98*s);
        var cw=Math.min(Math.max(Math.round(102*s),needChipW),Math.floor((w-chipGap*(metrics.length-1))/metrics.length));
        var mHot=hv(cx,top,cx+cw,top+chipH);
        var cFill=mAct?(COL.accentTint||(typeof ssAccent==='function'?ssAccent(isDark?44:18):COL.rowActive)):(mHot?COL.rowHover:COL.elev);
        if(typeof ssFillCapsule==='function')ssFillCapsule(gr,cx,top,cw,chipH,cFill);
        else ssFillContinuousRect(gr,cx,top,cw,chipH,chipH/2,chipH/2,cFill);
        if(typeof ssStrokeCapsule==='function')ssStrokeCapsule(gr,cx,top,cw,chipH,1,mAct?(isDark?accInk:COL.green):COL.line);
        tC(gr,mLbl,FONT.plSub,mAct?accInk:(mHot?COL.text:subInk),cx+4,top,Math.max(1,cw-8),chipH);
        HB_STATS.push({x0:cx,y0:top,x1:cx+cw,y1:top+chipH,order:pair[1],active:mAct});
        cx+=cw+chipGap;
      }
      top+=chipH+Math.round(8*s);
    }

    var rangeNote=p.from===p.to?p.from:p.from+' 至 '+p.to;
    var note=p.error||(p.edit?'输入 YYYY-MM-DD，回车应用，Esc 取消。':data?
      (showPill?'所选日期':data.recording?'记录已开启':'记录已暂停')+' · '+rangeNote:'正在读取统计…');
    if(rank&&p.order==='score'&&data&&data.rows.length&&!p.edit&&!p.error){
      var formula='综合分 · 相对播放次数 50%  ·  未切走比例 25%  ·  平均完播率 25%';
      if(w>790*s)note+='     '+formula;
      else if(end-top>160*s){
        tL(gr,w>=420*s?formula:'综合分 · 次数 50%  未切走 25%  完播 25%',FONT.plSub,subInk,x,top,w,Math.round(21*s));
        top+=Math.round(23*s);
      }
    }
    tL(gr,note,FONT.plSub,p.error?COL.error:subInk,x,top,w,Math.round(22*s));
    top+=Math.round(28*s);
    gr.FillSolidRect(x,top-Math.round(4*s),w,1,COL.line);
  }
  if(!data||top>=end)return;

  if(emptyRank){
    var emptyY=top+Math.round(12*s),detailY=emptyY+Math.round(34*s),by=emptyY+Math.round(68*s);
    var samples=data.overview&&Object.keys(data.overview.daily||{}).length>0;
    var title=pausedEmpty?'听歌统计已暂停':samples?'该日期范围没有可排行的歌曲':'该日期范围还没有记录';
    var detail=pausedEmpty?'在插件设置中开启「记录听歌统计」，保存之后的收听记录。':samples?'试试其他排序方式或日期范围。':'试试其他日期范围。';
    var cardW=Math.min(w,Math.round(520*s)),cardPad=Math.round(18*s),actionH=Math.round(38*s);
    var cardX=Math.max(r.x,x-cardPad),cardRight=Math.min(r.x+r.w,x+cardW+cardPad),cardBoxW=Math.max(0,cardRight-cardX);
    var cardY=emptyY-Math.round(12*s),cardH=Math.min(Math.max(0,end-cardY),(!data.recording?Math.round(138*s):Math.round(92*s)));
    if(cardBoxW>0&&cardH>20){
      ssFillContinuousRect(gr,cardX,cardY,cardBoxW,cardH,rLg,rLg,COL.elev);
      if(typeof strokeRound==='function')strokeRound(gr,cardX,cardY,cardBoxW,cardH,rLg,1,COL.line);
    }
    if(emptyY+ctrlH<=end)tL(gr,title,FONT.sect2,COL.text,x,emptyY,cardW,ctrlH);
    if(detailY+ctrlH<=end)tL(gr,detail,FONT.meta,COL.textSecondary||COL.text2,x,detailY,cardW,ctrlH);
    if(!data.recording&&by+actionH<=end)HB_STATS.push(ssDrawSettingsButton(gr,x,by,cardW,actionH));
    return;
  }

  var accInk2=COL.accentText||COL.green,subInk2=COL.textSecondary||COL.text2,mutedInk2=COL.textMuted||COL.text3;
  var rightText=typeof tRE==='function'?tRE:(typeof tR==='function'?tR:tL);
  if(rank){
    var page=Math.floor(p.offset/p.limit)+1,pages=Math.max(1,Math.ceil(data.total/p.limit));
    var pagerH=pages>1?Math.round(44*s):0,bottom=end-pagerH;
    if(bottom>top){
      ssDrawStatsRows(gr,r,top,bottom,data.rows.length,Math.round(66*s),function(g,i,y,h){
        var row=data.rows[i],pos=p.offset+i+1,topThree=pos<=3;
        var rowHot=hv(x,y+2,right,y+h-2);
        if(rowHot||(i%2===1&&w>=Math.round(520*s)))
          ssFillContinuousRect(g,x-Math.round(6*s),y+Math.round(2*s),w+Math.round(12*s),h-Math.round(4*s),rMd,rMd,rowHot?COL.rowHover:(typeof ssInk==='function'?ssInk(isDark?6:4):COL.elev));
        var badgeSz=Math.round(28*s),bx=x+Math.round(2*s),by=y+Math.round((h-badgeSz)/2);
        if(topThree){
          ssFillContinuousRect(g,bx,by,badgeSz,badgeSz,rSm,rSm,COL.accentTint||(typeof ssAccent==='function'?ssAccent(isDark?44:18):COL.rowActive));
          tC(g,String(pos),FONT.sect,accInk2,bx,by,badgeSz,badgeSz);
        }else{
          tC(g,String(pos),FONT.rowNum,subInk2,bx,by,badgeSz,badgeSz);
        }
        var statW=w>=Math.round(440*s)?Math.round(142*s):0;
        var tx=bx+badgeSz+Math.round(12*s),tw=Math.max(1,right-tx-(statW?statW+Math.round(10*s):0));
        var status=row.samples===0?' · 未听':row.plays===0?' · 未达有效门槛':'';
        var title=(row.title||'未知歌曲')+(row.artist?' · '+row.artist:'');
        tL(g,title,FONT.rowTitle,COL.text,tx,y+Math.round(9*s),tw,Math.round(22*s));
        tL(g,'有效 '+row.plays+' 次 · 切走 '+row.switches+' 次 · 样本 '+row.samples+status,FONT.plSub,subInk2,tx,y+Math.round(35*s),tw,Math.round(20*s));
        if(statW){
          var sx=right-statW;
          rightText(g,'综合 '+(row.score===null?'—':row.score.toFixed(1)),FONT.sect,row.score!==null?COL.text:mutedInk2,sx,y+Math.round(10*s),statW,Math.round(22*s));
          rightText(g,'平均 '+(row.average===null?'—':ssStatsTime(row.average)),FONT.plSub,subInk2,sx,y+Math.round(35*s),statW,Math.round(20*s));
        }
      },true);
      if(pages>1){
        gr.FillSolidRect(x,bottom,w,1,COL.line);
        var pGap=Math.max(4,Math.round(8*s)),pbW=Math.round(78*s),pbH=Math.round(28*s),midW=Math.round(76*s);
        if(pbW*2+midW+pGap*2>w){
          midW=Math.max(32,Math.min(midW,Math.floor(w*0.34)));
          pbW=Math.max(24,Math.floor((w-midW-pGap*2)/2));
          if(pbW*2+midW+pGap*2>w)pGap=Math.max(2,Math.floor((w-pbW*2-midW)/2));
        }
        var totalPW=pbW*2+midW+pGap*2;
        var px=x+Math.max(0,Math.floor((w-totalPW)/2)),py=bottom+Math.round((pagerH-pbH)/2);
        var compactPager=pbW<Math.round(52*s);
        var pBtns=[{label:compactPager?'‹':'上一页',page:-1,disabled:page<=1,x:px},{label:compactPager?'›':'下一页',page:1,disabled:page>=pages,x:px+pbW+midW+pGap*2}];
        for(var pi=0;pi<pBtns.length;pi++){
          var pb=pBtns[pi],pHot=!pb.disabled&&hv(pb.x,py,pb.x+pbW,py+pbH);
          ssFillContinuousRect(gr,pb.x,py,pbW,pbH,rMd,rMd,pb.disabled?COL.base:(pHot?COL.rowHover:COL.elev));
          if(typeof strokeRound==='function')strokeRound(gr,pb.x,py,pbW,pbH,rMd,1,pb.disabled?COL.line:(pHot?COL.text3:COL.line));
          tC(gr,pb.label,FONT.plSub,pb.disabled?COL.text3:COL.text,pb.x,py,pbW,pbH);
          if(!pb.disabled)HB_STATS.push({x0:pb.x,y0:py,x1:pb.x+pbW,y1:py+pbH,page:pb.page});
        }
        tC(gr,page+' / '+pages,FONT.plSub,COL.text2,px+pbW+pGap,py,midW,pbH);
      }
    }
  }else if(p.tab==='overview'){
    var o=data.overview||{},blocks=[];
    if(!o.periodDays&&typeof ssStatsNormalizeOverview==='function')o=ssStatsNormalizeOverview(o);
    var spanLabel=o.periodDays?(o.periodDays===1?'所选当日':'所选 '+o.periodDays+' 天'):'近 90 天';
    var heatLabel=(o.periodDays>90?'区间末 90 天':spanLabel)+'听歌热力图';
    var compactKpi=w<Math.round(460*s);
    var kpiSkPad=Math.min(Math.round(14*s),Math.max(8,Math.floor(w*0.08)));
    var kpiStacked=compactKpi&&(w-kpiSkPad*2<Math.round(280*s));
    blocks.push({kind:'kpi',compact:compactKpi,stacked:kpiStacked,skPad:kpiSkPad,h:compactKpi?(kpiStacked?Math.round(260*s):Math.round(230*s)):Math.round(88*s)});
    var hm=Array.isArray(o.heatmap_90d)?o.heatmap_90d:[];
    var hmStartDow=0;
    if(hm.length&&hm[0].date){
      var d0=new Date(hm[0].date+'T12:00:00');
      if(isFinite(d0.getTime()))hmStartDow=(d0.getDay()+6)%7;
    }
    var hmWeek=hm.length>0&&hm.length<=7;
    var hmCols=hmWeek?hm.length:Math.max(1,Math.ceil((hmStartDow+Math.max(1,hm.length))/7));
    var hmCp=Math.min(Math.round(16*s),Math.max(6,Math.floor(w*0.08)));
    var hmLabelW=!hmWeek&&(w>=Math.round(420*s)&&(w-hmCp*2-Math.round(22*s))>=hmCols*4)?Math.round(22*s):0;
    var hmAvailW=Math.max(1,w-hmCp*2-hmLabelW);
    var hmGap=hmAvailW<hmCols*Math.max(8,Math.round(5*s))?1:Math.max(2,Math.round(3*s));
    if(hmGap*(hmCols-1)+hmCols>hmAvailW)hmGap=0;
    var hmCellSz=Math.max(1,Math.min(Math.round(20*s),Math.floor((hmAvailW-hmGap*(hmCols-1))/hmCols)));
    var hmInnerW=Math.max(1,w-hmCp*2),hmStacked=hmInnerW<Math.round(440*s),hmHdrExtra=hmStacked?Math.round(20*s):0;
    var hmGridH=hmWeek?hmCellSz+Math.round(24*s):7*hmCellSz+6*hmGap;
    blocks.push({kind:'heatmap',week:hmWeek,hm:hm,startDow:hmStartDow,cols:hmCols,cp:hmCp,innerW:hmInnerW,stacked:hmStacked,hdrExtra:hmHdrExtra,labelW:hmLabelW,gap:hmGap,cellSz:hmCellSz,availW:hmAvailW,gridH:hmGridH,h:Math.round(36*s)+hmHdrExtra+hmGridH+Math.round(30*s)+Math.round(14*s)});
    var uCp=Math.min(Math.round(16*s),Math.max(6,Math.floor(w*0.08))),uInnerW=Math.max(1,w-uCp*2),uStacked=uInnerW<Math.round(440*s),uHdrExtra=uStacked?Math.round(20*s):0;
    blocks.push({kind:'hourly24',cp:uCp,innerW:uInnerW,stacked:uStacked,hdrExtra:uHdrExtra,h:Math.round(164*s)+uHdrExtra});
    var topArt=Array.isArray(o.top_artists)?o.top_artists.slice(0,5):[];
    var aCp=Math.min(Math.round(16*s),Math.max(6,Math.floor(w*0.08))),aInnerW=Math.max(1,w-aCp*2),aStacked=aInnerW<Math.round(440*s),aHdrExtra=aStacked?Math.round(20*s):0;
    blocks.push({kind:'topArtists',items:topArt,cp:aCp,innerW:aInnerW,stacked:aStacked,hdrExtra:aHdrExtra,h:topArt.length?(Math.round(40*s)+aHdrExtra+topArt.length*Math.round(38*s)+Math.round(18*s)):(Math.round(78*s)+aHdrExtra)});
    blocks.push({kind:'periodSummary',h:Math.round(42*s)});
    var tCp=Math.min(Math.round(16*s),Math.max(6,Math.floor(w*0.08))),tInnerW=Math.max(1,w-tCp*2),tStacked=tInnerW<Math.round(440*s),tHdrExtra=tStacked?Math.round(20*s):0;
    blocks.push({kind:'trend',cp:tCp,innerW:tInnerW,stacked:tStacked,hdrExtra:tHdrExtra,h:Math.round(126*s)+tHdrExtra});
    blocks.push({kind:'heading',label:'歌手排行',h:Math.round(36*s)});
    var maxArt=Math.max(1,...(o.artists||[]).map(function(a){return a.seconds||a.plays||1;}));
    for(var ai=0;ai<(o.artists||[]).length;ai++)blocks.push({kind:'rankRow',idx:ai+1,title:o.artists[ai].name,meta:o.artists[ai].plays+' 次 · '+ssStatsTime(o.artists[ai].seconds),frac:(o.artists[ai].seconds||o.artists[ai].plays||0)/maxArt,h:Math.round(48*s)});
    if(!(o.artists||[]).length)blocks.push({kind:'empty',label:'暂无歌手记录',h:Math.round(42*s)});
    blocks.push({kind:'heading',label:'专辑排行',h:Math.round(40*s)});
    var maxAlb=Math.max(1,...(o.albums||[]).map(function(a){return a.seconds||a.plays||1;}));
    for(var bi=0;bi<(o.albums||[]).length;bi++)blocks.push({kind:'rankRow',idx:bi+1,title:o.albums[bi].name,meta:(o.albums[bi].artist?o.albums[bi].artist+' · ':'')+o.albums[bi].plays+' 次 · '+ssStatsTime(o.albums[bi].seconds),frac:(o.albums[bi].seconds||o.albums[bi].plays||0)/maxAlb,h:Math.round(48*s)});
    if(!(o.albums||[]).length)blocks.push({kind:'empty',label:'暂无专辑记录',h:Math.round(42*s)});
    ssDrawStatsBlocks(gr,r,top,end,blocks,function(g,blk,y){
      if(blk.kind==='kpi'){
        var kpis=[
          {title:'总收听时长',val:ssStatsTime(o.total_seconds),sub:spanLabel},
          {title:'日均收听',val:ssStatsTime(o.daily_avg_seconds),sub:o.periodDays?'含未收听的日期':'近 90 天日均'},
          {title:'活跃天数',val:(o.active_days||0)+' 天',sub:o.periodDays?'有收听记录的日期':'近 90 天内有收听记录'}
        ];
        if(blk.compact){
          var skPad=blk.skPad,skInnerW=Math.max(1,w-skPad*2),skGap=Math.round(10*s),skH=blk.stacked?Math.round(76*s):Math.round(66*s),skY=y+Math.round(6*s);
          for(var ski=0;ski<3;ski++){
            var sky=skY+ski*(skH+skGap);
            ssFillContinuousRect(g,x,sky,w,skH,rLg,rLg,COL.elev);
            if(typeof strokeRound==='function')strokeRound(g,x,sky,w,skH,rLg,1,COL.line);
            if(blk.stacked){
              tL(g,kpis[ski].title,FONT.plSub,subInk2,x+skPad,sky+Math.round(7*s),skInnerW,Math.round(18*s));
              tL(g,kpis[ski].val,FONT.sect2,COL.text,x+skPad,sky+Math.round(26*s),skInnerW,Math.round(24*s));
              tL(g,kpis[ski].sub,FONT.plSub,mutedInk2,x+skPad,sky+Math.round(52*s),skInnerW,Math.round(16*s));
            }else{
              var kTitleW=Math.min(Math.round(110*s),Math.floor(skInnerW*0.45)),kSubX=x+skPad+kTitleW+Math.round(6*s),kSubW=Math.max(1,x+w-skPad-kSubX);
              tL(g,kpis[ski].title,FONT.plSub,subInk2,x+skPad,sky+Math.round(8*s),kTitleW,Math.round(18*s));
              tL(g,kpis[ski].val,FONT.sect2,COL.text,x+skPad,sky+Math.round(28*s),skInnerW,Math.round(26*s));
              rightText(g,kpis[ski].sub,FONT.plSub,mutedInk2,kSubX,sky+Math.round(8*s),kSubW,Math.round(18*s));
            }
          }
        }else{
          var kg=Math.round(12*s),kw=Math.floor((w-kg*2)/3),kh=blk.h-Math.round(12*s),ky=y+Math.round(6*s);
          for(var ki=0;ki<3;ki++){
            var kx=x+ki*(kw+kg),cw=ki===2?(right-kx):kw;
            ssFillContinuousRect(g,kx,ky,cw,kh,rLg,rLg,COL.elev);
            if(typeof strokeRound==='function')strokeRound(g,kx,ky,cw,kh,rLg,1,COL.line);
            tL(g,kpis[ki].title,FONT.plSub,subInk2,kx+Math.round(14*s),ky+Math.round(10*s),Math.max(1,cw-Math.round(28*s)),Math.round(18*s));
            tL(g,kpis[ki].val,FONT.sect2,COL.text,kx+Math.round(14*s),ky+Math.round(30*s),Math.max(1,cw-Math.round(28*s)),Math.round(26*s));
            tL(g,kpis[ki].sub,FONT.plSub,mutedInk2,kx+Math.round(14*s),ky+Math.round(56*s),Math.max(1,cw-Math.round(28*s)),Math.round(16*s));
          }
        }
      }else if(blk.kind==='heatmap'){
        var hCh=blk.h-Math.round(12*s),hCy=y+Math.round(4*s),hCp=blk.cp;
        ssFillContinuousRect(g,x,hCy,w,hCh,rLg,rLg,COL.elev);
        if(typeof strokeRound==='function')strokeRound(g,x,hCy,w,hCh,rLg,1,COL.line);
        var hCells=blk.hm,maxDaySec=0,hActive=0,hSeconds=0;
        for(var hi=0;hi<hCells.length;hi++){
          maxDaySec=Math.max(maxDaySec,hCells[hi].seconds);
          if(hCells[hi].seconds>0){hActive++;hSeconds+=hCells[hi].seconds;}
        }
        var gridW=blk.cols*blk.cellSz+Math.max(0,blk.cols-1)*blk.gap;
        var gx0=x+hCp+blk.labelW+Math.max(0,Math.floor((blk.availW-gridW)/2)),gy0=hCy+Math.round(36*s)+blk.hdrExtra;
        if(blk.labelW>0){
          var dowRows=[[0,'一'],[2,'三'],[4,'五']];
          for(var dr=0;dr<dowRows.length;dr++){
            tC(g,dowRows[dr][1],FONT.plSub,COL.text3,gx0-blk.labelW,gy0+dowRows[dr][0]*(blk.cellSz+blk.gap),blk.labelW-2,blk.cellSz);
          }
        }
        var dayW=blk.week?Math.min(Math.round(80*s),Math.floor(blk.availW/blk.cols)):0;
        var cellRad=Math.max(1,Math.min(Math.round(4*s),Math.floor(blk.cellSz*0.28))),hoveredCell=null;
        for(var ci=0;ci<hCells.length;ci++){
          var cell=hCells[ci],colIdx=Math.floor((blk.startDow+ci)/7),rowIdx=(blk.startDow+ci)%7;
          var cellX=gx0+colIdx*(blk.cellSz+blk.gap),cellY=gy0+rowIdx*(blk.cellSz+blk.gap);
          if(blk.week){
            var dayX=x+hCp+Math.floor((blk.availW-dayW*blk.cols)/2)+ci*dayW;
            var dow='一二三四五六日'.charAt(rowIdx);
            cellX=dayX+Math.floor((dayW-blk.cellSz)/2);cellY=gy0;
            tC(g,dayW>=Math.round(44*s)?'周'+dow:dow,FONT.plSub,subInk2,dayX,cellY+blk.cellSz+Math.round(3*s),dayW,Math.round(20*s));
          }
          var lvl=ssHeatmapLevel(cell.seconds,maxDaySec),cCol=ssHeatmapColor(lvl);
          var cHot=(typeof my!=='number'||(my>=top&&my<end))&&hv(cellX,cellY,cellX+blk.cellSz,cellY+blk.cellSz);
          ssFillContinuousRect(g,cellX,cellY,blk.cellSz,blk.cellSz,cellRad,cellRad,cCol);
          if(cHot){
            hoveredCell={cell:cell,x:cellX,y:cellY,sz:blk.cellSz};
            if(typeof strokeRound==='function')strokeRound(g,cellX,cellY,blk.cellSz,blk.cellSz,cellRad,1.5,COL.text);
          }
          var hx0=cellX,hy0=Math.max(top,cellY),hx1=cellX+blk.cellSz,hy1=Math.min(end,cellY+blk.cellSz);
          if(hy1>hy0&&hx1>hx0)HB_STATS.push({x0:hx0,y0:hy0,x1:hx1,y1:hy1,hoverOnly:!(cell.seconds>0),heatmapCell:cell,label:(cell.date||'热力图')+(cell.seconds>0?' 查看当日排行':'')});
        }
        var ftrY=gy0+blk.gridH+Math.round(6*s),legSz=Math.min(Math.round(9*s),Math.max(5,Math.floor(blk.innerW/14))),legGap=Math.max(1,Math.min(Math.round(3*s),Math.floor(legSz/3)));
        var legCharW=typeof ssMeasureText==='function'?Math.ceil(ssMeasureText(g,'多',FONT.plSub,Math.round(18*s)))+4:Math.round(18*s);
        var moreW=Math.min(Math.max(Math.round(18*s),legCharW),Math.max(10,Math.floor(blk.innerW*0.18))),lessW=moreW,legSquaresW=5*legSz+4*legGap;
        var legTotalW=moreW+legGap+legSquaresW+legGap+lessW,legEndX=right-hCp,legStartX=Math.max(x+hCp,legEndX-legTotalW);
        var rangeText=hCells.length?((hCells[0].date||'')+' – '+(hCells[hCells.length-1].date||'')):spanLabel;
        if(legStartX-x-hCp>60)tL(g,rangeText,FONT.plSub,COL.text3,x+hCp,ftrY,legStartX-x-hCp-8,Math.round(18*s));
        if(legTotalW<=blk.innerW){
          tC(g,'少',FONT.plSub,COL.text3,legStartX,ftrY,lessW,Math.round(18*s));
          var sqY=ftrY+Math.round((Math.round(18*s)-legSz)/2);
          for(var li=0;li<5;li++){
            ssFillContinuousRect(g,legStartX+lessW+legGap+li*(legSz+legGap),sqY,legSz,legSz,Math.max(1,Math.round(2*s)),Math.max(1,Math.round(2*s)),ssHeatmapColor(li));
          }
          tC(g,'多',FONT.plSub,COL.text3,legEndX-moreW,ftrY,moreW,Math.round(18*s));
        }
        if(hoveredCell){
          var hTip=hoveredCell.cell.date+' · '+ssStatsTime(hoveredCell.cell.seconds)+' · '+hoveredCell.cell.tracks+' 首'+(hoveredCell.cell.seconds>0?' · 点击查看排行':'');
          ssDrawCardHeader(g,x+hCp,hCy+Math.round(8*s),blk.innerW,heatLabel,hTip,accInk2,s,blk.stacked);
          var tipW=Math.min(blk.innerW,Math.round(230*s)),tipH=Math.round(26*s);
          var tipX=Math.max(x+hCp,Math.min(right-hCp-tipW,Math.round(hoveredCell.x+hoveredCell.sz/2-tipW/2)));
          var tipY=hoveredCell.y-tipH-Math.round(6*s)>=hCy+Math.round(4*s)?hoveredCell.y-tipH-Math.round(6*s):Math.min(hCy+hCh-tipH-Math.round(4*s),hoveredCell.y+hoveredCell.sz+Math.round(6*s));
          ssFillContinuousRect(g,tipX,tipY,tipW,tipH,rSm,rSm,COL.popup||COL.base);
          if(typeof strokeRound==='function')strokeRound(g,tipX,tipY,tipW,tipH,rSm,1,COL.line);
          tC(g,hTip,FONT.plSub,COL.text,tipX+Math.round(6*s),tipY,Math.max(1,tipW-Math.round(12*s)),tipH);
        }else{
          ssDrawCardHeader(g,x+hCp,hCy+Math.round(8*s),blk.innerW,heatLabel,'活跃 '+hActive+' 天 · 共 '+ssStatsTime(hSeconds),subInk2,s,blk.stacked);
        }
      }else if(blk.kind==='hourly24'){
        var uCh=blk.h-Math.round(12*s),uCy=y+Math.round(4*s),uCp=blk.cp;
        ssFillContinuousRect(g,x,uCy,w,uCh,rLg,rLg,COL.elev);
        if(typeof strokeRound==='function')strokeRound(g,x,uCy,w,uCh,rLg,1,COL.line);
        var h24=o.hourly_24||[],h24t=o.hourly_24_tracks||[],maxHSec=0,peakH=0;
        for(var k24=0;k24<24;k24++){
          var v24=Number(h24[k24])||0;
          if(v24>maxHSec){maxHSec=v24;peakH=k24;}
        }
        var bx0=x+uCp,bw=Math.max(24,blk.innerW),by0=uCy+Math.round(38*s)+blk.hdrExtra,bh=Math.max(24,uCh-Math.round(66*s)-blk.hdrExtra),slotW=bw/24,hoveredHour=null;
        for(var hr=0;hr<24;hr++){
          var hSec=Number(h24[hr])||0,hTrk=Number(h24t[hr])||0;
          var barW=Math.max(2,slotW-Math.max(1,slotW*0.24)),barX=bx0+slotW*hr+(slotW-barW)/2;
          var barH=hSec>0?Math.max(Math.round(4*s),Math.round(bh*hSec/Math.max(1,maxHSec))):Math.max(2,Math.round(2*s));
          var barY=by0+bh-barH;
          var hHot=(typeof my!=='number'||(my>=top&&my<end))&&hv(bx0+slotW*hr,by0,bx0+slotW*(hr+1),by0+bh);
          var barCol=hSec>0?(hHot?(COL.greenHover||COL.green):COL.green):COL.line;
          var barRad=Math.min(Math.round(3*s),barW/2,barH/2);
          if(barW>=4&&barH>=4)ssFillContinuousRect(g,barX,barY,barW,barH,barRad,barRad,barCol);
          else g.FillSolidRect(barX,barY,Math.max(1,barW),barH,barCol);
          var hhx0=bx0+slotW*hr,hhy0=Math.max(top,by0),hhx1=bx0+slotW*(hr+1),hhy1=Math.min(end,by0+bh);
          if(hhy1>hhy0&&hhx1>hhx0)HB_STATS.push({x0:hhx0,y0:hhy0,x1:hhx1,y1:hhy1,hoverOnly:true,hourBucket:hr,seconds:hSec,tracks:hTrk,label:String(hr).padStart(2,'0')+'时'});
          if(hHot)hoveredHour={h:hr,sec:hSec,tracks:hTrk,x:barX+barW/2,barY:barY};
        }
        var ticks=[0,6,12,18,23],tickY=by0+bh+Math.round(4*s),tickW=Math.min(Math.round(24*s),Math.max(12,Math.floor(bw/5)));
        for(var ti=0;ti<ticks.length;ti++){
          var tk=ticks[ti],tkX=Math.max(bx0,Math.min(bx0+bw-tickW,Math.round(bx0+slotW*(tk+0.5)-tickW/2)));
          tC(g,String(tk).padStart(2,'0'),FONT.plSub,COL.text3,tkX,tickY,tickW,Math.round(18*s));
        }
        var peakText=maxHSec>0?('高峰 '+String(peakH).padStart(2,'0')+':00 · '+ssStatsTime(maxHSec)):'暂无时段数据';
        var hdrRight=hoveredHour?(String(hoveredHour.h).padStart(2,'0')+':00 · '+ssStatsTime(hoveredHour.sec)+' · '+hoveredHour.tracks+' 首'):peakText;
        ssDrawCardHeader(g,x+uCp,uCy+Math.round(8*s),blk.innerW,'24 小时听歌时段分布',hdrRight,hoveredHour?accInk2:subInk2,s,blk.stacked);
        if(hoveredHour){
          var uTipW=Math.min(blk.innerW,Math.round(206*s)),uTipH=Math.round(24*s);
          var uTipX=Math.max(bx0,Math.min(bx0+bw-uTipW,Math.round(hoveredHour.x-uTipW/2)));
          var uTipY=Math.max(uCy+Math.round(34*s)+blk.hdrExtra,Math.min(by0+bh-uTipH-Math.round(4*s),hoveredHour.barY-uTipH-Math.round(6*s)));
          ssFillContinuousRect(g,uTipX,uTipY,uTipW,uTipH,rSm,rSm,COL.popup||COL.base);
          if(typeof strokeRound==='function')strokeRound(g,uTipX,uTipY,uTipW,uTipH,rSm,1,COL.line);
          tC(g,hdrRight,FONT.plSub,COL.text,uTipX+Math.round(6*s),uTipY,Math.max(1,uTipW-Math.round(12*s)),uTipH);
        }
      }else if(blk.kind==='topArtists'){
        var aCh=blk.h-Math.round(12*s),aCy=y+Math.round(4*s),aCp=blk.cp;
        ssFillContinuousRect(g,x,aCy,w,aCh,rLg,rLg,COL.elev);
        if(typeof strokeRound==='function')strokeRound(g,x,aCy,w,aCh,rLg,1,COL.line);
        ssDrawCardHeader(g,x+aCp,aCy+Math.round(8*s),blk.innerW,'Top 5 歌手占比',spanLabel+'有效时长占比',mutedInk2,s,blk.stacked);
        if(!blk.items.length){
          tL(g,spanLabel+'暂无歌手收听记录',FONT.plSub,subInk2,x+aCp,aCy+Math.round(38*s)+blk.hdrExtra,blk.innerW,Math.round(22*s));
        }else{
          var aRowH=Math.round(38*s),aStartY=aCy+Math.round(38*s)+blk.hdrExtra,aNumW=Math.min(Math.round(20*s),Math.max(10,Math.floor(blk.innerW*0.18))),aBarH=Math.max(4,Math.round(5*s));
          for(var ari=0;ari<blk.items.length;ari++){
            var itemA=blk.items[ari],ry=aStartY+ari*aRowH,rtx=x+aCp+aNumW+Math.round(8*s),rtw=Math.max(1,x+w-aCp-rtx);
            var pctStr=Math.round(Math.max(0,Math.min(1,itemA.share||0))*100)+'% · '+ssStatsTime(itemA.seconds);
            tL(g,String(ari+1),FONT.rowNum,ari<3?accInk2:subInk2,x+aCp,ry,aNumW,Math.round(20*s));
            var pctMeas=typeof ssMeasureText==='function'?Math.ceil(ssMeasureText(g,pctStr,FONT.plSub,Math.round(20*s)))+Math.round(6*s):Math.floor(rtw*0.48);
            var pctW=Math.min(Math.floor(rtw*0.56),Math.max(Math.round(72*s),pctMeas));
            var artNameW=Math.max(Math.round(36*s),rtw-pctW-Math.round(6*s));
            if(artNameW+pctW>rtw)pctW=Math.max(1,rtw-artNameW);
            tL(g,itemA.artist,FONT.pl,COL.text,rtx,ry,Math.max(1,artNameW),Math.round(20*s));
            rightText(g,pctStr,FONT.plSub,subInk2,rtx+rtw-pctW,ry,Math.max(1,pctW),Math.round(20*s));
            var bTrackY=ry+Math.round(24*s),bFillW=itemA.share>0?Math.max(aBarH,Math.round(rtw*Math.max(0,Math.min(1,itemA.share)))):0;
            if(typeof ssFillCapsule==='function'){
              ssFillCapsule(g,rtx,bTrackY,rtw,aBarH,COL.seekbg);
              if(bFillW>0)ssFillCapsule(g,rtx,bTrackY,bFillW,aBarH,COL.green);
            }else{
              g.FillSolidRect(rtx,bTrackY,rtw,aBarH,COL.seekbg);
              if(bFillW>0)g.FillSolidRect(rtx,bTrackY,bFillW,aBarH,COL.green);
            }
          }
        }
      }else if(blk.kind==='periodSummary'){
        tL(g,'所选日期 · 有效 '+o.plays+' 次 · '+o.unique+' 首曲目',FONT.plSub,subInk2,x,y+Math.round(10*s),w,Math.round(22*s));
      }else if(blk.kind==='trend'){
        var ch=blk.h-Math.round(12*s),cy=y+Math.round(4*s),cp=blk.cp;
        ssFillContinuousRect(g,x,cy,w,ch,rLg,rLg,COL.elev);
        if(typeof strokeRound==='function')strokeRound(g,x,cy,w,ch,rLg,1,COL.line);
        var trTitleW=blk.stacked?blk.innerW:Math.min(Math.round(160*s),Math.floor(blk.innerW*0.52));
        tL(g,'每日收听时长',FONT.sect,COL.text,x+cp,cy+Math.round(8*s),trTitleW,Math.round(22*s));
        var trTipX=blk.stacked?(x+cp):(x+cp+trTitleW+Math.round(8*s)),trTipY=blk.stacked?(cy+Math.round(29*s)):(cy+Math.round(8*s)),trTipW=blk.stacked?blk.innerW:Math.max(0,x+w-cp-trTipX);
        ssDrawStatsTrend(g,x+cp,cy+Math.round(36*s)+blk.hdrExtra,blk.innerW,Math.max(16,ch-Math.round(48*s)-blk.hdrExtra),o.daily,trTipX,trTipY,trTipW,blk.stacked);
      }else if(blk.kind==='heading'){
        tL(g,blk.label,FONT.sect2,COL.text,x,y+Math.round(10*s),w,Math.round(24*s));
      }else if(blk.kind==='empty'){
        tL(g,blk.label,FONT.plSub,subInk2,x,y+Math.round(8*s),w,Math.round(22*s));
      }else{
        var barH=Math.max(3,Math.round(4*s)),numW=Math.round(26*s),tx=x+numW+Math.round(8*s),tw=Math.max(1,right-tx);
        rightText(g,String(blk.idx),FONT.rowNum,blk.idx<=3?accInk2:subInk2,x,y+Math.round(4*s),numW,Math.round(22*s));
        var metaMeas=typeof ssMeasureText==='function'?Math.ceil(ssMeasureText(g,blk.meta,FONT.plSub,Math.round(22*s)))+Math.round(6*s):Math.floor(tw*0.44);
        var metaW=Math.min(Math.floor(tw*0.58),Math.max(Math.round(76*s),metaMeas));
        var rowTitleW=Math.max(Math.round(36*s),tw-metaW-Math.round(6*s));
        if(rowTitleW+metaW>tw)metaW=Math.max(1,tw-rowTitleW);
        tL(g,blk.title,FONT.pl,COL.text,tx,y+Math.round(4*s),Math.max(1,rowTitleW),Math.round(22*s));
        rightText(g,blk.meta,FONT.plSub,subInk2,tx+tw-metaW,y+Math.round(4*s),Math.max(1,metaW),Math.round(22*s));
        var trackY=y+Math.round(31*s),fillW=Math.max(barH,Math.round(tw*Math.max(0,Math.min(1,blk.frac))));
        if(typeof ssFillCapsule==='function'){
          ssFillCapsule(g,tx,trackY,tw,barH,COL.seekbg);
          if(blk.frac>0)ssFillCapsule(g,tx,trackY,fillW,barH,COL.green);
        }else{
          g.FillSolidRect(tx,trackY,tw,barH,COL.seekbg);
          if(blk.frac>0)g.FillSolidRect(tx,trackY,fillW,barH,COL.green);
        }
      }
    });
  }else{
    var q=data.progress;
    if(!q){
      var msg=data.smart?'当前没有播放来源':'当前未启用智能随机';
      var ecY=top+Math.round(12*s),ecW=Math.min(w,Math.round(440*s)),ecH=Math.round(76*s);
      ssFillContinuousRect(gr,x,ecY,ecW,ecH,rLg,rLg,COL.elev);
      if(typeof strokeRound==='function')strokeRound(gr,x,ecY,ecW,ecH,rLg,1,COL.line);
      tL(gr,msg,FONT.sect2,COL.text,x+Math.round(18*s),ecY+Math.round(24*s),ecW-Math.round(36*s),Math.round(28*s));
      return;
    }
    var pct=Math.round(q.attempted*100/Math.max(1,q.total));
    var covStacked=Math.max(1,w-Math.round(32*s))<Math.round(460*s);
    var pBlocks=[
      {kind:'coverage',stacked:covStacked,h:Math.round((covStacked?134:112)*s)},
      {kind:'pair',title:'当前偏好',val:'频率 '+q.point.x.toFixed(2)+' · 风格 '+q.point.y.toFixed(2),h:Math.round(68*s)},
      {kind:'dist',title:'前 8 首待播分布',sub:'当前队列 · 与上方历史日期范围无关',counts:q.first,h:Math.round(92*s)},
      {kind:'dist',title:'全部剩余歌曲分布',sub:ssStatsDistribution(q.distribution),counts:q.distribution,h:Math.round(86*s)}
    ];
    ssDrawStatsBlocks(gr,r,top,end,pBlocks,function(g,blk,y){
      var cy=y+Math.round(6*s),ch=blk.h-Math.round(12*s),cp=Math.round(16*s);
      ssFillContinuousRect(g,x,cy,w,ch,rLg,rLg,COL.elev);
      if(typeof strokeRound==='function')strokeRound(g,x,cy,w,ch,rLg,1,COL.line);
      if(blk.kind==='coverage'){
        var freeStrat=q.strategy==='free';
        var radioTitle=q.source==='__smartshuffle_radio__'&&typeof ssState!=='undefined'&&ssState&&ssState.radio&&ssState.radio.title?('相似电台 · '+ssState.radio.title):'';
        var smartTitle=q.source==='__smartshuffle_smart__'&&typeof ssState!=='undefined'&&ssState&&ssState.smart_collection&&ssState.smart_collection.title?('智能合集 · '+ssState.smart_collection.title):'';
        tL(g,'播放来源 · '+(radioTitle||smartTitle||(q.source==='__smartshuffle_radio__'?'相似电台':q.source==='__smartshuffle_smart__'?'智能合集':isHiddenPl(q.source)?'临时歌曲列表':q.source)),FONT.plSub,subInk2,x+cp,cy+Math.round(12*s),w-cp*2,Math.round(20*s));
        var covInnerW=Math.max(1,w-cp*2);
        var covDetail=freeStrat?('冷却 '+(q.cooldown||25)+' 首平滑回归 · 歌单共 '+q.total+' 首'):(q.attempted+' / '+q.total+' 首已尝试 · 剩余 '+q.remaining+' 首');
        if(blk.stacked){
          tL(g,freeStrat?'自由偏好模式':('本轮覆盖 '+pct+'%'),FONT.sect2,COL.text,x+cp,cy+Math.round(34*s),covInnerW,Math.round(26*s));
          tL(g,covDetail,FONT.plSub,subInk2,x+cp,cy+Math.round(62*s),covInnerW,Math.round(20*s));
        }else{
          var covTitleW=Math.min(Math.round(180*s),Math.floor(covInnerW*0.48));
          var covRx=x+cp+covTitleW+Math.round(6*s),covRw=Math.max(0,x+w-cp-covRx);
          tL(g,freeStrat?'自由偏好模式':('本轮覆盖 '+pct+'%'),FONT.sect2,COL.text,x+cp,cy+Math.round(34*s),covRw>=40?covTitleW:covInnerW,Math.round(26*s));
          if(covRw>=40)rightText(g,covDetail,FONT.plSub,subInk2,covRx,cy+Math.round(38*s),covRw,Math.round(20*s));
        }
        var barY=cy+ch-Math.round(22*s),barH=Math.max(6,Math.round(7*s)),barW=w-cp*2;
        if(typeof ssFillCapsule==='function'){
          ssFillCapsule(g,x+cp,barY,barW,barH,COL.seekbg);
          if(freeStrat||pct>0)ssFillCapsule(g,x+cp,barY,Math.max(barH,Math.round(barW*(freeStrat?100:pct)/100)),barH,COL.green);
        }
      }else if(blk.kind==='pair'){
        tL(g,blk.title,FONT.plSub,subInk2,x+cp,cy+Math.round(10*s),w-cp*2,Math.round(18*s));
        tL(g,blk.val,FONT.sect,COL.text,x+cp,cy+Math.round(30*s),w-cp*2,Math.round(22*s));
      }else{
        tL(g,blk.title,FONT.sect,COL.text,x+cp,cy+Math.round(12*s),w-cp*2,Math.round(22*s));
        tL(g,ssStatsDistribution(blk.counts),FONT.plSub,subInk2,x+cp,cy+Math.round(36*s),w-cp*2,Math.round(18*s));
        var sum=Math.max(1,(blk.counts[0]||0)+(blk.counts[1]||0)+(blk.counts[2]||0));
        var dBarY=cy+ch-Math.round(18*s),dBarH=Math.max(6,Math.round(6*s)),dBarW=w-cp*2;
        var w0=Math.round(dBarW*(blk.counts[0]||0)/sum),w1=Math.round(dBarW*(blk.counts[1]||0)/sum);
        if(typeof ssFillCapsule==='function'){
          ssFillCapsule(g,x+cp,dBarY,dBarW,dBarH,COL.seekbg);
          if(w0+w1>0)ssFillCapsule(g,x+cp,dBarY,Math.max(dBarH,w0+w1),dBarH,typeof ssAccent==='function'?ssAccent(130):COL.text2);
          if(w0>0)ssFillCapsule(g,x+cp,dBarY,Math.max(dBarH,w0),dBarH,COL.green);
        }else{
          var w2=Math.max(0,dBarW-w0-w1);
          g.FillSolidRect(x+cp,dBarY,w0,dBarH,COL.green);
          g.FillSolidRect(x+cp+w0,dBarY,w1,dBarH,typeof ssAccent==='function'?ssAccent(130):COL.text2);
          g.FillSolidRect(x+cp+w0+w1,dBarY,w2,dBarH,COL.seekbg);
        }
      }
    });
  }
}
function ssStatsDistribution(counts){
  return '未听 '+counts[0]+' 首 · 1 次 '+counts[1]+' 首 · 2 次及以上 '+counts[2]+' 首';
}
function ssDrawStatsTrend(gr,x,y,w,h,daily,tipX,tipY,tipW,stacked){
  var end=new Date(ssStats.to+'T12:00:00'),start=new Date(ssStats.from+'T12:00:00');
  var today=new Date(),lastDate=new Date(today.getFullYear(),today.getMonth(),today.getDate(),12);
  if(end>lastDate)end=lastDate;
  var days=[],axisStart=new Date(end.getTime());axisStart.setDate(axisStart.getDate()-89);
  if(start<axisStart)start=axisStart;
  for(var d=new Date(start.getTime());d<=end;d.setDate(d.getDate()+1)){
    var date=ssStatsDate(d);
    days.push({date:date,seconds:daily[date]||0});
  }
  if(!days.length)return;
  var max=Math.max(1,...days.map(function(d){return d.seconds;})),bar=w/days.length,hovered=null;
  for(var i=0;i<days.length;i++){
    var sec=days[i].seconds,bh=sec?Math.max(4,Math.round(h*sec/max)):2,bx=x+bar*i,bw=Math.max(2,bar-Math.max(1,bar*.22));
    var isHot=hv(bx,y,bx+bar,y+h);
    if(isHot)hovered=days[i];
    var col=sec?(isHot?COL.greenHover:COL.green):COL.line;
    if(bw>=4&&bh>=4)ssFillContinuousRect(gr,bx,y+h-bh,bw,bh,Math.min(3,bw/2),Math.min(3,bh/2),col);
    else gr.FillSolidRect(bx,y+h-bh,Math.max(1,bw),bh,col);
  }
  if(hovered&&tipW>=24){
    var tipDraw=stacked?tL:(typeof tRE==='function'?tRE:(typeof tR==='function'?tR:tL));
    tipDraw(gr,hovered.date+' · '+ssStatsTime(hovered.seconds),FONT.plSub,COL.accentText||COL.green,tipX,tipY,tipW,Math.round(22*ssDensity));
  }
}
function ssDrawStatsBlocks(gr,r,top,bottom,blocks,draw){
  var height=bottom-top,totalH=0,ys=[];
  for(var i=0;i<blocks.length;i++){ys.push(totalH);totalH+=blocks[i].h;}
  ssStatsMax=Math.max(0,totalH-height);
  ssStatsScroll=clampPx(ssStatsScroll,ssStatsMax);ssStatsScrollT=clampPx(ssStatsScrollT,ssStatsMax);
  if(height<=0||!blocks.length)return;
  var layer=ssBeginViewport('stats-list',gr,r.x,top,r.w,height),off=Math.round(ssStatsScroll);
  try{
    for(var j=0;j<blocks.length;j++){
      var y=top+ys[j]-off;
      if(y>=bottom)break;
      if(y+blocks[j].h<=top)continue;
      draw(layer.gr,blocks[j],y);
    }
  }finally{layer.finish();}
  drawScrollbar(gr,r.x+r.w-10,top,height,ssStatsScroll,ssStatsMax,height,totalH,[r.x,top,r.x+r.w,bottom]);
}
function ssDrawStatsRows(gr,r,top,bottom,count,rh,draw,noRule){
  var height=bottom-top;
  ssStatsMax=Math.max(0,count*rh-height);
  ssStatsScroll=clampPx(ssStatsScroll,ssStatsMax);ssStatsScrollT=clampPx(ssStatsScrollT,ssStatsMax);
  if(height<=0||!count)return;
  var layer=ssBeginViewport('stats-list',gr,r.x,top,r.w,height),off=Math.round(ssStatsScroll);
  try{
    for(var i=Math.floor(off/rh);i<count;i++){
      var y=top+i*rh-off;if(y>=bottom)break;
      draw(layer.gr,i,y,rh);
      if(!noRule)layer.gr.DrawLine(r.x+16,y+rh-1,r.x+r.w-16,y+rh-1,1,COL.line);
    }
  }finally{layer.finish();}
  drawScrollbar(gr,r.x+r.w-10,top,height,ssStatsScroll,ssStatsMax,height,count*rh,[r.x,top,r.x+r.w,bottom]);
}
