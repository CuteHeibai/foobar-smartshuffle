/* Native personal library: bounded pages and revision-scoped visible membership. */
var ssPersonal={kind:'',offset:0,limit:50,total:0,revision:-1,items:[],loading:false,error:'',request:''};
var ssPersonalRevision=-1,ssPersonalRequests={},ssPersonalFlags=Object.create(null),ssPersonalFlagRev=Object.create(null),ssPersonalFlagFlight='',ssPersonalFlagTimer=0,ssPersonalVisibleIDs=[];
var ssPersonalPrefetchCache=null,ssPersonalPrefetchIDs=[],ssPersonalWantedIDs=[];
var ssPersonalHandleSource=null,ssPersonalHandles=Object.create(null),ssPersonalPID=0,ssPersonalCurrent=null,ssPersonalWasEnabled=false;
var HB_PERSONAL=[],HB_PERSONAL_ACTIONS=[],ssPersonalPressed=null,ssPersonalScroll=0,ssPersonalScrollT=0,SS_PERSONAL_MAX=0;
function ssPersonalEnabled(){return !!(ssState&&ssState.personal&&ssState.personal.enabled===true);}
function ssPersonalGutter(){return ssPersonalEnabled()?32*ssDensity:0;}
function ssIsPersonal(kind){return kind==='history'||kind==='favorites'||kind==='later';}
function ssPersonalTitle(kind){return kind==='history'?'播放历史':kind==='favorites'?'我的收藏':'稍后听';}
function ssPersonalSelectionKey(){return view+':'+ssPersonal.offset+':'+ssPersonal.revision;}
function ssPersonalIDs(ids){var seen=Object.create(null),out=[];for(var i=0;i<(ids||[]).length;i++){var id=ids[i];if(typeof id==='string'&&id&&!seen[id]){seen[id]=true;out.push(id);}}return out;}
function ssPersonalClear(){ssPersonal.items=[];ssPersonal.error='';if(typeof ssInvalidateSelections==='function')ssInvalidateSelections();}
function ssOpenPersonal(kind){
  if(!ssIsPersonal(kind))return;
  var switching=ssPersonal.kind!==kind||ssPersonal.offset!==0;
  view=kind;ssPersonal.kind=kind;ssPersonal.offset=0;ssPersonal.total=0;ssPersonal.request='';ssPersonalScroll=ssPersonalScrollT=0;
  if(switching)ssPersonalClear();
  if(ssState&&ssState.personal)ssPersonalRevision=Number(ssState.personal.revision);
  if(ssPersonalEnabled())ssPersonalReload(switching);else repaintAll();
}
function ssPersonalReload(clearFirst){
  if(!ssPersonalEnabled()||!ssIsPersonal(view)||ssPersonal.kind!==view)return;
  if(clearFirst)ssPersonalClear();
  else ssPersonal.error='';
  ssPersonal.loading=true;
  if(!ssPersonal.request){
    var id=ssSend('personal_list',{kind:ssPersonal.kind,offset:ssPersonal.offset,limit:ssPersonal.limit});
    ssPersonal.request=id;ssPersonalRequests[id]={kind:ssPersonal.kind,offset:ssPersonal.offset,revision:ssPersonalRevision};
  }
  repaintAll();
}
function ssPersonalPage(delta){
  if(ssPersonal.loading)return;
  var offset=Math.max(0,Math.min(Math.max(0,Math.ceil(ssPersonal.total/ssPersonal.limit)-1)*ssPersonal.limit,ssPersonal.offset+delta*ssPersonal.limit));
  if(offset===ssPersonal.offset)return;
  ssPersonal.offset=offset;ssPersonalScroll=ssPersonalScrollT=0;ssPersonalReload(true);
}
var ssPersonalOptimistic=Object.create(null);
function ssPersonalFlagStale(id){return !ssPersonalFlags[id]||ssPersonalFlagRev[id]!==ssPersonalRevision;}
function ssPersonalHasOptimistic(id){
  for(var k in ssPersonalOptimistic){
    var snap=ssPersonalOptimistic[k];
    if(!snap||!snap.entries)continue;
    for(var i=0;i<snap.entries.length;i++)if(snap.entries[i].id===id)return true;
  }
  return false;
}
function ssPersonalRollback(reqId){
  var snap=ssPersonalOptimistic[reqId];
  if(!snap)return;
  delete ssPersonalOptimistic[reqId];
  for(var i=0;i<snap.entries.length;i++){
    var e=snap.entries[i];
    if(e.had){ssPersonalFlags[e.id]=e.prev;if(e.prevRev!==undefined)ssPersonalFlagRev[e.id]=e.prevRev;else delete ssPersonalFlagRev[e.id];}
    else{delete ssPersonalFlags[e.id];delete ssPersonalFlagRev[e.id];}
  }
  if(ssState&&ssState.personal){
    if(snap.hadNow)ssState.personal[snap.nowKey]=snap.prevNow;
    if(snap.hadResume)ssState.personal[snap.resumeKey]=snap.prevResume;
  }
  if(typeof repaintBar==='function')repaintBar();
  if(typeof repaintMain==='function')repaintMain(false);
}
function ssPersonalSet(kind,tracks,value){
  if(!ssPersonalEnabled()||(kind!=='favorites'&&kind!=='later'))return;
  tracks=ssPersonalIDs(tracks);if(!tracks.length||(typeof value!=='boolean'&&tracks.length!==1))return;
  var args={kind:kind,tracks:tracks};if(typeof value==='boolean')args.value=value;
  var field=kind==='favorites'?'favorite':'later';
  var nowKey=kind==='favorites'?'now_favorite':'now_later';
  var resumeKey=kind==='favorites'?'resume_favorite':'resume_later';
  var p=ssState&&ssState.personal;
  var nowId=(typeof NP!=='undefined'&&NP&&typeof ssTrackID==='function')?ssTrackID(NP):(ssState&&ssState.now_id||'');
  var resId=ssState&&ssState.resume&&ssState.resume.id||'';
  var targetVal=typeof value==='boolean'?value:!(tracks.length===1&&((nowId&&tracks[0]===nowId&&p&&typeof p[nowKey]==='boolean')?p[nowKey]:(ssPersonalFlags[tracks[0]]?ssPersonalFlags[tracks[0]][field]:false)));
  var snap={entries:[],nowKey:nowKey,resumeKey:resumeKey,hadNow:false,prevNow:false,hadResume:false,prevResume:false};
  var barTouched=false;
  for(var i=0;i<tracks.length;i++){
    var tid=tracks[i],had=!!ssPersonalFlags[tid],prev=had?{favorite:!!ssPersonalFlags[tid].favorite,later:!!ssPersonalFlags[tid].later}:null;
    snap.entries.push({id:tid,had:had,prev:prev,prevRev:ssPersonalFlagRev[tid]});
    var next={favorite:prev?prev.favorite:false,later:prev?prev.later:false};
    next[field]=targetVal;
    ssPersonalFlags[tid]=next;
    ssPersonalFlagRev[tid]=ssPersonalRevision;
    if(p&&nowId&&tid===nowId){snap.hadNow=true;snap.prevNow=!!p[nowKey];p[nowKey]=targetVal;barTouched=true;}
    if(p&&resId&&tid===resId){snap.hadResume=true;snap.prevResume=!!p[resumeKey];p[resumeKey]=targetVal;barTouched=true;}
  }
  if(barTouched&&typeof repaintBar==='function')repaintBar();
  if(typeof repaintMain==='function')repaintMain(false);
  var reqId=ssSend('personal_set',args,function(reply){
    if(reply&&reply.ok===false){
      ssPersonalRollback(reqId);
      if(typeof ssShowToast==='function')ssShowToast('操作失败：'+(reply.message||reply.error||'请重试'),'error');
    }else delete ssPersonalOptimistic[reqId];
  });
  ssPersonalOptimistic[reqId]=snap;
}
function ssPersonalFlag(id){return ssPersonalFlags[id]||{favorite:false,later:false};}
function ssPersonalVisible(ids,prefetch){
  if(!ssPersonalEnabled())return;
  if(arguments.length>1)ssPersonalPrefetchIDs=prefetch||[];
  ssPersonalVisibleIDs=ssPersonalIDs(ids).slice(0,256);
  ssPersonalWantedIDs=ssPersonalIDs(ssPersonalVisibleIDs.concat(ssPersonalPrefetchIDs)).slice(0,256);
  if(!ssPersonalFlagTimer&&!ssPersonalFlagFlight&&ssPersonalWantedIDs.some(ssPersonalFlagStale))
    ssPersonalFlagTimer=window.SetTimeout(ssPersonalFetchFlags,40);
}
function ssPersonalFetchFlags(){
  ssPersonalFlagTimer=0;if(!ssPersonalEnabled()||ssPersonalFlagFlight)return;
  if((typeof ssMiniWaiting!=='undefined'&&ssMiniWaiting)||(typeof ssMiniPlayerActive==='function'&&ssMiniPlayerActive()))return;
  var ids=ssPersonalWantedIDs.filter(ssPersonalFlagStale);if(!ids.length)return;
  var id=ssSend('personal_flags',{tracks:ids});ssPersonalFlagFlight=id;ssPersonalRequests[id]={flags:true,revision:ssPersonalRevision,tracks:ids};
}
function ssPersonalReadFailed(r){
  var request=ssPersonalRequests[r.id];
  if(!request)return;
  delete ssPersonalRequests[r.id];
  if(request.flags){
    if(ssPersonalFlagFlight!==r.id)return;
    ssPersonalFlagFlight='';
    // Unknown membership is not a negative answer. Keep the cache and query
    // only the rows still visible after the cooldown, never on each repaint.
    if(!ssPersonalFlagTimer&&ssPersonalEnabled())ssPersonalFlagTimer=window.SetTimeout(ssPersonalFetchFlags,5000);
  }else if(ssPersonal.request===r.id){
    ssPersonal.request='';ssPersonal.loading=false;
    if(view===request.kind&&ssPersonal.kind===request.kind&&ssPersonal.offset===request.offset){
      ssPersonal.error='读取超时，请点击重试';
      if(typeof repaintMain==='function')repaintMain();
    }
  }
}
function ssPersonalPrefetchIndex(row){return (row.personal||row.smart)?row.idx:row.songs?row.ti:row.displayIndex;}
function ssPersonalPrefetchRows(rows){
  if(!rows.length)return null;
  var first=rows[0],last=rows[rows.length-1],source=null,order=null,key='',count=0,personal=ssIsPersonal(view),smart=view==='smart_collections';
  var low=ssPersonalPrefetchIndex(first),high=ssPersonalPrefetchIndex(last);
  if(typeof low!=='number'||typeof high!=='number')return null;
  if(personal){source=ssPersonal.items;count=source.length;key=view+':'+ssPersonal.offset;}
  else if(smart){var activeCol=ssSmartCollectionById(ssSmartActiveId());source=activeCol&&activeCol.tracks||[];count=source.length;key='smart:'+ssSmartActiveId()+':'+ssSmartCollections.generated_at;}
  else if(view==='playlist'&&first.pl!==undefined){
    source=getItems(first.pl);order=getPlOrder(first.pl);count=order.length;key='playlist:'+first.pl;
  }else if(view==='songs'&&typeof songsTracks!=='undefined'&&songsTracks){source=songsTracks;count=source.length;key='songs';}
  else return null;
  var cache=ssPersonalPrefetchCache;
  // Keep a 32-row buffer before a window transition; rebuilding only at its
  // edges avoids rereading SDK identities for every newly exposed song.
  var keep=cache&&cache.key===key&&cache.source===source&&cache.order===order&&cache.revision===ssPersonalRevision&&cache.count===count&&low>=cache.start&&high<cache.end;
  if(keep&&((personal||smart)||(cache.start===0||low>=cache.start+32)&&(cache.end===count||high<cache.end-32)))return cache;
  var start=(personal||smart)?0:Math.max(0,Math.min(low-64,count-256)),end=Math.min(count,start+256),ids=[],byIndex=[];
  for(var i=start;i<end;i++){
    var entry=source[order?order[i]:i],id=(personal||smart)?entry.id:entry?ssTrackID(view==='songs'?entry.h:entry):'';
    byIndex.push(id);if(id)ids.push(id);
  }
  cache={key:key,source:source,order:order,revision:ssPersonalRevision,count:count,start:start,end:end,ids:ssPersonalIDs(ids),byIndex:byIndex};
  ssPersonalPrefetchCache=cache;return cache;
}
function ssAcceptPersonal(done,s){
  if(!ssPersonalEnabled()){
    if(ssPersonalWasEnabled){
    ssStopPersonal();ssPersonalRequests={};ssPersonalFlagFlight='';ssPersonalVisibleIDs=[];ssPersonalFlags=Object.create(null);ssPersonalFlagRev=Object.create(null);ssPersonalCurrent=null;
    ssPersonal.request='';ssPersonal.loading=false;ssPersonalClear();HB_PERSONAL=[];HB_PERSONAL_ACTIONS=[];
    }
    ssPersonalWasEnabled=false;return;
  }
  ssPersonalWasEnabled=true;
  var summary=s.personal,revision=summary?Number(summary.revision):ssPersonalRevision;
  var restarted=!!(s.pid&&ssPersonalPID&&s.pid!==ssPersonalPID);if(s.pid)ssPersonalPID=s.pid;
  var prevRevision=ssPersonalRevision;
  var response=s.response||{};
  var changed=restarted||revision!==ssPersonalRevision;
  var ownSetOk=!!(done&&done.op==='personal_set'&&response.ok!==false&&!restarted);
  var singleStepOwnSet=ownSetOk&&(revision===prevRevision||revision===prevRevision+1);
  if(changed){
    ssPersonalRevision=revision;ssPersonalCurrent=null;
    if(restarted||(done&&done.op==='backup_import'&&response.ok!==false)){
      ssPersonalFlags=Object.create(null);ssPersonalFlagRev=Object.create(null);ssPersonalPrefetchCache=null;
    }else if(singleStepOwnSet){
      for(var fk in ssPersonalFlagRev)if(ssPersonalFlagRev[fk]===prevRevision)ssPersonalFlagRev[fk]=ssPersonalRevision;
      if(ssPersonalPrefetchCache&&ssPersonalPrefetchCache.revision===prevRevision)ssPersonalPrefetchCache.revision=ssPersonalRevision;
    }else{
      ssPersonalPrefetchCache=null;
    }
  }
  if(summary&&Object.prototype.hasOwnProperty.call(summary,'current')){
    var incoming=summary.current&&summary.current.event_id!==undefined?summary.current:null,previous=ssPersonalCurrent;
    ssPersonalCurrent=null;
    if(incoming){
      ssPersonalCurrent={};for(var field in incoming)if(Object.prototype.hasOwnProperty.call(incoming,field))ssPersonalCurrent[field]=incoming[field];
      if(previous&&String(previous.event_id)===String(incoming.event_id)){
        ssPersonalCurrent.listened=Math.max(Number(previous.listened)||0,Number(incoming.listened)||0);
        ssPersonalCurrent.qualified=!!(previous.qualified||incoming.qualified);
      }
    }
  }
  var request=done&&ssPersonalRequests[done.id],reload=false;
  if(request&&request.flags&&(response.ok===false||!Array.isArray(response.personal_flags))){
    ssPersonalReadFailed(done);request=null;
  }
  if(request){
    delete ssPersonalRequests[done.id];
    if(request.flags){
      if(ssPersonalFlagFlight===done.id)ssPersonalFlagFlight='';
      if(request.revision===ssPersonalRevision&&!restarted){
        var returned=Object.create(null);
        for(var f=0;f<response.personal_flags.length;f++){
          var flag=response.personal_flags[f];if(flag&&flag.id)returned[flag.id]={favorite:!!flag.favorite,later:!!flag.later};
        }
        for(f=0;f<request.tracks.length;f++){
          var rtid=request.tracks[f];
          if(ssPersonalHasOptimistic(rtid))continue;
          ssPersonalFlags[rtid]=returned[rtid]||{favorite:false,later:false};
          ssPersonalFlagRev[rtid]=ssPersonalRevision;
        }
      }
    }else if(done.id===ssPersonal.request){
      ssPersonal.request='';ssPersonal.loading=false;
      if(view===request.kind&&ssPersonal.kind===request.kind&&ssPersonal.offset===request.offset){
        var page=response.personal;
        if(response.ok===false||!page){ssPersonalClear();ssPersonal.error='加载失败，请点击重试';}
        else if(page.kind===request.kind&&page.offset===request.offset&&Number(page.revision)===ssPersonalRevision&&!restarted){
          ssPersonal.items=(page.items||[]).slice(0,ssPersonal.limit);ssPersonal.total=Math.max(0,Number(page.total)||0);ssPersonal.revision=Number(page.revision);ssPersonal.error='';
          if(!ssPersonal.items.length&&ssPersonal.offset>0&&ssPersonal.offset>=ssPersonal.total){ssPersonal.offset=Math.max(0,Math.ceil(ssPersonal.total/ssPersonal.limit)-1)*ssPersonal.limit;reload=true;}
        }else reload=true;
      }
    }
  }
  if(done&&done.op==='personal_set'){
    if(response.ok===false)ssPersonalRollback(done.id);
    else{
      delete ssPersonalOptimistic[done.id];
      var setTracks=Array.isArray(done.tracks)?done.tracks:[],setField=done.kind==='later'?'later':'favorite';
      for(var si=0;si<setTracks.length;si++){
        var stid=setTracks[si];
        if(!ssPersonalHasOptimistic(stid)){
          if(!ssPersonalFlags[stid]&&typeof done.value==='boolean'){
            var entry={favorite:false,later:false};entry[setField]=done.value;ssPersonalFlags[stid]=entry;
          }
          if(ssPersonalFlags[stid])ssPersonalFlagRev[stid]=ssPersonalRevision;
        }
      }
      if(!singleStepOwnSet)ssPersonalPrefetchCache=null;
      reload=true;
    }
  }
  if((reload||(changed&&ssPersonal.revision!==ssPersonalRevision))&&ssIsPersonal(view))ssPersonalReload();
  if(view==='history'&&ssPersonal.kind==='history'&&ssPersonalCurrent){
    // Live progress is separate from membership/page revisions. Match the play
    // occurrence, including when a delayed page carries an older elapsed value.
    for(var i=0;i<ssPersonal.items.length;i++)if(ssPersonal.items[i].event_id!==undefined&&String(ssPersonal.items[i].event_id)===String(ssPersonalCurrent.event_id)){
      for(var k in ssPersonalCurrent)if(Object.prototype.hasOwnProperty.call(ssPersonalCurrent,k))ssPersonal.items[i][k]=ssPersonalCurrent[k];
      break;
    }
  }
  ssPersonalVisible(ssPersonalVisibleIDs);
}
function ssPersonalHandle(id){
  // Cache real SDK objects only. Metadata-only tracks still have native ID actions.
  // Prefer already prepared handles; a paint must not build the text/lyrics index.
  var indexed=typeof searchIdx!=='undefined'&&searchIdx,source=indexed||(typeof libItems==='function'?libItems():[]);
  if(source!==ssPersonalHandleSource){
    ssPersonalHandleSource=source;ssPersonalHandles=Object.create(null);
    for(var i=0,n=indexed?source.length:source.Count||source.length||0;i<n;i++){
      var handle=indexed?source[i].h:source[i];if(handle)ssPersonalHandles[ssTrackID(handle)]=handle;
    }
  }
  return ssPersonalHandles[id]||null;
}
function ssPersonalRowID(row){
  if(row.track_id)return row.track_id;
  var h=row.pl!==undefined?getItems(row.pl)[row.item]:row.songs?songsTracks[row.ti].h:row.srch?searchTrks[row.idx].h:row.lib?artistAlbums[row.block].tracks[row.idx].handle:null;
  return h?ssTrackID(h):'';
}
function ssPersonalActionAt(x,y){for(var i=0;i<HB_PERSONAL_ACTIONS.length;i++){var h=HB_PERSONAL_ACTIONS[i];if(inRect(x,y,h))return h;}return null;}
function ssPersonalPointerDown(x,y){
  var action=ssPersonalActionAt(x,y);
  ssPersonalPressed=action&&(ssPersonalEnabled()||action.settings&&ssIsPersonal(view))?action:null;
  return !!ssPersonalPressed;
}
function ssPersonalPointerUp(x,y){
  var pressed=ssPersonalPressed;ssPersonalPressed=null;if(!pressed)return false;
  if(inRect(x,y,pressed)&&!ssModal&&!ssPopup){
    if(pressed.settings&&ssIsPersonal(view)){if(typeof ssOpenSettings==='function')ssOpenSettings(false);else ssSend('settings');}
    else if(ssPersonalEnabled()){
      if(pressed.page!==undefined)ssPersonalPage(pressed.page);
      else if(pressed.retry)ssPersonalReload();
      else ssPersonalSet(pressed.kind,[pressed.track_id]);
    }
  }
  return true;
}
function ssPersonalNow(kind){var id=NP?ssTrackID(NP):(typeof ssResumeTrack==='function'&&ssResumeTrack()?ssResumeTrack().id:'');if(id)ssPersonalSet(kind,[id]);}
function ssStopPersonal(){if(ssPersonalFlagTimer)window.ClearTimeout(ssPersonalFlagTimer);ssPersonalFlagTimer=0;ssPersonalPressed=null;ssPersonalHandles=Object.create(null);ssPersonalHandleSource=null;ssPersonalPrefetchCache=null;ssPersonalPrefetchIDs=[];ssPersonalWantedIDs=[];}

/* ---- Dynamic Smart Collections (read-only computed views) ---- */
var ssSmartCollections={
  selected:'top_recent',mood:'energetic',loading:false,error:'',request:'',
  generated_at:0,catalog_count:0,analyzed_count:0,collections:[],feedback:'',feedbackAt:0
};
var HB_SMART_ACTIONS=[],ssSmartPressed=null,ssSmartScroll=0,ssSmartScrollT=0,SS_SMART_MAX=0;
function ssSmartActiveId(){
  return ssSmartCollections.selected==='mood'?ssSmartCollections.mood:ssSmartCollections.selected;
}
function ssSmartCollectionById(id){
  var list=ssSmartCollections.collections||[];
  for(var i=0;i<list.length;i++)if(list[i].id===id)return list[i];
  return null;
}
function ssOpenSmartCollections(id){
  if(id==='energetic'||id==='chill'){ssSmartCollections.selected='mood';ssSmartCollections.mood=id;}
  else if(id==='top_recent'||id==='forgotten_favorites'||id==='hidden_gems'||id==='mood'){ssSmartCollections.selected=id;}
  view='smart_collections';ssSmartScroll=ssSmartScrollT=0;
  ssReloadSmartCollections();
}
function ssReloadSmartCollections(){
  if(ssSmartCollections.loading&&ssSmartCollections.request)return;
  ssSmartCollections.loading=true;ssSmartCollections.error='';
  ssSmartCollections.request=ssSend('smart_collections',{});
  repaintAll();
}
function ssAcceptSmartCollections(done,s){
  if(!done||done.op!=='smart_collections'||done.id!==ssSmartCollections.request)return;
  ssSmartCollections.request='';ssSmartCollections.loading=false;
  var resp=s&&s.response||{};
  if(resp.ok===false||!resp.smart_collections){
    ssSmartCollections.error=resp.message||'智能合集加载失败，请点击重试';
    return;
  }
  var data=resp.smart_collections;
  ssSmartCollections.error='';
  ssSmartCollections.generated_at=Number(data.generated_at)||Date.now();
  ssSmartCollections.catalog_count=Number(data.catalog_count)||0;
  ssSmartCollections.analyzed_count=Number(data.analyzed_count)||0;
  ssSmartCollections.collections=(Array.isArray(data.collections)?data.collections:[]).map(function(col){
    var tracks=Array.isArray(col.tracks)?col.tracks:[];
    return Object.assign({},col,{tracks:tracks,total:tracks.length});
  });
  ssPersonalPrefetchCache=null;
}
function ssPlaySmartCollection(id){
  var colId=id==='mood'?ssSmartCollections.mood:(id||ssSmartActiveId());
  var col=ssSmartCollectionById(colId);
  var args={collection:colId};
  if(col){
    args.title=col.title;
    if(col.tracks&&col.tracks.length){
      var ids=[];
      for(var i=0;i<col.tracks.length;i++)if(col.tracks[i]&&col.tracks[i].id)ids.push(col.tracks[i].id);
      if(ids.length)args.tracks=ids;
    }
  }
  ssSend('play_smart_collection',args);
  if(typeof rightTab!=='undefined'&&typeof ssSetRightPane==='function'&&typeof ssRightOpen!=='undefined'&&!ssRightOpen)ssSetRightPane('queue',true);
  repaintAll();
  return true;
}
function ssQueueSmartCollection(id){
  var colId=id==='mood'?ssSmartCollections.mood:(id||ssSmartActiveId());
  var col=ssSmartCollectionById(colId);
  if(!col||!col.tracks||!col.tracks.length)return false;
  var ids=[];
  for(var i=0;i<col.tracks.length;i++)if(col.tracks[i]&&col.tracks[i].id)ids.push(col.tracks[i].id);
  if(!ids.length)return false;
  ssSend('queue_add',{tracks:ids});
  ssSmartCollections.feedback='已将 '+ids.length+' 首加入待播队列';
  ssSmartCollections.feedbackAt=Date.now();
  if(typeof rightTab!=='undefined')rightTab='queue';
  repaintAll();
  return true;
}
function ssSmartActionAt(x,y){
  for(var i=HB_SMART_ACTIONS.length-1;i>=0;i--){
    if(inRect(x,y,HB_SMART_ACTIONS[i]))return HB_SMART_ACTIONS[i];
  }
  return null;
}
function ssSmartPointerDown(x,y){
  if(view!=='smart_collections')return false;
  var act=ssSmartActionAt(x,y);
  ssSmartPressed=act||null;
  return !!ssSmartPressed;
}
function ssSmartPointerUp(x,y){
  var pressed=ssSmartPressed;ssSmartPressed=null;
  if(!pressed)return false;
  if(view==='smart_collections'&&inRect(x,y,pressed)&&!ssModal&&!ssPopup){
    if(pressed.act==='card'){
      ssSmartCollections.selected=pressed.id;ssSmartScroll=ssSmartScrollT=0;repaintMain();
    }else if(pressed.act==='card-play'||pressed.act==='play-all'){
      ssPlaySmartCollection(pressed.id);
    }else if(pressed.act==='queue-all'){
      ssQueueSmartCollection(pressed.id);
    }else if(pressed.act==='mood'){
      ssSmartCollections.selected='mood';ssSmartCollections.mood=pressed.val;ssSmartScroll=ssSmartScrollT=0;repaintMain();
    }else if(pressed.act==='refresh'){
      ssReloadSmartCollections();
    }
  }
  return true;
}
