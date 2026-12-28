/* verdant/views/cards.js -- playlist + artist cards, shared by home and search
   Part of Verdant, an Apple Music-style theme for foobar2000. Loaded by main.js;
   every module shares one global scope, so load order is set there. */

/* Nothing may be painted outside [clipL,clipR): RepaintRect does not clip drawing, so anything
   spilling past the panel would be stranded on the neighbouring one by a panel-scoped repaint.
   Edge cards are therefore blitted through a bitmap with a source rect instead of being drawn
   wide and masked over afterwards. Hover and hit target clip to the same band. */
function drawPlaylistCard(gr,x,y,w,i,clipL,clipR){
  var h=w+M.cardTextH;
  var hx0=(clipL!==undefined&&x<clipL)?clipL:x, hx1=(clipR!==undefined&&x+w>clipR)?clipR:x+w;
  if(hx1<=hx0) return;
  var cardHov=hv(hx0,y,hx1,y+h), clipped=(hx0>x)||(hx1<x+w);
  var im=cardHov?null:plCardImg(i,w);
  if(!im && clipped) im=renderPlCard(i,w,cardHov);   // hovered, or art still loading, at an edge
  if(im) gr.DrawImage(im,hx0,y,hx1-hx0,h,hx0-x,0,hx1-hx0,h);
  else paintPlCard(gr,x,y,w,i,cardHov);
  // Draw over the cached card without mutating its cover bitmap. Fully clipped buttons have no target.
  var playSize=Math.round(40*ssDensity),playX=x+w-14*ssDensity-playSize,playY=y+w-14*ssDensity-playSize;
  if(cardHov&&playX>=hx0&&playX+playSize<=hx1)HB_PLPLAY.push(drawPlaylistPlay(gr,playX,playY,playSize,i));
  var dx=x+w-32;
  if(cardHov && dx>=hx0 && dx+32<=hx1) drawDots(gr,dx,y+12,i);
  HB_CARD.push({x0:hx0,y0:y,x1:hx1,y1:y+h,kind:'pl',id:i});
}
function drawPlaylistShortcut(gr,x,y,w,h,i,clipL,clipR){
  var left=Math.max(x,clipL),right=Math.min(x+w,clipR);if(right<=left)return;
  var s=ssDensity,hot=hv(left,y,right,y+h),image=gdi.CreateImage(w,h),g=image.GetGraphics();
  g.SetSmoothingMode(2);g.FillSolidRect(0,0,w,h,hot?COL.cardHover:COL.elev);
  var cover=Math.round(36*s),pad=Math.round(10*s),playSize=Math.round(30*s),playX=x+w-pad-playSize,rSm=typeof ssRad==='function'?ssRad('sm',s):Math.round(4*s);
  drawPlCover(g,pad,Math.round((h-cover)/2),cover,rSm,i,plName(i));
  var textX=pad+cover+Math.round(10*s),textW=w-textX-pad-playSize-Math.round(4*s);
  tL(g,plName(i),FONT.pl,COL.text,textX,Math.round(10*s),textW,Math.round(24*s));
  tL(g,plCount(i)+' 首歌曲',FONT.plSub,COL.text2,textX,Math.round(35*s),textW,Math.round(20*s));
  image.ReleaseGraphics(g);gr.DrawImage(image,left,y,right-left,h,left-x,0,right-left,h);try{image.Dispose();}catch(e){}
  if(playX>=left&&playX+playSize<=right){
    var playY=y+Math.round((h-playSize)/2);
    var button={x0:playX,y0:playY,x1:playX+playSize,y1:playY+playSize,pl:i,act:'playlist',focus:'play-'+i,label:'播放歌单'};
    var playHot=hv(button.x0,button.y0,button.x1,button.y1)||ssHomeFocus===button.focus;
    if(playHot)gr.FillEllipse(playX,playY,playSize,playSize,COL.rowHover);
    drawIcon(gr,'play',playHot?COL.green:COL.text2,playX+1,playY,playSize,playSize,Math.round(playSize*.57));
    ssHomeFocusRing(gr,button,playSize/2);
    HB_PLPLAY.push(button);
  }
  HB_CARD.push({x0:left,y0:y,x1:right,y1:y+h,kind:'pl',id:i});
}
function paintArtistCard(gr,x,y,w,a,hov){
  var rMd=typeof ssRad==='function'?ssRad('md'):8;
  ssFillContinuousRect(gr,x,y,w,w+M.cardTextH,rMd,rMd,hov?COL.cardHover:COL.elev);
  var cs=w-24;
  ssDrawArtistAvatar(gr,x+12,y+12,cs,a.name);
  tC(gr,ssArtistName(a.name),FONT.card,COL.text,x+12,y+cs+18,w-24,20);
  tC(gr,'歌手',FONT.plSub,COL.text2,x+12,y+cs+40,w-24,16);
}
/* The artist grid is the bulk of a home frame -- ~30 cards on a wide window, each an antialiased
   rounded rect, a masked circular cover and two centred labels, all redrawn every paint. Cache
   them like playlist cards. Unlike playlists a library can have thousands of artists, so the
   cache is capped and dropped wholesale when it grows past the cap. */
// 120 could not hold a 269-artist library: measurement showed ~400 misses per 30 frames while
// scrolling home, i.e. a dozen cards re-rendered every frame instead of blitted
var artCardCache={}, artCardN=0, ART_CARD_CAP=400, artTick=0;
/* Least-recently-used eviction. Wiping the whole cache on overflow meant the very next frame had
   to re-render every visible card at once -- the worst possible moment, since overflow happens
   while scrolling. Dropping the oldest half instead keeps what is on screen and costs only the
   newly-revealed row. */
function evictArtCards(){
  var keys=[], k, i;
  for(k in artCardCache) keys.push(k);
  keys.sort(function(p,q){ return artCardCache[p].t-artCardCache[q].t; });
  var n=Math.floor(keys.length/2);
  for(i=0;i<n;i++) delete artCardCache[keys[i]];
  artCardN=keys.length-n;
}
function artCardImg(a,w){
  var key=a.name+'|'+w, e=artCardCache[key];
  if(e){ e.t=++artTick; return e.img; }
  // Artist portraits are independently verified; never gate on album artwork.
  if(artCardN>=ART_CARD_CAP) evictArtCards();
  var im=null;
  try{
    im=gdi.CreateImage(w,w+M.cardTextH); var g=im.GetGraphics();
    g.SetSmoothingMode(2);
    g.FillSolidRect(0,0,w,w+M.cardTextH,COL.base);
    paintArtistCard(g,0,0,w,a,false);
    im.ReleaseGraphics(g);
  }catch(e2){ im=null; }
  artCardCache[key]={img:im,t:++artTick}; artCardN++; return im;
}
function drawArtistCard(gr,x,y,w,a,clipTop,clipBot){
  var h=w+M.cardTextH;
  // clip drawing and the click target to the scroll viewport
  var vy0=(clipTop!==undefined&&y<clipTop)?clipTop:y, vy1=(clipBot!==undefined&&y+h>clipBot)?clipBot:y+h;
  if(vy1<=vy0) return;
  var hov=hv(x,vy0,x+w,vy1);
  var im=hov?null:artCardImg(a,w);                   // the one hovered card is painted live
  // angle/alpha omitted on purpose: passing them takes GdiGraphics' transform+colour-matrix path,
  // which is far slower than the plain blit these 1:1 draws need
  if(im) gr.DrawImage(im,x,vy0,w,vy1-vy0,0,vy0-y,w,vy1-vy0);
  else paintArtistCard(gr,x,y,w,a,hov);
  HB_CARD.push({x0:x,y0:vy0,x1:x+w,y1:vy1,kind:'artist',id:a.name});
}

// Caller supplies a clipped bitmap viewport; hit targets use that same vertical band.
// Drawer width changes the column count, while cover size follows window density.
function ssAlbumGrid(width,scale,coverSize,maxCols){
  if(coverSize===undefined)coverSize=157;
  var gap=Math.round(24*scale),natural=Math.round(coverSize*scale);
  if(maxCols){
    var padding=Math.round(ssLibraryPadding(W)*scale);
    var windowContent=W-ssDefaultNavWidth(W)-3*M.gap-2*padding;
    natural=Math.max(natural,Math.floor((windowContent-gap*(maxCols-1))/maxCols));
  }
  var size=Math.max(1,Math.min(width,natural));
  var cols=Math.max(1,Math.floor((width+gap)/(size+gap)));
  if(maxCols)cols=Math.min(cols,maxCols);
  return {gap:gap,size:size,cols:cols};
}
function ssLibraryReadingRect(r,padding){
  var inset=Math.max(0,Math.min(padding===undefined?M.cpad:padding,Math.floor((r.w-1)/2)));
  return {x:r.x+inset,w:Math.max(1,r.w-2*inset)};
}
function ssTrackNumberWidth(s,count){return Math.round((Math.max(4,String(count).length)*8+6)*s);}
function ssLibraryHeaderColor(art){
  var hue=blend(art,COL.green,.28);
  return blend(hue,COL.base,SS_APPEARANCE==='light' ? .73 : .885);
}
// Keep the scroll range anchored to the expanded page. Header collapse and
// row translation share one pixel offset so the first track never jumps.
function ssListHeader(r,list,contentH,offset,s){
  var wide=list.w>=760*s&&r.h>=490*s;
  var art=wide?Math.round(Math.min(214*s,list.w*.20,Math.max(146*s,r.h*.215))):Math.min(M.artSz,Math.round(168*s));
  var height=wide?art+Math.round(32*s):art+Math.round(66*s);
  var viewport=r.h-height-Math.round(8*s)-Math.round(34*s);
  var max=Math.max(0,contentH-viewport);
  var folded=Math.max(0,Math.min(Math.round(offset||0),max,art-Math.round((wide?134:66)*s)));
  var size=art-folded,ay=r.y+Math.round(16*s),tx=list.x+size+Math.round((wide?28:18)*s);
  var button=Math.max(32,Math.round((wide?42:38)*s));
  var barY=ay+size+(wide?-button-Math.round(16*s):Math.round(6*s));
  return {wide:wide,art:size,source:art,ay:ay,tx:tx,button:button,barY:barY,actionX:wide?tx:list.x,
    height:height-folded,folded:folded,max:max,viewport:viewport};
}
function ssDrawListBackdrop(gr,r,list,header,hue,s,handle){
  var radius=typeof ssRad==='function'?ssRad(header.wide?'xl':'md',s):Math.round((header.wide?16:8)*s);
  var tint=ssLibraryHeaderColor(hue),h=header.height;
  var w=Math.min(Math.round(r.w*.49),r.x+r.w-header.tx-Math.round(240*s));
  var art=header.wide&&header.source>=155*s&&w>0&&handle&&typeof getArt==='function'&&getArt(handle);
  if(art&&art.Width>0&&art.Height>0){
    var x=r.x+r.w-w,k=Math.min(art.Width/w,art.Height/h);
    var sw=Math.max(1,Math.round(w*k)),sh=Math.max(1,Math.round(h*k));
    gr.FillSolidRect(r.x,r.y,r.w,h,tint);
    gr.DrawImage(art,x,r.y,w,h,Math.floor((art.Width-sw)/2),Math.floor((art.Height-sh)*.36),sw,sh,0,SS_APPEARANCE==='light'?160:126);
    gr.FillGradRect(x-1,r.y,Math.round(w*.68),h,0,tint,ssAlpha(tint,0),1.0);
    gr.FillGradRect(r.x,r.y,r.w,h,90,ssAlpha(COL.base,0),COL.base,1.0);
  }else gr.FillGradRect(r.x,r.y,r.w,h,90,tint,COL.base,1.0);
  if(header.wide&&typeof ssAlpha==='function'){
    for(var i=4;i>=1;i--){
      var spread=Math.round(i*s),side=header.art+spread*2;
      ssFillContinuousRect(gr,list.x-spread,header.ay+Math.round(5*s)-spread,side,side,radius+spread,radius+spread,
        ssAlpha(COL.shadow,SS_APPEARANCE==='light'?6:14));
    }
  }
  return radius;
}
function ssDrawListHeading(gr,header,w,kind,title,meta,s){
  var x=header.tx,y=header.ay;
  var room=header.wide?header.barY-y-Math.round(10*s):header.art;
  var eye=room>=Math.round(96*s),eyeH=eye?Math.round(24*s):0;
  var metaH=Math.round(24*s),titleH=Math.max(1,Math.min(Math.round(58*s),room-eyeH-metaH));
  y+=Math.round((room-titleH-eyeH-metaH)/2);
  ssListLabels(gr,true,function(gr){
    if(eye)tL(gr,kind,FONT.eyebrow,COL.text2,x,y,w,eyeH);
    tL(gr,title,titleH<38*s?FONT.sect:FONT.title,COL.text,x,y+eyeH,w,titleH);
    tL(gr,meta,FONT.meta,COL.text2,x,y+eyeH+titleH,w,metaH);
  });
}
// Overflow text must keep the cover gradient and now-playing tint underneath.
function ssListLabels(gr,tinted,draw){
  if(tinted&&typeof ssDrawPaneLabels==='function')ssDrawPaneLabels(gr,draw,null);
  else draw(gr);
}
// Keep one set of column boundaries for the table heading and every track.
function ssListFields(meta){
  if(meta.listFields)return meta.listFields;
  var tracks=Array.isArray(meta);
  function present(key){
    var values=tracks?meta:meta[key];
    return !values||Array.prototype.some.call(values,function(item){
      return !!(tracks?item[key]:item);
    });
  }
  return meta.listFields={artist:present('artist'),album:present('album')};
}
function ssListColumns(list,titleX,s,meta){
  var gap=list.gap,end=list.moreX-gap,space=Math.max(0,end-titleX);
  var fields=meta?ssListFields(meta):null;
  var wide=space>=840*s&&(!fields||fields.artist),showAlbum=list.w>=680*s&&(!fields||fields.album);
  var albumW=showAlbum?Math.round((space-gap)*(wide ? .30 : .43)):0;
  var albumX=end-albumW;
  var artistW=wide?Math.round(space*.22):0;
  var artistX=albumX-(albumW?gap:0)-artistW;
  return {titleW:Math.max(1,artistX-titleX-(wide?gap:0)),artistX:artistX,artistW:artistW,albumX:albumX,albumW:albumW};
}
function ssListRowSurface(gr,list,y,h,playing,s,striped){
  if(playing||striped){
    var radius=typeof ssRad==='function'?ssRad('md',s):Math.round(8*s);
    ssFillContinuousRect(gr,list.rowLeft,y,list.personalRight-list.rowLeft,h,radius,radius,playing?COL.rowActive:COL.listStripe);
  }
}
function ssDrawPlaylistActions(gr,x,y,h,available,pl,s){
  var font=FONT.action||FONT.pl,icon=Math.round(18*s),pad=Math.round(14*s),inner=Math.round(8*s);
  var gap=Math.round(10*s),radius=typeof ssRad==='function'?ssRad('md',s):Math.round(8*s);
  var split=Math.min(h,Math.max(32,Math.round(36*s))),space=Math.floor(available)-gap;
  var meta=typeof ssState!=='undefined'&&ssState&&typeof ssPlaylistInfo==='function'?ssPlaylistInfo(pl):null,guid=meta&&meta.guid;
  function measure(t){return Math.ceil((typeof ssMeasureText==='function'?ssMeasureText(gr,t,font,h):gr.CalcTextWidth(t,font))||t.length*16*s)+4;}
  var primary='按顺序播放本歌单',secondary='加入待播队尾',showIcon=true;
  function width(t){return 2*pad+measure(t)+(showIcon?icon+inner:0);}
  if(width(primary)+width(secondary)+split>space){
    primary='顺序播放';secondary='加入待播';pad=Math.round(10*s);inner=Math.round(6*s);
  }
  if(width(primary)+width(secondary)+split>space){showIcon=false;pad=Math.round(7*s);}
  var labels=width(primary)+width(secondary)+split<=space;
  var w=labels?width(primary):Math.max(1,Math.min(h,Math.floor(space/3)));
  var q=labels?width(secondary):w;
  split=Math.max(1,Math.min(split,space-w-q));
  function box(left,size,mode,label){
    return {x0:left,y0:y,x1:left+size,y1:y+h,pl:pl,guid:guid,library:false,mode:mode,label:label};
  }
  var play=box(x,w,'native',primary);
  var arrow=play.options=box(play.x1,split,'playlistOptions','播放和加入待播方式');
  arrow.menuX=x;
  var queue=play.queue=box(arrow.x1+gap,q,'playlistQueue',secondary);
  function hot(b){return hv(b.x0,b.y0,b.x1,b.y1);}
  function fill(b,normal,over){
    var amount=typeof ssBtnAnim==='function'?ssBtnAnim('list:'+b.mode,hot(b)?1:0,110,'main'):(hot(b)?1:0);
    return typeof blend==='function'?blend(normal,over,Math.max(0,Math.min(1,amount))):(hot(b)?over:normal);
  }
  function content(b,name,fg){
    var width=b.x1-b.x0;
    if(!labels){drawIcon(gr,name,fg,b.x0,y,width,h,icon);return;}
    if(showIcon)drawIcon(gr,name,fg,b.x0+pad,y,icon,h,icon);
    var start=pad+(showIcon?icon+inner:0);
    tC(gr,b.label,font,fg,b.x0+start,y,width-start-pad,h);
  }
  var accent=COL.accentFill||COL.green,over=COL.accentFillHover||COL.greenHover,ink=COL.onAccentFill||COL.onAccent;
  var base=fill(play,accent,over),end=fill(arrow,accent,over);
  ssFillContinuousRect(gr,x,y,w+split,h,radius,radius,base);
  if(typeof gr.FillSolidRect==='function'){
    ssFillContinuousRect(gr,arrow.x0,y,split,h,radius,radius,end);
    gr.FillSolidRect(arrow.x0,y,Math.min(split,radius+1),h,end);
    gr.FillSolidRect(arrow.x0,y+Math.round(h*.23),1,Math.round(h*.54),typeof ssAlpha==='function'?ssAlpha(ink,95):ink);
  }
  content(play,'play',ink);
  var cx=Math.round((arrow.x0+arrow.x1)/2),cy=Math.round(y+h/2),d=Math.max(3,Math.round(5*s));
  if(typeof gr.FillPolygon==='function')gr.FillPolygon(ink,0,[cx-d,cy-2,cx+d,cy-2,cx,cy+Math.ceil(d*.7)]);
  ssFillContinuousRect(gr,queue.x0,y,q,h,radius,radius,fill(queue,COL.elev,COL.buttonHover));
  if(typeof strokeRound==='function')strokeRound(gr,queue.x0,y,q,h,radius,1,COL.line);
  content(queue,'queue',COL.text);
  return play;
}
function ssDrawListActions(gr,x,y,h,available,pl,s){
  if(pl>=0)return ssDrawPlaylistActions(gr,x,y,h,available,pl,s);
  var gap=Math.round(10*s),pad=Math.round(15*s),icon=Math.round(18*s);
  var actionFont=FONT.action||FONT.pl;
  function labelWidth(label){return typeof ssMeasureText==='function'?ssMeasureText(gr,label,actionFont,h):gr.CalcTextWidth(label,actionFont)||0;}
  var textW=Math.ceil(Math.max(64*s,labelWidth('顺序播放'),labelWidth('智能随机')))+4;
  var nativeText='按顺序播放全部',smartText='智能随机播放';
  var expanded=Math.ceil(Math.max(labelWidth(nativeText),labelWidth(smartText)))+4;
  if(available>=2*(2*pad+icon+gap+expanded)+gap)textW=Math.max(textW,expanded);
  else{nativeText='顺序播放';smartText='智能随机';}
  var full=2*pad+icon+gap+textW,wide=available>=2*full+gap,w=wide?full:h;
  function action(left,smart){
    var box={x0:left,y0:y,x1:left+w,y1:y+h,pl:pl,library:pl<0,mode:smart?'smart':'native',label:smart?smartText:nativeText};
    var hot=hv(left,y,left+w,y+h),radius=typeof ssRad==='function'?ssRad('md',s):Math.round(8*s);
    var normal=smart?COL.elev:COL.accentFill||COL.green,over=smart?COL.buttonHover:COL.accentFillHover||COL.greenHover;
    var amount=typeof ssBtnAnim==='function'?ssBtnAnim('list:'+box.mode,hot?1:0,110,'main'):(hot?1:0);
    var fill=typeof blend==='function'?blend(normal,over,Math.max(0,Math.min(1,amount))):(hot?over:normal);
    var fg=smart?COL.text:(COL.onAccentFill||COL.onAccent);
    ssFillContinuousRect(gr,left,y,w,h,radius,radius,fill);
    if(smart&&typeof strokeRound==='function')strokeRound(gr,left,y,w,h,radius,1,COL.line);
    drawIcon(gr,smart?'shuffle':'play',fg,wide?left+pad:left,y,wide?icon:w,h,icon);
    if(wide)tC(gr,box.label,actionFont,fg,left+pad+icon+gap,y,textW,h);
    return box;
  }
  var play=action(x,false);
  play.shuffle=action(play.x1+gap,true);
  return play;
}
function ssLibraryTrackLayout(r,s,padding,limit){
  var pane=ssLibraryReadingRect(r,padding),x=pane.x,end=r.x+r.w;
  // The caret queries this layout outside the scaled paint scope.
  var gutter=typeof ssPersonalGutter==='function'?Math.round(ssPersonalGutter()*s/ssDensity):0;
  var w=Math.max(1,Math.min(pane.w-gutter,limit||Infinity)),right=x+w;
  var gap=Math.round(12*s),durW=Math.round(64*s),moreW=Math.round(28*s);
  return {x:x,w:w,right:right,gap:gap,durW:durW,moreW:moreW,moreX:right-durW-gap-moreW,playW:ssTrackPlayWidth(s),
    rowLeft:Math.max(r.x,x-8),rowRight:Math.min(end,right+8),personalRight:Math.min(end,right+gutter+8)};
}
function ssDrawLibraryRowSurface(gr,layout,y,h,hot,alternate){
  var rSm=typeof ssRad==='function'?ssRad('sm'):4;
  if(hot||(alternate&&layout.w>=760))
    ssFillContinuousRect(gr,layout.rowLeft,y,layout.personalRight-layout.rowLeft,h,rSm,rSm,hot?COL.rowHover:ssInk(7));
}
function ssDrawLabeledAction(gr,x,y,w,h,label,icon,act,font,primary){
  font=font||FONT.pl;
  var s=typeof ssDensity==='number'?ssDensity:1,size=Math.min(w,h),gap=Math.round(10*s),rPad=Math.round(16*s);
  var width=Math.min(w,size+gap+Math.ceil(ssMeasureText(gr,label,font,h))+rPad);
  var hot=hv(x,y,x+width,y+h),cy=y+(h-size)/2,rad=Math.round(h/2);
  if(gr&&typeof gr.FillPolygon==='function'&&typeof ssFillContinuousRect==='function'){
    ssFillContinuousRect(gr,x,y,width,h,rad,rad,hot?COL.buttonHover:COL.elev);
    if(typeof strokeRound==='function')strokeRound(gr,x,y,width,h,rad,1,COL.line);
  }
  var fill=hot?COL.hover:COL.elev,glyph=hot?(COL.accentText||COL.green):COL.text;
  if(primary){fill=hot?(COL.accentFillHover||COL.greenHover):(COL.accentFill||COL.play);glyph=COL.onAccentFill||COL.onAccent;}
  gr.FillEllipse(x,cy,size,size,fill);
  drawIcon(gr,icon,glyph,x,cy,size,size,Math.round(size*.50));
  tL(gr,label,font,COL.text,x+size+gap,y,Math.max(1,width-size-gap-Math.round(8*s)),h);
  return {x0:x,y0:y,x1:x+width,y1:y+h,act:act};
}
function ssDrawSettingsButton(gr,x,y,maxWidth,h){
  var s=ssDensity,pad=Math.round(12*s),icon=Math.round(18*s),gap=Math.round(8*s);
  var lbl='打开插件设置',lblW=typeof ssMeasureText==='function'?Math.ceil(ssMeasureText(gr,lbl,FONT.pl,h))+4:Math.round(112*s);
  var w=Math.min(maxWidth,Math.max(Math.round(168*s),pad*2+icon+gap+lblW));
  var tx=x+pad+icon+gap,rMd=typeof ssRad==='function'?ssRad('md',s):Math.round(8*s);
  var fg=COL.onAccentFill||COL.onAccent;
  ssFillContinuousRect(gr,x,y,w,h,rMd,rMd,hv(x,y,x+w,y+h)?(COL.accentFillHover||COL.greenHover):(COL.accentFill||COL.green));
  drawIcon(gr,'settings',fg,x+pad,y,icon,h,icon);
  tL(gr,lbl,FONT.pl,fg,tx,y,Math.max(1,x+w-pad-tx),h);
  return {x0:x,y0:y,x1:x+w,y1:y+h,settings:true};
}
function ssDrawAlbumPlayAction(gr,x,y,w,h,label,font,primary){
  return ssDrawLabeledAction(gr,x,y,w,h,label||'播放专辑','play','featured',font,primary);
}
var ssAlbumTitleCache=new Map(),ssAlbumTitleFont=null;
function ssTitlePrefix(gr,title,w,font){
  var chars=ssTextClusters(title),lo=0,hi=chars.length;
  while(lo<hi){
    var mid=(lo+hi+1)>>1;
    if(ssMeasureText(gr,chars.slice(0,mid).join(''),font)<=w)lo=mid;else hi=mid-1;
  }
  return chars.slice(0,lo).join('').trimEnd();
}
function ssAlbumTitleLines(gr,title,w){
  if(ssAlbumTitleFont!==FONT.card){ssAlbumTitleFont=FONT.card;ssAlbumTitleCache.clear();}
  var key=w+'|'+title,cached=ssAlbumTitleCache.get(key);
  if(cached)return cached;
  var lines=[title];
  if(title&&ssMeasureText(gr,title,FONT.card)>w){
    var tag=title.match(/(?:\[[^\[\]]+\]|\([^()]+\)|［[^［］]+］|（[^（）]+）|\b(?:disc|disk|cd|vol(?:ume)?|part)\.?\s*\d+(?:\s*\/\s*\d+)?|\b(?:deluxe|special|expanded|limited|anniversary|remastered)\s+(?:edition|version))\s*$/i);
    var suffix=tag?tag[0].trimEnd():'',keepSuffix=suffix&&ssMeasureText(gr,suffix,FONT.card)<=w;
    var stem=keepSuffix?title.slice(0,tag.index).trimEnd():title;
    var first=ssTitlePrefix(gr,stem,w,FONT.card)||ssTextClusters(stem)[0]||'',space=first.lastIndexOf(' ');
    if(first.length<stem.length&&space>first.length*.64)first=first.slice(0,space).trimEnd();
    var remainder=title.slice(first.length).trim();
    if(keepSuffix&&ssMeasureText(gr,remainder,FONT.card)>w){
      first=stem;
      remainder=suffix;
    }
    if(first&&remainder)lines=[first,remainder];
  }
  if(ssAlbumTitleCache.size>=512)ssAlbumTitleCache.clear();
  ssAlbumTitleCache.set(key,lines);
  return lines;
}
function ssAlbumLabelMetrics(s){
  var top=Math.round(7*s),title=Math.max(Math.round(20*s),ssFontLineHeight(FONT.card)+1);
  var detail=Math.max(Math.round(18*s),ssFontLineHeight(FONT.plSub)+1),gap=Math.round(2*s);
  return {top:top,title:title,detail:detail,gap:gap,height:top+2*title+gap+detail};
}
function ssAlbumLabelHeight(s,titleLines){var m=ssAlbumLabelMetrics(s);return m.height-(titleLines===1?m.title:0);}
function ssDrawAlbumLabels(gr,title,detail,x,y,w,s,titleLines){
  var lines=titleLines===1?[title]:ssAlbumTitleLines(gr,title,w),text=ssAlbumLabelMetrics(s),top=y+text.top;
  for(var i=0;i<lines.length;i++)ssDrawFixedLabel(gr,lines[i],FONT.card,COL.text,x,top+i*text.title,w,text.title);
  ssDrawFixedLabel(gr,detail,FONT.plSub,COL.text2,x,top+(titleLines||2)*text.title+text.gap,w,text.detail);
}
function drawLibraryAlbumCard(gr,x,y,w,album,clipTop,clipBot,clipLeft,clipRight){
  var s=ssDensity,h=w+ssAlbumLabelHeight(s,1),top=Math.max(y,clipTop),bottom=Math.min(y+h,clipBot);
  var left=Math.max(x,clipLeft),right=Math.min(x+w,clipRight);
  if(bottom<=top||right<=left)return;
  var rMd=typeof ssRad==='function'?ssRad('md',s):Math.round(8*s),rLg=typeof ssRad==='function'?ssRad('lg',s):Math.round(12*s);
  var hot=hv(left,top,right,bottom),isDark=typeof SS_APPEARANCE!=='undefined'&&SS_APPEARANCE==='dark';
  if(hot){
    var hp=Math.round(6*s);
    ssFillContinuousRect(gr,x-hp,y-hp,w+hp*2,h+hp*2,rLg,rLg,COL.cardHover);
  }
  if(typeof RGBA==='function'){
    ssFillContinuousRect(gr,x,y+3,w,w,rMd,rMd,RGBA(0,0,0,isDark?36:18));
    ssFillContinuousRect(gr,x,y+1,w,w,rMd,rMd,RGBA(0,0,0,isDark?20:10));
  }
  drawRounded(gr,x,y,w,rMd,album.handle,album.album);
  if(gr&&typeof gr.DrawPolygon==='function'&&typeof strokeRound==='function'&&typeof ssInk==='function')
    strokeRound(gr,x,y,w,w,rMd,1,ssInk(isDark?28:14));
  if(hot&&w>=Math.round(96*s)&&typeof gr.FillEllipse==='function'){
    var pSz=Math.round(32*s),px=x+w-pSz-Math.round(8*s),py=y+w-pSz-Math.round(8*s);
    if(px>=left&&px+pSz<=right&&py>=top&&py+pSz<=bottom){
      if(typeof RGBA==='function')gr.FillEllipse(px,py+2,pSz,pSz,RGBA(0,0,0,50));
      gr.FillEllipse(px,py,pSz,pSz,COL.accentFill||COL.green);
      drawIcon(gr,'play',COL.onAccentFill||COL.onAccent,px+1,py,pSz,pSz,Math.round(pSz*.46));
    }
  }
  ssDrawAlbumLabels(gr,album.album,ssArtistName(album.artist),x,y+w,w,s,1);
  HB_CARD.push({x0:left,y0:top,x1:right,y1:bottom,paintX:x,paintY:y,kind:'album',id:album.id});
}
