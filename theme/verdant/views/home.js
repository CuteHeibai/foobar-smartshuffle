/* Desktop home: local recommendation and a compact, responsive album shelf. */
var HB_HOME_LISTEN=null,HB_HOME_CONTINUE=null,HB_HOME_ALBUMS=null,ssHomeFocus='';
var ssHomeAlbumSource=null,ssHomeAlbums=[];
var SS_HOME_ALBUM_LIMIT=9;
var ssHomeLastId='',ssHomeAdvance=true;
var SS_HOME_LAST_PROPERTY='SmartShuffle: last featured album';
try{ssHomeLastId=window.GetProperty(SS_HOME_LAST_PROPERTY,'');}catch(e){}

var SS_HOME_HISTORY_PROPERTY='SmartShuffle: featured album history';
var ssHomeSeen=new Set();
try{ssHomeSeen=new Set(JSON.parse(window.GetProperty(SS_HOME_HISTORY_PROPERTY,'[]')));}catch(e){}
if(ssHomeLastId)ssHomeSeen.add(ssHomeLastId);

function ssPickHomeAlbum(ranked){
  var current=ranked.find(function(item){return item.id===ssHomeLastId;});
  if(!ssHomeAdvance&&current)return current;
  var candidates=ranked.filter(function(item){return !ssHomeSeen.has(item.id);});
  if(!candidates.length){
    ssHomeSeen.clear();
    candidates=ranked.length>1?ranked.filter(function(item){return item!==current;}):ranked;
  }
  var picked=candidates[Math.floor(Math.random()*candidates.length)];
  ssHomeAdvance=false;
  if(picked.id){
    ssHomeSeen.add(picked.id);
    ssHomeLastId=picked.id;
    try{
      window.SetProperty(SS_HOME_HISTORY_PROPERTY,JSON.stringify(Array.from(ssHomeSeen)));
      window.SetProperty(SS_HOME_LAST_PROPERTY,ssHomeLastId);
    }catch(e){}
  }
  return picked;
}

function ssAdvanceHomeRecommendation(){
  ssHomeAdvance=true;
  ssHomeAlbumSource=null;
  homeScroll=homeScrollT=0;
}

function ssHomeReleaseKey(title){
  return String(title||'').normalize('NFKC').trim().toLowerCase().replace(/\s*[\[(](?:disc|disk|cd)[ ._-]*\d+\s*[\])]\s*$/i,'');
}
var ssHomeNowTrack='',ssHomeNowRelease='';
function ssHomePlayingRelease(){
  if(!NP||typeof TF==='undefined')return '';
  var track=ssTrackID(NP);
  if(track!==ssHomeNowTrack){ssHomeNowTrack=track;ssHomeNowRelease=ssHomeReleaseKey(TF.album.EvalWithMetadb(NP));}
  return ssHomeNowRelease;
}

function ssHomeAlbumSelection(albums){
  if(ssHomeAlbumSource===albums)return ssHomeAlbums;
  ssHomeAlbumSource=albums;ssHomeAlbums=[];
  var artists=new Set(),titles=new Set();
  var ranked=albums.slice().sort(function(a,b){return (parseInt(b.year,10)||0)-(parseInt(a.year,10)||0);});
  if(ranked.length){
    var picked=ssPickHomeAlbum(ranked);
    ranked.splice(ranked.indexOf(picked),1);
    ranked.unshift(picked);
  }
  for(var album of ranked){
    if(ssHomeAlbums.length===SS_HOME_ALBUM_LIMIT)break;
    var title=ssHomeReleaseKey(album.album);
    if(artists.has(album.artist)||titles.has(title))continue;
    artists.add(album.artist);titles.add(title);ssHomeAlbums.push(album);
  }
  for(var album of ranked){
    if(ssHomeAlbums.length===SS_HOME_ALBUM_LIMIT)break;
    var title=ssHomeReleaseKey(album.album);
    if(titles.has(title))continue;
    titles.add(title);ssHomeAlbums.push(album);
  }
  return ssHomeAlbums;
}
function ssHomeActionAt(x,y){
  if(HB_HOME_LISTEN&&inRect(x,y,HB_HOME_LISTEN))return HB_HOME_LISTEN;
  if(HB_HOME_CONTINUE&&inRect(x,y,HB_HOME_CONTINUE))return HB_HOME_CONTINUE;
  return HB_HOME_ALBUMS&&inRect(x,y,HB_HOME_ALBUMS)?HB_HOME_ALBUMS:null;
}
function ssActivateHomeAction(target){
  if(target.act==='featured'){ssPlayCollection('play_album',[target.album]);return;}
  ssHomeFocus='';
  if(target.act==='listen'){ssOpenAlbum(target.album.id);repaintAll();return;}
  if(target.act==='import'){fb.AddFiles();return;}
  if(target.act==='albums'){view='albums';artScroll=artScrollT=0;}
  else{view='songs';songsScroll=songsScrollT=0;}
  repaintAll();
}
function ssHomeKey(key){
  if(view!=='home'||fsMode||drag||confirmDel||renameEdit||dupPrompt||rgPrompt||sgMenuOpen||plSortMenuOpen)return false;
  if(key!==9&&key!==13&&key!==27)return false;
  var actions=[];
  if(HB_HOME_CONTINUE)actions.push(HB_HOME_CONTINUE);
  if(HB_HOME_LISTEN)actions.push(HB_HOME_LISTEN);
  if(HB_HOME_ALBUMS)actions.push(HB_HOME_ALBUMS);
  var focused=actions.findIndex(function(target){return target.focus===ssHomeFocus;});
  if(key===13){if(focused<0)return false;ssActivateHomeAction(actions[focused]);return true;}
  if(key===27&&focused<0)return false;
  var backwards=key===9&&utils.IsKeyPressed(16);
  var next=backwards?(focused<0?actions.length-1:focused-1):focused+1;
  ssHomeFocus=key===9&&actions[next]?actions[next].focus:'';
  repaintMain();
  return !!ssHomeFocus;
}
function ssHomeFocusRing(gr,box,radius){
  if(ssHomeFocus===box.focus)ssStrokeContinuousRect(gr,box.x0-2,box.y0-2,box.x1-box.x0+4,box.y1-box.y0+4,radius,radius,1,COL.green);
}
// Keep the first history page independent of the user's position in the History view.
// Only keep album keys, and ignore replies for replaced sessions and older revisions.
var ssHomeHistoryKey='',ssHomeHistoryAlbums=[];
function ssHomeRecent(catalog){
  var p=typeof ssState!=='undefined'&&ssState&&ssState.personal;
  if(!p||!p.enabled||!p.history_enabled||!(p.history_count>0)||!catalog.albums.length||!catalog.byKey||typeof ssSend!=='function'){
    ssHomeHistoryKey='';ssHomeHistoryAlbums=[];return [];
  }
  var key=ssState.pid+':'+p.revision;
  if(ssHomeHistoryKey!==key){
    ssHomeHistoryKey=key;ssHomeHistoryAlbums=[];
    ssSend('personal_list',{kind:'history',offset:0,limit:50},function(reply){
      var page=reply&&reply.personal;
      if(ssHomeHistoryKey!==key||!page||page.kind!=='history'||page.revision!==p.revision)return;
      var ids=new Set();
      for(var row of page.items||[]){
        if(row.album&&row.artist)ids.add(JSON.stringify([row.artist.trim().toLowerCase(),row.album.trim().toLowerCase()]));
      }
      ssHomeHistoryAlbums=Array.from(ids);
      if(typeof view!=='undefined'&&view==='home'&&typeof repaintMain==='function')repaintMain();
    });
  }
  var recent=[];
  for(var id of ssHomeHistoryAlbums){
    var album=catalog.byKey.get(id);
    if(album&&album.named!==false)recent.push(album);
    if(recent.length===8)break;
  }
  return recent;
}
function ssDrawHomePrimary(gr,x,y,w,h,album){
  if(album){
    var s=ssDensity,hot=hv(x,y,x+w,y+h),icon=Math.round(16*s),gap=Math.round(7*s);
    var ink=COL.onAccentFill,face=FONT.action||FONT.pl,tw=Math.ceil(ssMeasureText(gr,'播放',face,h));
    var label=tw+gap+icon+Math.round(10*s)<=w,left=x+Math.round((w-icon-(label?tw+gap:0))/2);
    ssFillCapsule(gr,x,y,w,h,hot?COL.accentFillHover:COL.accentFill);
    drawIcon(gr,'play',ink,left,y,icon,h,icon);
    if(label)tC(gr,'播放',face,ink,left+icon+gap-4,y,tw+8,h);
    HB_HOME_CONTINUE={x0:x,y0:y,x1:x+w,y1:y+h,act:'featured'};
  }else HB_HOME_CONTINUE=ssDrawLabeledAction(gr,x,y,w,h,'浏览全部歌曲','search','browse');
  HB_HOME_CONTINUE.focus='primary';HB_HOME_CONTINUE.album=album;
  ssHomeFocusRing(gr,HB_HOME_CONTINUE,album?h/2:8);
}
function ssDrawHomeBanner(gr,x,y,w,h,album,s){
  var rad=Math.min(Math.floor(w/2),Math.floor(h/2),typeof ssRad==='function'?ssRad('lg',s):Math.round(12*s));
  var art=typeof getArt==='function'?getArt(album.handle):null;
  var tint=COL.accentMuted,base=typeof blend==='function'?blend(COL.base,tint,.62):tint;
  gr.FillGradRect(x,y,w,h,0,base,tint);
  if(art&&art.Width>0&&art.Height>0){
    // Trim printed edges and centre the visible detail. Draw the original cache entry directly,
    // avoiding a banner-sized copy (and mask) for every pixel of a resize gesture.
    var dw=Math.round(w*.66),dx=x+w-dw,k=Math.min(art.Width*.91/dw,art.Height/h);
    var sw=Math.max(1,Math.round(dw*k)),sh=Math.max(1,Math.round(h*k));
    var filter=typeof gr.SetInterpolationMode==='function';
    if(filter)gr.SetInterpolationMode(3);
    try{gr.DrawImage(art,dx,y,dw,h,Math.floor((art.Width-sw)/2),Math.floor((art.Height-sh)*.49),sw,sh,0,255);}
    finally{if(filter)gr.SetInterpolationMode(5);}
    gr.FillGradRect(x,y,w-dw+2,h,0,base,tint);
    gr.FillGradRect(dx+1,y,Math.ceil(dw*.53),h,0,tint,ssAlpha(tint,0));
  }
  if(!art&&w>=440*s&&typeof ssDrawIdleRecord==='function'&&typeof gr.DrawEllipse==='function'){
    var recordSize=Math.round(Math.min(h*.76,w*.24));
    ssDrawIdleRecord(gr,Math.round(x+w-recordSize-h*.16),Math.round(y+(h-recordSize)/2),recordSize);
  }
  // Mask only the four small outside corners against the flat page background.
  var path=ssContinuousRectPoints(x,y,w,h,rad,rad),n=path.length/4;
  for(var i=0;i<4;i++){
    var corner=path.slice(i*n,(i+1)*n);
    corner.push(i<2?x+w:x,i===1||i===2?y+h:y);
    gr.FillPolygon(COL.base,0,corner);
  }
  var pad=Math.min(Math.round(42*s),Math.max(Math.round(14*s),Math.round(w*.039)));
  var tx=x+pad,tw=Math.max(1,Math.round(w*(art ? .46 : .64))-pad),compact=h<184*s||w<500*s;
  var labelH=Math.round(22*s),titleH=Math.round((compact?32:46)*s),subH=Math.round(24*s);
  var buttonH=Math.round((compact?38:40)*s),gap=Math.round((compact?8:14)*s);
  var ty=y+Math.round((h-labelH-titleH-subH-buttonH-gap)/2);
  tL(gr,'今日推荐',FONT.meta,COL.text2,tx,ty,tw,labelH);ty+=labelH;
  tL(gr,album.album,compact?FONT.sect2:FONT.title,COL.text,tx,ty,tw,titleH);ty+=titleH;
  tL(gr,ssArtistName(album.artist),FONT.meta,COL.text2,tx,ty,tw,subH);ty+=subH+gap;
  ssDrawHomePrimary(gr,tx,ty,Math.min(tw,Math.round(106*s)),buttonH,album);
}
function drawHome(gr,r){
  HB_CARD=[];HB_HOME_LISTEN=HB_HOME_CONTINUE=HB_HOME_ALBUMS=null;SB=SBH=null;
  HOME_MAXROW=HOME_PLMAX=0;HOME_SHELF_Y0=HOME_SHELF_Y1=-1;
  var s=ssDensity,rSm=typeof ssRad==='function'?ssRad('sm',s):Math.round(4*s),bottom=r.y+r.h;
  var content=ssLibraryReadingRect(r),x=content.x,w=content.w,right=x+w;
  var bh=Math.round(38*s),bw=Math.min(w,Math.round(134*s)),titleH=Math.round(43*s),ty=r.y+Math.round(9*s);
  var catalog=getAlbumCatalog(),selection=ssHomeAlbumSelection(catalog.albums),hasAlbums=selection.length>0;
  var featured=r.h>=Math.round(285*s)&&w>=Math.round(180*s)?selection[0]:null;
  var recent=hasAlbums?ssHomeRecent(catalog):[],useRecent=recent.length>0,playingRelease=ssHomePlayingRelease();
  var limit=Math.max(5,Math.min(8,Math.floor(w/(230*s))));
  var listen=featured&&useRecent&&w>=840*s?recent[0]:null;
  if(listen&&listen===featured&&selection.length>1)featured=selection[1];
  var albums=useRecent?recent.slice(0,limit):selection.filter(function(album){
    return album!==featured&&(!playingRelease||ssHomeReleaseKey(album.album)!==playingRelease);
  }).slice(0,limit);
  if(featured&&catalog.albums.length===1&&featured.tracks&&featured.tracks.length)albums=[];
  var gap=Math.max(Math.round(14*s),Math.min(Math.round(30*s),Math.round(w*.025)));
  var cols=Math.max(1,Math.min(limit,Math.floor((w+gap)/(122*s+gap))));
  var size=Math.max(1,Math.min(Math.round(264*s),Math.floor((w-gap*(cols-1))/cols))),shelfX=x,shelfW=w;
  var cardH=size+ssAlbumLabelHeight(s,1),rowStep=cardH+Math.round(18*s);
  var headingH=Math.round(30*s),artY=r.y+Math.round(60*s);
  gr.FillSolidRect(r.x,r.y,r.w,r.h,COL.base);
  if(ty+titleH<=bottom&&(featured||w>=bw+70*s))tL(gr,'首页',FONT.title,COL.text,x,ty,featured?w:w-bw-10,titleH);
  if(featured){
    var inset=Math.min(Math.round(10*s),Math.floor((r.w-w)/2));
    var space=Math.max(Math.round(14*s),Math.min(Math.round(26*s),Math.round(r.h*.034)));
    var available=bottom-artY-space-headingH-Math.round(26*s)-cardH;
    var bannerH=Math.max(Math.round(144*s),Math.min(available,Math.round(w*.25),Math.round(r.h*.43)));
    if(selection.length<3||typeof getArt!=='function'||!getArt(featured.handle))bannerH=Math.min(bannerH,Math.round(182*s));
    var sideW=listen?Math.round(w*.35):0;
    ssDrawHomeBanner(gr,x-inset,artY,w+2*inset-(listen?sideW+gap:0),bannerH,featured,s);
    if(listen){
      var sx=right+inset-sideW,pad=Math.round(20*s),tx=sx+pad,tw=sideW-2*pad;
      var cy=artY+Math.round((bannerH-122*s)/2);
      ssFillContinuousRect(gr,sx,artY,sideW,bannerH,12*s,12*s,COL.elev);
      tL(gr,'继续收听',FONT.meta,COL.text2,tx,cy,tw,22*s);
      tL(gr,listen.album,FONT.sect2,COL.text,tx,cy+24*s,tw,30*s);
      tL(gr,ssArtistName(listen.artist),FONT.plSub,COL.text2,tx,cy+54*s,tw,22*s);
      HB_HOME_LISTEN=ssDrawLabeledAction(gr,tx,cy+86*s,tw,36*s,'打开最近专辑','album','listen');
      HB_HOME_LISTEN.focus='listen';HB_HOME_LISTEN.album=listen;ssHomeFocusRing(gr,HB_HOME_LISTEN,8*s);
    }
    artY+=bannerH+space;
  }else if(ty+bh<=bottom){
    ssDrawHomePrimary(gr,right-bw,ty,bw,bh,null);
    if(!hasAlbums&&typeof fb.AddFiles==='function'&&artY+bh+42*s<=bottom){
      tL(gr,'从本地音乐开始',FONT.sect2,COL.text,x,artY,w,30*s);
      HB_HOME_LISTEN=ssDrawLabeledAction(gr,x,artY+38*s,w,bh,'添加本地音乐','folderOpen','import');
      HB_HOME_LISTEN.focus='import';ssHomeFocusRing(gr,HB_HOME_LISTEN,8*s);
    }
  }
  var moving=typeof ssResizeAnimating==='function'&&ssResizeAnimating();
  var shelfEnd=right;
  var top=artY+headingH+Math.round(12*s),viewportH=bottom-top;
  if(viewportH<1)return;
  var tracks=!albums.length&&featured&&featured.tracks?featured.tracks:[];
  var trackH=typeof ssListRowHeight==='function'?ssListRowHeight(s):Math.round(54*s);
  var contentH=tracks.length?tracks.length*trackH:albums.length?Math.ceil(albums.length/cols)*rowStep-Math.round(18*s):Math.round(34*s);
  var maxPx=Math.max(0,contentH-viewportH);
  HOME_MAXROW=maxPx;homeScroll=clampPx(homeScroll,maxPx);homeScrollT=clampPx(homeScrollT,maxPx);
  var offset=Math.round(homeScroll),layer=maxPx||moving?ssBeginViewport('home-albums',gr,shelfX,top,shelfW,viewportH):null;
  var cardsGr=layer?layer.gr:gr;
  var leftEdge=false,rightEdge=false,topEdge=false,bottomEdge=false;
  try{
    for(var ti=Math.floor(offset/trackH);ti<tracks.length;ti++){
      var rowY=top+ti*trackH-offset;
      if(rowY>=bottom)break;
      var track=tracks[ti],y0=Math.max(top,rowY),y1=Math.min(bottom,rowY+trackH);
      if(hv(x,y0,right,y1))cardsGr.FillSolidRect(x,rowY,w,trackH,COL.rowHover);
      tL(cardsGr,String(ti+1),FONT.plSub,COL.text2,x,rowY,40*s,trackH);
      tL(cardsGr,track.title,FONT.pl,COL.text,x+40*s,rowY,Math.max(1,w-110*s),trackH);
      if(w>160*s)tR(cardsGr,track.dur==='?'?'':track.dur||'',FONT.plSub,COL.text2,right-66*s,rowY,66*s,trackH);
      HB_CARD.push({kind:'home-track',id:featured.id+':'+ti,track:track,x0:x,y0:y0,x1:right,y1:y1});
    }
    var count=albums.length;
    for(var i=moving?0:Math.floor(offset/rowStep)*cols;i<count;i++){
      var album=albums[i],key='album:'+album.id;
      var ax=shelfX+(cols===1?0:Math.round((i%cols)*(w-size)/(cols-1))),ay=top+Math.floor(i/cols)*rowStep-offset;
      if(moving){
        var pos=ssResizePosition(key,ax,ay);
        ax=pos.x;ay=pos.y;
      }
      if(ay>=bottom||ay+cardH<=top||ax>=right||ax+size<=shelfX)continue;
      leftEdge=leftEdge||ax<shelfX;rightEdge=rightEdge||ax+size>right;
      topEdge=topEdge||ay<top;bottomEdge=bottomEdge||ay+cardH>bottom;
      drawLibraryAlbumCard(cardsGr,ax,ay,size,album,top,bottom,shelfX,right);
    }
    if(!hasAlbums)tL(cardsGr,'还没有带专辑标签的歌曲',FONT.plSub,COL.text2,x,top-offset,w,Math.round(30*s));
  }finally{if(layer)layer.finish();}
  if(layer){
    var fade=Math.min(Math.round(18*s),Math.floor(viewportH/3)),clear=ssAlpha(COL.base,0);
    if(fade>0&&(offset>0||moving&&topEdge))gr.FillGradRect(shelfX,top,shelfW,fade,90,COL.base,clear);
    if(fade>0&&(offset<maxPx||moving&&bottomEdge))gr.FillGradRect(shelfX,bottom-fade,shelfW,fade,90,clear,COL.base);
    if(moving&&(leftEdge||rightEdge))ssResizeEdgeFade(gr,shelfX,top,shelfW,viewportH,leftEdge,rightEdge);
  }

  var linkW=hasAlbums?Math.min(Math.round(98*s),Math.floor(shelfW/2)):0;
  if(tracks.length)tL(gr,'专辑曲目',FONT.sect2,COL.text,shelfX,artY,shelfW-linkW,headingH);
  if(albums.length)tL(gr,useRecent?'最近播放':'专辑选览',FONT.sect2,COL.text,shelfX,artY,shelfW-linkW,headingH);
  if(linkW){
    var linkX=shelfEnd-linkW,linkY=artY;
    if(moving){
      var link=ssResizePosition('home-albums-link',linkX,linkY);
      linkX=Math.max(shelfX,Math.min(right-linkW,link.x));linkY=link.y;
    }
    HB_HOME_ALBUMS={x0:linkX,y0:linkY,x1:linkX+linkW,y1:linkY+headingH,act:'albums',focus:'albums'};
    var hot=hv(linkX,linkY,linkX+linkW,linkY+headingH);
    if(hot)ssFillContinuousRect(gr,linkX,linkY,linkW,headingH,rSm,rSm,COL.rowHover);
    tC(gr,'全部专辑 ›',FONT.plSub,hot?COL.text:COL.text2,linkX,linkY,linkW,headingH);
    ssHomeFocusRing(gr,HB_HOME_ALBUMS,rSm);
  }
  drawScrollbar(gr,r.x+r.w-10,top,viewportH,homeScroll,maxPx,viewportH,contentH,[r.x,top,r.x+r.w,bottom]);
}
