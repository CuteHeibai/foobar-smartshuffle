/* verdant/views/playlist.js -- playlist view, empty state, and the file drop zone
   Part of Verdant, an Apple Music-style theme for foobar2000. Loaded by main.js;
   every module shares one global scope, so load order is set there. */

function drawPlaylist(gr,r){
  ssMeterCell=null; HB_TR=[]; HB_PLAYLIST_PLAY=null; HB_PLADD_FILES=null; HB_PLADD_FOLDER=null;
  var p=activePl();
  // the header reads meta too (track count, total duration), so the whole view waits on it, and
  // Row views render text immediately once metadata is ready; thumbnails fade in asynchronously on arrival.
  var metaOk=ensureBuilt('meta'+p.i,function(){ return metaReady(p.i); },function(){ return metaSteps(p.i); });
  if(!metaOk){
    if(skelVisible('meta'+p.i)) drawViewSkeleton(gr,r);
    return;
  }
  var s=ssDensity,rSm=typeof ssRad==='function'?ssRad('sm',s):Math.round(4*s),rMd=typeof ssRad==='function'?ssRad('md',s):Math.round(8*s),rLg=typeof ssRad==='function'?ssRad('lg',s):Math.round(12*s);
  var list=ssLibraryTrackLayout(r,s),lx=list.x,rx=list.right;
  var rh=typeof ssListRowHeight==='function'?ssListRowHeight(s):Math.round(M.rowH*s);
  var header=ssListHeader(r,list,p.count*rh,typeof firstRow==='number'?firstRow:0,s),art=header.art;
  var cover=plChoice(p.i).single,coverRadius=ssDrawListBackdrop(gr,r,list,header,artHue(cover,p.name),s,cover);
  drawPlCover(gr,lx,header.ay,art,coverRadius,p.i,p.name,header.source);
  var button=header.button,barY=header.barY,playSpace=header.actionX-lx;
  if(p.count>0){
    var actionRoom=list.w-playSpace;
    var sortReserve=Math.min(Math.round(238*s),Math.max(Math.round(145*s),Math.floor(actionRoom*.34)));
    var available=Math.max(Math.min(actionRoom-Math.round(65*s),Math.round(110*s)),actionRoom-sortReserve);
    HB_PLAYLIST_PLAY=ssDrawListActions(gr,header.actionX,barY,button,available,p.i,s);
    playSpace=HB_PLAYLIST_PLAY.queue.x1-lx+Math.round(12*s);
  }
  var addNeed=typeof ssMeasureText==='function'?Math.ceil(ssMeasureText(gr,'添加文件夹',FONT.plSub,Math.round(30*s)))+Math.round(40*s):Math.round(136*s);
  var addH=Math.round(32*s),addW=Math.max(Math.round(132*s),addNeed);
  var iconOnly=rx-header.tx-addW<156*s;
  if(iconOnly)addW=addH;
  var addX=Math.round(rx-addW),addY=Math.round(r.y+12*s),showAdd=canEditPl(p.i)&&addX-header.tx>=64*s;
  if(showAdd){
    var addHot=hv(addX,addY,addX+addW,addY+addH),addIco=Math.round(16*s);
    ssFillContinuousRect(gr,addX,addY,addW,addH,rMd,rMd,addHot?COL.buttonHover:COL.elev);
    if(typeof strokeRound==='function')strokeRound(gr,addX,addY,addW,addH,rMd,1,addHot?COL.green:COL.line);
    drawIcon(gr,'add',COL.green,iconOnly?addX:addX+Math.round(10*s),addY,iconOnly?addW:addIco,addH,addIco);
    if(!iconOnly)tL(gr,'添加文件夹',FONT.plSub,addHot?COL.text:COL.green,addX+Math.round(15*s)+addIco,addY,Math.max(1,addW-addIco-Math.round(20*s)),addH);
    HB_PLADD_FOLDER={x0:addX,y0:addY,x1:addX+addW,y1:addY+addH};
  }
  var sortLabel='排序：'+labelOf(PL_SORTS,plSort,'歌手');
  var sortNeed=typeof ssMeasureText==='function'?Math.ceil(ssMeasureText(gr,sortLabel,FONT.pl,button))+Math.round(48*s):Math.round(200*s);
  var sortDirW=Math.round(38*s),sortGap=Math.round(8*s),sortPillW=Math.max(1,Math.min(Math.max(Math.round(196*s),sortNeed),list.w-playSpace-sortDirW-sortGap));
  var sortX=rx-sortDirW-sortGap-sortPillW,sortY=barY;
  var tw=Math.max(1,rx-header.tx-(showAdd?addW+10*s:0)),meta0=getMeta(p.i);
  var summary=p.count+' 首歌曲'+(meta0.totalSec>0?(' '+CH_DOT+' '+fmtDur(meta0.totalSec)):'');
  ssDrawListHeading(gr,header,tw,'歌单',p.name,summary,s);
  HB_PLSORT=drawDropPill(gr,sortX,sortY,sortPillW,button,'排序：'+labelOf(PL_SORTS,plSort,'歌手'),plSortMenuOpen);
  drawSortDirBtn(gr,sortX+sortPillW+sortGap,sortY,sortDirW,button);

  // track list
  var listTop=r.y+header.height+Math.round(8*s);
  var durW=list.durW,cgap=list.gap,moreW=list.moreW,moreX=list.moreX;
  var numX=lx,numW=Math.max(list.playW,ssTrackNumberWidth(s,p.count));
  var coverX=numX+numW+cgap,cs=Math.min(rh-6,Math.round(Math.min(40,M.rowH-10)*s)),titleX=coverX+cs+cgap;
  var meta=getMeta(p.i),columns=ssListColumns(list,titleX,s,meta);
  var colW=columns.albumW,colX=columns.albumX,titleW=columns.titleW;
  var rowsTop=listTop+Math.round(34*s), cropY=r.y+r.h, viewH=cropY-rowsTop;
  var contentH=p.count*rh, maxPx=header.max;   // firstRow is a PIXEL offset
  if(viewH<1)return;
  PL_MAXPX=maxPx;
  firstRow=clampPx(firstRow,maxPx); firstRowT=clampPx(firstRowT,maxPx);
  var loc=playingLoc();
  var items=getItems(p.i), shufHere=npIsShuffleOf(p.name);
  var order=getPlOrder(p.i);   // display position -> native item index
  warmOnce('pl'+p.i,items);
  var parentGr=gr,layer=ssBeginViewport('main-list',gr,r.x,rowsTop,r.w,Math.max(1,viewH));gr=layer.gr;
  var drawScroll=Math.round(firstRow)-header.folded;
  for(var d=Math.floor(drawScroll/rh); d<p.count; d++){
    var ry=rowsTop+d*rh-drawScroll; if(ry>=cropY) break;
    var j=order[d]; var h=items[j]; if(!h){ continue; }
    var isPlaying=(loc && loc.IsValid && loc.PlaylistIndex===p.i && loc.PlaylistItemIndex===j)
                  || (shufHere && sameHandle(h,NP));   // playing from this playlist's hidden shuffle copy
    var y0=Math.max(ry,rowsTop),y1=Math.min(ry+rh,cropY),moreY=ry+Math.round((rh-moreW)/2);
    isPlaying=isPlaying&&!ssMeterCell;
    var striped=d%2===1;
    ssDrawCachedRow(gr,'pl:'+p.i+':'+j+':'+d+(isPlaying?':playing':''),r.x,ry,r.w,rh,function(gr){
      ssListRowSurface(gr,list,ry,rh,isPlaying,s,striped);
      if(!isPlaying)tR(gr,String(d+1),FONT.rowNum,COL.text3,numX,ry,numW,rh);
      var alb=meta.album[j],key=meta.artkey[j],previous=order[d-1],artist=meta.artist[j];
      var repeated=alb&&key&&items[previous]&&alb===meta.album[previous]&&key===meta.artkey[previous];
      drawCover(gr,coverX,ry+Math.round((rh-cs)/2),cs,Math.round(6*s),h,alb||String(j),key);
      var detail=!colW&&alb&&alb!==meta.title[j]&&(!repeated||!artist)?[artist,alb].filter(Boolean).join(' '+CH_DOT+' '):artist;
      ssListLabels(gr,isPlaying||striped,function(gr){
        var separate=columns&&columns.artistW;
        ssDrawTrackLabels(gr,meta.title[j],separate?'':detail,isPlaying?(COL.accentText||COL.green):COL.text,titleX,ry,titleW,rh,s);
        if(separate)tL(gr,artist,FONT.rowCell,COL.text2,columns.artistX,ry,columns.artistW,rh);
        if(colW)tL(gr,alb,FONT.rowCell,COL.text2,colX,ry,colW,rh);
        tR(gr,meta.len[j],FONT.rowCell,COL.text2,rx-durW,ry,durW,rh);
      });
    });
    HB_TR.push({rowBase:striped&&!isPlaying?COL.listStripe:COL.base,x0:list.rowLeft,y0:y0,x1:list.personalRight,y1:y1,rowY:ry,rowH:rh,pl:p.i,item:j,displayIndex:d,pgx0:lx,pgx1:lx+numW,playOnHover:true,playVisible:false,playId:ssTrackID(h),more:{x0:moreX,y0:moreY,x1:moreX+moreW,y1:moreY+moreW},favoriteX:rx+Math.round(4*s)});
    if(isPlaying)ssMeterCell={row:HB_TR[HB_TR.length-1],x:numX,w:numW,scale:s};
  }
  layer.finish();gr=parentGr;
  if(p.count===0){ drawPlEmpty(gr,r,rowsTop-rh,cropY); drawSortMenu(gr); return; }   // no column headings over a void
  var headH=Math.round(20*s),ruleY=listTop+Math.round(26*s);
  tR(gr,'#',FONT.head,COL.text2,numX,listTop,numW,headH);
  tL(gr,'歌曲',FONT.head,COL.text2,titleX,listTop,titleW,headH);
  if(columns&&columns.artistW)tL(gr,'歌手',FONT.head,COL.text2,columns.artistX,listTop,columns.artistW,headH);
  if(colW)tL(gr,'专辑',FONT.head,COL.text2,colX,listTop,colW,headH);
  tR(gr,'时长',FONT.head,COL.text2,rx-durW,listTop,durW,headH);
  gr.DrawLine(lx,ruleY,rx,ruleY,1,COL.line);
  drawScrollbar(gr,r.x+r.w-10,rowsTop+header.folded,header.viewport,firstRow,maxPx,header.viewport,contentH,[r.x,r.y,r.x+r.w,cropY]);
  // the empty-state zone isn't on screen here, so outline the list itself as the target
  if(plDropHover){
    var iy=rowsTop-rh, ih=cropY-iy, ix=lx-12, iw=rx-lx+24, ir=Math.min(rLg,iw/2,ih/2);
    ssFillContinuousRect(gr,ix,iy,iw,ih,ir,ir,ssAccent(20));
    strokeRound(gr,ix,iy,iw,ih,ir,2,COL.green);
    var lh=34, ly=iy+ih-lh-18, lw=Math.min(iw-32,pillW(gr,'拖入以添加到此歌单'));
    if(lw>=lh && ih>lh+36){                                  // radius is lh/2, so lw must clear it
      ssFillContinuousRect(gr,cxOf(ix,iw,lw),ly,lw,lh,lh/2,lh/2,COL.accentFill||COL.green);
      tC(gr,'拖入以添加到此歌单',FONT.pl,COL.onAccentFill||COL.onAccent,cxOf(ix,iw,lw),ly,lw,lh);
    }
  }
  drawSortMenu(gr);
}
// zero-track playlist: centred badge/headline/buttons, or one big drop cue while files are
// dragged over it. Degrades from the top down as the panel gets shorter.
function drawPlEmpty(gr,r,top,bottom){
  var availH=bottom-top, availW=r.w-M.cpad*2;
  if(availW<220 || availH<110) return;
  var cx=r.x+Math.round(r.w/2);
  if(plDropHover){ drawDropZone(gr,cx,top,availW,availH); return; }

  var badge=availH>=250, sub=availH>=170;
  var blockH=(badge?86:0)+40+(sub?24:0)+24+PILL_H;
  var y=top+Math.round((availH-blockH)/2);
  if(badge){
    var bs=64, bx=cx-bs/2;
    gr.FillEllipse(bx,y,bs,bs,ssInk(16));
    drawIcon(gr,'add',COL.text2,bx,y,bs,bs,26);
    y+=86;
  }
  tC(gr,'添加几首喜欢的歌吧',FONT.sect2,COL.text,r.x,y,r.w,40); y+=40;
  if(sub){ tC(gr,'选择文件夹自动创建智能列表（新增歌曲自动同步），或拖入单个音乐文件。',FONT.meta,COL.text2,r.x,y,r.w,24); y+=24; }
  y+=24;
  // the pair hugs its labels and centres as a group, so widths stay balanced at any UISCALE
  var w1=pillW(gr,'选择文件'), w2=pillW(gr,'选择文件夹'), gap=12;
  var px=cx-Math.round((w1+w2+gap)/2);
  HB_PLADD_FILES=drawPill(gr,px,y,w1,'选择文件',true);
  HB_PLADD_FOLDER=drawPill(gr,px+w1+gap,y,w2,'选择文件夹',false);
}
// green wash + rounded outline + label: the shape the cursor is aiming at
function drawDropZone(gr,cx,top,availW,availH){
  var bw=Math.min(560,availW), bh=Math.min(260,availH-24), rLg=typeof ssRad==='function'?ssRad('lg'):12;
  var bx=cx-Math.round(bw/2), by=top+Math.round((availH-bh)/2), rad=Math.min(rLg,bw/2,bh/2);
  ssFillContinuousRect(gr,bx,by,bw,bh,rad,rad,ssAccent(26));
  strokeRound(gr,bx,by,bw,bh,rad,2,COL.green);
  var iy=by+Math.round(bh/2)-40;
  drawIcon(gr,'add',COL.green,bx,iy,bw,34,34);
  tC(gr,'拖入以添加到此歌单',FONT.sect,COL.green,bx,iy+44,bw,26);
}
/* Pill buttons: primary is a solid white capsule with black text, secondary is outlined. Both
   nudge outward on hover (no transforms here, so "scale" is a 2px grow) inside a padded hitbox. */
var PILL_H=42;
function pillW(gr,label){ return Math.max(140,gr.CalcTextWidth(label,FONT.pl)+48); }
function drawPill(gr,x,y,w,label,primary){
  var key='pill:'+label,hb={x0:x-3,y0:y-3,x1:x+w+3,y1:y+PILL_H+3,animKey:key};
  var isHot=hv(hb.x0,hb.y0,hb.x1,hb.y1);
  var isDown=isHot&&typeof ssBtnPressed!=='undefined'&&ssBtnPressed===key;
  var target=isDown?-0.5:(isHot?1:0);
  var t=typeof ssBtnAnim==='function'?ssBtnAnim(key,target,120,'main'):target;
  var g=2*t;
  var bx=x-g, by=y-g, bw=w+g*2, bh=PILL_H+g*2, rad=bh/2;
  if(primary) ssFillContinuousRect(gr,bx,by,bw,bh,rad,rad,COL.text);
  else strokeRound(gr,bx,by,bw,bh,rad,t>0.5?2:1,(typeof blend==='function'&&t>0&&t<1)?blend(COL.text2,COL.text,t):(t>=0.5?COL.text:COL.text2));
  tC(gr,label,FONT.pl,primary?COL.black:COL.text,bx,by,bw,bh);
  return hb;
}
