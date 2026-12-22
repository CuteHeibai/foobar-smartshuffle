// Loaded only into the test copy. Never drives OS input or the user's player.
var transferCtrl=false, transferShift=false;
function transferFixtureText(){return 'New Search';}
function transferFixtureKey(k){
  return k===17?transferCtrl:k===16?transferShift:utils.IsKeyPressed(k);
}
(function(){
  var seen='',send=ssSend,transfers=0,lockOnSend=-1,copyPoint=null;
  ssSend=function(op,args,reply){
    if(op==='metadata')return '';
    if(op==='tracks_transfer'){
      transfers++;
      if(lockOnSend>=0){
        plman.SetPlaylistLockedActions(lockOnSend,['AddItems','RemoveItems','ReorderItems']);
        lockOnSend=-1;
      }
    }
    return send(op,args,reply);
  };
  function paint(save){
    var image=gdi.CreateImage(W,H),g=image.GetGraphics();
    try{dirtyAll=true;on_paint(g);}finally{image.ReleaseGraphics(g);}
    if(save)image.SaveAs(TRANSFER_TEST+save+'.png','image/png');
  }
  function point(row){
    if(!row)throw Error('row missing '+JSON.stringify([view,plman.ActivePlaylist,HB_TR.length,HB_PL.map(function(r){return r.i;})]));
    return [Math.floor((row.x0+row.x1)/2),Math.floor((row.y0+row.y1)/2)];
  }
  function key(k){
    transferCtrl=k!==27;
    try{on_key_down(k);}finally{transferCtrl=false;}
  }
  function click(i,ctrl,downOnly){
    var a=point(HB_TR.find(function(r){return r.item===i;}));
    transferCtrl=ctrl;
    try{
      on_mouse_move(a[0],a[1],0);on_mouse_lbtn_down(a[0],a[1],1);
      if(!downOnly)on_mouse_lbtn_up(a[0],a[1],0);
    }finally{transferCtrl=false;}
  }
  function run(j){
    if(j.op==='open'){
      W=1340;H=940;layout(true);view='playlist';plSort='manual';plSortDir='asc';
      plman.ActivePlaylist=j.pl;revealPlaylist(j.pl);firstRow=firstRowT=0;
      ssDropTransition();paint();
    }else if(j.op==='lock'){
      plman.SetPlaylistLockedActions(j.pl,['AddItems','RemoveItems','ReorderItems']);
      if(!plman.IsPlaylistLocked(j.pl))throw Error('fixture lock was not installed');
    }else if(j.op==='reject-paste'){
      if(plman.ActivePlaylist!==j.pl)throw Error('fixture requires active destination');
      lockOnSend=j.pl;key(86);
      if(lockOnSend!==-1||!plman.IsPlaylistLocked(j.pl))throw Error('expected SDK lock just before paste');
    }else if(j.op==='unlock'){
      plman.SetPlaylistLockedActions(j.pl,[]);
      if(plman.IsPlaylistLocked(j.pl))throw Error('fixture lock was not released');
    }else if(j.op==='edit-search'){
      var clip=ssTrackClipboard;
      view='search';ssSetSearchInput('Before');
      key(65);key(86);
      if(searchQuery!=='New Search'||ssTrackClipboard!==clip)throw Error('search did not own text paste');
      key(88);key(67);key(86);
      if(searchQuery!=='New SearchNew Search'||ssTrackClipboard!==clip)throw Error('search affected track clipboard');
      ssSetSearchInput('');view='playlist';paint();
    }else if(j.op==='select'){
      paint();j.items.forEach(function(i,n){click(i,n>0,false);});paint();
    }else if(j.op==='lift'){
      paint();click(j.item,false,true);
      if(ssSelectOwner!==ssMainSelect)throw Error('row did not acquire the pointer');
    }else if(j.op==='edge'){
      if(!ssSelectOwner||!HB_PL.length)throw Error('no held row for sidebar scroll');
      on_mouse_move(HB_PL[0].x0+30,HB_PL[0].y0+3,1);
    }else if(j.op==='drop'){
      if(!ssSelectOwner||['reorder','transfer'].indexOf(ssSelectOwner.preview().mode)<0)throw Error('no held row');
      var b=point(HB_PL.find(function(r){return r.i===j.pl;}));
      transferShift=j.shift;
      try{
        on_mouse_move(b[0],b[1],j.shift?5:1);
        var drop=ssPlaylistDrop(ssSelectOwner.preview());
        if(!drop||!!drop.reason!==!!j.blocked||drop.move!==j.shift)throw Error('unexpected drop '+JSON.stringify(drop));
        if(j.shift&&/已选 2 首/.test(ssFooterNote))throw Error('stale selection count during drag');
        if(j.cancel==='escape')key(27);
        else if(j.cancel==='blur')on_focus(false);
        else if(j.cancel==='lost-button')on_mouse_move(b[0]+1,b[1]+1,0);
        else if(j.cancel==='outside')b=[-2,-2];
        else paint(j.blocked?'blocked':j.shift?'move':'copy');
        on_mouse_lbtn_up(b[0],b[1],0);
        if(j.cancel==='blur')on_focus(true);
        if(ssSelectOwner||ssSelectHold||ssSelectScroll)throw Error('drag did not end');
      }finally{transferShift=false;}
    }else if(j.op==='key'){
      if([27,65,67,86,88].indexOf(j.keycode)<0)throw Error('unsupported key');
      key(j.keycode);
    }else if(j.op==='hover-copy'){
      paint();
      var bottom=point(HB_TR.find(function(r){return r.item===4;}));
      on_mouse_rbtn_up(bottom[0],bottom[1]);paint();
      copyPoint=point(SS_MENU_HB.find(function(b){return b.item&&/^复制歌曲/.test(b.item.label);}));
      on_mouse_move(copyPoint[0],copyPoint[1],0);
    }else if(j.op==='finish-copy'){
      if(!ssPopup||!ssPopup.token)throw Error('SDK menu missing');
      paint('ready-menu');
      var current=ssPopupHit(copyPoint[0],copyPoint[1]);
      if(!current||!current.item||!/^复制歌曲/.test(current.item.label))throw Error('clipboard row moved');
      on_mouse_lbtn_down(copyPoint[0],copyPoint[1],1);on_mouse_lbtn_up(copyPoint[0],copyPoint[1],0);
    }else if(j.op==='track-menu'){
      paint();
      var a=point(HB_TR.find(function(r){return r.item===j.item;}));
      on_mouse_rbtn_up(a[0],a[1]);
      var action=ssPopup.levels[0].items.find(function(r){return (j.cut?/^剪切歌曲/:/^复制歌曲/).test(r.label);});
      if(!action||action.disabled)throw Error('clipboard action must not wait for plugin commands');
      paint(j.cut?'cut-menu':'copy-menu');
      ssPopupChoose(action);
      if(ssPopup||ssFlight&&ssFlight.op==='menu_open'||ssOut.some(function(q){return q.op==='menu_open';}))
        throw Error('closed track menu still owns the bridge');
    }else if(j.op==='paste-menu'){
      paint();
      var p=j.blank?[R.main.x+40,R.main.y+R.main.h-30]:point(HB_PL.find(function(r){return r.i===j.pl;}));
      if(j.blank&&HB_TR.length)throw Error('expected empty playlist');
      on_mouse_rbtn_up(p[0],p[1]);
      var entry=ssPopup.levels[0].items.find(function(r){return /^粘贴/.test(r.label);});
      if(!entry||!!entry.disabled!==!!j.blocked)throw Error('unexpected paste availability');
      if(j.blank){
        if(ssToast&&ssToast.kind==='error'&&/目标歌单/.test(ssToast.text))throw Error('old transfer error covers retry');
        paint('empty');
      }
      if(j.blocked)ssClosePopup();else ssPopupChoose(entry);
    }else if(j.op!=='state')throw Error('unknown test action');
    return {menuReady:!!(ssPopup&&ssPopup.token),active:plman.ActivePlaylist,source:ssState&&ssState.source,clipboard:ssTrackClipboard&&ssTrackClipboard.args.tracks.length,
      visible:HB_PL.map(function(r){return r.i;}),scroll:navScroll,transfers:transfers,cut:!!(ssTrackClipboard&&ssTrackClipboard.cut),pending:!!ssTransferPending,selection:ssMainSelect.selectedIndices(),toast:ssToast&&ssToast.text,
      playlists:(ssState&&ssState.playlists||[]).length};
  }
  window.SetInterval(function(){
    var j;try{j=JSON.parse(utils.ReadTextFile(TRANSFER_TEST+'job.json',65001));}catch(e){return;}
    if(!j||seen===j.key||!/^[0-9a-f]{32}$/.test(j.key))return;
    seen=j.key;var out;
    try{out=run(j);}catch(e){out={error:String(e)+' '+e.stack};}
    utils.WriteTextFile(TRANSFER_TEST+j.key+'.json',JSON.stringify(out),false);
  },50);
})();
