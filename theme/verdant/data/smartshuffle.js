/* Native smartshuffle JSON bridge. MIT; Verdant adaptation.
   One unacknowledged request owns request.json. Coalesce ONLY unsent previews. */
var SS_ROOT=fb.ProfilePath+'smartshuffle\\', ssState=null, ssFlight=null, ssOut=[], ssSerial=0;
var ssSession=Date.now().toString(36)+'-'+Math.random().toString(36).slice(2), ssPollTimer=null;
var ssModal=false, ssDraft={x:0,y:0}, ssDraftTimer=null, ssDragging=false, ssSeenOpen=0;
var ssOwnOpen={}, ssApplyId='', ssMessage='', ssError='', ssLastJSON='', ssOpenDraftPending=false;
var ssStarted=false,ssStarting=false;
var ssDraftDue=0;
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
  var value=!ssCurrentFavorite(playing,id);
  ssSend('personal_set',{kind:'favorites',tracks:[id],value:value},function(reply){
    if(reply.ok===true)ssShowToast(value?'已收藏':'已取消收藏');
  });
}
function ssSend(op,args,onReply){
  var r={version:1,id:ssSession+'-'+(++ssSerial),op:op}, k;
  for(k in (args||{})) if(k!=='version'&&k!=='id'&&k!=='op') r[k]=args[k];
  if(op==='preview') ssOut=ssOut.filter(function(q){return q.op!=='preview';});
  if(op==='lyrics_panel') ssOut=ssOut.filter(function(q){return q.op!=='lyrics_panel';});
  if(op==='menu_open') ssOut=ssOut.filter(function(q){return q.op!=='menu_open';});
  if(op==='cancel') ssOut=ssOut.filter(function(q){return q.op!=='preview';});
  if(r.theme_accessibility)ssOut=ssOut.filter(function(q){return !q.theme_accessibility;});
  if(onReply)r.onReply=onReply;
  ssOut.push(r); ssPump(); return r.id;
}
function ssPump(){
  if(ssFlight||!ssOut.length) return;
  ssFlight=ssOut.shift(); ssFlight.sentAt=Date.now();
  if(ssFlight.op==='mini_player'&&ssFlight.enabled&&typeof ssApplyWindowMinimum==='function')ssApplyWindowMinimum();
  try{
    var wire={}; for(var k in ssFlight) if(k!=='sentAt'&&k!=='onReply') wire[k]=ssFlight[k];
    if(utils.WriteTextFile(SS_ROOT+'request.json',JSON.stringify(wire),false)===false) throw Error('无法写入请求文件');
    ssError='';
  }catch(e){ ssError='请求未发送：'+e.message+'。请检查 smartshuffle 目录和组件。'; ssOut.unshift(ssFlight); ssFlight=null; }
}
function ssAcceptState(s){
  if(!s||s.version!==1) return;
  if(ssState&&s.pid&&ssState.pid!==s.pid)ssSeenOpen=0;
  if(ssStarting)ssSeenOpen=s.ui_open||0;
  var done=ssFlight&&s.request_id===ssFlight.id?ssFlight:null;
  if(done){
    if(!s.response||typeof s.response.ok!=='boolean')s.response={ok:false,error:'组件返回了无效的响应'};
    if(done.op==='recycle_prepare'&&s.response.ok&&!(s.response.recycle&&typeof s.response.recycle.token==='string'&&s.response.recycle.token)){
      s.response={ok:false,error:'组件未返回有效的回收站确认凭据'};
    }
    if(done.op==='recycle_prepare'&&s.response.ok&&confirmDel&&confirmDel.request===done.id&&confirmDel.shared_file){
      s.response.recycle.shared_file=true;
    }
    ssFlight=null;
  }
  var previous=ssState&&ssState.pid===s.pid?ssState:{};
  ['dsp','mini_player','backup','shortcuts'].forEach(function(k){
    if(done&&s.response.ok===true&&s.response[k]!==undefined)s[k]=s.response[k];
    if(s[k]===undefined&&previous[k]!==undefined)s[k]=previous[k];
  });
  ssState=s;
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
  if(typeof ssAcceptTrackEdit==='function')ssAcceptTrackEdit(done,s);
  if(s.response&&s.response.error&&!s.response.message)s.response.message=s.response.error;
  if(done&&done.op==='recycle_apply'&&s.response.ok&&typeof ssSettingsTab!=='undefined'&&view==='settings'&&ssSettingsTab==='duplicates')ssScanDuplicates();
  if(typeof ssAcceptMenu==='function')ssAcceptMenu(done,s);
  if(typeof ssAcceptFiles==='function')ssAcceptFiles(done,s);
  if(typeof ssAcceptPersonal==='function')ssAcceptPersonal(done,s);
  if(typeof ssAcceptSmartCollections==='function')ssAcceptSmartCollections(done,s);
  if(typeof ssAcceptStats==='function')ssAcceptStats(done,s);
  if(s.ui_open>ssSeenOpen){
    ssSeenOpen=s.ui_open;
    if(!ssModal&&!ssOwnOpen[s.request_id]) ssShow(false);
  }
  if(done&&done.op==='open'&&ssOpenDraftPending&&ssModal){
    ssOpenDraftPending=false;
    // A ball moved while the open request was in flight always wins.
    if(!ssDraftTimer&&!ssOut.some(function(q){return q.op==='preview';})) ssDraft=ssPoint((s.preview&&s.preview.point)||s.point);
  }
  if(done&&done.op!=='listening_stats'&&done.op!=='smart_collections'&&s.response&&s.response.ok===false){
    ssMessage=s.response.code==='stale_preview'?'歌单已变化，预览已更新；请核对后再次应用。':('操作失败：'+(s.response.message||s.response.code||'请重试'));
    if(!ssModal)ssError=ssMessage;
    if(typeof ssShowToast==='function')ssShowToast(ssMessage,'error');
  }else if(done){ ssMessage=''; }
  if(done&&done.id===ssApplyId){
    ssApplyId='';
    if(!s.response||s.response.ok!==false){ ssModal=false; ssDragging=false; applyKeyMode(); }
  }
  if(!ssStarting&&s.theme&&typeof ssAccessibilityAction==='function')ssAccessibilityAction(s.theme.accessibility_action);
  if(typeof ssAcceptDiscovery==='function')ssAcceptDiscovery(s);
  if(typeof ssAcceptCovers==='function')ssAcceptCovers(s);
  ssPump();
  if(done&&done.op==='lyrics_panel'&&typeof ssResizing!=='undefined'&&ssResizing&&!ssModal){
    repaintPanes();return;
  }
  if(ssModal&&typeof ssRepaintPreference==='function')ssRepaintPreference();
  else if(typeof view!=='undefined'&&view==='settings'&&typeof ssSettingsRepaint==='function'&&
          !(typeof confirmDel!=='undefined'&&confirmDel)&&!(typeof ssPopup!=='undefined'&&ssPopup)&&
          !(typeof ssTrackInfo!=='undefined'&&ssTrackInfo)&&
          ((done&&(done.op==='dsp_update'||done.op==='dsp_state'||done.op==='library_duplicates'||done.op==='backup_export'||done.op==='backup_import'||done.op==='open_shortcuts'))||
           s.dsp!==previous.dsp||s.backup!==previous.backup||s.shortcuts!==previous.shortcuts)){
    ssSettingsRepaint();
  }else repaintAll();
}
function ssPoll(){
  try{
    var raw=utils.ReadTextFile?utils.ReadTextFile(SS_ROOT+'state.json',65001):utils.ReadUTF8(SS_ROOT+'state.json');
    raw=raw.replace(/^\uFEFF/,'');
    if(raw!==ssLastJSON){ var s=JSON.parse(raw); if(s&&s.version===1){ ssLastJSON=raw; ssAcceptState(s); } }
  }catch(e){ /* Atomic replacement/first startup: retain the last complete state. */ }
  var choosingFile=ssFlight&&ssFlight.browse&&
    (ssFlight.op==='backup_export'||ssFlight.op==='backup_import'||ssFlight.op==='update_cover');
  var nativePending=ssFlight&&ssFlight.id&&ssState&&ssState.pending_request_id===ssFlight.id;
  if(ssFlight&&!choosingFile&&!nativePending&&Date.now()-ssFlight.sentAt>6000){
    var msg='组件尚未回应。请确认智能随机组件已加载，再重新打开播放器。';
    if(ssError!==msg){ ssError=msg; if(typeof ssShowToast==='function')ssShowToast(msg,'error'); repaintAll(); }
  }
  if(!ssFlight&&ssOut.length) ssPump();
}
function ssStart(){
  if(ssStarted) return;
  ssStarted=true;ssStarting=true;ssPoll();ssStarting=false;
  ssSend('state',{theme_version:'1.0.27',theme_window:Number(window.ID)||0,ui_wizard:typeof UIWizard!=='undefined'&&!!UIWizard,theme_color:typeof SS_APPEARANCE!=='undefined'?SS_APPEARANCE:'dark'});
  if(typeof ssReportLayout==='function')ssReportLayout();
  if(typeof UIWizard!=='undefined'&&UIWizard)window.SetTimeout(function(){
    ssSend('state',{theme_chrome_ready:ssConfigureChrome()});
  },100);
  ssPollTimer=window.SetInterval(ssPoll,50);
}
function ssStop(){ if(typeof ssReaderTimer!=='undefined'&&ssReaderTimer)window.ClearTimeout(ssReaderTimer); if(ssPollTimer) window.ClearInterval(ssPollTimer); if(ssDraftTimer) window.ClearTimeout(ssDraftTimer); }
function ssShow(local){
  if(typeof ssDropModalImage==='function')ssDropModalImage();
  ssModal=true; ssDragging=false; ssMessage=''; ssApplyId='';
  if(typeof ssSyncMiniWindow==='function')ssSyncMiniWindow();
  if(typeof ssSyncLyricPanel==='function') ssSyncLyricPanel();
  ssDraft=ssPoint(ssState&&((ssState.preview&&ssState.preview.point)||ssState.point));
  if(typeof stopScrollAnim==='function') stopScrollAnim();
  applyKeyMode(); repaintAll();
}
function ssOpen(){
  if(ssModal) return;
  ssShow(true); ssOpenDraftPending=true;
  var id=ssSend('open'); ssOwnOpen[id]=true;
}
function ssSetDraft(x,y){
  if(!ssModal||ssApplyId) return;
  ssDraft={x:ssClamp(x),y:ssClamp(y)}; ssOpenDraftPending=false; ssMessage='';
  if(typeof ssRecordTrail==='function')ssRecordTrail(ssDraft);
  ssDraftDue=Date.now()+150;
  if(!ssDraftTimer)ssDraftTimer=window.SetTimeout(ssCommitDraft,150);
  if(typeof ssRepaintPreference==='function')ssRepaintPreference();else repaintAll();
}
function ssCommitDraft(){
  var remaining=ssDraftDue-Date.now();
  if(remaining>0){ssDraftTimer=window.SetTimeout(ssCommitDraft,remaining);return;}
  ssDraftTimer=null;if(ssModal)ssSend('preview',ssDraft);
}
function ssReady(){
  var p=ssState&&ssState.preview;
  return !!(ssModal&&!ssDragging&&!ssApplyId&&!ssDraftTimer&&!ssFlight&&!ssOut.length&&p&&p.token&&!ssState.preview_pending&&ssPointSame(p.point,ssDraft));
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
