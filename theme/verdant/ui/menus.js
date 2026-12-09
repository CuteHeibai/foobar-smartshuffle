/* Dark in-panel menus retain the original SDK command tree, including plugin commands. */
var ssPopup=null,SS_MENU_HB=[],ssPopupHover='',ssPopupSerial=0,ssMenuPollTimer=0,ssMenuLeaveTimer=0,ssPopupAnimTimer=0;
var ssPopupOpenT=1,ssPopupClosing=null,ssPopupDirtyRect=null;
function ssStopPopupAnim(){
  if(ssPopupAnimTimer){try{window.ClearTimeout(ssPopupAnimTimer);}catch(e){}ssPopupAnimTimer=0;}
  if(typeof ssAnimUnregister==='function'){
    ssAnimUnregister('popup:open');
    for(var d=0;d<6;d++)ssAnimUnregister('popup:hover:'+d);
  }
}
function ssDropClosingPopup(){
  if(typeof ssAnimUnregister==='function')ssAnimUnregister('popup:close');
  if(ssPopupClosing&&ssPopupClosing.img&&typeof ssPopupClosing.img.Dispose==='function'){
    try{ssPopupClosing.img.Dispose();}catch(e){}
  }
  ssPopupClosing=null;
}
function ssPaddedPopupRect(rect){
  if(!rect||rect.w<=0||rect.h<=0)return null;
  var pad=SS_SUBMENU_EDGE+4;
  var x=Math.max(0,Math.floor(rect.x)-pad),y=Math.max(0,Math.floor(rect.y)-pad);
  var r=Math.min(W,Math.ceil(rect.x+rect.w)+pad),b=Math.min(H,Math.ceil(rect.y+rect.h)+pad);
  return (r>x&&b>y)?{x:x,y:y,w:r-x,h:b-y}:null;
}
function ssPopupUnionRect(){
  if(!ssPopup||!ssPopup.levels)return null;
  var u=null,first=ssPopupFirstVisible();
  for(var d=first;d<ssPopup.levels.length;d++){
    var pr=ssPaddedPopupRect(ssPopup.levels[d].rect);
    if(!pr)continue;
    if(!u)u={x:pr.x,y:pr.y,w:pr.w,h:pr.h};
    else{
      var right=Math.max(u.x+u.w,pr.x+pr.w),bottom=Math.max(u.y+u.h,pr.y+pr.h);
      u.x=Math.min(u.x,pr.x);u.y=Math.min(u.y,pr.y);u.w=right-u.x;u.h=bottom-u.y;
    }
  }
  return u;
}
function ssRepaintPopupRect(rect){
  var pr=rect&&rect.w>0&&rect.h>0?ssPaddedPopupRect(rect):ssPopupUnionRect();
  if(!pr||typeof window==='undefined'||typeof window.RepaintRect!=='function'){
    if(typeof repaintAll==='function')repaintAll();
    return;
  }
  ssPopupDirtyRect=pr;
  window.RepaintRect(pr.x,pr.y,pr.w,pr.h,false);
}
function ssSchedulePopupAnim(){
  if(ssPopupAnimTimer||!ssPopup||(typeof ssReducedMotion!=='undefined'&&ssReducedMotion))return;
  ssPopupAnimTimer=window.SetTimeout(function(){ssPopupAnimTimer=0;if(ssPopup)repaintAll();},16);
}
function ssMenuKeepOpen(){if(ssMenuLeaveTimer)window.ClearTimeout(ssMenuLeaveTimer);ssMenuLeaveTimer=0;}
function ssMenuLeave(){
  // Menus close by click or Escape, never by pointer travel.
}
function ssShowPopup(items,x,y,token,nativeMenu,kind,anchor,below){
  ssMenuKeepOpen();ssStopPopupAnim();ssDropClosingPopup();ssPopupDirtyRect=null;
  if(typeof ssDropPopupImage==='function')ssDropPopupImage();
  var now=Date.now();
  ssPopupRestore=false;ssPopup={serial:++ssPopupSerial,x:x,y:y,token:token||'',nativeMenu:!!nativeMenu,kind:kind,openedAt:now,
    anchor:anchor,below:!!below,context:kind==='context',clickSubmenus:kind==='playback',levels:[{items:items,scroll:0,selected:-1,hover:-1,prevHover:-1,hoverT:1,openedAt:now}]};
  var animOn=typeof ssAnimSpring==='function'&&typeof ssAnimEnabled==='function'&&ssAnimEnabled();
  ssPopupOpenT=animOn?0:1;
  applyKeyMode();repaintAll();
  if(animOn){
    ssAnimSpring('popup:open',1,{from:0,omega:30,damping:0.85,epsilon:0.004,onUpdate:function(v){
      ssPopupOpenT=v;if(ssPopup)ssRepaintPopupRect(ssPopupUnionRect());
    },onDone:function(){
      ssPopupOpenT=1;if(ssPopup)ssRepaintPopupRect(ssPopupUnionRect());
    }});
  }
}
function ssStopMenuPoll(){if(ssMenuPollTimer)window.ClearInterval(ssMenuPollTimer);ssMenuPollTimer=0;}
function ssClosePopup(){
  ssMenuKeepOpen();ssStopMenuPoll();ssStopPopupAnim();ssPopupDirtyRect=null;
  var animClose=ssPopup&&!fsMode&&typeof ssSceneImage!=='undefined'&&ssSceneImage&&
    typeof ssAnimEase==='function'&&typeof ssAnimEnabled==='function'&&ssAnimEnabled()&&
    typeof gdi!=='undefined'&&gdi&&typeof gdi.CreateImage==='function';
  var closeRect=animClose?ssPopupUnionRect():null;
  if(animClose&&closeRect&&closeRect.w>0&&closeRect.h>0){
    try{
      var img=gdi.CreateImage(closeRect.w,closeRect.h),cg=img.GetGraphics();
      if(cg&&typeof cg.SetSmoothingMode==='function')cg.SetSmoothingMode(2);
      ssPopupOpenT=1;
      ssDrawPopup(cg,closeRect.x,closeRect.y);
      img.ReleaseGraphics(cg);
      ssDropClosingPopup();
      ssPopupClosing={img:img,rect:closeRect,t:1};
    }catch(e){ssDropClosingPopup();}
  }else ssDropClosingPopup();
  ssPopup=null;SS_MENU_HB=[];ssPopupOpenT=1;
  ssPopupRestore=!fsMode&&!!ssSceneImage&&!ssPopupClosing;
  if(typeof ssDropPopupImage==='function')ssDropPopupImage();
  applyKeyMode();
  if(ssPopupClosing){
    var cr=ssPopupClosing.rect;
    ssAnimEase('popup:close',0,80,{from:1,zone:'rect',rect:cr,onUpdate:function(v){
      if(ssPopupClosing)ssPopupClosing.t=v;
    },onDone:function(){
      ssDropClosingPopup();
      if(!ssPopup&&(typeof ssModal==='undefined'||!ssModal)&&!fsMode&&ssSceneImage&&typeof window.RepaintRect==='function'){
        ssPopupRestore=true;window.RepaintRect(cr.x,cr.y,cr.w,cr.h,false);
      }
    }});
    if(typeof window.RepaintRect==='function')window.RepaintRect(cr.x,cr.y,cr.w,cr.h,false);
  }else repaintAll();
}
function ssSetContextTargets(rows){
  if(ssPopup)ssPopup.targets={w:W,h:H,rows:rows};
}
function ssDrawContextTargets(gr){
  var targets=ssPopup.targets;
  if(!targets||targets.w!==W||targets.h!==H)return;
  for(var i=0;i<targets.rows.length;i++){
    var row=targets.rows[i],w=row.x1-row.x0,h=row.y1-row.y0,rSm=typeof ssRad==='function'?ssRad('sm'):4;
    if(w<2||h<4)continue;
    ssFillContinuousRect(gr,row.x0,row.y0,w,h,rSm,rSm,COL.rowActive);
    if(h>8)gr.FillSolidRect(row.x0+2,row.y0+4,2,h-8,COL.green);
  }
}
function ssOpenNativeMenu(kind,args,x,y,extra,showExtra){
  if(kind==='main'&&args.root==='view'&&typeof ssAppearanceMenuItems==='function')
    extra=[{label:'外观',children:ssAppearanceMenuItems()},{separator:true}].concat(extra||[]);
  var pending=[{label:'正在读取菜单…',disabled:true}];
  ssShowPopup(showExtra?extra.concat([{separator:true}],pending):pending,x,y,'',true,kind);
  ssPopup.root=kind==='main'?args.root:'';
  ssPopup.extra=extra||[];
  ssPopup.showExtra=!!showExtra;
  var fields={kind:kind,keep_lyrics:true};for(var k in args)fields[k]=args[k];
  ssPopup.request=ssSend('menu_open',fields);
  if(!ssMenuPollTimer)ssMenuPollTimer=window.SetInterval(ssPoll,16);
}
function ssRewriteMainMenuItems(items,root){
  if(!Array.isArray(items)||typeof ssOpenSettings!=='function')return items;
  return items.map(function(item){
    if(!item)return item;
    var label=ssMenuLabel(item.label||'');
    if(item.children)return Object.assign({},item,{children:ssRewriteMainMenuItems(item.children,root)});
    if(root==='file'&&(label==='参数选项'||label==='Preferences')){
      return Object.assign({},item,{label:'设置',icon:'settings',run:function(){ssOpenSettings(false);}});
    }
    if(root==='playback'&&label==='插件设置…'){
      return Object.assign({},item,{run:function(){ssOpenSettings(false);}});
    }
    if(root==='playback'&&label==='检查更新…'){
      return Object.assign({},item,{run:function(){ssOpenSettings(true);}});
    }
    return item;
  });
}
function ssAcceptMenu(done,state){
  if(!ssPopup||!done||done.id!==ssPopup.request)return;
  ssStopMenuPoll();
  // Older components hide the lyrics child while resolving SDK menus.
  ssNativeLyricKey='';
  var result=state.response&&state.response.menu;
  ssPopup.token=result?result.token:'';
  var extras=ssPopup.extra||[],details=[];
  var handles=null;
  if(result&&ssPopup.context&&typeof ssResolveMediaTracks==='function'){
    var ids=done.tracks&&done.tracks.length?done.tracks:result.track_id?[result.track_id]:[];
    try{
      handles=ssResolveMediaTracks(ids);
      if(handles.Count)details.push({label:'补齐封面和歌手资料',run:function(){ssRefreshMedia(handles);}});
    }catch(e){console.log('Smart Shuffle metadata menu: '+String(e));}
  }
  if(result&&ssPopup.context&&result.track_id)details.push({label:'删除本地文件…',danger:true,run:function(){ssRecyclePrepare(result.track_id);}});
  var failure=[{label:(state.response&&state.response.message)||'菜单不可用',disabled:true}];
  var items=result?(ssPopup.context?ssTrackContextItems(result.items,extras,details):extras.concat(ssRewriteMainMenuItems(result.items,ssPopup.root))):
    ssPopup.showExtra?extras.concat([{separator:true}],failure):failure;
  if(result&&ssPopup.context&&handles&&handles.Count===1&&typeof ssOpenTrackInfo==='function'){
    var singleHandle=handles[0],menuToken=ssPopup.token;
    for(var pi=0;pi<items.length;pi++){
      if(items[pi]&&!items[pi].children&&items[pi].command!==undefined&&ssMenuLabel(items[pi].label)==='属性'){
        var nativeCmd=items[pi].command;
        items[pi]=Object.assign({},items[pi],{run:function(){ssOpenTrackInfo(singleHandle,function(){ssSend('menu_execute',{token:menuToken,command:nativeCmd});});}});
        break;
      }
    }
  }
  ssPopup.levels=[{items:items,scroll:0,selected:-1}];
}
function ssTrackContextItems(nativeItems,extra,details){
  var play=null,properties=null,items=extra.slice(0);
  var audio=[],files=[],info=[],extensions=[];
  for(var i=0;i<nativeItems.length;i++){
    var item=nativeItems[i],label=ssMenuLabel(item.label);
    if(item.separator)continue;
    if(!item.disabled&&item.command!==undefined&&!item.children){
      if(!play&&label==='播放'){play=Object.assign({},item,{primary:true});continue;}
      if(!properties&&label==='属性'){properties=item;continue;}
    }
    if(label==='添加到播放队列')audio.push(Object.assign({},item,{label:'添加到 foobar2000 播放队列'}));
    else if(['播放增益','转换','播放统计信息'].indexOf(label)>=0)audio.push(item);
    else if(['打开所在文件夹','文件操作','复制名称','复制'].indexOf(label)>=0)files.push(item);
    else if(['标签','封面工具','收集'].indexOf(label)>=0)info.push(item);
    else extensions.push(item);
  }
  var dangers=[];
  for(i=0;i<details.length;i++){
    if(details[i].danger)dangers.push(details[i]);
    else info.push(details[i]);
  }
  var more=[{label:'播放与音频',icon:'headphones',children:audio},{label:'文件与复制',icon:'folderOpen',children:files},
    {label:'标签与资料',icon:'tag',children:info},{label:'工具与扩展',icon:'tools',children:extensions}].filter(function(group){return group.children.length;});
  if(items.length&&items[items.length-1].separator)items.pop();
  if(play)items.splice(items.length&&items[0].heading?1:0,0,play);
  if(items.length>1&&(properties||more.length))items.push({separator:true});
  if(properties)items.push(properties);
  if(more.length)items.push({label:'音频、文件、标签与工具',children:more,drill:true});
  if(dangers.length){
    if(items.length)items.push({separator:true});
    for(i=0;i<dangers.length;i++)items.push(dangers[i]);
  }
  return items;
}
function ssPopupChoose(item){
  if(!ssPopup||!item||item.disabled||item.separator||item.heading)return;
  if(item.children)return;
  var token=ssPopup.token;ssClosePopup();
  if(item.run)item.run();else if(item.command!==undefined)ssSend('menu_execute',{token:token,command:item.command});
}
function ssMenuLabel(label){var text=String(label||'').replace(/&&/g,'\u0001').replace(/&/g,'').replace(/\u0001/g,'&').split('\t')[0];return typeof ssLocalLabel==='function'?ssLocalLabel(text):text;}
var SS_SUBMENU_EDGE=12,SS_SUBMENU_GAP=5;
function ssMenuIconColumn(items,scale){
  return items.some(function(item){return !!item.icon;})?Math.round(24*scale):0;
}
function ssPopupMenuWidth(gr,level,rh,scale,style,secondary){
  var items=level.items,width=level.drill?Math.max(200,level.drill.w):secondary?style.submenuWidth:style.minWidth;
  var leading=ssMenuIconColumn(items,scale);
  for(var i=0;i<items.length;i++)if(!items[i].separator){
    if(items[i].drill)width=Math.max(width,200);
    var item=items[i],font=item.primary||style.playback&&item.checked?style.primary:style.label;
    width=Math.max(width,Math.ceil(ssMeasureText(gr,ssMenuLabel(item.label),font,rh))+leading+Math.round((item.children||item.checked?54:34)*scale));
  }
  return Math.max(1,Math.min(width,Math.round(320*scale),W-2*(secondary?SS_SUBMENU_EDGE:8)));
}
function ssSubmenuSide(parent,width){
  var right=W-parent.x-parent.w,left=parent.x;
  if(right>=width+SS_SUBMENU_EDGE+SS_SUBMENU_GAP)return 1;
  if(left>=width+SS_SUBMENU_EDGE+SS_SUBMENU_GAP)return -1;
  return right>=left?1:-1;
}
function ssDrawSubmenuSurface(gr,x,y,w,h){
  if(typeof ssDrawPopoverSurface==='function'){ssDrawPopoverSurface(gr,x,y,w,h);return;}
  var radius=typeof ssRad==='function'?ssRad('lg'):12,density=Math.min(48,COL.shadow>>>24);
  for(var spread=SS_SUBMENU_GAP-1;spread>0;spread--){
    var alpha=Math.max(1,Math.round((SS_SUBMENU_GAP-spread)*density/44));
    ssFillContinuousRect(gr,x-spread,y+2-spread,w+2*spread,h+2*spread,radius+spread,radius+spread,ssAlpha(COL.shadow,alpha));
  }
  ssFillContinuousRect(gr,x,y,w,h,radius,radius,COL.popup);
  ssStrokeContinuousRect(gr,x+.5,y+.5,w-1,h-1,radius,radius,1,COL.line);
}
function ssPopupItemHeight(item,rowHeight,separatorHeight){
  return item.separator?separatorHeight:item.heading?Math.round(rowHeight*.8):rowHeight;
}
function ssDrawContextChevron(gr,x,y,direction,color,scale){
  scale=scale||1;
  var sz=Math.max(12,Math.round(13*scale));
  if(typeof drawIcon==='function'&&typeof STROKE_ICONS!=='undefined'&&STROKE_ICONS.chevronRight&&typeof gdi!=='undefined'&&gdi&&typeof gdi.LoadSVG==='function'){
    drawIcon(gr,direction<0?'chevronLeft':'chevronRight',color,Math.round(x-sz/2),Math.round(y-sz/2),sz,sz,sz);
    return;
  }
  var dx=2*direction*scale,dy=4*scale;
  gr.DrawLine(x-dx,y-dy,x+dx,y,1.5,color);
  gr.DrawLine(x+dx,y,x-dx,y+dy,1.5,color);
}
function ssPopupContains(rect,x,y){return rect&&x>=rect.x&&x<rect.x+rect.w&&y>=rect.y&&y<rect.y+rect.h;}
function ssPopupFirstVisible(){var last=ssPopup.levels.length-1;return ssPopup.levels[last].drill?last:0;}
function ssPopupHit(x,y){
  if(!ssPopup.context)return hit(SS_MENU_HB,x,y);
  for(var depth=ssPopup.levels.length-1;depth>=ssPopupFirstVisible();depth--)if(ssPopupContains(ssPopup.levels[depth].rect,x,y)){
    return SS_MENU_HB.find(function(box){return box.depth===depth&&inRect(x,y,box);});
  }
  return null;
}
function ssDrawContextScroll(gr,x,y,width,height,depth,step){
  var cx=Math.round(x+width/2),cy=Math.round(y+height/2),rSm=typeof ssRad==='function'?ssRad('sm'):4;
  if(mx>=x&&mx<x+width&&my>=y&&my<y+height)ssFillContinuousRect(gr,x+5,y,width-10,height,rSm,rSm,COL.rowHover);
  if(typeof drawIcon==='function'&&typeof STROKE_ICONS!=='undefined'&&STROKE_ICONS.chevronUp&&typeof gdi!=='undefined'&&gdi&&typeof gdi.LoadSVG==='function'){
    drawIcon(gr,step>0?'chevronUp':'chevronDown',COL.text2,x,y,width,height,Math.min(14,height));
  }else{
    gr.DrawLine(cx-4,cy+step*2,cx,cy-step*2,1.5,COL.text2);
    gr.DrawLine(cx,cy-step*2,cx+4,cy+step*2,1.5,COL.text2);
  }
  SS_MENU_HB.push({x0:x,y0:y,x1:x+width,y1:y+height,depth:depth,step:step});
}
function ssDrawPopup(gr,ox,oy){
  var offX=ox||0,offY=oy||0,recording=!ox&&!oy;
  if(recording)SS_MENU_HB=[];
  if(!ssPopup)return;
  var previous=null,context=ssPopup.context,playback=ssPopup.clickSubmenus,scale=Math.max(1,UISCALE);
  var winScale=(typeof R!=='undefined'&&R&&R.libraryScales&&R.libraryScales.nav)?R.libraryScales.nav:1;
  // Keep menu typography proportional to desktop UI: gentle scale on large monitors without giant 18px rows.
  var menuScale=playback?Math.max(1,Math.min(1.14,W/1440,H/900)):Math.max(1,Math.min(1.06,winScale));
  var uiScale=scale*menuScale;
  var baseLabel=FONT.pl||FONT.lib;
  var basePrimary=FONT.card||FONT.menuPrimary||baseLabel;
  var style={playback:playback,minWidth:playback?Math.round(224*menuScale):Math.round(184*menuScale),submenuWidth:Math.round(196*menuScale),
    primary:menuScale>1&&typeof ssFsFont==='function'?ssFsFont(basePrimary,menuScale):basePrimary,
    label:menuScale>1&&typeof ssFsFont==='function'?ssFsFont(baseLabel,menuScale):baseLabel};
  var rootRow=Math.max(34,Math.round(33*uiScale));
  var childRow=Math.max(32,Math.round(31*uiScale));
  var widths=ssPopup.levels.map(function(level,d){return ssPopupMenuWidth(gr,level,d?childRow:rootRow,uiScale,style,d>0);});
  var first=ssPopupFirstVisible();
  var contentBottom=context&&typeof R!=='undefined'&&R.barY>TBH+80?R.barY:H;
  var openT=recording?ssPopupOpenT:1;
  for(var d=first;d<ssPopup.levels.length;d++){
    var secondary=d>0,rh=secondary?childRow:rootRow,pad=Math.round(7*menuScale),inset=Math.round(13*menuScale),separator=Math.round(11*menuScale);
    var edge=secondary?SS_SUBMENU_EDGE:8,topBound=TBH+(secondary?SS_SUBMENU_EDGE:4);
    var limit=contentBottom-(secondary?SS_SUBMENU_EDGE:context&&contentBottom!==H?6:8);
    if(secondary&&playback&&ssPopup.anchor)limit=Math.min(limit,Math.floor(ssPopup.anchor.y0)-SS_SUBMENU_EDGE-8);
    var level=ssPopup.levels[d],items=level.items,total=pad*2,offsets=[],width=widths[d];
    var leading=ssMenuIconColumn(items,uiScale),iconSize=Math.min(rh-12,Math.round(15.5*uiScale));
    var header=level.drill?rh+5:0;
    for(var i=0;i<items.length;i++){
      offsets.push(total-pad*2);total+=ssPopupItemHeight(items[i],rh,separator);
    }
    var height=Math.max(1,Math.min(total+header,limit-topBound-8)),scrollBand=height<total+header&&height>rh+2*pad+36?18:0;
    var x=ssPopup.x,y=ssPopup.y;
    var side=1;
    if(secondary&&!level.drill){
      side=ssSubmenuSide(previous,width);
      x=side>0?previous.x+previous.w+SS_SUBMENU_GAP:previous.x-width-SS_SUBMENU_GAP;
      y=previous.anchor-pad-scrollBand;
    }
    if(!d&&ssPopup.anchor){
      x=ssPopup.anchor.x1-width;y=ssPopup.below?ssPopup.anchor.y1+8:ssPopup.anchor.y0-height-8;
    }
    if(level.drill){x=level.drill.x;y=level.drill.y;}
    else if(context&&!d){x+=4;y+=4;if(y+height>limit)y=ssPopup.y-height-4;}
    if(!d&&context&&x+width>W-edge)x=ssPopup.x-width-4;
    x=Math.round(Math.max(edge,Math.min(x,W-width-edge)));y=Math.round(Math.max(topBound,Math.min(y,limit-height)));
    var drawX=x-offX,drawY=y-offY;
    level.max=Math.max(0,total+header-height+scrollBand*2);level.scroll=Math.max(0,Math.min(level.scroll,level.max));level.rect={x:x,y:y,w:width,h:height};
    level.rowHeight=rh;level.offsets=offsets;level.visibleHeight=height-2*(pad+scrollBand)-header;
    var rItem=typeof ssRad==='function'?ssRad('sm'):6;
    // Animate open via offscreen bitmap (alpha 0->1, scale 0.95->1) so glyphs never twitch on subpixels.
    var animImg=null,tgr=gr,aMargin=SS_SUBMENU_EDGE;
    if(recording&&(openT!==1||(typeof ssAnimHas==='function'&&ssAnimHas('popup:open')))&&typeof gdi!=='undefined'&&gdi&&typeof gdi.CreateImage==='function'){
      try{
        animImg=gdi.CreateImage(width+aMargin*2,height+aMargin*2);
        tgr=animImg.GetGraphics();
        if(tgr&&typeof tgr.SetSmoothingMode==='function')tgr.SetSmoothingMode(2);
        drawX=aMargin;drawY=aMargin;
      }catch(e){animImg=null;tgr=gr;drawX=x-offX;drawY=y-offY;}
    }
    ssDrawSubmenuSurface(tgr,drawX,drawY,width,height);
    if(level.drill){
      var backY=drawY+pad;
      if(mx>=x&&mx<x+width&&my>=y+pad&&my<y+pad+rh)ssFillContinuousRect(tgr,drawX+5,backY,width-10,rh,rItem,rItem,COL.rowHover);
      ssDrawContextChevron(tgr,drawX+inset+4,Math.round(backY+rh/2),-1,COL.text,1.15*menuScale);
      tL(tgr,level.title,style.primary,COL.text,drawX+inset+16,backY,width-2*inset-16,rh);
      tgr.FillSolidRect(drawX+inset,backY+rh+2,width-inset*2,1,COL.line);
      if(recording)SS_MENU_HB.push({x0:x,y0:y+pad,x1:x+width,y1:y+pad+rh,depth:d,back:true});
    }
    var top=drawY+pad+header+scrollBand,bottom=drawY+height-pad-scrollBand,rowY=top-level.scroll,anchor=y;
    var hoverT=level.hoverT===undefined?1:level.hoverT;
    var baseHoverA=(COL.rowHover>>>24)&255;
    for(i=0;i<items.length;i++){
      var it=items[i],ih=ssPopupItemHeight(it,rh,separator);
      if(rowY>=top&&rowY+ih<=bottom){
        if(it.separator)tgr.FillSolidRect(drawX+inset,rowY+Math.floor(ih/2),width-2*inset,1,COL.line);
        else if(it.heading)tL(tgr,ssMenuLabel(it.label),FONT.plSub,COL.text2,drawX+inset,rowY,width-inset*2,ih);
        else{
          var current=playback&&it.checked;
          var isHot=!it.disabled&&(level.selected===i||level.hover===i);
          var isPrev=!it.disabled&&!isHot&&level.prevHover===i&&hoverT<1;
          if(current)ssFillContinuousRect(tgr,drawX+4,rowY,width-8,ih,rItem,rItem,COL.rowActive);
          else if(isHot){
            var hCol=(hoverT<1&&typeof ssAlpha==='function')?ssAlpha(COL.rowHover,Math.max(1,Math.round(baseHoverA*hoverT))):COL.rowHover;
            ssFillContinuousRect(tgr,drawX+4,rowY,width-8,ih,rItem,rItem,hCol);
          }else if(isPrev&&typeof ssAlpha==='function'){
            var pA=Math.round(baseHoverA*(1-hoverT));
            if(pA>1)ssFillContinuousRect(tgr,drawX+4,rowY,width-8,ih,rItem,rItem,ssAlpha(COL.rowHover,pA));
          }
          var color=it.disabled?COL.text3:it.danger?COL.dangerHover:current?COL.green:COL.text;
          if(it.icon)drawIcon(tgr,it.icon,it.disabled?COL.text3:current?COL.green:COL.text2,drawX+inset,rowY,iconSize,ih,iconSize);
          var rightPad=it.children||it.checked?Math.round(30*menuScale):inset;
          tL(tgr,ssMenuLabel(it.label),it.primary||current?style.primary:style.label,color,drawX+inset+leading,rowY,Math.max(1,width-inset-leading-rightPad),ih);
          if(it.children){
            var next=ssPopup.levels[d+1];
            var left=level.selected===i&&next&&!next.drill&&ssSubmenuSide(level.rect,widths[d+1])<0;
            ssDrawContextChevron(tgr,drawX+width-Math.round(16*menuScale),Math.round(rowY+ih/2),left?-1:1,it.disabled?COL.text3:COL.text2,menuScale);
          }else if(it.checked)drawIcon(tgr,'check',it.disabled?COL.text3:COL.green,drawX+width-Math.round(28*menuScale),rowY,Math.round(16*menuScale),ih,Math.min(iconSize,Math.round(14*menuScale)));
          var hitY=y+pad+header+scrollBand-level.scroll+(rowY-(top-level.scroll));
          if(recording)SS_MENU_HB.push({x0:x,y0:hitY,x1:x+width,y1:hitY+ih,depth:d,index:i,item:it});
        }
      }
      if(level.selected===i)anchor=y+pad+header+scrollBand-level.scroll+(rowY-(top-level.scroll));
      rowY+=ih;
    }
    if(scrollBand){
      if(level.scroll>0)ssDrawContextScroll(tgr,drawX,drawY+pad+header,width,scrollBand,d,1);
      if(level.scroll<level.max)ssDrawContextScroll(tgr,drawX,bottom,width,scrollBand,d,-1);
    }else{
      if(level.scroll>0){
        if(typeof drawIcon==='function'&&typeof STROKE_ICONS!=='undefined'&&STROKE_ICONS.chevronUp)drawIcon(tgr,'chevronUp',COL.text2,drawX,drawY,width,14,12);
        else tC(tgr,'⌃',FONT.pl,COL.text2,drawX,drawY-1,width,14);
      }
      if(level.scroll<level.max){
        if(typeof drawIcon==='function'&&typeof STROKE_ICONS!=='undefined'&&STROKE_ICONS.chevronDown)drawIcon(tgr,'chevronDown',COL.text2,drawX,drawY+height-14,width,14,12);
        else tC(tgr,'⌄',FONT.pl,COL.text2,drawX,drawY+height-14,width,14);
      }
    }
    if(animImg){
      animImg.ReleaseGraphics(tgr);
      var bw=width+aMargin*2,bh=height+aMargin*2,sc=0.95+0.05*openT;
      var dw=Math.max(1,Math.round(bw*sc)),dh=Math.max(1,Math.round(bh*sc));
      var dx=Math.round((x-aMargin)+(bw-dw)/2),dy=Math.round((y-aMargin)+(bh-dh)/2);
      var alpha=Math.max(0,Math.min(255,Math.round(255*openT)));
      if(alpha>2&&gr&&typeof gr.DrawImage==='function')gr.DrawImage(animImg,dx,dy,dw,dh,0,0,bw,bh,0,alpha);
      if(typeof animImg.Dispose==='function')try{animImg.Dispose();}catch(e){}
    }
    previous={x:x,y:y,w:width,anchor:anchor};
  }
}
function ssAnimatePopupHover(depth,level,prevIdx){
  level.prevHover=prevIdx;
  if(typeof ssAnimEase==='function'&&typeof ssAnimEnabled==='function'&&ssAnimEnabled()){
    level.hoverT=0;
    ssAnimEase('popup:hover:'+depth,1,80,{from:0,onUpdate:function(v){
      if(ssPopup&&ssPopup.levels[depth]===level){level.hoverT=v;ssRepaintPopupRect(level.rect);}
    },onDone:function(){
      if(ssPopup&&ssPopup.levels[depth]===level){level.hoverT=1;level.prevHover=-1;ssRepaintPopupRect(level.rect);}
    }});
  }else{
    level.hoverT=1;level.prevHover=-1;
    ssRepaintPopupRect(level.rect);
  }
}
function ssPopupMove(x,y){
  if(!ssPopup)return false;
  if(!fsMode&&ssPopup.root&&y<TBH&&typeof HB_MENU!=='undefined'){
    var title=hit(HB_MENU,x,y);if(title)return true;
  }
  var inside=ssPopup.levels.slice(ssPopupFirstVisible()).some(function(level){return ssPopupContains(level.rect,x,y);});
  if(inside)ssMenuKeepOpen();else ssMenuLeave();
  var h=ssPopupHit(x,y);if(!h||!h.item)return true;
  if(ssPopup.root||ssPopup.clickSubmenus){
    var hovered=ssPopup.levels[h.depth];
    if(hovered.hover!==h.index){var prevH=hovered.hover;hovered.hover=h.index;ssAnimatePopupHover(h.depth,hovered,prevH);}
    return true;
  }
  var level=ssPopup.levels[h.depth];if(level.selected===h.index||ssPopup.context&&h.item.disabled)return true;
  var prevSel=level.selected,hadChild=ssPopup.levels.length>h.depth+1;
  var willOpen=!!(h.item.children&&!h.item.disabled&&!h.item.drill&&!level.drill);
  level.selected=h.index;ssPopup.levels.length=h.depth+1;
  if(willOpen)ssPopup.levels.push({items:h.item.children,scroll:0,selected:-1,hover:-1,prevHover:-1,hoverT:1,openedAt:Date.now()});
  if(!hadChild&&!willOpen)ssAnimatePopupHover(h.depth,level,prevSel);
  else repaintAll();
  return true;
}
function ssPopupChild(level,item){
  var child={items:item.children,scroll:0,selected:-1,openedAt:Date.now()};
  if(ssPopup.context&&(item.drill||level.drill)&&level.rect){child.drill=level.drill||level.rect;child.title=ssMenuLabel(item.label);}
  return child;
}
function ssPopupExpand(h){
  if(h.item.disabled)return;
  var level=ssPopup.levels[h.depth],opened=level.selected===h.index&&ssPopup.levels.length>h.depth+1;
  ssPopup.levels.length=h.depth+1;level.selected=opened?-1:h.index;
  if(!opened)ssPopup.levels.push(ssPopupChild(level,h.item));repaintAll();
}
function ssPopupClick(x,y){if(!ssPopup)return false;
  var title=!fsMode&&ssPopup.root&&typeof HB_MENU!=='undefined'?hit(HB_MENU,x,y):null;
  if(title){if(title.root===ssPopup.root)ssClosePopup();else ssOpenNativeMenu('main',{root:title.root},title.mx,TBH);return true;}
  var h=ssPopupHit(x,y);
  if(h){if(h.back){ssPopup.levels.pop();repaintAll();}else if(h.step)ssPopupScroll(h.depth,h.step);else if(h.item.children)ssPopupExpand(h);else ssPopupChoose(h.item);}
  else if(!ssPopup.context||!ssPopup.levels.slice(ssPopupFirstVisible()).some(function(level){return ssPopupContains(level.rect,x,y);}))ssClosePopup();
  return true;
}
function ssPopupScroll(depth,step){
  var level=ssPopup.levels[depth],distance=ssPopup.context?3*(level.rowHeight||34):34;
  level.scroll=Math.max(0,Math.min(level.max||0,level.scroll-step*distance));
  ssPopup.levels.length=depth+1;repaintAll();
}
function ssPopupWheel(step){
  if(!ssPopup)return false;
  var depth=ssPopup.levels.length-1;
  if(ssPopup.context){for(var i=depth;i>=ssPopupFirstVisible();i--)if(ssPopupContains(ssPopup.levels[i].rect,mx,my)){depth=i;break;}}
  ssPopupScroll(depth,step);return true;
}
function ssPopupKey(key){
  if(!ssPopup)return false;
  if(key===27){ssClosePopup();return true;}
  var level=ssPopup.levels[ssPopup.levels.length-1];
  if(key===37&&ssPopup.levels.length>1){ssPopup.levels.pop();repaintAll();return true;}
  if(key===38||key===40){
    var step=key===38?-1:1,index=level.selected<0&&step<0?0:level.selected;
    for(var n=0;n<level.items.length;n++){index=(index+step+level.items.length)%level.items.length;if(!level.items[index].separator&&!level.items[index].disabled&&!level.items[index].heading)break;}
    if(n===level.items.length)return true;
    level.selected=index;
    if(level.offsets){
      var top=level.offsets[index],bottom=top+level.rowHeight;
      if(top<level.scroll)level.scroll=top;
      else if(bottom>level.scroll+level.visibleHeight)level.scroll=bottom-level.visibleHeight;
    }
    repaintAll();
  }else if(key===13||key===39){
    var item=level.items[level.selected];
    if(item&&item.children&&!item.disabled){ssPopup.levels.push(ssPopupChild(level,item));repaintAll();}else if(key===13)ssPopupChoose(item);
  }
  return true;
}
function ssActiveTrackId(){
  if(typeof NP!=='undefined'&&NP&&typeof ssTrackID==='function')return ssTrackID(NP);
  if(typeof ssResumeTrack==='function'){var r=ssResumeTrack();if(r&&r.id)return r.id;}
  return (typeof ssState!=='undefined'&&ssState&&(ssState.now_id||(ssState.resume&&ssState.resume.id)))||'';
}
function ssOpenNowPlayingMenu(x,y){
  var id=ssActiveTrackId();if(!id)return false;
  var extra=[{label:'播放相似歌曲（电台）',run:function(){if(typeof ssStartSimilarRadio==='function')ssStartSimilarRadio(id);else ssSend('play_similar',{track_id:id});}}];
  if(typeof ssPersonalEnabled==='function'&&ssPersonalEnabled()){
    var favOn=typeof ssTrackPersonalFlag==='function'?ssTrackPersonalFlag(id,'favorite'):!!(ssState&&ssState.personal&&ssState.personal.now_favorite);
    var laterOn=typeof ssTrackPersonalFlag==='function'?ssTrackPersonalFlag(id,'later'):!!(ssState&&ssState.personal&&ssState.personal.now_later);
    extra.push({separator:true});
    extra.push(favOn
      ?{label:'取消收藏',run:function(){ssPersonalSet('favorites',[id],false);}}
      :{label:'收藏',run:function(){ssPersonalSet('favorites',[id],true);}});
    extra.push(laterOn
      ?{label:'从稍后听移除',run:function(){ssPersonalSet('later',[id],false);}}
      :{label:'添加到稍后听',run:function(){ssPersonalSet('later',[id],true);}});
  }
  ssOpenNativeMenu('context',{track_id:id},x,y,extra,true);
  return true;
}
function ssShowPlaybackModes(x,y,anchor){
  var smart=!!(ssState&&ssState.enabled),update=ssState&&ssState.update;
  var items=[{label:'智能随机',icon:'shuffle',checked:smart,run:function(){ssSend('playback_mode',{mode:'smart'});}}];
  var orders=(ssState&&ssState.orders)||[{index:0},{index:1},{index:2}];
  var labels=['顺序播放','列表循环','单曲循环'],icons=['sequence','repeat','repeat1'];
  orders.forEach(function(order){
    var index=order.index;
    if(index<0||index>=labels.length)return;
    items.push({label:labels[index],icon:icons[index],checked:!!(ssState&&!smart&&ssState.native_order===index),
      run:function(){ssSend('playback_mode',{mode:'native',order:index});}});
  });
  items.push({separator:true},{label:'调整随机偏好…',icon:'equalizer',run:ssOpen});
  var activeId=ssActiveTrackId();
  if(activeId)items.push({label:'播放相似歌曲（电台）',icon:'sparkle',run:function(){if(typeof ssStartSimilarRadio==='function')ssStartSimilarRadio(activeId);else ssSend('play_similar',{track_id:activeId});}});
  if(smart)items.push({label:'重新开始一轮',icon:'refresh',run:function(){ssSend('restart');}});
  if(typeof ssStatsOpen==='function'&&ssState&&ssState.listening_stats)items.push({label:'聆听统计…',icon:'stats',run:ssStatsOpen});
  var hasUpdate=update&&update.available;
  items.push({separator:true},{label:hasUpdate?'插件 · 有更新':'插件',icon:'settings',children:[
    {label:'插件设置…',icon:'settings',run:function(){if(typeof ssOpenSettings==='function')ssOpenSettings(false);else ssSend('settings');}},
    {label:hasUpdate?'发现更新 '+update.release.version:'检查更新…',icon:'refresh',run:function(){if(typeof ssOpenSettings==='function')ssOpenSettings(true);else ssSend('update_open');}}
  ]});
  ssShowPopup(items,x,y,'',false,'playback',anchor);
}
