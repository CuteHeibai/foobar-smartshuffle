/* verdant/data/playlist_edit.js -- playlist + track editing: context menus, rename, delete, add, remove
   Part of Verdant, an Apple Music-style theme for foobar2000. Loaded by main.js;
   every module shares one global scope, so load order is set there. */

var ssPickedPlaylists=new Set();
function ssPickedPlaylistGuids(info){
  if(!info)return [];
  if(!ssPickedPlaylists.has(info.guid))return [info.guid];
  return ssState.playlists.filter(function(p){return ssPickedPlaylists.has(p.guid);}).map(function(p){return p.guid;});
}
function ssDuplicatePlaylist(pl){
  try{
    var name=plman.GetPlaylistName(pl),items=plman.GetPlaylistItems(pl);
    var copyIdx=plman.CreatePlaylist(plman.PlaylistCount,name+' (副本)');
    if(items&&items.Count)plman.InsertPlaylistItems(copyIdx,0,items,false);
    plman.ActivePlaylist=copyIdx;if(typeof revealPlaylist==='function')revealPlaylist(copyIdx);
    firstRow=firstRowT=0;view='playlist';repaintAll();
  }catch(e){}
}
function ssPlaylistIsAuto(pl){
  if(pl<0)return false;
  try{if(typeof plman.IsAutoPlaylist==='function'&&plman.IsAutoPlaylist(pl))return true;}catch(e){}
  var info=typeof ssPlaylistInfo==='function'?ssPlaylistInfo(pl):null;
  return !!(info&&info.autoplaylist);
}
function ssCreateSmartFolderPlaylist(pl){
  var hasTarget=typeof pl==='number'&&pl>=0;
  var info=hasTarget&&typeof ssPlaylistInfo==='function'?ssPlaylistInfo(pl):null;
  if(typeof ssSend!=='function'||typeof ssState==='undefined'||!ssState||ssState.version!==1){
    if(hasTarget){try{plman.ActivePlaylist=pl;armDupWatch(pl);fb.AddDirectory();}catch(e){}}
    else{var np=createNewPlaylist();plman.ActivePlaylist=np;revealPlaylist(np);firstRow=firstRowT=0;view='playlist';repaintAll();}
    return;
  }
  var args={browse:true};
  if(hasTarget&&info&&info.guid)args.playlist_guid=info.guid;
  var isConvert=!!args.playlist_guid;
  ssSend('autoplaylist_folder',args,function(reply){
    if(!reply||!reply.ok||reply.cancelled)return;
    if(typeof reply.playlist==='number'&&reply.playlist>=0){
      try{plman.ActivePlaylist=reply.playlist;}catch(e){}
      if(typeof revealPlaylist==='function')revealPlaylist(reply.playlist);
      firstRow=firstRowT=0;view='playlist';
      if(typeof invalidateItems==='function')invalidateItems();
      repaintAll();
    }
    if(typeof ssShowToast==='function'){
      if(reply.warning)ssShowToast(String(reply.warning),'error');
      else{
        var prefix=isConvert?'已设为智能列表「':'已创建智能列表「';
        var suffix=typeof reply.count==='number'?(' · '+reply.count+' 首'):'';
        ssShowToast(prefix+(reply.name||'歌单')+'」'+suffix);
      }
    }
  });
}
function ssOpenNewPlaylistMenu(x,y){
  ssShowPopup([
    {label:'新建文件夹智能列表…',primary:true,run:function(){ssCreateSmartFolderPlaylist();}},
    {label:'新建手动歌单',run:function(){
      var np=createNewPlaylist();plman.ActivePlaylist=np;
      if(typeof revealPlaylist==='function')revealPlaylist(np);
      firstRow=firstRowT=0;view='playlist';repaintAll();
    }}
  ],x,y,'',false,'context');
}
function openPlaylistMenu(pl,x,y){
  var items=[],name=plman.GetPlaylistName(pl),info=ssPlaylistInfo(pl);
  var guids=ssPickedPlaylistGuids(info);
  var isCurrentSource=!!(info&&typeof ssState!=='undefined'&&ssState&&ssState.source===info.guid);
  var isAuto=ssPlaylistIsAuto(pl);
  if(info&&guids.length<=1){
    items.push({label:'播放此歌单',primary:true,icon:'play',run:function(){if(typeof playPlaylist==='function')playPlaylist(pl);else ssSend('set_source',{playlist_guid:info.guid,play:true});}});
    items.push({label:isCurrentSource?'当前已是后续播放来源':'设为后续播放来源（不打断当前曲）',disabled:isCurrentSource,checked:isCurrentSource,
      run:function(){ssSend('set_source',{playlist_guid:info.guid,play:false});if(typeof ssSetRightPane==='function')ssSetRightPane('queue',true);repaintAll();}});
  }
  if(guids.length)items.push({label:guids.length>1?'将 '+guids.length+' 张歌单排到待播队尾':'将歌单排到待播队尾',
    run:function(){
      guids.forEach(function(guid){ssPickedPlaylists.delete(guid);});
      ssSend('queue_add_playlists',{playlist_guids:guids});
      ssSetRightPane('queue',true);
    }},{separator:true});
  function addToPlaylist(add){firstRow=firstRowT=0;view='playlist';repaintAll();add(pl);}
  if(isAuto){
    items.push({label:'更换同步文件夹…',run:function(){ssCreateSmartFolderPlaylist(pl);}},{separator:true});
  }else if(!plman.IsPlaylistLocked(pl)){
    items.push({label:'转为文件夹智能列表…',run:function(){ssCreateSmartFolderPlaylist(pl);}},
      {label:'添加文件…',run:function(){addToPlaylist(addFilesToPl);}},
      {label:'添加文件夹（静态导入）…',run:function(){addToPlaylist(addFolderStaticToPl);}},{separator:true});
  }
  items.push({label:'重命名',run:function(){startRename(pl);}},
    {label:'复制为新歌单',run:function(){ssDuplicatePlaylist(pl);}},{separator:true},
    {label:'删除歌单…',danger:true,run:function(){confirmDel={pl:pl,name:name};repaintAll();}});
  ssShowPopup(items,x,y,'',false,'context');
  var row=hit(HB_PL,x,y)||hit(HB_CARD,x,y);
  if(row)ssSetContextTargets([row]);
}
// right-click a playlist row. Locked/auto playlists offer nothing -> fall through to JSplitter's menu
function openTrackMenu(pl,item,x,y){
  var extra=[];
  if(canEditPl(pl))extra.push({label:'从此歌单移除',run:function(){removeTrackFromPl(pl,item);}},{separator:true});
  ssOpenNativeMenu('context',{playlist:pl,item:item},x,y,extra);return true;
}
function canEditPl(pl){
  if(pl<0) return false;
  try{ if(plman.IsPlaylistLocked(pl) || plman.IsAutoPlaylist(pl)) return false; }catch(e){}
  return true;
}
// Is this row the track you're hearing? Only playback straight off this playlist points the
// location at the row (index match tells duplicates apart); the hidden SHUF/ROUTE copies report
// a foreign PlaylistIndex, so fall back to matching the file.
function isRowPlaying(pl,item,h){
  if(!fb.IsPlaying && !fb.IsPaused) return false;
  var loc=playingLoc();
  if(loc && loc.IsValid && loc.PlaylistIndex===pl) return loc.PlaylistItemIndex===item;
  return sameHandle(h,NP);
}
// Removing the playing item does NOT stop foobar, so confirm the fb.Next() hand-off actually
// took once the edit settled: push again if not, stop if there was nowhere to go.
function verifyAdvanced(h){
  window.SetTimeout(function(){
    var np=null; try{ np=fb.GetNowPlaying(); }catch(e){}
    if(!(fb.IsPlaying||fb.IsPaused) || !sameHandle(np,h)) return;
    fb.Next();
    window.SetTimeout(function(){
      var n2=null; try{ n2=fb.GetNowPlaying(); }catch(e2){}
      if((fb.IsPlaying||fb.IsPaused) && sameHandle(n2,h)) fb.Stop();
    },150);
  },60);
}
// Drop the row out of the manual playback queue. Entries queued by handle alone (PlaylistIndex < 0)
// are matched by file. Must run BEFORE the playlist removal, while item indices still line up.
function dequeueRow(pl,item,h){
  var q=null; try{ q=plman.GetPlaybackQueueContents(); }catch(e){ q=null; }
  if(!q || !q.length) return;
  var kill=[];
  for(var i=0;i<q.length;i++){
    var e=q[i];
    if(e.PlaylistIndex===pl && e.PlaylistItemIndex===item) kill.push(i);
    else if(e.PlaylistIndex<0 && sameHandle(e.Handle,h)) kill.push(i);
  }
  if(kill.length){ try{ plman.RemoveItemsFromPlaybackQueue(kill); }catch(e2){} }
}
// Remove one row: RemovePlaylistSelection is selection-based, so select just that item first.
// Removing the playing track hands playback on first; paused playback stops instead of advancing.
function removeTrackFromPl(pl,item){
  if(!canEditPl(pl) || item<0 || item>=plman.PlaylistItemCount(pl)) return;
  var items=getItems(pl), h=(items && item<items.Count)?items[item]:null;
  var playing=isRowPlaying(pl,item,h), wasPaused=fb.IsPaused;
  dequeueRow(pl,item,h);
  if(playing){ if(wasPaused) fb.Stop(); else fb.Next(); }
  try{
    plman.UndoBackup(pl);
    plman.ClearPlaylistSelection(pl);
    plman.SetPlaylistSelectionSingle(pl,item,true);
    plman.RemovePlaylistSelection(pl,false);
    plman.ClearPlaylistSelection(pl);
  }catch(e){}
  if(playing && !wasPaused) verifyAdvanced(h);
  invalidateItems(); updateNP(); repaintAll();
}
function startRename(pl){ renameEdit={pl:pl, text:plman.GetPlaylistName(pl)}; caretOn=true; startCaret(); applyKeyMode(); repaintAll(); }
function commitRename(){ if(!renameEdit) return; var t=renameEdit.text.replace(/^\s+|\s+$/g,''); if(t) plman.RenamePlaylist(renameEdit.pl,t); renameEdit=null; applyKeyMode(); repaintAll(); }
function cancelRename(){ renameEdit=null; applyKeyMode(); repaintAll(); }
function doDeletePlaylist(pl){
  var wasShown=(view==='playlist' && pl===plman.ActivePlaylist);
  try{ plman.RemovePlaylist(pl); }catch(e){}
  confirmDel=null; invalidateItems();
  if(wasShown || plman.PlaylistCount===0) view='home';   // don't strand the view on a deleted list
  repaintAll();
}

// create a uniquely-named empty playlist, return its index
function newPlaylistName(){ var b='新建歌单', nm=b, k=1, i; for(;;){ var hit=false; for(i=0;i<plman.PlaylistCount;i++){ if(plman.GetPlaylistName(i)===nm){ hit=true; break; } } if(!hit) return nm; k++; nm=b+' '+k; } }
function createNewPlaylist(){ return plman.CreatePlaylist(plman.PlaylistCount, newPlaylistName()); }
// fb.AddFiles/AddDirectory take no arguments and always target the ACTIVE playlist, so point it
// at the destination first. The insert is async; on_playlist_items_added repaints.
function addFilesToPl(i){ if(i<0 || plman.IsPlaylistLocked(i)) return; plman.ActivePlaylist=i; armDupWatch(i); fb.AddFiles(); }
function addFolderStaticToPl(i){ if(i<0 || plman.IsPlaylistLocked(i)) return; plman.ActivePlaylist=i; armDupWatch(i); fb.AddDirectory(); }
function addFolderToPl(i){
  if(i<0 || plman.IsPlaylistLocked(i)) return;
  var info=typeof ssPlaylistInfo==='function'?ssPlaylistInfo(i):null;
  if(typeof ssState!=='undefined'&&ssState&&ssState.version===1&&info&&info.guid){
    ssCreateSmartFolderPlaylist(i);
    return;
  }
  addFolderStaticToPl(i);
}
