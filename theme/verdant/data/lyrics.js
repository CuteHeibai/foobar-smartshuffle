/* verdant/data/lyrics.js -- .lrc / .txt lyrics: load, parse, layout, rolling render
   Part of Verdant, an Apple Music-style theme for foobar2000. Loaded by main.js;
   every module shares one global scope, so load order is set there. */

/* ------------------------- lyrics (.lrc / .txt beside the track) ------------------------- */
var lyricsFor=null, lyrics=null; // {lines:[{t,text}],synced} | 'none'
var lyScroll=0, lyTarget=0, lyCur=0, lyPrevCur=-1, lyLineFade=1, lyTimer=null, lySnap=true, lyLay={lyr:null,w:-1};   // pixel roll: lines wrap
var lyStScroll=0, lyStMax=0;   // unsynced lyrics: wheel-driven offset + its clamp, both in pixels
function currentLyricLine(){
  if(!lyrics || lyrics==='none' || !lyrics.synced) return 0;
  var pt=fb.PlaybackTime, c=0;
  for(var i=0;i<lyrics.lines.length;i++){ if(lyrics.lines[i].t<=pt) c=i; else break; }
  return c;
}
// wrap each phrase to width+font, precompute cumulative block geometry (cached by width+font)
function lyLayout(gr,maxW,font){
  font=font||FONT.lyric;
  if(lyLay.lyr===lyrics && lyLay.w===maxW && lyLay.font===font) return lyLay;
  var subLh=Math.round(gr.CalcTextHeight('Ag',font))+4, gap=Math.round(subLh*0.55);
  var subs=[], top=[], cen=[], blockH=[], acc=0;
  for(var i=0;i<lyrics.lines.length;i++){
    var wr=gr.EstimateLineWrap(lyrics.lines[i].text||'',font,maxW), parts=[];
    for(var j=0;j<wr.length;j+=2) parts.push(wr[j]);
    if(!parts.length) parts=[''];
    var bh=parts.length*subLh;
    subs.push(parts); top.push(acc); blockH.push(bh); cen.push(acc+bh/2); acc+=bh+gap;
  }
  lyLay={lyr:lyrics,w:maxW,font:font,subs:subs,top:top,cen:cen,blockH:blockH,subLh:subLh};
  return lyLay;
}
// rolling synced lyrics (queue tab + fullscreen). align: 'c' centred / 'l' left
function drawRollingLyrics(gr,x,top,w,bot,font,curCol,align,contextCol){
  var viewMid=Math.round((top+bot)/2), L=lyLayout(gr,w,font), subLh=L.subLh, li,s;
  var nextCur=currentLyricLine();
  if(nextCur!==lyCur){
    if(!lySnap){
      lyPrevCur=lyCur;
      if(typeof ssAnimEase==='function'){
        lyLineFade=ssAnimEase('lyrics:highlight',1,180,{from:0,zone:fsMode?'fs_lyrics':'queue',onUpdate:function(v){lyLineFade=v;}});
      }else lyLineFade=1;
    }else{lyPrevCur=-1;lyLineFade=1;}
    lyCur=nextCur;
  }
  var animFade=typeof ssAnimHas==='function'&&ssAnimHas('lyrics:highlight')?ssAnimGet('lyrics:highlight',lyLineFade):1;
  lyTarget=L.cen[lyCur]||0;
  var animOff=typeof ssAnimEnabled==='function'?!ssAnimEnabled():(typeof ssReducedMotion!=='undefined'&&ssReducedMotion);
  if(lySnap||animOff){ lyScroll=lyTarget; lySnap=false; lyLineFade=1; lyPrevCur=-1; } else if(Math.abs(lyTarget-lyScroll)>0.5) startLyAnim();
  var halfSpan=Math.max(1,viewMid-top);
  for(li=0;li<lyrics.lines.length;li++){
    var bcY=viewMid+(L.cen[li]-lyScroll);
    if(bcY<top-L.blockH[li] || bcY>bot+L.blockH[li]) continue;
    var dist=Math.abs(bcY-viewMid), prox=clamp01(1-dist/halfSpan), smoothProx=prox*prox*(3-2*prox);
    var hi=(li===lyCur)?animFade:(li===lyPrevCur&&animFade<1?(1-animFade):0);
    var baseAlpha=contextCol===undefined?Math.round(32+140*smoothProx):Math.round(118+110*smoothProx);
    var dimCol=contextCol===undefined?ssInk(baseAlpha):ssAlpha(contextCol,baseAlpha);
    var col=hi>=0.99?curCol:(hi<=0.01?dimCol:(typeof blend==='function'?ssAlpha(blend(dimCol,curCol,hi),Math.round(baseAlpha+(255-baseAlpha)*hi)):curCol));
    var lineFont=font;
    if(hi>0.25&&typeof ssFsFont==='function'&&font&&font.Size){
      lineFont=ssFsFont(font,1+0.07*hi);
    }
    var parts=L.subs[li], bTop=Math.round(bcY-L.blockH[li]/2);
    for(s=0;s<parts.length;s++){
      var sy=bTop+s*subLh;
      if(sy<top || sy+subLh>bot) continue;
      if(align==='l') tL(gr,parts[s],lineFont,col,x,sy,w,subLh); else tC(gr,parts[s],lineFont,col,x,sy,w,subLh);
    }
  }
}
/* Unsynced lyrics: a plain top-down block, no roll -- there are no timestamps to roll to. Anything
   past the bottom of the pane used to be simply unreachable, so the block scrolls on the wheel
   instead (lyStWheel). There is no clip API, so a line is drawn only when it fits ENTIRELY within
   the view: a half-line would otherwise spill over the tab strip above or the controls below.
   The cost is up to one line-height of slack at each edge, which reads as padding. */
function drawStaticLyrics(gr,x,w,top,bot,font,gapMul){
  stopLyAnim();
  var L=lyLayout(gr,w,font), gap=Math.round(L.subLh*gapMul), li, s, h=0;
  for(li=0;li<lyrics.lines.length;li++) h+=L.subs[li].length*L.subLh+gap;
  lyStMax=Math.max(0,Math.round(h-gap-(bot-top)));   // the trailing gap is not content to scroll to
  if(lyStScroll>lyStMax) lyStScroll=lyStMax;
  if(lyStScroll<0) lyStScroll=0;
  var y=top-lyStScroll;
  for(li=0;li<lyrics.lines.length && y<bot;li++){
    var p=L.subs[li];
    for(s=0;s<p.length;s++){
      if(y>=top && y+L.subLh<=bot) tC(gr,p[s],font,COL.text2,x,y,w,L.subLh);
      y+=L.subLh;
    }
    y+=gap;
  }
}
/* Wheel handling for that block, shared by the right pane and fullscreen. Returns false when there
   is nothing to scroll -- synced lyrics roll themselves, and in fullscreen the wheel is the volume
   control, which it must stay whenever the lyrics cannot use it. lyStMax is set by the draw above,
   so this is a no-op until the pane has been painted once. */
function lyStWheel(step){
  if(noLyrics() || lyrics.synced || lyStMax<=0) return false;
  var v=lyStScroll-Math.round(step*3*(lyLay.subLh||20));
  if(v<0) v=0; else if(v>lyStMax) v=lyStMax;
  if(v===lyStScroll) return false;
  lyStScroll=v; return true;
}
function noLyrics(){ return !lyrics || lyrics==='none' || !lyrics.lines || !lyrics.lines.length; }
var lyLast=0;
function lyTick(dtArg){
  var now=Date.now(),dt=typeof dtArg==='number'?dtArg:Math.max(1,Math.min(50,now-(lyLast||now-16)));
  lyLast=now;
  if(typeof ssAnimStepSpring==='function'){
    var res=ssAnimStepSpring('lyrics:scroll',lyScroll,lyTarget,dt,14,0.3);
    lyScroll=res.value;
    if(res.done)stopLyAnim();
  }else{
    var alpha=1-Math.exp(-dt/55);
    var d=lyTarget-lyScroll; if(Math.abs(d)<0.5){ lyScroll=lyTarget; stopLyAnim(); } else lyScroll+=d*alpha;
  }
  if(fsMode){
    if(typeof ssRepaintFsLyrics==='function'&&ssRepaintFsLyrics())return;
    repaintAll();
  } else { repaintQueue(true); }
}
function startLyAnim(){
  if(lyTimer)return;
  lyLast=Date.now();
  if(typeof ssAnimRegister==='function'){lyTimer=1;ssAnimRegister('lyrics',lyTick);}
  else lyTimer=window.SetInterval(lyTick,16);
}
function stopLyAnim(){
  if(!lyTimer)return;
  if(typeof ssAnimUnregister==='function')ssAnimUnregister('lyrics');
  else window.ClearInterval(lyTimer);
  lyTimer=null;
}
// blinking caret in the Search box / rename dialog
var caretOn=true, caretTimer=null;
function caretTick(){
  if(renameEdit){ caretOn=!caretOn; repaintAll(); return; }              // caret sits in a playlist row/card
  if(view==='search'){ caretOn=!caretOn; markDirty(); dirtySearch=true; var b=searchBoxRect(); window.RepaintRect(b.x,b.y,b.w,b.h); return; }
  stopCaret();
}
function startCaret(){ if(!caretTimer){ caretOn=true; caretTimer=window.SetInterval(caretTick,530); } }
function stopCaret(){ if(caretTimer){ window.ClearInterval(caretTimer); caretTimer=null; } caretOn=true; }
function readFirst(paths){
  for(var i=0;i<paths.length;i++){
    try{ if(utils.IsFile && !utils.IsFile(paths[i])) continue; var t=utils.ReadUTF8(paths[i]); if(t && t.length) return t; }catch(e){}
  }
  return null;
}
function parseLyrics(text){
  var raw=text.split(/\r?\n/), lines=[], synced=false, reAll=/\[(\d+):(\d+(?:\.\d+)?)\]/g, i, j, m;
  for(i=0;i<raw.length;i++){
    var line=raw[i], times=[]; reAll.lastIndex=0;
    while((m=reAll.exec(line))!==null){ times.push(parseInt(m[1],10)*60+parseFloat(m[2])); }
    var txt=line.replace(reAll,'').trim();
    if(times.length){ synced=true; for(j=0;j<times.length;j++) lines.push({t:times[j],text:txt}); }
    else { if(/^\s*\[[a-zA-Z#]+:/.test(line)) continue; lines.push({t:-1,text:txt}); }
  }
  if(synced) lines.sort(function(a,b){ return a.t-b.t; });
  return {lines:lines, synced:synced};
}
function loadLyrics(){
  var key=NP?NP.Path:null;
  if(key===lyricsFor) return;
  lyricsFor=key; lyrics='none'; lyScroll=0; lyTarget=0; lyCur=0; lyPrevCur=-1; lyLineFade=1; lySnap=true; lyLay={lyr:null,w:-1};

  lyStScroll=0; lyStMax=0;   // a new track's lyrics start at the top
  if(!key) return;
  var base=key.replace(/\.[^.\\\/]+$/,'');
  var title=TF.title.EvalWithMetadb(NP), artist=TF.artist.EvalWithMetadb(NP);
  function clean(s){ return String(s||'').replace(/[<>:"/\\|?*]/g,'_').replace(/[. ]+$/,''); }
  var dir=fb.ProfilePath+'lyrics\\', stems=[artist+' - '+title,artist+'-'+title,title], candidates=[base+'.lrc',base+'.txt'];
  for(var i=0;i<stems.length;i++){
    candidates.push(dir+clean(stems[i])+'.lrc',dir+clean(stems[i])+'.txt');
  }
  candidates.push(dir+clean(artist)+'\\'+clean(title)+'.lrc');
  var text=readFirst(candidates);
  if(text) lyrics=parseLyrics(text);
}
