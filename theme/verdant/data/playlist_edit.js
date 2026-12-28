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
// This clipboard belongs to the player. Only a confirmed move consumes a cut.
// Never let Windows file operations or a display path stand in for track identity.
var ssTrackClipboard=null,ssTransferPending=null,ssTransferNotice=null;
function ssTransferToast(text,kind){
  ssShowToast(text,kind);
  ssTransferNotice=typeof ssToast!=='undefined'?ssToast:null;
}
function ssClearTransferNotice(){
  var notice=ssTransferNotice;ssTransferNotice=null;
  if(!notice)return;
  if(typeof ssToast!=='undefined'&&ssToast===notice&&typeof ssToastTick==='function')ssToastTick();
  if(notice.kind==='error'&&typeof ssError!=='undefined'&&ssError===notice.text){
    ssError='';if(typeof ssMessage!=='undefined'&&ssMessage===notice.text)ssMessage='';
    if(typeof repaintBar==='function')repaintBar();
  }
}
function ssTransferList(guid){
  var lists=ssState&&ssState.playlists||[];
  for(var i=0;i<lists.length;i++)if(lists[i].guid===guid)return lists[i];
  return null;
}
function ssTransferWritable(info){
  return !!(info&&info.guid&&info.writable&&!info.autoplaylist&&!isHiddenPl(info.name)&&canEditPl(info.index));
}
function ssTransferReason(source,target,move){
  if(!target||!target.guid||isHiddenPl(target.name))return '目标歌单已变化';
  if(source===target.guid)return '请选择其他歌单';
  if(!ssTransferWritable(target))return '目标歌单为智能或锁定歌单';
  if(move&&!ssTransferWritable(ssTransferList(source)))return '原歌单不可移除歌曲';
  if(ssTransferPending)return '正在处理上次操作';
  return '';
}
function ssTransferItemsChanged(pl){
  // A duplicate of the same file could now occupy an old cut index.
  if(!ssTrackClipboard||!ssTrackClipboard.cut)return;
  var from=ssTransferList(ssTrackClipboard.args.playlist_guid);
  if(!from||pl===undefined||from.index===pl)ssTrackClipboard.stale=true;
}
function ssRememberTracks(args,cut){
  if(args.missingIdentity){ssTransferToast('歌曲标识不完整，请重新选择');return;}
  if(!args.tracks.length||!args.playlist_guid){ssTransferToast('请先选择歌曲');return;}
  if(cut&&!ssTransferWritable(ssTransferList(args.playlist_guid))){ssTransferToast('此歌单只能复制歌曲');return;}
  ssTrackClipboard={args:args,cut:cut};
  ssTransferToast((cut?'待剪切 ':'已复制 ')+args.tracks.length+' 首 · 到其他歌单按 Ctrl+V'+(cut?' · Esc 取消':''));
}
function ssPasteReason(clip,info){
  if(clip.stale)return '原歌单已变化，请重新剪切';
  return ssTransferReason(clip.args.playlist_guid,info,clip.cut);
}
function ssTransferTracks(args,info,move,clip){
  var reason=clip?ssPasteReason(clip,info):ssTransferReason(args.playlist_guid,info,move);
  if(reason){ssTransferToast(reason);return;}
  // Copies are snapshots. For moves, native rechecks both positions and
  // RawPath/subsong IDs, appends first, then removes with rollback on failure.
  var fields={target_guid:info.guid,tracks:args.tracks,move:move};
  if(move){fields.playlist_guid=args.playlist_guid;fields.items=args.items;}
  ssTransferPending=fields;
  ssSend('tracks_transfer',fields,function(reply){
    if(ssTransferPending!==fields)return;
    ssTransferPending=null;
    if(!reply||!reply.ok)return; // Bridge reports the reason; keep the clipboard.
    if(reply.count!==args.tracks.length){
      if(move&&clip)clip.stale=true;
      ssTransferToast('返回的歌曲数量不符，请先核对两个歌单');return;
    }
    if(move&&clip&&ssTrackClipboard===clip)ssTrackClipboard=null;
    var target=ssTransferList(fields.target_guid)||info;
    ssTransferToast((move?'已移动 ':'已复制 ')+args.tracks.length+' 首到「'+target.name+'」');
  });
}
function ssPasteTracks(guid){
  var clip=ssTrackClipboard;
  if(!clip){ssTransferToast('请先复制或剪切歌曲');return;}
  ssTransferTracks(clip.args,ssTransferList(guid),clip.cut,clip);
}
function ssPasteEntry(info){
  if(!info||!ssTrackClipboard)return null;
  var clip=ssTrackClipboard,reason=ssPasteReason(clip,info);
  if(!reason)ssClearTransferNotice();
  return {label:reason?'粘贴 · '+reason:'粘贴 '+clip.args.tracks.length+' 首'+(clip.cut?'（移动）':'（复制）')+'    Ctrl+V',
    disabled:!!reason,run:function(){if(ssTrackClipboard===clip)ssPasteTracks(info.guid);}};
}
function ssPlaylistClipboardKey(key){
  if(fsMode||view!=='playlist'||!ssKeyboardAvailable()||typeof ssTrackInfo!=='undefined'&&ssTrackInfo)return false;
  if(ssSelectOwner){
    if(key===27){ssCancelSelectionGesture();return true;}
    if(key===16)ssSelectionRepaint();
    return false;
  }
  if(key===27&&ssTrackClipboard&&ssTrackClipboard.cut&&!ssTransferPending){
    ssTrackClipboard=null;ssTransferToast('已取消剪切');return true;
  }
  if(![65,67,86,88].includes(key)||!utils.IsKeyPressed(17)||utils.IsKeyPressed(16)||utils.IsKeyPressed(18))return false;
  var info=ssPlaylistInfo(plman.ActivePlaylist);
  if(key===86){ssPasteTracks(info&&info.guid);return true;}
  ssMainSelectionContext();
  if(key===65){
    ssMainSelect.selectAll();ssSelectionZone=R.main;ssSelectionRepaint();
    ssFlashFooter('已选 '+ssMainRows.length+' 首',true);return true;
  }
  ssRememberTracks(ssSelectedTrackArgs(ssMainSelect.selectedIndices()),key===88);return true;
}
function ssPlaylistActionValid(target){
  var info=ssPlaylistInfo(target.pl);
  if(info&&target.guid&&target.guid===info.guid&&target.pl>=0&&target.pl<plman.PlaylistCount&&
     info.name===plman.GetPlaylistName(target.pl)&&!isHiddenPl(info.name)&&plman.PlaylistItemCount(target.pl)>0)return true;
  if(typeof ssShowToast==='function')ssShowToast('歌单已变化或没有歌曲，请重新选择','error');
  return false;
}
function ssQueuePlaylists(guids,position,order,clearPicked){
  if(!guids.length)return;
  // Old components ignore additional fields. Never show a smart/next action
  // as successful when the installed component can only append in order.
  if(ssState&&ssState.version===1&&!ssState.playlist_queue_modes&&
     (position==='next'||order==='smart'||order==='follow'&&ssState.enabled)){
    ssShowToast('请先更新智能随机组件，再使用此待播方式','error');return;
  }
  ssSend('queue_add_playlists',{playlist_guids:guids,position:position,queue_order:order},function(reply){
    if(clearPicked&&reply&&reply.ok)guids.forEach(function(guid){ssPickedPlaylists.delete(guid);});
  });
  if(typeof ssSetRightPane==='function')ssSetRightPane('queue',true);
}
function ssActivatePlaylistQueue(target){
  if(!ssPlaylistActionValid(target))return;
  function enqueue(position,order){
    if(ssPlaylistActionValid(target))ssQueuePlaylists([target.guid],position,order,false);
  }
  if(target.mode==='playlistQueue'){enqueue('tail','follow');return;}
  function option(position,order){
    var smart=order==='smart';
    return {label:(smart?'智能随机':'按歌单顺序')+(position==='next'?'排到下一首':'加入队尾'),
      icon:smart?'shuffle':'queue',position:position,queueOrder:order,run:function(){enqueue(position,order);}};
  }
  var smart=ssState.enabled,first=smart?'smart':'native',second=smart?'native':'smart';
  var items=[{heading:true,label:'加入待播 · 保留当前来源'},
    option('tail',first),option('tail',second),{separator:true},
    option('next',first),option('next',second),{separator:true},
    {heading:true,label:'立即播放 · 切换到本歌单'},
    {label:'智能随机播放本歌单',icon:'shuffle',run:function(){
      if(ssPlaylistActionValid(target))playPlaylist(target.pl,'smart');
    }}];
  ssShowPopup(items,target.menuX,target.y1+8,'',false,'playlistQueue');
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
    run:function(){ssQueuePlaylists(guids,'tail','follow',true);}},{separator:true});
  var paste=guids.length===1&&ssPasteEntry(info);
  if(paste)items.push(paste,{separator:true});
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
