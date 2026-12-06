/* verdant/views/playlist.js -- playlist view, empty state, and the file drop zone
   Part of Verdant, an Apple Music-style theme for foobar2000. Loaded by main.js;
   every module shares one global scope, so load order is set there. */

function drawPlaylist(gr,r){
  ssMeterCell=null; HB_TR=[]; HB_PLAYLIST_PLAY=null; HB_PLADD_FILES=null; HB_PLADD_FOLDER=null;
  var p=activePl();
  // the header reads meta too (track count, total duration), so the whole view waits on it, and
  // then on the artwork the reveal will actually show
  var metaOk=ensureBuilt('meta'+p.i,function(){ return metaReady(p.i); },function(){ return metaSteps(p.i); });
  if(!metaOk || !gateReady('plart'+p.i,rowHandlesPl(p.i),0,ROW_GATE_MS)){   // 0 = the default cap
    if(metaOk || skelVisible('meta'+p.i)) drawViewSkeleton(gr,r);
    return;
  }
  gr.FillGradRect(r.x,r.y,r.w,M.headH,90,ssLibraryHeaderColor(artHue(plChoice(p.i).single,p.name)),COL.base,1.0);
  var s=ssDensity,rSm=typeof ssRad==='function'?ssRad('sm',s):Math.round(4*s),rMd=typeof ssRad==='function'?ssRad('md',s):Math.round(8*s),rLg=typeof ssRad==='function'?ssRad('lg',s):Math.round(12*s);
  var list=ssLibraryTrackLayout(r,s),lx=list.x,rx=list.right,ay=r.y+16*s,art=M.artSz;
  drawPlCover(gr,lx,ay,art,rMd,p.i,p.name);
  var button=Math.max(32,Math.round(38*s)),barY=ay+art+Math.round(6*s),playSpace=0;
  if(p.count>0){HB_PLAYLIST_PLAY=drawPlaylistPlay(gr,lx,barY,button,p.i);playSpace=button+Math.round(10*s);}
  var addNeed=typeof ssMeasureText==='function'?Math.ceil(ssMeasureText(gr,'添加文件夹',FONT.plSub,Math.round(30*s)))+Math.round(40*s):Math.round(136*s);
  var addW=Math.round(Math.min(Math.max(Math.round(132*s),addNeed),list.w-art-48*s)),addH=Math.round(30*s),addX=Math.round(rx-addW),addY=Math.round(r.y+10*s),showAdd=canEditPl(p.i)&&addW>82*s;
  if(showAdd){
    var addHot=hv(addX,addY,addX+addW,addY+addH),addIco=Math.round(14*s);
    ssFillContinuousRect(gr,addX,addY,addW,addH,rMd,rMd,addHot?COL.buttonHover:COL.elev);
    if(typeof strokeRound==='function')strokeRound(gr,addX,addY,addW,addH,rMd,1,addHot?COL.green:COL.line);
    drawIcon(gr,'add',COL.green,addX+Math.round(10*s),addY,addIco,addH,addIco);
    tL(gr,'添加文件夹',FONT.plSub,addHot?COL.text:COL.green,addX+Math.round(10*s)+addIco+Math.round(5*s),addY,Math.max(1,addW-addIco-Math.round(20*s)),addH);
    HB_PLADD_FOLDER={x0:addX,y0:addY,x1:addX+addW,y1:addY+addH};
  }
  var sortLabel='排序：'+labelOf(PL_SORTS,plSort,'歌手');
  var sortNeed=typeof ssMeasureText==='function'?Math.ceil(ssMeasureText(gr,sortLabel,FONT.pl,button))+Math.round(48*s):Math.round(200*s);
  var sortDirW=Math.round(38*s),sortGap=Math.round(8*s),sortPillW=Math.max(1,Math.min(Math.max(Math.round(196*s),sortNeed),list.w-playSpace-sortDirW-sortGap));
  var sortX=rx-sortDirW-sortGap-sortPillW,sortY=barY;
  var tx=lx+art+24*s,tw=Math.max(1,rx-tx-(showAdd?addW+10*s:0));
  var text=ssHeaderBoxes(art,false,s);
  tL(gr,'歌单',FONT.eyebrow,COL.text,tx,ay+text.eyeY,tw,text.eyeH);
  tL(gr,p.name,FONT.title,COL.text,tx,ay+text.titleY,tw,text.titleH);
  var meta0=getMeta(p.i);
  tL(gr,p.count+' 首歌曲'+(meta0.totalSec>0?(' '+CH_DOT+' '+fmtDur(meta0.totalSec)):''),FONT.meta,SS_APPEARANCE==='dark'?COL.text:COL.text2,tx,ay+text.metaY,tw,text.metaH);
  HB_PLSORT=drawDropPill(gr,sortX,sortY,sortPillW,button,'排序：'+labelOf(PL_SORTS,plSort,'歌手'),plSortMenuOpen);
  drawSortDirBtn(gr,sortX+sortPillW+sortGap,sortY,sortDirW,button);

  // track list
  var listTop=r.y+M.headH+Math.round(8*s);
  var playW=list.playW,durW=list.durW,cgap=list.gap,moreW=list.moreW,moreX=list.moreX;
  var numX=lx+playW+Math.round(4*s),numW=ssTrackNumberWidth(s,p.count);
  var coverX=numX+numW+cgap,cs=Math.round(40*s),titleX=coverX+cs+cgap,titleW=moreX-cgap-titleX;
  var rowsTop=listTop+Math.round(34*s), rh=Math.round(M.rowH*s), cropY=r.y+r.h, viewH=cropY-rowsTop;
  var contentH=p.count*rh, maxPx=Math.max(0,contentH-viewH);   // firstRow is a PIXEL offset
  if(viewH<1)return;
  PL_MAXPX=maxPx;
  firstRow=clampPx(firstRow,maxPx); firstRowT=clampPx(firstRowT,maxPx);
  var loc=playingLoc();
  var items=getItems(p.i), meta=getMeta(p.i), shufHere=npIsShuffleOf(p.name);
  var order=getPlOrder(p.i);   // display position -> native item index
  warmOnce('pl'+p.i,items);
  var parentGr=gr,layer=ssBeginViewport('main-list',gr,r.x,rowsTop,r.w,Math.max(1,viewH));gr=layer.gr;
  for(var d=Math.floor(firstRow/rh); d<p.count; d++){
    var ry=rowsTop+d*rh-Math.round(firstRow); if(ry>=cropY) break;
    var j=order[d]; var h=items[j]; if(!h){ continue; }
    var isPlaying=(loc && loc.IsValid && loc.PlaylistIndex===p.i && loc.PlaylistItemIndex===j)
                  || (shufHere && sameHandle(h,NP));   // playing from this playlist's hidden shuffle copy
    var y0=Math.max(ry,rowsTop),y1=Math.min(ry+rh,cropY),moreY=ry+Math.round((rh-moreW)/2);
    isPlaying=isPlaying&&!ssMeterCell;
    var isHover=ssRowHover(list.rowLeft,y0,list.personalRight,y1);
    ssDrawCachedRow(gr,'pl:'+p.i+':'+j+':'+d+(isPlaying?':playing':''),r.x,ry,r.w,rh,function(gr){
      ssDrawLibraryRowSurface(gr,list,ry,rh,isHover,d%2===1);
      ssDrawTrackLead(gr,lx,ry,playW,rh,false);
      if(!isPlaying)tR(gr,String(d+1),FONT.rowNum,COL.text2,numX,ry,numW,rh);
      var alb=meta.album[j],key=meta.artkey[j],previous=order[d-1],artist=meta.artist[j];
      var repeated=alb&&key&&items[previous]&&alb===meta.album[previous]&&key===meta.artkey[previous];
      drawCover(gr,coverX,ry+(rh-cs)/2,cs,rSm,h,alb||String(j),key);
      var detail=alb&&alb!==meta.title[j]&&(!repeated||!artist)?[artist,alb].filter(Boolean).join(' '+CH_DOT+' '):artist;
      ssDrawTrackLabels(gr,meta.title[j],detail,isPlaying?COL.green:COL.text,titleX,ry,titleW,rh,s);
      drawIcon(gr,'more',isHover?COL.text:COL.text2,moreX,moreY,moreW,moreW,Math.round(17*s));
      tR(gr,meta.len[j],FONT.rowCell,COL.text2,rx-durW,ry,durW,rh);
    });
    HB_TR.push({x0:list.rowLeft,y0:y0,x1:list.personalRight,y1:y1,rowY:ry,rowH:rh,pl:p.i,item:j,displayIndex:d,pgx0:lx,pgx1:lx+playW,playOnHover:true,playVisible:true,playId:ssTrackID(h),more:{x0:moreX,y0:moreY,x1:moreX+moreW,y1:moreY+moreW},favoriteX:rx+Math.round(4*s)});
    if(isPlaying)ssMeterCell={row:HB_TR[HB_TR.length-1],x:numX,w:numW,scale:s};
  }
  layer.finish();gr=parentGr;
  if(p.count===0){ drawPlEmpty(gr,r,rowsTop-rh,cropY); drawSortMenu(gr); return; }   // no column headings over a void
  var headH=Math.round(20*s),clockW=Math.round(16*s),ruleY=listTop+Math.round(26*s);
  tR(gr,'#',FONT.head,COL.text2,numX,listTop,numW,headH);
  tL(gr,'歌曲',FONT.head,COL.text2,titleX,listTop,titleW,headH);
  drawIcon(gr,'clock',COL.text2,rx-clockW,listTop,clockW,headH,Math.round(15*s));
  gr.DrawLine(lx,ruleY,rx,ruleY,1,COL.line);
  drawScrollbar(gr,r.x+r.w-10,rowsTop,viewH,firstRow,maxPx,viewH,contentH,[r.x,r.y,r.x+r.w,cropY]);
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
  if(sub){ tC(gr,'拖入音乐文件，或从电脑中选择。',FONT.meta,COL.text2,r.x,y,r.w,24); y+=24; }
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
  var hb={x0:x-3,y0:y-3,x1:x+w+3,y1:y+PILL_H+3};
  var isHot=hv(hb.x0,hb.y0,hb.x1,hb.y1);
  var isDown=isHot&&typeof ssBtnPressed!=='undefined'&&ssBtnPressed==='pill:'+label;
  var target=isDown?-0.5:(isHot?1:0);
  var t=typeof ssBtnAnim==='function'?ssBtnAnim('pill:'+label,target,120,'main'):(isHot?1:0);
  var g=2*t;
  var bx=x-g, by=y-g, bw=w+g*2, bh=PILL_H+g*2, rad=bh/2;
  if(primary) ssFillContinuousRect(gr,bx,by,bw,bh,rad,rad,COL.text);
  else strokeRound(gr,bx,by,bw,bh,rad,t>0.5?2:1,(typeof blend==='function'&&t>0&&t<1)?blend(COL.text2,COL.text,t):(t>=0.5?COL.text:COL.text2));
  tC(gr,label,FONT.pl,primary?COL.black:COL.text,bx,by,bw,bh);
  return hb;
}
