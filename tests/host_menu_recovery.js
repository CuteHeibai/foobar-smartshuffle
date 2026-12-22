// Added only to the fixture panel, using its real hit boxes, callbacks and SDK menus.
var menuProbeDrop=0,menuProbeIds=[];
function menuProbeWrite(path,text,bom){
  var r=JSON.parse(text);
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
    image.Dispose();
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
    }else if(job.op==='open'){
      menuProbeDrop=job.drop||0;menuProbeIds=[];elapsed=0;count=0;
      paint();
      if(job.all){ssMainSelectionContext();ssMainSelect.selectAll();}
      if(job.track)click(HB_TR.find(function(row){return row.item===0;}),true);
      else job.roots.forEach(function(root){click(HB_MENU.find(function(b){return b.root===root;}),false);});
    }else if(job.op==='escape')on_key_down(27);
    else if(job.op==='retry'){
      paint('timeout');
      click(SS_MENU_HB.find(function(box){return box.item&&/重试/.test(box.item.label);}),false);
    }else if(job.op==='save')paint(ssPopup.context?'context':'top');
    else if(job.op!=='state')throw Error('Unknown fixture action');
    return {root:ssPopup&&ssPopup.root,open:!!ssPopup,token:ssPopup&&ssPopup.token,
      context:!!(ssPopup&&ssPopup.context),labels:ssPopup?ssPopup.levels[0].items.map(function(row){return row.label||'';}):[],
      timer:!!ssMenuPollTimer,waiting:!!ssMenuRead,ids:menuProbeIds,count:count,ms:elapsed,
      errorText:ssError,toast:ssToast&&ssToast.text,flight:ssFlight&&ssFlight.op};
  }
  window.SetInterval(function(){
    var j;try{j=JSON.parse(utils.ReadTextFile(MENU_TEST+'job.json',65001));}catch(e){return;}
    if(!j||seen===j.key||!/^[0-9a-f]{32}$/.test(j.key))return;
    seen=j.key;var out;
    try{out=run(j);}catch(e){out={error:String(e)+' '+e.stack};}
    utils.WriteTextFile(MENU_TEST+j.key+'.json',JSON.stringify(out),false);
  },30);
})();
