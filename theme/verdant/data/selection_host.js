/* Selection is keyed by row occurrence, so duplicate files stay independent. */
var ssMainSelect=ssCreateSelectionController({marquee:false,dragUnselected:true,holdDelay:160}),ssNavSelect=ssCreateSelectionController(),ssQueueSelect=ssCreateSelectionController({holdDelay:160});
var ssSelectOwner=null,ssMainRows=[],ssMainIndex={},ssNavRows=[],ssQueueRows=[],ssSelectionDirty=false,ssSelectionZone=null,ssSelectionContextKey='',ssQueueSelectionKey='';
var ssSelectContext=null,ssSelectScroll=0;
var ssSelectHold=0,ssDragOverlay=null,ssSelectLeftDown=false,ssSuppressSelectionUp=false;
var ssDragLiftScale=1,ssDragRowOffsets={},ssDragRowTargets={};
function ssDropDragOverlay(){
  if(typeof ssAnimCancel==='function'){
    ssAnimCancel('drag:lift');
    for(var k in ssDragRowTargets)ssAnimCancel('drag:row:'+k);
    for(var k2 in ssDragRowOffsets)ssAnimCancel('drag:row:'+k2);
  }
  ssDragLiftScale=1;ssDragRowOffsets={};ssDragRowTargets={};
  if(ssDragOverlay&&ssDragOverlay.image)try{ssDragOverlay.image.Dispose();}catch(e){}
  ssDragOverlay=null;
}
function ssInvalidateSelections(){
  if(ssSelectLeftDown)ssSuppressSelectionUp=true;
  ssSelectLeftDown=false;
  ssDropDragOverlay();if(ssSelectHold)window.ClearTimeout(ssSelectHold);ssSelectHold=0;
  if(ssSelectScroll)window.ClearInterval(ssSelectScroll);ssSelectScroll=0;ssSelectOwner=null;ssMainRows=[];ssSelectionContextKey=ssQueueSelectionKey='';
  ssMainSelect.setContext({kind:'track',key:'invalidated',items:[],rows:[]});
}
function ssTrackID(h){return (h.RawPath||h.Path)+'|'+h.SubSong;}
function ssPlaylistInfo(index){var lists=ssState&&ssState.playlists||[];for(var i=0;i<lists.length;i++)if(lists[i].index===index)return lists[i];return null;}
function ssSelectionRepaint(){
  ssSelectionDirty=true;
  var areas=ssInteractionPainted.concat(ssSelectionRects(),ssInteractionDamage),r=null;
  // Submit one bounding damage rectangle: the host may clear the band between
  // invalidations, so restoration and invalidation must cover exactly that band.
  for(var i=0;i<areas.length;i++){var a=areas[i];if(!a||a.w<=0||a.h<=0)continue;
    if(!r)r={x:a.x,y:a.y,w:a.w,h:a.h};else{var right=Math.max(r.x+r.w,a.x+a.w),bottom=Math.max(r.y+r.h,a.y+a.h);r.x=Math.min(r.x,a.x);r.y=Math.min(r.y,a.y);r.w=right-r.x;r.h=bottom-r.y;}}
  if(!ssSceneImage||!r)r=ssSelectionZone||R.main;
  r=ssPixelRect(r);ssQueueInteractionDamage(r);window.RepaintRect(r.x,r.y,r.w,r.h,false);
}
function ssCanReorder(info){return !!info&&(typeof info.reorderable==='boolean'?info.reorderable:!!info.writable);}
function ssMainSelectionContext(){
  var rows=[],key=view,items=[],i,j,pi,order,handles,info;
  if(view==='playlist'){
    pi=plman.ActivePlaylist;info=ssPlaylistInfo(pi);key='pl:'+(info?info.guid:pi);order=getPlOrder(pi);handles=getItems(pi);
    for(i=0;i<order.length;i++)rows.push({pl:pi,item:order[i],h:handles[order[i]]});
  }else if(view==='songs'){for(i=0;i<(songsTracks||[]).length;i++)rows.push({h:songsTracks[i].h});}
  else if(view==='search'){for(i=0;i<searchTrks.length;i++)rows.push({h:searchTrks[i].h});key+=':'+searchQuery;}
  else if(view==='artist'||view==='album'){key+=':'+(view==='album'?viewAlbum:viewArtist);for(i=0;i<artistAlbums.length;i++)for(j=0;j<artistAlbums[i].tracks.length;j++)rows.push({h:artistAlbums[i].tracks[j].handle,block:i,idx:j});}
  else if(typeof ssIsPersonal==='function'&&ssIsPersonal(view)){key=ssPersonalSelectionKey();for(i=0;i<ssPersonal.items.length;i++)rows.push({track_id:ssPersonal.items[i].id,event_id:ssPersonal.items[i].event_id});}
  ssMainIndex={};for(i=0;i<rows.length;i++){items.push((rows[i].event_id!==undefined?rows[i].event_id:rows[i].item===undefined?i:rows[i].item)+':'+(rows[i].track_id||ssTrackID(rows[i].h)));if(rows[i].item!==undefined)ssMainIndex['p'+rows[i].pl+':'+rows[i].item]=i;else if(rows[i].block!==undefined)ssMainIndex['a'+rows[i].block+':'+rows[i].idx]=i;}
  var geometry=[];for(i=0;i<HB_TR.length;i++){var hb=HB_TR[i],at=ssMainRowIndex(hb,rows);if(at>=0)geometry.push({index:at,x0:hb.x0,y0:hb.y0,x1:hb.x1,y1:hb.y1});}
  ssMainRows=rows;var b=geometry.length?{x0:R.main.x,y0:geometry[0].y0,x1:R.main.x+R.main.w,y1:R.main.y+R.main.h}:null;
  ssSelectionContextKey=key;ssSelectContext={kind:'track',key:key,items:items,rows:geometry,bounds:b,writable:view==='playlist'&&ssCanReorder(info),transferable:view==='playlist'&&!!info,multiple:true};ssMainSelect.setContext(ssSelectContext);
}
function ssMainRowIndex(row,rows){
  rows=rows||ssMainRows;if(row.personal)return row.idx;if(row.songs)return row.ti;if(row.srch)return row.idx;
  var key=row.pl!==undefined?'p'+row.pl+':'+row.item:row.lib?'a'+row.block+':'+row.idx:'';return ssMainIndex[key]===undefined?-1:ssMainIndex[key];
}
function ssNavSelectionContext(){
  var visible=visiblePlaylists(),items=[],geo=[];ssNavRows=visible.slice(0);
  for(var i=0;i<visible.length;i++){var info=ssPlaylistInfo(visible[i]);items.push(info?info.guid:String(visible[i]));}
  for(i=0;i<HB_PL.length;i++){var h=HB_PL[i];geo.push({index:visible.indexOf(h.i),x0:h.x0,y0:h.y0,x1:h.x1,y1:h.y1});}
  ssSelectContext={kind:'playlist',key:'sidebar',items:items,rows:geo,bounds:geo.length?{x0:R.navLib.x,y0:geo[0].y0,x1:R.navLib.x+R.navLib.w,y1:R.navLib.y+R.navLib.h}:null,writable:true,multiple:false};ssNavSelect.setContext(ssSelectContext);
}
function ssQueueRowKey(row){
  var scope=row.scope||'native';
  return scope+':'+(scope==='remaining'?(ssState&&ssState.source)||'':row.pl===undefined?'':row.pl);
}
function ssQueueRowSelected(row){
  if(!ssQueueSelectionKey||ssQueueSelectionKey!==ssQueueRowKey(row))return false;
  var index=row.queueIndex===undefined?row.item:row.queueIndex,item=ssQueueRows[index];
  return !!(item&&(!row.track_id||row.track_id===item.track_id)&&ssQueueSelect.isSelected(index));
}
var ssQueueActionDown=null,ssQueueRemoveDown=null;
function ssQueueActionAt(x,y){
  return HB_Q.find(function(row){return row.more&&inRect(x,y,row)&&inRect(x,y,row.more);})||null;
}
function ssQueueRemoveAt(x,y){
  return HB_Q.find(function(row){return row.remove&&inRect(x,y,row)&&inRect(x,y,row.remove);})||null;
}
function ssOpenQueueMenu(row,x,y){
  var removable=row.scope==='priority'||row.scope==='remaining',extra=[];
  if(removable)extra.push({label:'从待播队列移除',run:function(){if(ssRemoveQueueRow(row))repaintQueue();}});
  if(row.track_id)extra.push({label:'播放相似歌曲（电台）',run:function(){if(typeof ssStartSimilarRadio==='function')ssStartSimilarRadio(row.track_id);else ssSend('play_similar',{track_id:row.track_id});}});
  if(row.track_id)ssOpenNativeMenu('context',{track_id:row.track_id},x,y,extra);
  else if(removable)ssShowPopup(extra,x,y,'',false,'context');
  ssSetContextTargets([row]);
}
function ssQueueSelectionContext(row){
  var scope=row.scope||'native',rows=[],items=[],geo=[],i,list;
  if(scope==='priority'||scope==='remaining'){
    list=(ssState&&(scope==='priority'?ssState.queue:ssState.remaining))||[];
    for(i=0;i<list.length;i++)rows.push({track_id:list[i].id});
  }else if(row.pl!==undefined){var hs=getItems(row.pl);for(i=0;i<hs.Count;i++)rows.push({pl:row.pl,item:i,h:hs[i],track_id:ssTrackID(hs[i])});}
  for(i=0;i<rows.length;i++)items.push(i+':'+rows[i].track_id);
  for(i=0;i<HB_Q.length;i++){var h=HB_Q[i];if((h.scope||'native')!==scope)continue;geo.push({index:h.queueIndex===undefined?h.item:h.queueIndex,x0:h.x0,y0:h.y0,x1:h.x1,y1:h.y1});}
  var info=row.pl===undefined?null:ssPlaylistInfo(row.pl);
  ssQueueRows=rows;ssQueueSelectionKey=ssQueueRowKey(row);
  ssSelectContext={kind:'queue',key:ssQueueSelectionKey,items:items,rows:geo,bounds:geo.length?{x0:R.queue.x,y0:geo[0].y0,x1:R.queue.x+R.queue.w,y1:geo[geo.length-1].y1}:null,writable:scope!=='native'||ssCanReorder(info),multiple:false};ssQueueSelect.setContext(ssSelectContext);
}
function ssSelectionDown(x,y){
  mx=x;my=y;ssSuppressSelectionUp=false;
  var row=hit(HB_TR,x,y),nav=hit(HB_PL,x,y),queue=hit(HB_Q,x,y),ctrl=utils.IsKeyPressed(17),shift=utils.IsKeyPressed(16),index=-1;
  if(row){ssMainSelectionContext();ssSelectOwner=ssMainSelect;index=ssMainRowIndex(row);}
  else if(nav){ssNavSelectionContext();ssSelectOwner=ssNavSelect;index=ssNavRows.indexOf(nav.i);}
  else if(queue){ssQueueSelectionContext(queue);ssSelectOwner=ssQueueSelect;index=queue.queueIndex===undefined?queue.item:queue.queueIndex;}
  else if(HB_TR.length&&x>=R.main.x&&x<R.main.x+R.main.w&&y>=HB_TR[0].y0&&y<R.main.y+R.main.h){ssMainSelectionContext();ssSelectOwner=ssMainSelect;}
  else return false;
  ssSelectionZone=ssSelectOwner===ssMainSelect?R.main:ssSelectOwner===ssNavSelect?R.navLib:R.queue;
  if(!ssSelectOwner.start({index:index,x:x,y:y,ctrl:ctrl&&ssSelectOwner===ssMainSelect,shift:false})){ssSelectOwner=null;return false;}
  if(typeof ssFooterSelectionNotice!=='undefined'&&ssFooterSelectionNotice)ssFlashFooter('');
  ssSelectLeftDown=true;
  if(ssSelectHold)window.ClearTimeout(ssSelectHold);
  var owner=ssSelectOwner,deadline=Date.now()+160;
  function lift(){ssSelectHold=0;if(ssSelectOwner!==owner||!ssSelectLeftDown)return;var delay=deadline-Date.now();if(delay>0){ssSelectHold=window.SetTimeout(lift,delay);return;}owner.move(mx>=0?mx:x,my>=0?my:y);ssSelectionRepaint();}
  if(!ctrl)ssSelectHold=window.SetTimeout(lift,160);
  if(!ssSelectScroll)ssSelectScroll=window.SetInterval(ssSelectionScroll,50);
  ssSelectionRepaint();return true;
}
function ssMoveOrder(count,chosen,target){var rest=[],moving={},i;for(i=0;i<chosen.length;i++)moving[chosen[i]]=true;for(i=0;i<count;i++)if(!moving[i])rest.push(i);return rest.slice(0,target).concat(chosen,rest.slice(target));}
var ssSelectionHintSeen=false;
// Sidebar rows are clipped to the actual scroll viewport by drawNav.
// The floating action stays beside the destination, never over its title.
function ssPlaylistDrop(p){
  if(!p||ssSelectOwner!==ssMainSelect||view!=='playlist'||!HB_PL.length||(p.mode!=='reorder'&&p.mode!=='transfer'))return null;
  var row=hit(HB_PL,p.pointer.x,p.pointer.y);
  if(!row)return null;
  var target=ssPlaylistInfo(row.i),from=ssSelectionContextKey.slice(3),move=utils.IsKeyPressed(16);
  if(row.guid&&(!target||target.guid!==row.guid))target=null;
  var reason=ssTransferReason(from,target,move),s=ssDensity;
  var label=reason||((move?'移动 ':'复制 ')+p.indices.length+' 首'+(!move?' · Shift 移动':''));
  var w=Math.min(Math.round(218*s),R.main.w-12),h=Math.round(36*s);
  return {info:target,move:move,reason:reason,label:label,
    highlight:{x:row.x0,y:row.y0,w:row.x1-row.x0,h:row.y1-row.y0},
    badge:{x:R.main.x+6,y:Math.round(Math.max(TBH,Math.min(H-h,(row.y0+row.y1-h)/2))),w:w,h:h}};
}
function ssDrawPlaylistDrop(gr,drop){
  var a=drop.highlight,b=drop.badge,rad=Math.min(8,Math.floor(a.h/2)),color=drop.reason?COL.text2:COL.green;
  if(a.h>3){
    ssFillContinuousRect(gr,a.x+3,a.y+1,a.w-6,a.h-2,rad,rad,drop.reason?COL.rowHover:ssAccent(32));
    ssStrokeContinuousRect(gr,a.x+3.5,a.y+1.5,a.w-7,a.h-3,rad,rad,1,color);
  }
  ssFillContinuousRect(gr,b.x,b.y,b.w,b.h,8,8,COL.elev);
  ssStrokeContinuousRect(gr,b.x+.5,b.y+.5,b.w-1,b.h-1,8,8,1,color);
  tC(gr,drop.label,FONT.pl,COL.text,b.x+4,b.y,b.w-8,b.h);
}
function ssSelectionUp(x,y){
  ssSelectLeftDown=false;
  if(ssSelectHold)window.ClearTimeout(ssSelectHold);ssSelectHold=0;ssDropDragOverlay();
  if(!ssSelectOwner)return false;
  if(ssSelectScroll)window.ClearInterval(ssSelectScroll);ssSelectScroll=0;
  var owner=ssSelectOwner,action=owner.end(x,y);
  var drop=action&&ssPlaylistDrop({mode:action.mode,indices:action.indices,pointer:{x:x,y:y}});
  ssSelectOwner=null;
  if(!action){ssSelectionRepaint();return true;}
  if(drop){
    var args=ssSelectedTrackArgs(action.indices);
    if(args.missingIdentity)ssShowToast('歌曲标识不完整，请重新选择');
    else if(drop.reason)ssTransferToast(drop.reason);
    else if(!args.playlist_guid||action.key!=='pl:'+args.playlist_guid)ssShowToast('原歌单已变化，请重新选择');
    else ssTransferTracks(args,drop.info,drop.move,null);
    ssSelectionRepaint();return true;
  }
  if(action.type==='reorder'&&action.changed)ssCommitSelectionOrder(owner,action);
  if(action.type!=='click'&&action.type!=='reorder'&&typeof ssFlashFooter==='function'){
    var count=owner.selectedIndices().length;
    if(count){
      ssFlashFooter('已选 '+count+' 首'+(ssSelectionHintSeen?'':' · Ctrl 多选 · 长按拖动'),true);
      ssSelectionHintSeen=true;
    }
  }
  ssSelectionRepaint();return action.type!=='click';
}
function ssCommitSelectionOrder(owner,action){
    if(owner===ssMainSelect){
      var pi=plman.ActivePlaylist,info=ssPlaylistInfo(pi),hs=getItems(pi),expected=[],order=ssMoveOrder(ssMainRows.length,action.indices,action.targetIndex).map(function(i){return ssMainRows[i].item;});
      for(var k=0;k<hs.Count;k++)expected.push(ssTrackID(hs[k]));
      plSort='manual';plSortDir='asc';ssSend('track_reorder',{playlist_guid:info.guid,expected:expected,order:order});
    }else if(owner===ssNavSelect){
      var all=ssState.playlists,visible=ssNavRows,permutation=ssMoveOrder(visible.length,action.indices,action.targetIndex),slots={},next=0,order2=[];
      for(var i=0;i<visible.length;i++)slots[visible[i]]=true;
      for(i=0;i<all.length;i++)order2.push(slots[i]?visible[permutation[next++]]:i);
      ssSend('playlist_reorder',{expected:all.map(function(p){return p.guid;}),order:order2});
    }else{
      var scope=action.key.split(':')[0],ids=ssQueueRows.map(function(r){return r.track_id;}),order3=ssMoveOrder(ids.length,action.indices,action.targetIndex);
      if(scope==='native'){var entry=ssQueueRows[0],inf=ssPlaylistInfo(entry.pl);ssSend('track_reorder',{playlist_guid:inf.guid,expected:ids,order:order3});}
      else ssSend('queue_reorder',{scope:scope,source:ssState.source,expected:ids,order:order3});
    }
}
function ssCancelSelectionGesture(){if(ssSelectLeftDown)ssSuppressSelectionUp=true;ssSelectLeftDown=false;if(ssSelectHold)window.ClearTimeout(ssSelectHold);ssSelectHold=0;ssDropDragOverlay();if(ssSelectOwner)ssSelectOwner.cancel();ssSelectOwner=null;if(ssSelectScroll)window.ClearInterval(ssSelectScroll);ssSelectScroll=0;ssSelectionRepaint();}
function ssSelectionMove(x,y,mask){
  if(!ssSelectOwner)return false;var held=typeof mask==='number'?!!(mask&1):ssSelectLeftDown;
  if(!held){ssCancelSelectionGesture();return false;}
  ssSelectOwner.move(x,y);
  if(ssSelectOwner===ssMainSelect&&view==='playlist'&&typeof ssClearTransferNotice==='function'&&ssTransferNotice){
    var p=ssSelectOwner.preview();
    if(p&&(p.mode==='transfer'||p.mode==='reorder'))ssClearTransferNotice();
  }
  ssSelectionRepaint();return true;
}
function ssSelectionScroll(){
  if(ssSelectOwner&&(mx<0||my<0)&&typeof utils.IsKeyPressed==='function'&&!utils.IsKeyPressed(1)){ssCancelSelectionGesture();return;}
  var p=ssSelectOwner&&ssSelectOwner.preview();
  if(!p||!p.moved)return;
  if(ssSelectOwner===ssMainSelect&&view==='playlist'&&(p.mode==='reorder'||p.mode==='transfer')&&
      R.navLib&&mx>=R.navLib.x&&mx<R.navLib.x+R.navLib.w&&NAV_MAX>0){
    var rail=typeof ssScrollGeometry!=='undefined'&&ssScrollGeometry.scrolln;
    var top=rail?rail.y0:HB_PL.length?HB_PL[0].y0:R.navLib.y;
    var bottom=rail?rail.y1:HB_PL.length?HB_PL[HB_PL.length-1].y1:R.navLib.y+R.navLib.h;
    var edge=Math.min(24,(bottom-top)/3),step=my<top+edge?-18:my>=bottom-edge?18:0;
    if(step&&my>=top-10&&my<bottom+10){
      var next=clampPx(navScroll+step,NAV_MAX);
      if(navScroll!==next){navScroll=navScrollT=next;repaintNav();}
    }
    return;
  }
  var b=ssSelectContext.bounds;if(!b||mx<b.x0||mx>b.x1)return;var delta=my<b.y0+24?-24:my>b.y1-24?24:0;if(!delta)return;
  if(ssSelectOwner===ssMainSelect){
    if(view==='playlist')firstRow=firstRowT=clampPx(firstRow+delta,PL_MAXPX);
    else if(view==='songs')songsScroll=songsScrollT=clampPx(songsScroll+delta,SONGS_MAXPX);
    else if(view==='search')searchScroll=searchScrollT=clampPx(searchScroll+delta,SEARCH_MAXPX);
    else if(typeof ssIsPersonal==='function'&&ssIsPersonal(view))ssPersonalScroll=ssPersonalScrollT=clampPx(ssPersonalScroll+delta,SS_PERSONAL_MAX);else return;repaintMain();
  }else if(ssSelectOwner===ssNavSelect){navScroll=navScrollT=clampPx(navScroll+delta,NAV_MAX);repaintNav();}
  else{ssQueueScroll=ssQueueScrollT=clampPx(ssQueueScroll+delta,SS_QUEUE_MAX);repaintQueue();}
  ssSelectionRefreshGeometry();ssSelectOwner.move(mx,my);
}
function ssSelectionRefreshGeometry(){
  if(!ssSelectOwner||!ssSelectContext)return;var geo=[],list=ssSelectOwner===ssMainSelect?HB_TR:ssSelectOwner===ssNavSelect?HB_PL:HB_Q;
  for(var i=0;i<list.length;i++){var h=list[i],at=ssSelectOwner===ssMainSelect?ssMainRowIndex(h):ssSelectOwner===ssNavSelect?ssNavRows.indexOf(h.i):h.queueIndex===undefined?h.item:h.queueIndex;
    if(ssSelectOwner===ssQueueSelect&&(h.scope||'native')!==ssSelectContext.key.split(':')[0])continue;geo.push({index:at,x0:h.x0,y0:h.y0,x1:h.x1,y1:h.y1});}
  ssSelectContext.rows=geo;ssSelectOwner.updateGeometry(geo,ssSelectContext.bounds);
}
function ssSelectionRects(){
  var rects=[];for(var i=0;i<HB_TR.length;i++){var h=HB_TR[i];if(ssMainSelect.isSelected(ssMainRowIndex(h)))rects.push({x:h.x0,y:h.y0,w:h.x1-h.x0,h:h.y1-h.y0});}
  for(var h of HB_Q)if(ssQueueRowSelected(h))rects.push({x:h.x0,y:h.y0,w:h.x1-h.x0,h:h.y1-h.y0});
  var p=ssSelectOwner&&ssSelectOwner.preview();if(p&&p.rect){var r=p.rect;rects.push({x:r.x0-2,y:r.y0-2,w:r.x1-r.x0+4,h:r.y1-r.y0+4});}
  if(p&&p.indicator){var q=p.indicator;rects.push({x:q.x0-2,y:q.y-2,w:q.x1-q.x0+4,h:5});}
  var drop=ssPlaylistDrop(p);
  if(drop)rects.push(drop.highlight,drop.badge);
  if(p&&(p.mode==='reorder'||p.mode==='transfer')&&p.origin){
    rects.push({x:p.origin.x0,y:p.origin.y0,w:p.origin.x1-p.origin.x0,h:p.origin.y1-p.origin.y0});
    if(!drop){
      var ghost=ssDragRect(p),padX=Math.ceil(ghost.w*0.02)+10,padY=Math.ceil(ghost.h*0.03)+16;
      var gx=Math.max(0,ghost.x-padX),gy=Math.max(0,ghost.y-padY);
      rects.push({x:gx,y:gy,w:Math.min(W-gx,ghost.w+padX*2),h:Math.min(H-gy,ghost.h+padY*2)});
    }
    if(ssSelectContext&&ssSelectContext.rows){
      for(i=0;i<ssSelectContext.rows.length;i++){
        var sr=ssSelectContext.rows[i],dy=ssDragRowOffsets[sr.index]||0;
        if(Math.abs(dy)>0.2||ssDragRowTargets[sr.index]){
          var sy0=Math.min(sr.y0,sr.y0+dy),sy1=Math.max(sr.y1,sr.y1+dy);
          rects.push({x:sr.x0,y:sy0-1,w:sr.x1-sr.x0,h:sy1-sy0+2});
        }
      }
    }
  }
  return rects;
}
function ssDragAnimEnabled(){
  return typeof ssAnimSpring==='function'&&typeof ssAnimEnabled==='function'&&ssAnimEnabled();
}
function ssUpdateDragDisplacements(p){
  if(!ssDragAnimEnabled()||!p||p.mode!=='reorder'||!p.origin||!ssSelectContext||!ssSelectContext.rows)return false;
  var rows=ssSelectContext.rows,chosen=p.indices||[];
  var single=chosen.length===1?chosen[0]:-1;
  var rowH=Math.round(p.origin.y1-p.origin.y0);
  var active=single>=0&&!!p.indicator&&p.insertIndex!==null&&p.insertIndex!==undefined;
  var anyTarget=false;
  for(var i=0;i<rows.length;i++){
    var idx=rows[i].index,target=0;
    if(active&&idx!==single){
      if(p.insertIndex<=idx&&idx<single)target=rowH;
      else if(single<idx&&idx<p.insertIndex)target=-rowH;
    }
    if(target!==0)anyTarget=true;
    if(ssDragRowTargets[idx]!==target){
      ssDragRowTargets[idx]=target;
      var cur=ssDragRowOffsets[idx]||0;
      (function(rowIdx,tgt,fromVal){
        ssAnimSpring('drag:row:'+rowIdx,tgt,{from:fromVal,omega:22,epsilon:0.3,onUpdate:function(v){
          ssDragRowOffsets[rowIdx]=v;
          if(ssSelectOwner)ssSelectionRepaint();
        },onDone:function(){
          ssDragRowOffsets[rowIdx]=tgt;
          if(ssSelectOwner)ssSelectionRepaint();
        }});
      })(idx,target,cur);
    }
  }
  return active&&anyTarget;
}
function ssDrawDragDisplacedRows(gr,p){
  if(!ssSceneImage||!ssSelectContext||!ssSelectContext.rows)return false;
  var rows=ssSelectContext.rows,chosen=p.indices||[],single=chosen.length===1?chosen[0]:-1;
  if(single<0)return false;
  var hasActive=false,i,row,dy;
  for(i=0;i<rows.length;i++){
    row=rows[i];dy=ssDragRowOffsets[row.index]||0;
    if(Math.abs(dy)>0.3||ssDragRowTargets[row.index]){hasActive=true;break;}
  }
  if(!hasActive)return false;
  var bounds=ssSelectContext.bounds;
  var minY=bounds?bounds.y0:0,maxY=bounds?bounds.y1:H;
  // Clear vacated region before blitting displaced rows cleanly from ssSceneImage.
  for(i=0;i<rows.length;i++){
    row=rows[i];dy=ssDragRowOffsets[row.index]||0;
    if(row.index===single||Math.abs(dy)>0.3||ssDragRowTargets[row.index]){
      gr.FillSolidRect(row.x0,row.y0,row.x1-row.x0,row.y1-row.y0,COL.base);
    }
  }
  for(i=0;i<rows.length;i++){
    row=rows[i];if(row.index===single)continue;
    dy=ssDragRowOffsets[row.index]||0;
    if(Math.abs(dy)<=0.3&&!ssDragRowTargets[row.index])continue;
    var rw=Math.round(row.x1-row.x0),rh=Math.round(row.y1-row.y0);
    var destY=Math.round(row.y0+dy);
    var clipTop=Math.max(destY,minY),clipBot=Math.min(destY+rh,maxY);
    if(clipBot>clipTop){
      var srcY=Math.round(row.y0)+(clipTop-destY),ch=clipBot-clipTop;
      gr.DrawImage(ssSceneImage,Math.round(row.x0),clipTop,rw,ch,Math.round(row.x0),srcY,rw,ch);
    }
  }
  return true;
}
function ssDragRect(p){return {x:Math.round(Math.max(4,Math.min(W-(p.origin.x1-p.origin.x0)-4,p.origin.x0+p.pointer.x-p.grab.x))),y:Math.round(Math.max(TBH,Math.min(H-(p.origin.y1-p.origin.y0)-4,p.origin.y0+p.pointer.y-p.grab.y))),w:Math.round(p.origin.x1-p.origin.x0),h:Math.round(p.origin.y1-p.origin.y0)};}
function ssDrawDragOverlay(gr,p){
  if(!p.origin||!ssSceneImage)return;
  var source=p.origin,r=ssDragRect(p);
  if(!ssDragOverlay){
    var sx=Math.max(0,Math.floor(source.x0)),sy=Math.max(0,Math.floor(source.y0));
    ssDragOverlay={image:ssSceneImage.Clone(sx,sy,Math.min(r.w,W-sx),Math.min(r.h,H-sy))};
    if(ssDragAnimEnabled()){
      ssDragLiftScale=1;
      ssAnimSpring('drag:lift',1.03,{from:1,omega:24,epsilon:0.001,onUpdate:function(v){
        ssDragLiftScale=v;if(ssSelectOwner)ssSelectionRepaint();
      },onDone:function(){
        ssDragLiftScale=1.03;if(ssSelectOwner)ssSelectionRepaint();
      }});
    }else ssDragLiftScale=1;
  }
  var sc=ssDragAnimEnabled()?ssDragLiftScale:1;
  var dw=sc===1?r.w:Math.round(r.w*sc),dh=sc===1?r.h:Math.round(r.h*sc);
  var dx=sc===1?r.x:Math.round(r.x-(dw-r.w)/2),dy=sc===1?r.y:Math.round(r.y-(dh-r.h)/2);
  var rMd=typeof ssRad==='function'?ssRad('md'):8;
  if(sc>1&&typeof ssAlpha==='function'){
    ssFillContinuousRect(gr,dx-2,dy+10,dw+4,dh+2,rMd+3,rMd+3,ssAlpha(COL.shadow,26));
    ssFillContinuousRect(gr,dx,dy+6,dw,dh+1,rMd+1,rMd+1,ssAlpha(COL.shadow,44));
    ssFillContinuousRect(gr,dx+1,dy+3,dw-2,dh,rMd,rMd,ssAlpha(COL.shadow,60));
  }else{
    ssFillContinuousRect(gr,dx+2,dy+4,dw,dh,rMd,rMd,COL.shadow);
  }
  gr.DrawImage(ssDragOverlay.image,dx,dy,dw,dh,0,0,r.w,r.h,0,248);
  ssStrokeContinuousRect(gr,dx+.5,dy+.5,dw-1,dh-1,rMd,rMd,1,COL.line);
  if(p.indices.length>1){gr.FillEllipse(dx+dw-30,dy+7,24,24,COL.text);tC(gr,String(p.indices.length),FONT.pl,COL.base,dx+dw-30,dy+7,24,24);}
}
function ssPaintSelectedTrack(gr,row,lifted){
  var width=row.x1-row.x0,height=row.y1-row.y0,rSm=typeof ssRad==='function'?ssRad('sm'):4;
  ssFillContinuousRect(gr,row.x0,row.y0,width,height,rSm,rSm,lifted?COL.elev:ssAccent(36));
  if(lifted)return;
  var x=Math.ceil(row.x0),y=Math.ceil(row.y0);
  var edge=Math.min(Math.floor(row.x1)-x,Math.max(1,Math.round(2*ssDensity)));
  var visibleHeight=Math.floor(row.y1)-y;
  if(edge>0&&visibleHeight>0)gr.FillSolidRect(x,y,edge,visibleHeight,COL.green);
}
function ssDrawSelection(gr){
  ssSelectionDirty=false;
  ssSelectionRefreshGeometry();
  var info=view==='playlist'?ssPlaylistInfo(plman.ActivePlaylist):null,key=view==='playlist'?'pl:'+(info?info.guid:plman.ActivePlaylist):view==='artist'?view+':'+viewArtist:view==='search'?view+':'+searchQuery:view;
  if(typeof ssIsPersonal==='function'&&ssIsPersonal(view))key=ssPersonalSelectionKey();
  if(key!==ssSelectionContextKey){ssMainRows=[];ssMainSelect.setContext({kind:'track',key:key,items:[],rows:[]});}
  var p=ssSelectOwner&&ssSelectOwner.preview(),drop=ssPlaylistDrop(p);
  var lifting=p&&!drop&&(p.mode==='reorder'||p.mode==='transfer');
  for(var i=0;i<HB_TR.length;i++){
    var h=HB_TR[i],at=ssMainRowIndex(h);
    if(ssMainSelect.isSelected(at))ssPaintSelectedTrack(gr,h,lifting&&ssSelectOwner===ssMainSelect);
  }
  if(lifting&&ssSelectOwner!==ssMainSelect&&p.origin){var rSlot=typeof ssRad==='function'?ssRad('sm'):4,rows=ssSelectContext.rows;for(i=0;i<rows.length;i++)if(rows[i].index===p.origin.index){var slot=rows[i];ssFillContinuousRect(gr,slot.x0,slot.y0,slot.x1-slot.x0,slot.y1-slot.y0,rSlot,rSlot,COL.elev);break;}}
  for(var h of HB_Q)if(ssQueueRowSelected(h))ssPaintSelectedTrack(gr,h,lifting&&ssSelectOwner===ssQueueSelect);
  if(!p)return;
  if(p.rect){var r=p.rect,w=r.x1-r.x0,h2=r.y1-r.y0;if(w>0&&h2>0){gr.FillSolidRect(r.x0,r.y0,w,h2,ssAccent(28));gr.DrawRect(r.x0,r.y0,w,h2,1,COL.green);}}
  if(drop){ssUpdateDragDisplacements(p);ssDrawPlaylistDrop(gr,drop);return;}
  var shiftedGap=lifting&&ssUpdateDragDisplacements(p);
  if(lifting)shiftedGap=ssDrawDragDisplacedRows(gr,p)||shiftedGap;
  if(p.indicator&&!shiftedGap){var q=p.indicator;gr.DrawLine(q.x0,q.y,q.x1,q.y,2,COL.green);}
  if(lifting)ssDrawDragOverlay(gr,p);
}
function ssSelectionPayload(row,menuHandles){
  ssMainSelectionContext();var index=ssMainRowIndex(row);
  if(!ssMainSelect.isSelected(index)){ssMainSelect.start({index:index,x:row.x0+1,y:row.y0+1});ssMainSelect.end(row.x0+1,row.y0+1);}
  return ssSelectedTrackArgs(ssMainSelect.selectedIndices(),menuHandles);
}
function ssSelectedTrackArgs(indices,menuHandles){
  var selected=indices.map(function(i){return ssMainRows[i];});
  // A display path may refer to an archive or a different subsong. Fail the
  // whole transfer before putting any of the selected occurrences on the wire.
  if(selected.some(function(r){
    return !r||r.pl!==undefined&&(!r.h||!r.h.RawPath||!Number.isInteger(r.h.SubSong)||r.h.SubSong<0);
  }))return {tracks:[],missingIdentity:true};
  var args={tracks:selected.map(function(r){
    if(menuHandles&&r.h)menuHandles.push(r.h);
    return r.track_id||ssTrackID(r.h);
  })};
  if(selected.length&&selected[0].pl!==undefined){
    var info=ssPlaylistInfo(selected[0].pl);
    if(info&&ssSelectionContextKey==='pl:'+info.guid){args.playlist_guid=info.guid;args.items=selected.map(function(r){return r.item;});}
  }
  return args;
}
function ssToggleTrackSelection(row){
  ssCancelSelectionGesture();ssMainSelectionContext();var index=ssMainRowIndex(row);if(index<0)return true;
  ssMainSelect.start({index:index,x:row.x0+1,y:row.y0+1,ctrl:true});ssMainSelect.end(row.x0+1,row.y0+1);
  ssSelectionZone=R.main;ssSelectionRepaint();return true;
}
function ssTrackPersonalFlag(id,field){
  if(!id)return false;
  if(typeof ssPersonalFlags!=='undefined'&&ssPersonalFlags&&ssPersonalFlags[id])return !!ssPersonalFlags[id][field];
  if(typeof view!=='undefined'&&((field==='favorite'&&view==='favorites')||(field==='later'&&view==='later')))return true;
  var summary=typeof ssState!=='undefined'&&ssState&&ssState.personal;
  if(summary){
    var nowId=(typeof NP!=='undefined'&&NP&&typeof ssTrackID==='function')?ssTrackID(NP):(ssState.now_id||'');
    if(nowId&&nowId===id)return field==='favorite'?!!summary.now_favorite:!!summary.now_later;
  }
  return typeof ssPersonalFlag==='function'?!!ssPersonalFlag(id)[field]:false;
}
function ssBatchTrackMenu(row,x,y){
  var menuHandles=[],args=ssSelectionPayload(row,menuHandles),lists=ssState&&ssState.playlists||[],copy=[],move=[],info=row.pl!==undefined&&ssPlaylistInfo(row.pl),canMove=!!info&&ssTransferWritable(info);
  if(args.missingIdentity){ssShowToast('歌曲标识不完整，请重新选择');return true;}
  function transfer(target,moving,create){var fields={};for(var k in args)fields[k]=args[k];fields.move=moving;fields.new_playlist=!!create;if(target)fields.target_guid=target;ssSend('tracks_transfer',fields);}
  copy.push({label:'新建歌单',run:function(){transfer('',false,true);}});move.push({label:'新建歌单',run:function(){transfer('',true,true);}});
  for(var i=0;i<lists.length;i++)(function(p){if(isHiddenPl(p.name)||!p.writable||p.autoplaylist||p.index===row.pl)return;copy.push({label:p.name,run:function(){transfer(p.guid,false,false);}});move.push({label:p.name,run:function(){transfer(p.guid,true,false);}});})(lists[i]);
  if(copy.length>1){copy.splice(1,0,{separator:true});move.splice(1,0,{separator:true});}
  var extra=[{label:'排到待播队尾',run:function(){ssSend('queue_add',args);}}];
  if(ssState&&ssState.queue_insert_next)extra.push({label:'下一首播放（保留来源）',run:function(){ssSend('queue_add',{tracks:args.tracks,position:'next'});}});
  if(row.srch&&args.tracks.length===1)extra.push({label:'立即播放并切换到搜索结果',run:function(){if(searchTrks[row.idx]&&searchTrks[row.idx].id===args.tracks[0])ssPlaySearchHit(row.idx);}});
  if(args.tracks.length===1)extra.push({label:'播放相似歌曲（电台）',run:function(){if(typeof ssStartSimilarRadio==='function')ssStartSimilarRadio(args.tracks[0]);else ssSend('play_similar',{track_id:args.tracks[0]});}});
  if(info&&args.playlist_guid){
    extra.push({separator:true},{label:'复制歌曲    Ctrl+C',run:function(){ssRememberTracks(args,false);}});
    if(canMove)extra.push({label:'剪切歌曲    Ctrl+X',run:function(){ssRememberTracks(args,true);}});
    var paste=ssPasteEntry(info);if(paste)extra.push(paste);
  }
  extra.push({label:'添加到歌单',children:copy});
  if(args.tracks.length>1)extra.unshift({label:'已选 '+args.tracks.length+' 首歌曲',heading:true});
  if(canMove)extra.push({label:'移动到歌单',children:move},{label:'从此歌单移除',run:function(){ssSend('tracks_remove',args);}});
  if(typeof ssPersonalEnabled==='function'&&ssPersonalEnabled()){
    var multi=args.tracks.length>1;
    var allFav=args.tracks.length>0&&args.tracks.every(function(id){return ssTrackPersonalFlag(id,'favorite');});
    var allLater=args.tracks.length>0&&args.tracks.every(function(id){return ssTrackPersonalFlag(id,'later');});
    extra.push({separator:true});
    extra.push(allFav
      ?{label:multi?'取消收藏所选歌曲':'取消收藏',run:function(){ssPersonalSet('favorites',args.tracks,false);}}
      :{label:multi?'收藏所选歌曲':'收藏',run:function(){ssPersonalSet('favorites',args.tracks,true);}});
    extra.push(allLater
      ?{label:'从稍后听移除',run:function(){ssPersonalSet('later',args.tracks,false);}}
      :{label:'添加到稍后听',run:function(){ssPersonalSet('later',args.tracks,true);}});
  }
  ssOpenNativeMenu('context',args,x,y,extra,menuHandles);
  ssSetContextTargets(HB_TR.filter(function(target){return ssMainSelect.isSelected(ssMainRowIndex(target));}));
  repaintAll();return true;
}
function ssEnqueueRow(row){var h=row.pl!==undefined?getItems(row.pl)[row.item]:row.songs?songsTracks[row.ti].h:row.srch?searchTrks[row.idx].h:row.lib?artistAlbums[row.block].tracks[row.idx].handle:null,id=row.track_id||(h?ssTrackID(h):'');if(id){rightTab='queue';ssSend('queue_add',{tracks:[id],play:true});repaintAll();}}
