// Added only to the fixture panel, using its real hit boxes, callbacks and SDK menus.
var menuProbeDrop=0,menuProbeIds=[],menuProbeLost=0,menuProbeRead='',menuProbeReadIds=[];
var menuProbeHold='',menuProbeHeld=null,menuProbePauseWrites=0;
function menuProbeWrite(path,text,bom){
  var r=JSON.parse(text);
  if(r.op==='play_pause')menuProbePauseWrites++;
  var kind=r.theme_accessibility?'accessibility':r.op;
  if(kind===menuProbeRead&&(!menuProbeReadIds.length||r.id===menuProbeReadIds[0])){
    menuProbeReadIds.push(r.id);
    if(menuProbeLost>0){menuProbeLost--;return true;}
  }
  if(r.op==='menu_open'){
    menuProbeIds.push(r.id);
    if(menuProbeDrop>0){menuProbeDrop--;return true;}
  }
  return utils.WriteTextFile(path,text,bom);
}
(function(){
  var seen='',send=ssSend,accept=ssAcceptMenu,elapsed=0,count=0;
  ssSend=function(op,args,reply){
    if(op==='metadata')return '';
    return send(op,args,reply);
  };
  // The SDK processes the pause. Delay only the panel's acknowledgement.
  var acceptState=ssAcceptState;
  ssAcceptState=function(state){
    if(menuProbeHold&&state.request_id===menuProbeHold){menuProbeHeld=state;return;}
    acceptState(state);
  };
  ssAcceptMenu=function(done,state){
    accept(done,state);
    if(ssPopup&&ssPopup.request===done.id&&ssPopup.token){
      count=state.response.menu.selected_count||0;elapsed=Date.now()-ssPopup.openedAt;
    }
  };
  function paint(save){
    var image=gdi.CreateImage(W,H),gr=image.GetGraphics();
    try{dirtyAll=true;on_paint(gr);}finally{image.ReleaseGraphics(gr);}
    if(save)image.SaveAs(MENU_TEST+save+'.png','image/png');
    if(typeof image.Dispose==='function')image.Dispose();
  }
  function click(box,right){
    if(!box)throw Error('Expected menu hit box');
    var x=Math.floor((box.x0+box.x1)/2),y=Math.floor((box.y0+box.y1)/2);
    on_mouse_move(x,y,0);
    if(right)on_mouse_rbtn_up(x,y);
    else{on_mouse_lbtn_down(x,y,1);on_mouse_lbtn_up(x,y,0);}
  }
  function run(job){
    if(job.op==='setup'){
      W=1340;H=940;layout(true);view='playlist';plSort='manual';plSortDir='asc';
      plman.ActivePlaylist=job.pl;revealPlaylist(job.pl);firstRow=firstRowT=0;
      ssDropTransition();paint();
    }else if(job.op==='pause'){
      menuProbeHold=ssSend('play_pause');
    }else if(job.op==='release'){
      if(!menuProbeHeld||!menuProbeHeld.response.ok)throw Error('expected native pause confirmation');
      paint('pending');
      menuProbeHold='';
      acceptState(menuProbeHeld);menuProbeHeld=null;
    }else if(job.op==='resume'){
      ssSend('play_pause');
    }else if(job.op==='open'){
      menuProbeDrop=job.drop||0;menuProbeIds=[];elapsed=0;count=0;
      paint();
      menuProbeRead=job.read||'';menuProbeReadIds=[];menuProbeLost=job.losses||0;
      if(menuProbeRead){
        if(ssFlight||ssOut.length)throw Error('expected an idle bridge');
        if(menuProbeRead==='personal_flags'){
          if(!ssPersonalEnabled()||!ssState.now_id)throw Error('expected a playing personal library');
          if(ssPersonalFlagTimer)window.ClearTimeout(ssPersonalFlagTimer);
          delete ssPersonalFlagRev[ssState.now_id];
          ssPersonalWantedIDs=[ssState.now_id];ssPersonalFetchFlags();
        }else if(menuProbeRead==='accessibility'){
          ssReaderSignature='';ssPublishAccessibility();
        }else throw Error('unexpected background read');
        if(!menuProbeReadIds.length)throw Error('missing background read');
      }
      if(job.all){ssMainSelectionContext();ssMainSelect.selectAll();}
      if(job.track)click(HB_TR.find(function(row){return row.item===0;}),true);
      else job.roots.forEach(function(root){click(HB_MENU.find(function(b){return b.root===root;}),false);});
    }else if(job.op==='escape')on_key_down(27);
    else if(job.op==='retry'){
      paint(ssPopup.context?'timeout':'released');
      click(SS_MENU_HB.find(function(box){return box.item&&/重试/.test(box.item.label);}),false);
    }else if(job.op==='save')paint(ssPopup.context?'context':'top');
    else if(job.op!=='state')throw Error('Unknown fixture action');
    return {root:ssPopup&&ssPopup.root,open:!!ssPopup,token:ssPopup&&ssPopup.token,
      context:!!(ssPopup&&ssPopup.context),labels:ssPopup?ssPopup.levels[0].items.map(function(row){return row.label||'';}):[],
      timer:!!ssMenuPollTimer,waiting:!!ssMenuRead,ids:menuProbeIds,count:count,ms:elapsed,reads:menuProbeReadIds,queued:ssOut.length,
      errorText:ssError,toast:ssToast&&ssToast.text,flight:ssFlight&&ssFlight.op,
      held:!!menuProbeHeld,pauseWrites:menuProbePauseWrites,
      flagsBusy:!!ssPersonalFlagFlight,flagsFresh:ssPersonalFlagRev[ssState.now_id]===ssPersonalRevision};
  }
  window.SetInterval(function(){
    var j;try{j=JSON.parse(utils.ReadTextFile(MENU_TEST+'job.json',65001));}catch(e){return;}
    if(!j||seen===j.key||!/^[0-9a-f]{32}$/.test(j.key))return;
    if(j.read&&(ssFlight||ssOut.length))return;
    seen=j.key;var out;
    try{out=run(j);}catch(e){out={error:String(e)+' '+e.stack};}
    utils.WriteTextFile(MENU_TEST+j.key+'.json',JSON.stringify(out),false);
  },30);
})();
