/* Loaded only by host_lyrics_live.py inside a disposable JSplitter profile.
   Use hit regions from on_paint, never the system pointer or a daily HWND. */
(function(){
  // No background artwork, artist or album lookups in a lyrics-only test.
  ssPumpMediaLookups=function(){};
  ssPumpArtistAuto=function(){return false;};
  var last='',drawn=null;
  function frame(name){
    var img=gdi.CreateImage(W,H),gr=img.GetGraphics();
    var original=ssDrawTimedPart;
    drawn=null;
    ssDrawTimedPart=function(g,layout,line,part,start,prefix){
      var result=original.apply(this,arguments);
      if(line&&lyrics&&lyrics.lines&&lyrics.lines.indexOf(line)>=0){
        drawn={line:lyrics.lines.indexOf(line),prefix:prefix,at:line.t};
      }
      return result;
    };
    try{dirtyAll=true;on_paint(gr);}finally{ssDrawTimedPart=original;img.ReleaseGraphics(gr);}
    if(name)img.SaveAs(LIVE_OUT+name+'.png','image/png');
    if(typeof img.Dispose==='function')img.Dispose();
  }
  function click(b){
    if(!b)throw Error('missing hit area');
    var x=(b.x0+b.x1)/2,y=(b.y0+b.y1)/2;
    on_mouse_lbtn_down(x,y);on_mouse_lbtn_up(x,y);
  }
  function perform(q){
    if(q.op==='open'){
      if(fsMode)exitFullscreen();
      if(ssPopup)ssClosePopup();
      view='playlist';on_size(1440,900);ssSetRightPane('lyrics',true);layout(true);
    }else if(q.op==='close'){
      if(ssPopup)on_key_down(27);
      if(ssPopup)ssClosePopup();
    }else if(q.op==='details'){
      frame();click(ssLyricStatusBox);
      if(!ssPopup)throw Error('status did not open');
    }else if(q.op==='menu'){
      frame();
      var b=SS_MENU_HB.find(function(h){return h.item&&h.item.label&&h.item.label.indexOf(q.label)===0;});
      if(!b||b.item.disabled)throw Error('missing or disabled menu entry '+q.label);
      click(b);
    }else if(q.op==='seek'){
      frame();
      var h=HB_SEEK,y=(h.y0+h.y1)/2,x=h.x+h.w*q.at/fb.PlaybackLength;
      on_mouse_lbtn_down(h.x+5,y);on_mouse_move(x,y,1);on_mouse_lbtn_up(x,y);
    }else if(q.op==='control'){
      frame();
      var ctl=HB_CTRL.find(function(b){return b.act===q.button;});
      var wizard=UIWizard;
      if(q.button==='fullscreen')UIWizard=null;
      try{click(ctl);}finally{UIWizard=wizard;}
    }
    frame(q.shot);
    var timed=lyrics&&lyrics.synced?lyrics.lines.filter(function(l){return l.words&&l.words.length>1;}):[];
    var i=timed.length?currentLyricLine():-1;
    while(i>0&&lyrics.lines[i-1].t===lyrics.lines[i].t)i--;
    var line=i>=0?lyrics.lines[i]:null;
    return {id:q.id,drawn:drawn,position:fb.PlaybackTime,paused:fb.IsPaused,full:fsMode,fsView:fsView,
      timed:timed.length,line:i,prefix:line?ssTimedPrefix(line,ssLyricClock()):null,
      source:(ssState.desktop_lyrics||{}).source,status:ssLyricStatus(ssState),
      ready:!!(lyricsFor&&lyricsFor===ssLyricsKey()&&!ssLyricsPending),
      popup:ssPopup?ssPopup.levels[ssPopup.levels.length-1].items.map(function(it){return it.label||'';}):[],
      drawer:R.queue?{x:R.queue.x,y:R.queue.y,w:R.queue.w,h:R.queue.h}:null};
  }
  window.SetInterval(function(){
    var q;
    try{q=JSON.parse(utils.ReadTextFile?utils.ReadTextFile(LIVE_OUT+'command.json',65001):utils.ReadUTF8(LIVE_OUT+'command.json'));}catch(e){return;}
    if(!q||last===q.id||!ssState||q.pid!==ssState.pid)return;
    last=q.id;
    var result;
    try{result=perform(q);}catch(e){result={id:q.id,error:String(e)+' '+String(e.stack||'')};}
    utils.WriteTextFile(LIVE_OUT+'reply.json',JSON.stringify(result),false);
  },80);
})();
