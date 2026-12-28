/* Verdant MIT adaptation: ordering belongs to foo_smartshuffle. */

/* The slider's full position is VOL_CEIL dB rather than foobar's 0 dB (see core/props.js, where
   the property is read and defaults to 0 = no change). The curve itself is untouched -- still
   10 dB per halving of the slider, only shifted down -- so the control feels the same at any
   ceiling, and at the default these are exactly the functions they always were. */
function vol2pos(v){ return Math.pow(2, (v-VOL_CEIL)/10); }                                        // dB(-100..VOL_CEIL) -> 0..1
function pos2vol(p){ return p<=0?-100:Math.max(-100,Math.min(VOL_CEIL,10*Math.log(p)/Math.LN2+VOL_CEIL)); } // 0..1 -> dB
/* foobar remembers its volume across restarts and its own menu/keys are not bound by the ceiling,
   so a session left louder than it is pulled back down once at load. Only at load: fighting
   foobar's native controls on every change would make them look broken. A no-op at the default. */
function capVolume(){ try{ if(fb.Volume>VOL_CEIL) fb.Volume=VOL_CEIL; }catch(e){} }
function readOrder(){ try{ return plman.PlaybackOrder; }catch(e){ return 0; } }
function setOrder(o){ try{ plman.PlaybackOrder=o; }catch(e){} }
// Native repeat-one remains an explicit exception to intelligent ordering.
var pbShuffle=true, pbRepeat=0;
function applyPlaybackOrder(){ setOrder(pbRepeat===2?2:(pbRepeat===1?1:0)); }
function syncOrderFromFb(){ var o=readOrder(); pbRepeat=o===2?2:(o===1?1:0); }
function toggleShuffle(){ ssSend('enable',{enabled:!pbShuffle}); repaintAll(); }
function cycleRepeat(){ pbRepeat=(pbRepeat+1)%3; applyPlaybackOrder(); }
var ROUTE='__verdant_np__', SHUF='__smartshuffle__', LIBRARY_ROUTE='__smartshuffle_library__';
function isHiddenPl(nm){ return nm===SHUF||nm===ROUTE||nm===LIBRARY_ROUTE||nm==='__smartshuffle_artist__'||nm==='__smartshuffle_album__'||nm==='__smartshuffle_radio__'||nm==='__smartshuffle_smart__'; }
function ssStartSimilarRadio(trackId,limit){
  if(!trackId)return false;
  if(typeof rightTab!=='undefined')rightTab='queue';
  if(typeof ssSetRightPane==='function'&&typeof ssRightOpen!=='undefined'&&!ssRightOpen)ssSetRightPane('queue',true);
  var args={track_id:trackId};
  if(typeof limit==='number'&&isFinite(limit)&&limit>0)args.limit=Math.floor(limit);
  ssSend('play_similar',args);
  if(typeof repaintAll==='function')repaintAll();
  return true;
}
function playlistOfName(nm){ for(var i=0;i<plman.PlaylistCount;i++) if(plman.GetPlaylistName(i)===nm) return i; return -1; }
function sameHandle(a,b){ return !!(a&&b&&a.Path===b.Path&&a.SubSong===b.SubSong); }
function ssPlayOrPause(){
  if(typeof fb!=='undefined'&&fb&&(fb.IsPlaying||fb.IsPaused)&&typeof fb.PlayOrPause==='function'){
    fb.PlayOrPause();
    if(typeof repaintBar==='function')repaintBar();
    else if(typeof repaintAll==='function')repaintAll();
    return;
  }
  ssSend('play_pause');
}
// A playlist action resumes its native saved round; row actions remain explicit track choices.
function ssSetListPlayMode(mode){
  if(mode==='smart')ssSend('playback_mode',{mode:'smart'});
  else if(mode==='native')ssSend('playback_mode',{mode:'native',order:0});
}
function playPlaylist(pl,mode){
  if(pl<0||pl>=plman.PlaylistCount) return false;
  var lists=ssState&&ssState.playlists||[],info=null;
  for(var i=0;i<lists.length;i++)if(lists[i].index===pl){info=lists[i];break;}
  // GUID identity prevents a pending click from starting another playlist after a reorder.
  if(!info||!info.guid||isHiddenPl(info.name)||isHiddenPl(plman.GetPlaylistName(pl)))return false;
  ssSetListPlayMode(mode);
  ssSend('play_playlist',{playlist_guid:info.guid});return true;
}
// Read the library in the SDK; never serialize the entire collection through the theme bridge.
function playLibrary(mode){
  if(!songsTracks||!songsTracks.length)return false;
  ssSetListPlayMode(mode);
  ssSend('play_library');return true;
}
function playArtist(name){
  if(view!=='artist'||viewArtist!==name)return false;
  return ssPlayCollection('play_artist');
}
function playAlbum(id){
  if(view!=='album'||viewAlbum!==id)return false;
  return ssPlayCollection('play_album');
}
function ssPlayCollection(op,albums){
  var tracks=[];
  for(var album of albums||artistAlbums)for(var song of album.tracks)tracks.push(ssTrackID(song.handle));
  if(!tracks.length)return false;
  ssSend(op,{tracks:tracks});return true;
}
function drawPlaylistPlay(gr,x,y,size,pl){
  var box={x0:x,y0:y,x1:x+size,y1:y+size,pl:pl,label:'播放歌单'};
  var fill=hv(box.x0,box.y0,box.x1,box.y1)?(COL.accentFillHover||COL.greenHover):(COL.accentFill||COL.green);
  gr.FillEllipse(x,y,size,size,fill);
  drawIcon(gr,'play',COL.onAccentFill||COL.onAccent,x+1,y,size,size,Math.round(size*.43));
  return box;
}
function playPlaylistItem(pl,item){
  // Both orders need the engine to change source and preserve manual requests.
  ssSend('play',{playlist:pl,item:item});
}
function playQueueNext(pl,item){ playPlaylistItem(pl,item); }
function ssRemoveQueueRow(row){
  if(!row)return false;
  var at=row.queueIndex;
  if(row.scope==='remaining'){
    var rem=ssState&&ssState.remaining;
    if(!rem||!rem[at]||rem[at].id!==row.track_id)return false;
    ssSend('queue_remove',{scope:'remaining',index:at,track_id:row.track_id});
    return true;
  }
  var queue=ssState&&ssState.queue;
  if(row.scope!=='priority'||!queue||!queue[at]||queue[at].id!==row.track_id)return false;
  if(ssState.queue_buffered){
    ssSend('queue_remove',{scope:'priority',index:at,track_id:row.track_id});
    return true;
  }
  try{
    var live=plman.GetPlaybackQueueContents();
    if(!live||live.length!==queue.length)return false;
    for(var i=0;i<queue.length;i++)if(!live[i].Handle||ssTrackID(live[i].Handle)!==queue[i].id)return false;
    plman.RemoveItemFromPlaybackQueue(at);
    return true;
  }catch(e){return false;}
}
function playQueueItem(qi){
  if(typeof ssState!=='undefined'&&ssState&&ssState.playlist_queue_modes){
    var row=ssState.queue&&ssState.queue[qi];
    if(row&&row.id)ssSend('queue_play',{index:qi,track_id:row.id});
    return;
  }
  var c=null; try{ c=plman.GetPlaybackQueueContents(); }catch(e){}
  if(!c||qi>=c.length) return;
  var it=c[qi]; try{ plman.RemoveItemFromPlaybackQueue(qi); }catch(e){}
  if(it.PlaylistIndex>=0&&it.PlaylistItemIndex>=0) playPlaylistItem(it.PlaylistIndex,it.PlaylistItemIndex);
  else if(it.Handle) playHandleList([it.Handle],0);
}
function npIsShuffleOf(name){ return !!(pbShuffle&&NP&&ssState&&ssState.source_name===name); }
