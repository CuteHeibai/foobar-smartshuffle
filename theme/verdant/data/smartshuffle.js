/* Native smartshuffle JSON bridge. MIT; Verdant adaptation.
   One request owns request.json. Never retry or displace a submitted action. */
var SS_ROOT=fb.ProfilePath+'smartshuffle\\', ssState=null, ssFlight=null, ssOut=[], ssSerial=0;
var ssSession=Date.now().toString(36)+'-'+Math.random().toString(36).slice(2), ssPollTimer=null;
var ssModal=false, ssDraft={x:0,y:0}, ssDraftTimer=null, ssDragging=false, ssSeenOpen=0, ssSeenHotkeySeq=0;
var ssOwnOpen={}, ssApplyId='', ssMessage='', ssError='', ssLastJSON='', ssOpenDraftPending=false;
var ssStarted=false,ssStarting=false,ssPrevSigs=null;
var ssDraftDue=0;
var SS_DESKTOP_LYRICS_MODES=[['bilingual','双语'],['double','双行'],['single','单行']];
var SS_DESKTOP_LYRICS_COLORS=[['apple_blue','清透蓝'],['apple_white','简约白'],['cover','跟随封面'],['gold','琥珀金'],['mint','薄荷绿'],['netease_red','网易云红']];
var SS_DESKTOP_LYRICS_STEPS={font_size:{min:18,max:56,step:2},offset_ms:{min:-10000,max:10000,step:100}};
function ssDesktopLyricsConfig(state){
  var cfg=state&&state.desktop_lyrics;
  return cfg&&typeof cfg.enabled==='boolean'?cfg:null;
}
function ssDesktopLyricsTarget(field){
  // Commands are serialized. Use queued intent for repeated clicks, and draw the same intent until the reply arrives.
  for(var i=ssOut.length-1;i>=0;i--){
    if(ssOut[i].op==='desktop_lyrics'&&ssOut[i][field]!==undefined)return ssOut[i][field];
  }
  if(ssFlight&&ssFlight.op==='desktop_lyrics'&&ssFlight[field]!==undefined)return ssFlight[field];
  var cfg=ssDesktopLyricsConfig(ssState);
  return cfg?cfg[field]:undefined;
}
function ssDesktopLyricsToggle(field){
  if(!ssDesktopLyricsConfig(ssState))return;
  var patch={};patch[field]=!ssDesktopLyricsTarget(field);
  ssSend('desktop_lyrics',patch);
}
function ssDesktopLyricsStep(field,direction){
  var cur=ssDesktopLyricsTarget(field);
  if(typeof cur!=='number'||!isFinite(cur))return;
  var bounds=SS_DESKTOP_LYRICS_STEPS[field];
  var next=Math.max(bounds.min,Math.min(bounds.max,cur+direction*bounds.step));
  if(next===cur)return;
  var patch={};patch[field]=next;
  ssSend('desktop_lyrics',patch);
}
function ssStateSignatures(s){
  var p=s.personal||{},dly=ssDesktopLyricsConfig(s);
  return {
    queue:JSON.stringify([s.enabled,s.shuffle_strategy,s.source,s.source_name,s.round,s.remaining_count,s.remaining_truncated,s.native_order,s.order_name,s.now_id,s.point,s.remaining,s.queue,s.native_next,s.native_next_count,s.radio,s.smart_collection,s.return_source,s.resume]),
    signals:JSON.stringify(s.preference_signals||null),
    personalMeta:JSON.stringify([p.enabled,p.history_enabled,p.revision,p.error]),
    personalNow:JSON.stringify([p.now_favorite,p.now_later,p.resume_favorite,p.resume_later]),
    personalProgress:JSON.stringify(p.current||null),
    playlists:JSON.stringify(s.playlists||null),
    update:JSON.stringify(s.update||null),
    metadata:JSON.stringify(s.metadata||null),
    theme:JSON.stringify([s.theme&&s.theme.appearance,s.ui_layout_reset,s.mini_player]),
    settings:JSON.stringify([s.dsp,s.backup,s.shortcuts,s.global_hotkeys]),
    desktopLyrics:JSON.stringify(dly&&[dly.enabled,dly.locked,dly.mode,dly.karaoke_fill,dly.font_size,dly.color_preset,dly.offset_ms]),
    desktopLyricsSearch:JSON.stringify(dly&&[dly.experimental_lyrics,!!dly.auto_search_eslyric,!!dly.online_lyrics,!!dly.align_lyrics]),
    error:JSON.stringify([s.error||'',ssError||'',ssMessage||'']),
    tagEdit:JSON.stringify(s.tag_edit||null)
  };
}
function ssClamp(v){ v=Number(v); return isFinite(v)?Math.max(-1,Math.min(1,v)):0; }
function ssPoint(p){ return {x:ssClamp(p&&p.x),y:ssClamp(p&&p.y)}; }
function ssPointSame(a,b){ return !!a&&!!b&&Math.abs(a.x-b.x)<0.00001&&Math.abs(a.y-b.y)<0.00001; }
function ssCurrentTrackId(playing){
  if(arguments.length===0)playing=fb.GetNowPlaying();
  var resume=ssState&&(ssState.resume||ssState.lastTrack);
  return playing&&playing.RawPath?ssTrackID(playing):resume&&typeof resume.id==='string'?resume.id:'';
}
function ssCurrentFavorite(playing,id){
  if(arguments.length===0){playing=fb.GetNowPlaying();id=ssCurrentTrackId(playing);}
  if(!id)return false;
  var p=ssState&&ssState.personal||{},flag=playing?p.now_favorite:p.resume_favorite;
  if(typeof flag==='boolean'&&(!playing||!ssState.now_id||ssState.now_id===id))return flag;
  var membership=(p.flags&&p.flags[id])||ssPersonalFlag(id);
  return !!membership.favorite;
}
function ssToggleCurrentFavorite(){
  var playing=fb.GetNowPlaying(),id=ssCurrentTrackId(playing);
  if(!id)return;
  function pending(r){return r&&r.op==='personal_set'&&r.kind==='favorites'&&r.tracks.indexOf(id)>=0;}
  if(pending(ssFlight)||ssOut.some(pending))return;
  var prev=ssCurrentFavorite(playing,id),value=!prev;
  var p=ssState&&ssState.personal;
  if(p){if(playing)p.now_favorite=value;else p.resume_favorite=value;}
  if(typeof ssPersonalFlags!=='undefined'&&ssPersonalFlags){
    var cur=ssPersonalFlags[id]||{favorite:false,later:false};
    ssPersonalFlags[id]={favorite:value,later:!!cur.later};
  }
  if(typeof repaintBar==='function')repaintBar();
  ssSend('personal_set',{kind:'favorites',tracks:[id],value:value},function(reply){
    if(reply&&reply.ok===true){if(typeof ssShowToast==='function')ssShowToast(value?'已收藏':'已取消收藏');}
    else if(reply&&reply.ok===false){
      if(p){if(playing)p.now_favorite=prev;else p.resume_favorite=prev;}
      if(typeof ssPersonalFlags!=='undefined'&&ssPersonalFlags){
        var cur2=ssPersonalFlags[id]||{favorite:false,later:false};
        ssPersonalFlags[id]={favorite:prev,later:!!cur2.later};
      }
      if(typeof repaintBar==='function')repaintBar();
    }
  });
}
function ssSend(op,args,onReply){
  var r={version:1,id:ssSession+'-'+(++ssSerial),op:op}, k;
  for(k in (args||{})) if(k!=='version'&&k!=='id'&&k!=='op') r[k]=args[k];
  if(op==='preview') ssOut=ssOut.filter(function(q){return q.op!=='preview';});
  if(op==='play_pause') ssOut=ssOut.filter(function(q){return q.op!=='play_pause';});
  if(op==='lyrics_panel') ssOut=ssOut.filter(function(q){return q.op!=='lyrics_panel';});
  if(op==='menu_open'){
    if(ssMenuRead)ssCancelMenuRead(ssMenuRead.request.id);
    ssMenuRead={request:r,started:Date.now(),writeFailed:false};
  }
  if(op==='cancel') ssOut=ssOut.filter(function(q){return q.op!=='preview';});
  if(r.theme_accessibility)ssOut=ssOut.filter(function(q){return !q.theme_accessibility;});
  if(onReply)r.onReply=onReply;
  // Only overtake unsent view refreshes. Never cross a queued edit, startup
  // handshake or foreground command whose result may change the SDK menu.
  var at=ssOut.length;
  if(op==='menu_open')while(at>0&&ssViewRead(ssOut[at-1],true))at--;
  ssOut.splice(at,0,r);ssPump();return r.id;
}
var ssBridgeTimeout=null;
function ssBridgeWaitMessage(r){
  // Only fixed labels are shown. Never copy paths, search terms or menu arguments.
  var label={tracks_transfer:r.move?'移动歌曲':'复制歌曲',tracks_remove:'移出歌曲',track_reorder:'调整顺序',
    menu_execute:'菜单命令',next:'下一首',previous:'上一首',play_pause:'播放或暂停',play:'播放歌曲',
    play_playlist:'播放歌单',queue_add:'加入待播',queue_add_playlists:'歌单加入待播',personal_set:'更新个人列表',apply:'应用随机偏好',
    update_tags:'保存标签',state:'同步界面'}[r.op];
  return '组件尚未回应，正在等待'+(label||'当前请求')+'完成。';
}
// Only queries and replaceable UI snapshots can yield. A plain state or local
// document read keeps its normal deadline unless a popup is waiting for it.
function ssViewRead(r,forMenu){
  if(!r)return false;
  if(r.op==='state')return r.theme_version===undefined&&r.theme_chrome_ready===undefined&&
    !!(forMenu||r.theme_accessibility||r.theme_layout||r.theme_color||r.theme_accessibility_ack!==undefined);
  if(r.op==='lyrics_document')return !!forMenu;
  return r.op==='personal_flags'||r.op==='personal_list'||r.op==='smart_collections'||r.op==='dsp_state';
}
function ssTickViewRead(){
  var r=ssFlight,age=Date.now()-r.sentAt;
  // The original deadline includes the retry. Reserve at least two seconds
  // of the menu deadline for the actual menu, even when a refresh is lost.
  if(age>=(ssMenuRead?1600:4200)){
    ssFlight=null;
    var failure={ok:false,code:'timeout',error:'读取超时，请点击重试',message:'读取超时，请点击重试'};
    if((r.op==='personal_flags'||r.op==='personal_list')&&typeof ssPersonalReadFailed==='function')ssPersonalReadFailed(r);
    if(r.op==='smart_collections'&&typeof ssAcceptSmartCollections==='function'){
      ssAcceptSmartCollections(r,{response:failure});
      if(typeof repaintMain==='function')repaintMain();
    }
    if(r.onReply)r.onReply(failure);
  }else if(!r.retried&&age>=(ssMenuRead?350:1000)){
    r.retried=true;ssFlight=null;ssOut.unshift(r);ssPump();
  }
}
// Only the open popup owns a menu read. Its deadline includes queue time and the retry.
var ssMenuRead=null;
function ssCancelMenuRead(id){
  if(!ssMenuRead||ssMenuRead.request.id!==id)return;
  var request=ssMenuRead.request;
  ssMenuRead=null;
  if(ssFlight===request)ssFlight=null;
  else ssOut=ssOut.filter(function(q){return q!==request;});
}
function ssTickMenuRead(){
  if(!ssMenuRead)return;
  var read=ssMenuRead,r=read.request,now=Date.now(),sent=ssFlight===r;
  if(now-read.started>=4000||(read.writeFailed&&r.retried)){
    ssCancelMenuRead(r.id);
    var reason=!sent?'等待上一项操作超时':read.writeFailed?'菜单请求写入失败':'菜单读取超时';
    if(typeof ssMenuFailed==='function')ssMenuFailed(r.id,reason);
  }else if(sent&&!r.retried&&now-r.sentAt>=(read.writeFailed?200:1200)){
    // Same ID lets the component republish its existing SDK tree and command token.
    r.retried=true;read.writeFailed=false;ssFlight=null;ssOut.unshift(r);ssPump();
  }
}
function ssPump(){
  if(ssFlight||!ssOut.length) return;
  // A prior operation can acknowledge after the popup deadline, before the next timer tick.
  if(ssMenuRead&&ssOut[0]===ssMenuRead.request)ssTickMenuRead();
  if(!ssOut.length)return;
  ssFlight=ssOut.shift();
  if(!ssFlight.retried||!ssViewRead(ssFlight,ssMenuRead))ssFlight.sentAt=Date.now();
  if(ssFlight.op==='mini_player'&&ssFlight.enabled&&typeof ssApplyWindowMinimum==='function')ssApplyWindowMinimum();
  try{
    var wire={}; for(var k in ssFlight) if(k!=='sentAt'&&k!=='onReply'&&k!=='retried') wire[k]=ssFlight[k];
    if(utils.WriteTextFile(SS_ROOT+'request.json',JSON.stringify(wire),false)===false) throw Error('无法写入请求文件');
    ssError='';
  }catch(e){
    if(ssMenuRead&&ssFlight===ssMenuRead.request){ssMenuRead.writeFailed=true;return;}
    // A temporary write failure follows the same bounded schedule as a lost reply.
    if(ssViewRead(ssFlight,ssMenuRead))return;
    ssError='请求未发送：'+e.message+'。请检查 smartshuffle 目录和组件。'; ssOut.unshift(ssFlight); ssFlight=null;
  }
}
function ssAcceptState(s){
  if(!s||s.version!==1) return;
  if(ssState&&s.pid&&ssState.pid!==s.pid){ssSeenOpen=0;ssSeenHotkeySeq=0;}
  if(ssStarting){
    ssSeenOpen=s.ui_open||0;
    if(s.hotkey_notice&&typeof s.hotkey_notice.seq==='number')ssSeenHotkeySeq=s.hotkey_notice.seq;
  }
  var done=ssFlight&&s.request_id===ssFlight.id?ssFlight:null;
  if(done){
    if(!s.response||typeof s.response.ok!=='boolean')s.response={ok:false,error:'组件返回了无效的响应'};
    if(done.op==='recycle_prepare'&&s.response.ok&&!(s.response.recycle&&typeof s.response.recycle.token==='string'&&s.response.recycle.token)){
      s.response={ok:false,error:'组件未返回有效的回收站确认凭据'};
    }
    if(done.op==='recycle_prepare'&&s.response.ok&&confirmDel&&confirmDel.request===done.id&&confirmDel.shared_file){
      s.response.recycle.shared_file=true;
    }
    if(ssError===ssBridgeTimeout)ssError='';
    if(typeof ssToast!=='undefined'&&ssToast&&ssToast.text===ssBridgeTimeout&&typeof ssToastTick==='function')ssToastTick();
    ssFlight=null;
    if(done.op==='menu_open'){
      ssMenuRead=null;
      // Deliver the menu before unrelated view callbacks can interrupt this snapshot.
      if(typeof ssAcceptMenu==='function')ssAcceptMenu(done,s);
    }
  }
  var previous=ssState&&ssState.pid===s.pid?ssState:{};
  ['dsp','mini_player','backup','shortcuts','global_hotkeys'].forEach(function(k){
    if(done&&s.response.ok===true&&s.response[k]!==undefined)s[k]=s.response[k];
    if(s[k]===undefined&&previous[k]!==undefined)s[k]=previous[k];
  });
  // Native may publish fresher settings alongside an earlier command result.
  if(!ssDesktopLyricsConfig(s)){
    var acknowledged=done&&done.op==='desktop_lyrics'&&s.response.ok&&ssDesktopLyricsConfig(s.response);
    if(acknowledged)s.desktop_lyrics=acknowledged;
    else if(ssDesktopLyricsConfig(previous))s.desktop_lyrics=previous.desktop_lyrics;
  }
  ssState=s;
  if(s.web_frontend){
    var priorWeb=previous.web_frontend||{};
    if(s.web_frontend.visible&&typeof ssReducedMotion!=='undefined'&&typeof s.web_frontend.reduce==='boolean'&&ssReducedMotion!==s.web_frontend.reduce){
      ssReducedMotion=s.web_frontend.reduce;
      try{window.SetProperty('SmartShuffle: reduce motion',ssReducedMotion);}catch(e){}
    }
    if(s.web_frontend.visible!==!!priorWeb.visible)repaintAll();
    else if(s.web_frontend.visible&&(!!s.web_frontend.immersive!==!!priorWeb.immersive||
      s.web_frontend.session!==priorWeb.session||(s.theme&&s.theme.appearance!==(previous.theme||{}).appearance)))
      window.RepaintRect(0,0,W,ssWebTitleHeight());
    if(s.web_frontend.error&&priorWeb.error!==s.web_frontend.error&&typeof ssShowToast==='function')ssShowToast(s.web_frontend.error);
  }
  if(typeof fsMode!=='undefined'&&fsMode&&fsView==='lyrics'&&(previous.lyrics_instrumental||s.lyrics_instrumental)&&
     (previous.lyrics_revision!==s.lyrics_revision||previous.lyrics_instrumental!==s.lyrics_instrumental))repaintAll();
  else if(typeof ssLyricRefresh==='function'&&typeof NP!=='undefined'&&NP&&
     (previous.lyrics_revision!==s.lyrics_revision||previous.lyrics_loading!==s.lyrics_loading||
      previous.lyrics_eslyric!==s.lyrics_eslyric||previous.lyrics_alignment!==s.lyrics_alignment||previous.lyrics_upgrading!==s.lyrics_upgrading||
      JSON.stringify(previous.lyrics_search)!==JSON.stringify(s.lyrics_search)||previous.now_id!==s.now_id))ssLyricRefresh();
  if(previous.mini_player&&previous.mini_player.enabled&&s.mini_player&&!s.mini_player.enabled){
    // Native exit has already restored the user's placement, including on a compact startup.
    window.SetProperty('SmartShuffle: proportional window initialized',true);
  }
  if(typeof ssSyncMiniWindow==='function')ssSyncMiniWindow();
  if(typeof ssApplyWindowMinimum==='function')ssApplyWindowMinimum();
  if(s.theme&&typeof ssApplyAppearance==='function')ssApplyAppearance(s.theme.appearance);
  if(!ssStarting&&typeof ssApplyDefaultWindow==='function'){
    try{ssApplyDefaultWindow(false);}catch(e){console.log('Smart Shuffle window size: '+String(e));}
  }
  if(s.ui_layout_reset&&typeof ssResetLayout==='function'){
    var resetSeen=Number(window.GetProperty('SmartShuffle: layout reset applied',0));
    if(s.ui_layout_reset>resetSeen){
      try{ssResetLayout();window.SetProperty('SmartShuffle: layout reset applied',s.ui_layout_reset);}
      catch(e){ssError='布局恢复未完成：'+String(e);console.log('Smart Shuffle layout reset: '+String(e));}
    }
  }
  if(typeof s.enabled==='boolean') pbShuffle=s.enabled;
  if(done&&done.onReply)done.onReply(s.response);
  // Retire a potentially large lyrics reply from the polled snapshot once consumed.
  if(done&&done.op==='lyrics_document'&&!ssFlight&&!ssOut.length)ssSend('state');
  if(typeof ssAcceptTrackEdit==='function')ssAcceptTrackEdit(done,s);
  if(s.response&&s.response.error&&!s.response.message)s.response.message=s.response.error;
  if(done&&done.op==='recycle_apply'&&s.response.ok&&typeof ssSettingsTab!=='undefined'&&view==='settings'&&ssSettingsTab==='duplicates')ssScanDuplicates();
  if(typeof ssAcceptFiles==='function')ssAcceptFiles(done,s);
  if(typeof ssAcceptPersonal==='function')ssAcceptPersonal(done,s);
  if(typeof ssAcceptSmartCollections==='function')ssAcceptSmartCollections(done,s);
  if(typeof ssAcceptStats==='function')ssAcceptStats(done,s);
  if(s.ui_open>ssSeenOpen){
    ssSeenOpen=s.ui_open;
    if(!ssModal&&!ssOwnOpen[s.request_id]) ssShow(false);
  }
  if(!ssStarting&&s.hotkey_notice&&typeof s.hotkey_notice.seq==='number'&&s.hotkey_notice.seq>ssSeenHotkeySeq){
    ssSeenHotkeySeq=s.hotkey_notice.seq;
    if(s.hotkey_notice.message&&typeof ssShowToast==='function'){
      ssShowToast(String(s.hotkey_notice.message),s.hotkey_notice.level==='error'?'error':'info');
    }
  }
  if(done&&done.op==='open'&&ssOpenDraftPending&&ssModal){
    ssOpenDraftPending=false;
    // A ball moved while the open request was in flight always wins.
    if(!ssDraftTimer&&!ssOut.some(function(q){return q.op==='preview';})) ssDraft=ssPoint((s.preview&&s.preview.point)||s.point);
  }
  if(done&&done.op!=='menu_open'&&done.op!=='listening_stats'&&done.op!=='smart_collections'&&s.response&&s.response.ok===false){
    ssMessage=s.response.code==='stale_preview'?'歌单或待播已变化，请核对新预览后再应用。':('操作失败：'+(s.response.message||s.response.code||'请重试'));
    if(!ssModal)ssError=ssMessage;
    if(done.op==='tracks_transfer'&&typeof ssTransferToast==='function')ssTransferToast(ssMessage,'error');
    else if(typeof ssShowToast==='function')ssShowToast(ssMessage,'error');
  }else if(done){ ssMessage=''; }
  if(done&&s.response&&s.response.ok===true&&typeof ssFlashFooter==='function'){
    if(done.op==='apply'){
      var applied=previous.preview,items=applied&&applied.include_queue?applied.queue_count:0;
      ssFlashFooter(items?'已应用随机偏好 · 重排 '+items+' 项待播':'已应用随机偏好');
    }
    if(done.op==='queue_add_playlists'){
      var count=s.response.count||0,order=s.response.queue_order==='smart'?'智能随机':'按顺序';
      ssFlashFooter((count?count+' 首 · ':'')+order+(done.position==='next'?'排到下一首':'加入队尾'));
    }
    if(done.op==='queue_add')ssFlashFooter(done.play?'正在插播 · 保留来源':done.position==='next'?'已排到下一首':'已加入待播队尾');
    if(done.op==='return_source')ssFlashFooter('已返回原歌单');
    if(done.op==='play_match'&&!done.resume&&s.source_name==='__verdant_np__')ssFlashFooter('已切换到临时列表');
  }
  var wasModal=ssModal;
  if(done&&done.id===ssApplyId){
    ssApplyId='';
    if(!s.response||s.response.ok!==false){ ssModal=false; ssDragging=false; applyKeyMode(); }
  }
  if(!ssStarting&&s.theme&&typeof ssAccessibilityAction==='function')ssAccessibilityAction(s.theme.accessibility_action);
  if(typeof ssAcceptDiscovery==='function')ssAcceptDiscovery(s);
  if(typeof ssAcceptCovers==='function')ssAcceptCovers(s);
  ssPump();
  var prevSigs=previous.pid&&previous.pid===s.pid?ssPrevSigs:null;
  var sigs=ssStateSignatures(s);
  ssPrevSigs=sigs;
  if(done&&done.op==='lyrics_panel'&&typeof ssResizing!=='undefined'&&ssResizing&&!ssModal){
    repaintPanes();return;
  }
  if(ssModal&&typeof ssRepaintPreference==='function'){ssRepaintPreference();return;}
  if(wasModal&&!ssModal){
    if(typeof ssDropModalImage==='function')ssDropModalImage();
    repaintAll();return;
  }
  var fullOverlay=(typeof fsMode!=='undefined'&&fsMode)||(typeof confirmDel!=='undefined'&&confirmDel)||
    (typeof ssPopup!=='undefined'&&ssPopup)||(typeof ssTrackInfo!=='undefined'&&ssTrackInfo);
  var fullOp=done&&['menu_open','recycle_prepare','recycle_apply','update_tags','update_cover','mini_player','theme_appearance','reset_layout','autoplaylist_folder'].indexOf(done.op)>=0;
  if(!prevSigs||sigs.theme!==prevSigs.theme||sigs.tagEdit!==prevSigs.tagEdit||fullOverlay||fullOp){
    repaintAll();return;
  }
  var curView=typeof view!=='undefined'?view:'';
  var queueChanged=sigs.queue!==prevSigs.queue;
  var signalsChanged=sigs.signals!==prevSigs.signals;
  var personalMetaChanged=sigs.personalMeta!==prevSigs.personalMeta;
  var personalNowChanged=sigs.personalNow!==prevSigs.personalNow;
  var personalProgressChanged=sigs.personalProgress!==prevSigs.personalProgress;
  var playlistsChanged=sigs.playlists!==prevSigs.playlists;
  var updateChanged=sigs.update!==prevSigs.update;
  var metadataChanged=sigs.metadata!==prevSigs.metadata;
  var settingsChanged=sigs.settings!==prevSigs.settings;
  var desktopLyricsChanged=sigs.desktopLyrics!==prevSigs.desktopLyrics;
  var desktopLyricsSearchChanged=sigs.desktopLyricsSearch!==prevSigs.desktopLyricsSearch;
  var errorChanged=sigs.error!==prevSigs.error;
  var sourceChanged=s.source!==previous.source||s.source_name!==previous.source_name||s.enabled!==previous.enabled;
  var personalToggleChanged=(!!(previous.personal&&previous.personal.enabled))!==(!!(s.personal&&s.personal.enabled));

  if(curView==='settings'&&typeof ssSettingsRepaint==='function'&&
     (signalsChanged||updateChanged||settingsChanged||desktopLyricsChanged||
      (done&&done.op==='desktop_lyrics'&&!s.response.ok)||
      (desktopLyricsSearchChanged&&typeof ssSettingsTab!=='undefined'&&ssSettingsTab==='desktop_lyrics')||
      (done&&['dsp_update','dsp_state','library_duplicates','backup_export','backup_import','open_shortcuts','global_hotkeys','update_check','update_config','update_install','scan_pause','scan_retry','personal_config','listening_stats_config','shuffle_strategy','preference_signals'].indexOf(done.op)>=0))){
    var widgetOnly=false;
    if((desktopLyricsChanged||desktopLyricsSearchChanged||(done&&done.op==='desktop_lyrics'&&!s.response.ok))&&typeof ssSettingsAnimateDesktopLyrics==='function')
      widgetOnly=ssSettingsAnimateDesktopLyrics(ssDesktopLyricsConfig(previous),ssDesktopLyricsConfig(s),done);
    var tab=typeof ssSettingsTab==='undefined'?'':ssSettingsTab;
    var op=done&&done.op;
    // A scan tick has no visible counter here. Keep isolated acknowledgements local,
    // but fall back to a full paint when a second section changes in the same packet.
    if(!desktopLyricsChanged&&!desktopLyricsSearchChanged&&typeof ssSettingsQueueWidgets==='function'){
      if(tab==='playback'&&op==='preference_signals')
        widgetOnly=ssSettingsQueueWidgets(['sw-sig-fav','sw-sig-score']);
      else if(tab==='personal'&&op==='listening_stats_config'&&!signalsChanged)
        widgetOnly=ssSettingsQueueWidgets(['sw-stats']);
    }
    if(!widgetOnly||updateChanged||settingsChanged||(signalsChanged&&op!=='preference_signals')||
       (op&&['desktop_lyrics','preference_signals','listening_stats_config'].indexOf(op)<0))ssSettingsRepaint();
  }
  var needMain=false,needMainScrollOnly=false;
  if(playlistsChanged&&(curView==='home'||curView==='playlist'))needMain=true;
  if(metadataChanged&&(curView==='artist'||curView==='album'||curView==='home'))needMain=true;
  if(personalToggleChanged||(done&&['personal_list','personal_flags','personal_set','smart_collections','tracks_transfer','tracks_remove','track_reorder'].indexOf(done.op)>=0))needMain=true;
  if(done&&done.op==='listening_stats'&&(curView==='stats'||(typeof fsMode!=='undefined'&&fsMode&&fsView==='stats')))needMain=true;
  if(personalMetaChanged&&((typeof ssIsPersonal==='function'&&ssIsPersonal(curView))||curView==='stats'))needMain=true;
  if(!needMain&&personalProgressChanged&&curView==='history'){needMain=true;needMainScrollOnly=true;}

  var needQueue=queueChanged||(done&&['queue_add','queue_remove','queue_clear','queue_reorder','queue_page','queue_add_playlists','set_source','return_source','restart'].indexOf(done.op)>=0);
  var needNav=playlistsChanged||sourceChanged||personalToggleChanged;
  var needBar=queueChanged||personalNowChanged||desktopLyricsChanged||errorChanged||(done&&done.op==='personal_set');

  if(needMain&&typeof repaintMain==='function')repaintMain(needMainScrollOnly);
  if(needQueue&&typeof repaintQueue==='function')repaintQueue(false);
  if(needNav&&typeof repaintNavAll==='function')repaintNavAll();
  if(needBar&&typeof repaintBar==='function')repaintBar();
}
function ssPoll(){
  try{
    var raw=utils.ReadTextFile?utils.ReadTextFile(SS_ROOT+'state.json',65001):utils.ReadUTF8(SS_ROOT+'state.json');
    raw=raw.replace(/^\uFEFF/,'');
    if(raw!==ssLastJSON){ var s=JSON.parse(raw); if(s&&s.version===1){ ssLastJSON=raw; ssAcceptState(s); } }
  }catch(e){ /* Atomic replacement/first startup: retain the last complete state. */ }
  ssTickMenuRead();
  var choosingFile=ssFlight&&ssFlight.browse&&
    (ssFlight.op==='backup_export'||ssFlight.op==='backup_import'||ssFlight.op==='update_cover'||ssFlight.op==='autoplaylist_folder');
  var nativePending=ssFlight&&ssFlight.id&&ssState&&ssState.pending_request_id===ssFlight.id;
  // Never replay a mutating command. Retry reads with the same identity.
  if(!nativePending&&ssViewRead(ssFlight,ssMenuRead))ssTickViewRead();
  else if(ssFlight&&!nativePending&&!ssFlight.retried&&Date.now()-ssFlight.sentAt>3000&&
     (ssFlight.op==='state'||ssFlight.op==='lyrics_document')){
    ssFlight.retried=true;ssOut.unshift(ssFlight);ssFlight=null;ssPump();
  }
  // Cancel only reads. A late reply is ignored by request ID. Never repeat a playlist edit.
  if(ssFlight&&(ssFlight.op==='lyrics_document'||ssFlight.op==='state'||
      (ssFlight.op==='metadata'&&['search','covers','artist_auto','artist_lookup'].indexOf(ssFlight.task)>=0))&&Date.now()-ssFlight.sentAt>(ssFlight.op==='state'?10000:6000)){
    var expired=ssFlight;ssFlight=null;
    if(expired.onReply)expired.onReply({ok:false,code:'timeout',error:'读取超时，请重试'});
    if(ssError===ssBridgeTimeout)ssError='';
  }
  if(ssFlight&&!choosingFile&&!nativePending&&Date.now()-ssFlight.sentAt>6000){
    var msg=ssBridgeWaitMessage(ssFlight);
    if(ssError!==msg){ ssBridgeTimeout=ssError=msg; if(typeof ssShowToast==='function')ssShowToast(msg,'error'); repaintAll(); }
  }
  if(!ssFlight&&ssOut.length) ssPump();
  if(typeof ssTickLyricLine==='function')ssTickLyricLine();
}
function ssStart(){
  if(ssStarted) return;
  ssStarted=true;ssStarting=true;ssPoll();ssStarting=false;
  ssSend('state',{theme_version:'1.0.33',theme_window:Number(window.ID)||0,ui_wizard:typeof UIWizard!=='undefined'&&!!UIWizard,theme_color:typeof SS_APPEARANCE!=='undefined'?SS_APPEARANCE:'dark'});
  if(typeof ssReportLayout==='function')ssReportLayout();
  if(typeof UIWizard!=='undefined'&&UIWizard)window.SetTimeout(function(){
    ssSend('state',{theme_chrome_ready:ssConfigureChrome()});
  },100);
  ssPollTimer=window.SetInterval(ssPoll,50);
}
function ssStop(){ if(typeof ssStopMenuPoll==='function')ssStopMenuPoll(); if(typeof ssReaderTimer!=='undefined'&&ssReaderTimer)window.ClearTimeout(ssReaderTimer); if(ssPollTimer) window.ClearInterval(ssPollTimer); if(ssDraftTimer) window.ClearTimeout(ssDraftTimer); }
function ssShow(local){
  if(typeof ssDropModalImage==='function')ssDropModalImage();
  if(typeof ssDropTransition==='function')ssDropTransition();
  if(typeof ssReleasePaletteFrame==='function')ssReleasePaletteFrame();
  ssModal=true; ssDragging=false; ssMessage=''; ssApplyId='';
  if(typeof ssSyncMiniWindow==='function')ssSyncMiniWindow();
  if(typeof ssSyncLyricPanel==='function') ssSyncLyricPanel();
  ssDraft=ssPoint(ssState&&((ssState.preview&&ssState.preview.point)||ssState.point));
  if(!local&&ssState&&ssState.queue_preference&&ssState.preview&&!ssState.preview.include_queue){
    ssSend('preview',{x:ssDraft.x,y:ssDraft.y,include_queue:true});
  }
  if(typeof stopScrollAnim==='function') stopScrollAnim();
  applyKeyMode(); repaintAll();
}
function ssOpen(){
  if(ssModal) return;
  ssShow(true); ssOpenDraftPending=true;
  var id=ssSend('open',{include_queue:true}); ssOwnOpen[id]=true;
}
function ssSetDraft(x,y){
  if(!ssModal||ssApplyId) return;
  ssDraft={x:ssClamp(x),y:ssClamp(y)}; ssOpenDraftPending=false; ssMessage='';
  if(typeof ssRecordTrail==='function')ssRecordTrail(ssDraft);
  if(ssDragging){
    if(ssDraftTimer){window.ClearTimeout(ssDraftTimer);ssDraftTimer=null;}
  }else{
    ssDraftDue=Date.now()+150;
    if(!ssDraftTimer)ssDraftTimer=window.SetTimeout(ssCommitDraft,150);
  }
  if(typeof ssRepaintPreference==='function')ssRepaintPreference();else repaintAll();
}
function ssCommitDraft(){
  if(ssDragging)return;
  var remaining=ssDraftDue-Date.now();
  if(remaining>0){ssDraftTimer=window.SetTimeout(ssCommitDraft,remaining);return;}
  ssDraftTimer=null;
  if(ssModal)ssSend('preview',{x:ssDraft.x,y:ssDraft.y,include_queue:true});
}
function ssReady(){
  var p=ssState&&ssState.preview;
  return !!(ssModal&&!ssDragging&&!ssApplyId&&!ssDraftTimer&&!ssFlight&&!ssOut.length&&p&&p.token&&!ssState.preview_pending&&
    (!ssState.queue_preference||p.include_queue===true)&&ssPointSame(p.point,ssDraft));
}
function ssApply(){
  if(!ssReady()) return false;
  ssApplyId=ssSend('apply',{token:ssState.preview.token}); repaintAll(); return true;
}
function ssCancel(){
  if(ssApplyId) return; // An applied transaction already sent cannot be undone by a late cancel.
  if(ssDraftTimer){ window.ClearTimeout(ssDraftTimer); ssDraftTimer=null; }
  ssModal=false; ssDragging=false; ssOpenDraftPending=false;
  if(typeof ssDropModalImage==='function')ssDropModalImage();
  ssSend('cancel'); applyKeyMode(); repaintAll();
}
function ssMapPoint(x,y,g){ return {x:ssClamp((x-g.x)/g.size*2-1),y:ssClamp(1-(y-g.y)/g.size*2)}; }
function ssKeyDown(key){
  if(!ssModal) return false;
  if(key===27) ssCancel();
  else if(key===13) ssApply();
  else if(key>=37&&key<=40){
    var dx=key===37?-.05:(key===39?.05:0), dy=key===38?.05:(key===40?-.05:0);
    ssSetDraft(ssDraft.x+dx,ssDraft.y+dy);
  }
  return true;
}
