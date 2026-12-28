// Fixture is appended to the private panel only.
(function(){
  var seen='',send=ssSend,commands=[];
  ssSend=function(op,args,reply){
    if(op==='metadata')return '';
    if(['queue_add_playlists','playback_mode','play_playlist'].indexOf(op)>=0)commands.push(op);
    return send(op,args,reply);
  };
  function paint(save){
    var image=gdi.CreateImage(W,H),g=image.GetGraphics();
    try{dirtyAll=true;on_paint(g);}finally{image.ReleaseGraphics(g);}
    if(save)image.SaveAs(QUEUE_TEST+save+'.png','image/png');
    if(typeof image.Dispose==='function')image.Dispose();
  }
  function click(b,right){
    if(!b)throw Error('Expected a visible action');
    var x=Math.floor((b.x0+b.x1)/2),y=Math.floor((b.y0+b.y1)/2);
    on_mouse_move(x,y,0);
    if(right)on_mouse_rbtn_up(x,y);
    else{on_mouse_lbtn_down(x,y,1);on_mouse_lbtn_up(x,y,0);}
  }
  function run(j){
    if(j.op==='live')return {physical:plman.GetPlaybackQueueContents().map(function(v){return ssTrackID(v.Handle);})};
    if(j.op==='show'){
      W=j.width;H=j.height;view='playlist';plSort='manual';plSortDir='asc';
      plman.ActivePlaylist=j.pl;firstRow=firstRowT=0;ssRightOpen=ssRightForced=false;
      layout(true);revealPlaylist(j.pl);ssDropTransition();commands=[];
    }
    if(j.op!=='state')paint();
    if(j.op==='lock'){
      plman.SetPlaylistLockedActions(j.pl,['AddItems','RemoveItems','ReorderItems']);
      if(!plman.IsPlaylistLocked(j.pl))throw Error('Expected locked playlist');
    }
    if(j.op==='options')click(HB_PLAYLIST_PLAY.options);
    if(j.op==='add')click(HB_PLAYLIST_PLAY.queue);
    if(j.op==='prefs')ssOpen();
    if(j.op==='footerPrefs')click(HB_CTRL.find(function(b){return b.act==='preference';}));
    if(j.op==='shownQueue')return {modal:ssModal,note:ssFooterNote,
      priority:HB_Q.filter(function(b){return b.scope==='priority';}).map(function(b){return b.track_id;})};
    if(j.op==='drag'){
      var g=SS_GRID,x=Math.round(g.x+g.size*.86),y=Math.round(g.y+g.size*.32);
      on_mouse_lbtn_down(g.x+(g.size>>1),g.y+(g.size>>1),1);
      on_mouse_move(x,y,1);on_mouse_lbtn_up(x,y,0);
    }
    if(j.op==='prefAction')click(SS_HB.find(function(b){return b.act===j.action&&b.enabled;}));
    if(j.op==='prefState')return {modal:ssModal,ready:ssReady(),preview:ssState.preview,
      message:ssMessage,actions:SS_HB.map(function(b){return b.act;})};
    if(j.op==='play')click(HB_PLAYLIST_PLAY);
    if(j.op==='escape')on_key_down(27);
    if(j.op==='context')click(HB_PL.find(function(row){return row.i===j.pl;}),true);
    if(j.op==='choose')click(SS_MENU_HB.find(function(b){
      return b.item&&(j.label?b.item.label===j.label:b.item.position===j.position&&b.item.queueOrder===j.order);
    }));
    if(j.op==='cancel'){
      var a=HB_PLAYLIST_PLAY,b=a.options,y=(a.y0+a.y1)>>1;
      on_mouse_lbtn_down((a.x0+a.x1)>>1,y,1);on_mouse_lbtn_up((b.x0+b.x1)>>1,y,0);
    }
    if(j.save||j.op==='check')paint(j.save);
    var head=HB_PLAYLIST_PLAY;
    return {error:ssError||'',commands:commands,enabled:ssState&&ssState.enabled,header:head,
      sort:HB_PLSORT,menuX:ssPopup&&SS_MENU_HB.length?SS_MENU_HB[0].x0:null,menu:ssPopup?ssPopup.levels[0].items.map(function(i){return i.label||'';}):[],
      note:ssFooterNote,queue:ssState&&ssState.queue&&ssState.queue.length,
      right:ssRightOpen&&rightTab==='queue',focus:ssKeyboardTargets().filter(function(t){return t.kind==='headerPlay';}).length};
  }
  window.SetInterval(function(){
    var j;try{j=JSON.parse(utils.ReadTextFile(QUEUE_TEST+'job.json',65001));}catch(e){return;}
    if(!j||seen===j.key||!/^[0-9a-f]{32}$/.test(j.key))return;
    seen=j.key;var out;
    try{out=run(j);}catch(e){out={error:String(e)+' '+e.stack};}
    utils.WriteTextFile(QUEUE_TEST+j.key+'.json',JSON.stringify(out),false);
  },40);
})();
