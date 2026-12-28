/* Probe local artwork in small steps and share the metadata helper with artist verification. */
var ssCoverTracks={},ssCoverRows=[],ssCoverBusy=false,ssCoverTimer=0,ssCoverStartup=0,ssCoverRequest='',ssCoverMissing=new Map(),ssCoverBatch=new Map(),ssCoverReadyAt=0;
var ssCoverAttempted=new Set(),ssMediaSeen=new Set(),ssMediaQueued=new Set(),ssMediaNext='artist',ssCoverTF=null;
var ssCoverProbeRow=null,ssMediaReport=null,ssMediaReports=new WeakMap();
// Track only the latest user action. No progress bookkeeping goes over the bridge.
function ssMediaDone(report,kind,result){
  if(!report||report!==ssMediaReport)return;
  var group=report[kind];
  group[result]=(group[result]||0)+1;
  if(--report.pending)return;
  ssMediaReport=null;
  function summary(g,name){
    var ready=(g.local||0)+(g.ready||0),total=ready+(g.error||0)+(g.invalid||0)+(g.review||0)+(g.missing||0)+(g.noImage||0);
    var prefix=ready&&ready<total?name+' '+ready+'/'+total+'，部分':name;
    if(g.error)return prefix+'查询失败';
    if(g.invalid)return prefix+'缺少标签';
    if(g.review)return prefix+'待核验';
    if(g.missing)return prefix+'未找到';
    if(g.noImage)return '歌手已核验，'+(g.noImage<total?'部分':'')+'暂无头像';
    if(g.local&&!g.ready)return '已读取本地封面';
    return name+'已就绪';
  }
  var message=summary(report.cover,'封面')+' · '+summary(report.artist,'歌手');
  if(report.cover.error||report.artist.error)message+='，请稍后重试';
  if(typeof ssShowToast==='function')ssShowToast(message,report.cover.error||report.artist.error?'error':'');
}
function ssRefreshArtViews(){
  for(var key in artCache)if(artCache[key]===null)delete artCache[key];
  thumbCache={};cArtCache={};coverPickCache={};plCardCache={};artCardCache={};plCoverCache={};mosaicCache={};warmed={};artWarmRepaint();
}
function ssLoadCovers(){try{var j=JSON.parse(utils.ReadTextFile(SS_ROOT+'covers.json',65001).replace(/^\uFEFF/,''));ssCoverTracks=j.version===1?j.tracks||{}:{};}catch(e){ssCoverTracks={};}}
function ssCachedCover(h){
  var entry=ssCoverTracks[h.Path+'|'+h.SubSong];if(!entry||!entry.cover)return null;
  try{var img=gdi.Image(entry.cover);if(img&&img.Width>ART_MAXPX)img=img.Resize(ART_MAXPX,Math.round(img.Height*ART_MAXPX/img.Width),ART_DOWNSCALE);return img;}catch(e){return null;}
}
function ssCoverRow(h){
  if(!ssCoverTF)ssCoverTF={release:fb.TitleFormat('[%musicbrainz_albumid%]'),group:fb.TitleFormat('[%musicbrainz_releasegroupid%]')};
  return {id:h.Path+'|'+h.SubSong,path:h.Path,subsong:h.SubSong,artist:TF.artist.EvalWithMetadb(h),album:TF.album.EvalWithMetadb(h),album_artist:TF.artistName.EvalWithMetadb(h),musicbrainz_albumid:ssCoverTF.release.EvalWithMetadb(h),musicbrainz_releasegroupid:ssCoverTF.group.EvalWithMetadb(h)};
}
function ssPumpMediaLookups(){
  if(ssCoverRequest||ssArtistAutoRequest)return;
  var coversReady=ssCoverMissing.size&&(ssCoverMissing.size>=2||!ssCoverRows.length||Date.now()>=ssCoverReadyAt);
  if((ssMediaNext==='artist'||!coversReady)&&ssPumpArtistAuto()){
    ssMediaNext='covers';return;
  }
  if(!coversReady)return;
  var batch=[],count=0,refreshMissing=!ssCoverAttempted.has(ssCoverMissing.keys().next().value);ssCoverBatch.clear();
  for(var pair of ssCoverMissing){
    if((!ssCoverAttempted.has(pair[0]))!==refreshMissing)continue;
    ssCoverAttempted.add(pair[0]);
    for(var row of pair[1]){batch.push(row);ssCoverBatch.set(row.id,{key:pair[0],row:row});}
    ssCoverMissing.delete(pair[0]);
    if(++count===2)break;
  }
  ssMediaNext='artist';
  var request=ssSend('metadata',{task:'covers',rows:batch,max_albums:2,time_budget:40,refresh_missing:refreshMissing},function(reply){
    if(reply&&reply.ok===false&&request===ssCoverRequest)ssAcceptCovers({metadata:{covers:{id:request,ok:false,error:reply.error}}});
  });
  ssCoverRequest=request;
}
function ssCoverStep(){
  ssPumpMediaLookups();
  if(ssCoverBusy)return;
  if(!ssCoverRows.length){
    if(!ssCoverRequest&&!ssCoverMissing.size&&!ssArtistAutoRequest&&!ssArtistAutoQueue.size){
      if(ssCoverTimer)window.ClearInterval(ssCoverTimer);
      ssCoverTimer=0;
    }
    return;
  }
  if(artInFlight>0||ssSelectOwner||ssDragging)return;
  var item=ssCoverRows.shift(),h=item.handle,report=item.report===ssMediaReport?item.report:null;
  ssMediaQueued.delete(item.key);ssMediaSeen.add(item.key);
  try{
    var row=ssCoverRow(h),artist=row.album_artist||row.artist;
    var credits=ssCreditNames(artist);
    if(!credits.length)credits=[artist];
    for(var name of credits){
      var manual=report&&!report.names.has(name),split=name!==artist;
      if(manual)report.names.add(name);
      var queued=ssQueueArtistAuto(name,row.album,split?null:h,!!manual,manual?report:null,split);
      if(manual){
        report.pending++;
        if(!queued)ssMediaDone(report,'artist','invalid');
      }
    }
    var key=JSON.stringify(row.musicbrainz_albumid||row.musicbrainz_releasegroupid?[row.musicbrainz_albumid,row.musicbrainz_releasegroupid]:[artist.trim().toLowerCase(),row.album.trim().toLowerCase()]);
    if(!item.retry&&ssCoverTracks[row.id]&&ssMediaFileExists(ssCoverTracks[row.id].cover))return;
    ssCoverBusy=true;
    ssCoverProbeRow=row;
    ssProbeArtwork(h,function(image){
      ssCoverBusy=false;ssCoverProbeRow=null;
      if(image||row.has_artwork){
        if(report&&image&&typeof albKey==='function'&&artCache[albKey(h)]===null)ssRefreshArtViews();
        ssMediaDone(report,'cover','local');return;
      }
      if(!row.musicbrainz_albumid&&!row.musicbrainz_releasegroupid&&(!row.album||!artist||artist==='?')){
        ssMediaDone(report,'cover','invalid');return;
      }
      if(item.retry)ssCoverAttempted.delete(key);
      if(!ssCoverMissing.size)ssCoverReadyAt=Date.now()+750;
      if(!ssCoverMissing.has(key))ssCoverMissing.set(key,[]);
      var group=ssCoverMissing.get(key);
      if(report){
        ssMediaReports.set(row,report);
        group=group.filter(function(r){return r.id!==row.id;});
        ssCoverMissing.delete(key);
        ssCoverMissing=new Map([[key,group]].concat(Array.from(ssCoverMissing)));
        ssCoverReadyAt=0;
      }
      group.push(row);
    });
  }catch(e){
    ssCoverBusy=false;ssCoverProbeRow=null;
    ssMediaDone(report,'cover','error');console.log('Smart Shuffle metadata: '+String(e));
  }
}
function ssQueueMedia(handles,retry,first,report){
  if(!handles)return;
  var added=[],promote=new Set();
  for(var i=0;i<handles.Count;i++){
    var h=handles[i],key=h.RawPath+'|'+h.SubSong;
    if(!/^file:\/\//i.test(h.RawPath)||promote.has(key)||(!report&&ssMediaQueued.has(key))||(!retry&&ssMediaSeen.has(key)))continue;
    if(report)promote.add(key);
    ssMediaQueued.add(key);added.push({handle:h,key:key,retry:retry,report:report});
  }
  if(report){
    report.pending=added.length;
    ssCoverRows=ssCoverRows.filter(function(item){return !promote.has(item.key);});
  }
  ssCoverRows=first?added.concat(ssCoverRows):ssCoverRows.concat(added);
  if(added.length)ssStartMediaTimer();
}
function ssStartMediaTimer(){
  if(!ssCoverTimer)ssCoverTimer=window.SetInterval(ssCoverStep,150);
}
function ssResolveMediaTracks(ids,menuHandles){
  var wanted=new Set(ids.filter(function(id){return /^file:\/\//i.test(id);})),selected=fb.CreateHandleList();
  function add(handle){
    if(handle&&wanted.delete(ssTrackID(handle)))selected.Add(handle);
  }
  // A cold catalog walks the entire library and every playlist. Reuse matching SDK
  // handles from the clicked rows first, keeping them out of the JSON request.
  if(menuHandles)for(var h of menuHandles)if(h&&h.RawPath)add(h);
  for(var id of wanted)add(ssCatalogHandle(id));
  if(wanted.size)add(fb.GetNowPlaying());
  if(wanted.size){
    var queue=plman.GetPlaybackQueueContents();
    for(var i=0;i<queue.length&&wanted.size;i++)add(queue[i].Handle);
  }
  return selected;
}
function ssRefreshMedia(handles){
  var report=ssMediaReport={pending:0,names:new Set(),cover:{},artist:{}};
  ssQueueMedia(handles,true,true,report);
  if(!report.pending)ssMediaReport=null;
  if(typeof ssShowToast==='function')ssShowToast(report.pending?'正在核对 '+report.pending+' 首歌的封面和歌手资料':'请选择本地歌曲',report.pending?'':'error');
}
function ssStartCovers(){
  ssLoadCovers();
  ssCoverStartup=window.SetTimeout(function(){
    ssCoverStartup=0;ssQueueMedia(ssCatalogHandles(),false,false);
  },4000);
}
function ssAcceptCovers(state){
  var task=state.metadata&&state.metadata.covers;if(!task||!ssCoverRequest||task.id!==ssCoverRequest||task.pending)return;
  ssCoverRequest='';
  var rows=task.ok&&task.result&&task.result.covers||[],byId=new Map();
  for(var result of rows)byId.set(result.id,result);
  for(var entry of ssCoverBatch.values()){
    var row=byId.get(entry.row.id)||{status:'error'};
    if(row.status==='deferred'){
      ssCoverAttempted.delete(entry.key);
      if(!ssCoverMissing.has(entry.key))ssCoverMissing.set(entry.key,[]);
      ssCoverMissing.get(entry.key).push(entry.row);
      continue;
    }
    var status=row.cover?'ready':row.status==='existing'?'local':row.status==='ambiguous'?'review':
      row.status==='missing'||row.status==='invalid'?row.status:'error';
    ssMediaDone(ssMediaReports.get(entry.row),'cover',status||'error');
  }
  ssCoverBatch.clear();
  if(rows.some(function(row){return !!row.cover;})){ssLoadCovers();ssRefreshArtViews();}
}
function ssStopCovers(){
  if(ssCoverTimer)window.ClearInterval(ssCoverTimer);ssCoverTimer=0;
  if(ssCoverStartup)window.ClearTimeout(ssCoverStartup);ssCoverStartup=0;
}
function ssInvalidateTrackCoverCache(trackId,handle){
  if(handle&&handle.Path){
    var key=handle.Path+'|'+(handle.SubSong||0);
    if(ssCoverProbeRow&&ssCoverProbeRow.id===key)ssCoverProbeRow.has_artwork=true;
    for(var rows of ssCoverMissing.values())for(var row of rows)if(row.id===key)row.has_artwork=true;
    var batch=ssCoverBatch.get(key);
    if(batch)batch.row.has_artwork=true;
  }
  if(typeof ssLoadCovers==='function')ssLoadCovers();
  if(typeof ssCoverTracks!=='undefined'&&ssCoverTracks){
    if(trackId)delete ssCoverTracks[trackId];
    if(handle&&handle.Path)delete ssCoverTracks[handle.Path+'|'+(handle.SubSong||0)];
  }
  if(trackId){
    if(typeof ssMediaSeen!=='undefined'&&ssMediaSeen&&typeof ssMediaSeen.delete==='function')ssMediaSeen.delete(trackId);
    if(typeof ssMediaQueued!=='undefined'&&ssMediaQueued&&typeof ssMediaQueued.delete==='function')ssMediaQueued.delete(trackId);
  }
  if(handle&&handle.RawPath){
    var rawKey=handle.RawPath+'|'+(handle.SubSong||0);
    if(typeof ssMediaSeen!=='undefined'&&ssMediaSeen&&typeof ssMediaSeen.delete==='function')ssMediaSeen.delete(rawKey);
    if(typeof ssMediaQueued!=='undefined'&&ssMediaQueued&&typeof ssMediaQueued.delete==='function')ssMediaQueued.delete(rawKey);
  }
  var ak='';
  if(handle&&typeof albKey==='function'){try{ak=albKey(handle);}catch(e){ak='';}}
  if(handle&&handle.Path&&typeof albKeyCache!=='undefined'&&albKeyCache)delete albKeyCache[handle.Path];
  if(typeof artPending!=='undefined'&&artPending){
    if(ak)delete artPending[ak];
    if(trackId)delete artPending[trackId];
  }
  if(typeof artCache!=='undefined'&&artCache){
    if(ak){
      delete artCache[ak];
      if(trackId)delete artCache[trackId];
      if(typeof artOrder!=='undefined'&&Array.isArray(artOrder)){
        for(var i=artOrder.length-1;i>=0;i--)if(artOrder[i]===ak||artOrder[i]===trackId)artOrder.splice(i,1);
      }
    }else{
      artCache={};
      if(typeof artOrder!=='undefined'&&Array.isArray(artOrder))artOrder.length=0;
    }
  }
  if(typeof thumbCache!=='undefined')thumbCache={};
  if(typeof thumbOrder!=='undefined'&&Array.isArray(thumbOrder))thumbOrder.length=0;
  if(typeof cArtCache!=='undefined')cArtCache={};
  if(typeof cArtOrder!=='undefined'&&Array.isArray(cArtOrder))cArtOrder.length=0;
  if(typeof coverPickCache!=='undefined')coverPickCache={};
  if(typeof plCardCache!=='undefined')plCardCache={};
  if(typeof artCardCache!=='undefined')artCardCache={};
  if(typeof artCardN!=='undefined')artCardN=0;
  if(typeof plCoverCache!=='undefined')plCoverCache={};
  if(typeof mosaicCache!=='undefined')mosaicCache={};
  if(typeof hueCache!=='undefined')hueCache={};
  if(typeof libCovCache!=='undefined')libCovCache=null;
  if(typeof warmed!=='undefined')warmed={};
  if(typeof qMetaCache!=='undefined')qMetaCache={};
  if(typeof ssInvalidateRowRasters==='function')ssInvalidateRowRasters();
  if(typeof updateNP==='function')updateNP();
  if(typeof repaintAll==='function')repaintAll();
}
