/* verdant/data/lyrics.js -- .lrc / .txt lyrics: load, parse, layout, rolling render
   Part of Verdant, an Apple Music-style theme for foobar2000. Loaded by main.js;
   every module shares one global scope, so load order is set there. */

/* ------------------------- lyrics (.lrc / .txt beside the track) ------------------------- */
var lyricsFor=null, lyrics=null; // {lines:[{t,text}],synced} | 'none'
var lyScroll=0, lyTarget=0, lyCur=0, lyPrevCur=-1, lyLineFade=1, lyTimer=null, lySnap=true, lyLay={lyr:null,w:-1};   // pixel roll: lines wrap
var lyStScroll=0, lyStMax=0;   // unsynced lyrics: wheel-driven offset + its clamp, both in pixels
function ssLyricClock(){
  return fb.PlaybackTime+(fb.IsPlaying&&!fb.IsPaused ? 0.070 : 0)+(ssThemeLyrics()&&ssState.desktop_lyrics?(ssState.desktop_lyrics.offset_ms||0)/1000:0);
}
// Older bridge versions do not publish the experimental switch.
function ssLyricWordsEnabled(){
  return typeof ssState==='undefined'||!ssState||!ssState.desktop_lyrics||ssState.desktop_lyrics.experimental_lyrics!==false;
}
// Bridge character offsets count Unicode scalars. GDI and JS use UTF-16.
function ssTimedPrefix(line,time){
  var words=line.words;
  if(!words||!words.length||!ssLyricWordsEnabled())return null;
  if(!line.units){
    line.units=[0];
    for(var i=0;i<line.text.length;){
      var c=line.text.charCodeAt(i++);
      if(c>=0xd800&&c<=0xdbff&&i<line.text.length)i++;
      line.units.push(i);
    }
  }
  var lo=0,hi=words.length;
  while(lo<hi){var m=(lo+hi)>>>1;if(words[m][2]<=time)lo=m+1;else hi=m;}
  if(!lo)return 0;
  var a=words[lo-1],p=time>=a[3]?1:(time-a[2])/(a[3]-a[2]),v=a[0]+a[1]*p;
  var k=Math.floor(v),u=line.units[k];
  return u+(v-k)*((line.units[k+1]||u)-u);
}
function ssDrawTimedPart(gr,L,line,part,start,prefix,font,col,dim,x,y,w,h,align,opacity){
  // Scale the composite only. The cached glyphs must survive the reveal at full intensity.
  var alpha=opacity<1?Math.round(255*opacity):255;
  var draw=align==='l'?tL:tC;
  if(!part.length)return;
  function widthOf(value){
    return typeof ssMeasureText==='function'?ssMeasureText(gr,value,font,h):gr.CalcTextWidth(value,font);
  }
  function raster(color){
    var img=gdi.CreateImage(Math.ceil(w),Math.ceil(h)),g=img.GetGraphics();
    try{draw(g,part,font,color,0,0,w,h);}finally{img.ReleaseGraphics(g);}
    return img;
  }
  var cache=L.fill;
  if(!cache||cache.part!==part||cache.w!==w||cache.h!==h||cache.font!==font||cache.col!==col||cache.dim!==dim||cache.align!==align){
    ssReleaseWordInk(L);
    cache=L.fill={part:part,font:font,col:col,dim:dim,align:align,img:raster(col),waiting:raster(dim),
                  w:w,h:h,width:widthOf(part),edges:[0]};
  }
  if(prefix>=start+part.length){gr.DrawImage(cache.img,x,y,w,h,0,0,w,h,0,alpha);return;}
  if(prefix<=start){gr.DrawImage(cache.waiting,x,y,w,h,0,0,w,h,0,alpha);return;}
  var p=prefix-start,i=Math.floor(p),j=i+1;
  if(i>0&&part.charCodeAt(i)>=0xdc00&&part.charCodeAt(i)<=0xdfff)i--;
  if(j<part.length&&part.charCodeAt(j)>=0xdc00&&part.charCodeAt(j)<=0xdfff)j++;
  function edge(n){
    if(cache.edges[n]===undefined)cache.edges[n]=widthOf(part.slice(0,n));
    return cache.edges[n];
  }
  var cut=Math.min(w,Math.round((align==='l'?0:(w-cache.width)/2)+edge(i)+(edge(j)-edge(i))*(p-i)/(j-i)));
  // Composite disjoint regions so glyph edges never accumulate a second layer of ink.
  cut=Math.max(0,cut);
  if(cut>0)gr.DrawImage(cache.img,x,y,cut,h,0,0,cut,h,0,alpha);
  if(cut<w)gr.DrawImage(cache.waiting,x+cut,y,w-cut,h,cut,0,w-cut,h,0,alpha);
}
function ssReleaseWordInk(L){
  if(!L||!L.fill)return;
  var cache=L.fill;L.fill=null;
  if(cache.img&&typeof cache.img.Dispose==='function')cache.img.Dispose();
  if(cache.waiting&&typeof cache.waiting.Dispose==='function')cache.waiting.Dispose();
}
function currentLyricLine(){
  if(!lyrics || lyrics==='none' || !lyrics.synced) return 0;
  var pt=ssLyricClock();
  var lo=0,hi=lyrics.lines.length;
  while(lo<hi){
    var mid=(lo+hi)>>>1;
    if(lyrics.lines[mid].t<=pt)lo=mid+1;else hi=mid;
  }
  return lo-1;
}
var ssWordTicking=false,ssWordLast=-1;
function ssWordFrame(){
  if(!ssWordActive()||fb.IsPaused||!fb.IsPlaying||currentLyricLine()!==lyCur){
    ssWordTicking=false;ssAnimUnregister('lyrics:words');return;
  }
  var v=ssTimedPrefix(ssWordActive(),ssLyricClock());
  if(v!==ssWordLast){ssWordLast=v;ssLyricRefresh();}
}
function ssWordActive(){
  if(!ssLyricWordsEnabled()||!NP||noLyrics()||!lyrics.synced||ssModal||ssPopup||
     (fsMode?fsView!=='lyrics':rightTab!=='lyrics'||!R.queue||R.queue.w<=0))return null;
  var i=lyCur;
  if(!lyrics.lines[i])return null;
  while(i>0&&lyrics.lines[i-1].t===lyrics.lines[i].t)i--;
  return lyrics.lines[i].words?lyrics.lines[i]:null;
}
function ssTickLyricLine(){
  if(ssLyricsWaitKey&&!ssLyricsIssue&&ssLyricsWaitUntil&&Date.now()>=ssLyricsWaitUntil){
    ssLyricWaiting();ssLyricRefresh();
  }
  if(typeof NP==='undefined'||!NP||noLyrics()||!lyrics.synced||ssModal||ssPopup||
     (typeof ssLyricVisible!=='undefined'&&ssLyricVisible)||
     (fsMode?fsView!=='lyrics':rightTab!=='lyrics'||!R.queue||R.queue.w<=0))return;
  var i=currentLyricLine();
  if(i!==lyCur){ssLyricRefresh();return;}
  while(i>0&&lyrics.lines[i-1].t===lyrics.lines[i].t)i--;
  if(i>=0&&lyrics.lines[i].words&&!fb.IsPaused&&ssLyricWordsEnabled()){
    if(typeof ssAnimRegister==='function'&&typeof ssAnimUnregister==='function'&&fb.IsPlaying&&
       (typeof ssAnimEnabled!=='function'||ssAnimEnabled())){
      if(!ssWordTicking){ssWordTicking=true;ssWordLast=-1;ssAnimRegister('lyrics:words',ssWordFrame);}
    }else ssLyricRefresh();
  }
}
// wrap each phrase to width+font, precompute cumulative block geometry (cached by width+font)
function lyLayout(gr,maxW,font,translationFont){
  font=font||FONT.lyric;
  var spacing=typeof ssLyricGap==='number'?ssLyricGap:28;
  if(lyLay.spacing===spacing && lyLay.lyr===lyrics && lyLay.w===maxW && lyLay.font===font && lyLay.translationFont===translationFont) return lyLay;
  var subLh=Math.round(gr.CalcTextHeight('Ag',font))+4, gap=Math.round(subLh*spacing/100);
  var subs=[], top=[], cen=[], blockH=[], acc=0,groupEnd=[],translated=[],groupStart=0;
  var smallH=translationFont?Math.round(gr.CalcTextHeight('Ag',translationFont))+4:0;
  for(var i=0;i<lyrics.lines.length;i++){
    var paired=i>0&&lyrics.synced&&lyrics.lines[i].t===lyrics.lines[i-1].t;
    if(paired)acc-=gap;else groupStart=i;
    translated.push(!!(paired&&translationFont));
    var text=lyrics.lines[i].text||'',face=paired&&translationFont?translationFont:font,parts=[];
    // Measure the actual script runs. Let the host break borderline and multiline text.
    if(text&&typeof ssMeasureText==='function'&&face.Size>0&&!/[\r\n\t]/.test(text)&&
       ssMeasureText(gr,text,face)<=maxW-face.Size)parts.push(text);
    else{
      var wr=gr.EstimateLineWrap(text,face,maxW);
      for(var j=0;j<wr.length;j+=2)parts.push(wr[j]);
    }
    if(!parts.length) parts=[''];
    var bh=parts.length*(paired&&translationFont?smallH:subLh);
    subs.push(parts); top.push(acc); blockH.push(bh); cen.push(acc+bh/2); acc+=bh+gap;
    if(i+1===lyrics.lines.length||lyrics.lines[i+1].t!==lyrics.lines[i].t||!lyrics.synced){
      for(var k=groupStart;k<=i;k++)groupEnd[k]=i;
    }
  }
  ssReleaseWordInk(lyLay);
  lyLay={spacing:spacing,lyr:lyrics,w:maxW,font:font,subs:subs,top:top,cen:cen,blockH:blockH,subLh:subLh,
    translationFont:translationFont,smallH:smallH,groupEnd:groupEnd,translated:translated};
  return lyLay;
}
// rolling synced lyrics (queue tab + fullscreen). align: 'c' centred / 'l' left
function drawRollingLyrics(gr,x,top,w,bot,font,curCol,align,contextCol,translationFont,contextFont,opacity){
  if(!translationFont&&typeof FONT!=='undefined')translationFont=FONT.plSub;
  if(!contextFont&&font&&font.Size&&typeof ssFsFont==='function')contextFont=ssFsFont(font,.84);
  var viewMid=Math.round((top+bot)/2), previousLayout=lyLay, L=lyLayout(gr,w,font,translationFont), subLh=L.subLh, li,s;
  if(previousLayout!==L)lySnap=true;
  var nextCur=currentLyricLine();
  if(nextCur!==lyCur){
    if(!lySnap){
      lyPrevCur=lyCur;
      if(typeof ssAnimEase==='function'){
        lyLineFade=ssAnimEase('lyrics:highlight',1,90,{from:.45,zone:fsMode?'fs_lyrics':'queue',onUpdate:function(v){lyLineFade=v;}});
      }else lyLineFade=1;
    }else{lyPrevCur=-1;lyLineFade=1;}
    lyCur=nextCur;
  }
  var animFade=typeof ssAnimHas==='function'&&ssAnimHas('lyrics:highlight')?ssAnimGet('lyrics:highlight',lyLineFade):1;
  lyTarget=L.cen[Math.max(0,lyCur)]||0;
  if(lyCur>=0&&L.groupEnd[lyCur]>0&&(L.translated[lyCur]||L.groupEnd[lyCur]!==lyCur)){
    var first=lyCur;
    while(first>0&&L.translated[first])first--;
    var last=L.groupEnd[lyCur];
    lyTarget=(L.top[first]+L.top[last]+L.blockH[last])/2;
  }
  var animOff=typeof ssAnimEnabled==='function'?!ssAnimEnabled():(typeof ssReducedMotion!=='undefined'&&ssReducedMotion);
  if(lySnap||animOff){ lyScroll=lyTarget; lySnap=false; lyLineFade=1; lyPrevCur=-1; } else if(Math.abs(lyTarget-lyScroll)>0.5) startLyAnim();
  var halfSpan=Math.max(1,viewMid-top);
  for(li=0;li<lyrics.lines.length;li++){
    var bcY=viewMid+(L.cen[li]-lyScroll);
    if(bcY<top-L.blockH[li] || bcY>bot+L.blockH[li]) continue;
    var dist=Math.abs(bcY-viewMid), prox=clamp01(1-dist/halfSpan), smoothProx=prox*prox*(3-2*prox);
    var idx=L.groupEnd[li];
    var hi=(idx===lyCur)?animFade:(idx===lyPrevCur&&animFade<1?(1-animFade):0);
    var baseAlpha=contextCol===undefined?Math.round(75+105*smoothProx):Math.round(132+96*smoothProx);
    if(contextFont)baseAlpha=Math.round(98+92*smoothProx);
    var dimCol=contextCol===undefined?ssInk(baseAlpha):ssAlpha(contextCol,baseAlpha);
    var col=hi>=0.99?curCol:(hi<=0.01?dimCol:(typeof blend==='function'?ssAlpha(blend(dimCol,curCol,hi),Math.round(baseAlpha+(255-baseAlpha)*hi)):curCol));
    if(L.translated[li]&&idx===lyCur)col=ssAlpha(curCol,221);
    if(opacity<1)col=ssAlpha(col,Math.round((col>>>24)*opacity));
    var lineFont=L.translated[li]?translationFont:font;
    // Wrap against the largest state once, so changing emphasis never shifts line breaks.
    if(contextFont&&!L.translated[li]&&hi<.99){
      lineFont=hi<=.01?contextFont:ssFsFont(font,.84+.16*hi);
    }
    subLh=L.translated[li]?L.smallH:L.subLh;
    if(!translationFont&&hi>0.25&&typeof ssFsFont==='function'&&font&&font.Size){
      lineFont=ssFsFont(font,1+0.07*hi);
    }
    var parts=L.subs[li], bTop=Math.round(bcY-L.blockH[li]/2);
    var line=lyrics.lines[li],prefix=idx===lyCur?ssTimedPrefix(line,ssLyricClock()):null,offset=0;
    for(s=0;s<parts.length;s++){
      var start=prefix===null?0:line.text.indexOf(parts[s],offset);
      offset=start+parts[s].length;
      var sy=bTop+s*subLh;
      if(sy<top || sy+subLh>bot) continue;
      if(prefix!==null&&start>=0){
        // The ordinary current line can be almost opaque. Keep unsung words distinct.
        var waiting=typeof ssAlpha==='function'?ssAlpha(contextCol===undefined?curCol:contextCol,132):dimCol;
        ssDrawTimedPart(gr,L,line,parts[s],start,prefix,lineFont,curCol,waiting,x,sy,w,subLh,align,opacity);
        continue;
      }
      if(align==='l') tL(gr,parts[s],lineFont,col,x,sy,w,subLh); else tC(gr,parts[s],lineFont,col,x,sy,w,subLh);
    }
  }
}
/* Unsynced lyrics: a plain top-down block, no roll -- there are no timestamps to roll to. Anything
   past the bottom of the pane used to be simply unreachable, so the block scrolls on the wheel
   instead (lyStWheel). There is no clip API, so a line is drawn only when it fits ENTIRELY within
   the view: a half-line would otherwise spill over the tab strip above or the controls below.
   The cost is up to one line-height of slack at each edge, which reads as padding. */
function drawStaticLyrics(gr,x,w,top,bot,font,gapMul,ink){
  stopLyAnim();
  var L=lyLayout(gr,w,font), gap=Math.round(L.subLh*(L.spacing===undefined?gapMul:L.spacing/100)), li, s, h=0;
  for(li=0;li<lyrics.lines.length;li++) h+=L.subs[li].length*L.subLh+gap;
  lyStMax=Math.max(0,Math.round(h-gap-(bot-top)));   // the trailing gap is not content to scroll to
  if(lyStScroll>lyStMax) lyStScroll=lyStMax;
  if(lyStScroll<0) lyStScroll=0;
  var y=top-lyStScroll;
  for(li=0;li<lyrics.lines.length && y<bot;li++){
    var p=L.subs[li];
    for(s=0;s<p.length;s++){
      if(y>=top && y+L.subLh<=bot) tC(gr,p[s],font,ink||COL.text2,x,y,w,L.subLh);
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
  if(synced) lines=lines.filter(function(l){return l.t>=0;}).sort(function(a,b){ return a.t-b.t; });
  if(!lines.some(function(l){return l.text&&l.text!=='None';}))return 'none';
  return {lines:lines, synced:synced};
}
// A v1 host advertising a revision resolves tags, sidecars and ESLyric saves off the UI thread.
var ssLyricsPending=false,ssLyricsWaitKey='',ssLyricsWaitUntil=0,ssLyricsIssue='';
function ssThemeLyrics(){
  return typeof ssState!=='undefined'&&ssState&&typeof ssState.lyrics_revision==='number';
}
function ssLyricsKey(){
  if(!NP)return null;
  var id=(NP.RawPath||NP.Path)+'|'+(NP.SubSong||0);
  return ssThemeLyrics()?JSON.stringify([ssState.pid,id,ssState.now_id,ssState.lyrics_revision]):id;
}
function ssLyricRefresh(){
  if(typeof ssModal!=='undefined'&&ssModal)return;
  if(fsMode){if(fsView==='lyrics'&&!(typeof ssRepaintFsLyrics==='function'&&ssRepaintFsLyrics()))repaintAll();}
  else if(typeof rightTab!=='undefined'&&rightTab==='lyrics')repaintQueue(true);
}
function ssLoadResolvedLyrics(key,id,revision,offset,lines){
  ssLyricsPending=true;
  ssSend('lyrics_document',{track_id:id,revision:revision,offset:offset},function(reply){
    if(key!==lyricsFor||key!==ssLyricsKey())return;
    ssLyricsPending=false;
    if(!reply||!reply.ok||!reply.lyrics||!Array.isArray(reply.lyrics.lines)){
      ssLyricsIssue='歌词读取失败';ssLyricRefresh();return;
    }
    ssLyricsIssue='';
    var doc=reply.lyrics;
    for(var i=0;i<doc.lines.length;i++)lines.push(doc.lines[i]);
    if(doc.next>offset){ssLoadResolvedLyrics(key,id,revision,doc.next,lines);return;}
    lyrics=lines.length?{synced:doc.synced,lines:lines}:'none';
    lySnap=true;ssLyricRefresh();
  });
}
function ssLyricReport(s){
  var r=s.lyrics_search||{},labels={word:'逐字',line:'逐句',plain:'纯文本',none:'无匹配',invalid:'格式异常',error:'请求失败',mismatch:'版本不符'};
  return r.lrclib||r.amll?'LRCLIB '+(labels[r.lrclib]||'—')+' · AMLL '+(labels[r.amll]||'—'):'';
}
function ssPlatformResult(s,name){
  var r=s.lyrics_search||{},d=s.desktop_lyrics||{},code=r[name]||'';
  var labels={word:'找到逐字',line:'找到逐句',no_word:'仅有普通歌词或无逐字',none:'无候选',mismatch:'版本不符',
    error:'请求失败',invalid:'格式异常',service:'服务异常'};
  if(labels[code])return labels[code];
  if(/^(service|http)_-?\d+$/.test(code))return (code.indexOf('http_')===0?'HTTP ':'服务错误 ')+code.split('_')[1];
  if(r.state==='running')return '搜索中…';
  if((s.lyrics_versions||[]).some(function(v){return v.source===name&&v.quality>=3;}))return '缓存有逐字';
  if((s.lyrics_versions||[]).some(function(v){return v.source===name&&v.quality===2;}))return '缓存有逐句';
  if(name==='qq'&&/^(qq_qrc|sidecar_qrc|sidecar_qrcjson)$/.test(d.source))return '已读取 QRC';
  if(name==='netease'&&/^(netease_yrc|sidecar_yrc)$/.test(d.source))return '已读取 YRC';
  return d.online_lyrics?'本次未查询':'在线已关';
}
function ssChosenLyricProvider(s){
  var d=s.desktop_lyrics||{},key=d.source||'',names={qq:'QQ 音乐',netease:'网易云音乐',amll:'AMLL',lrclib:'LRCLIB'};
  if(key==='local_ai'&&s.lyrics_selected){
    (s.lyrics_versions||[]).some(function(v){
      if(v.id!==s.lyrics_selected)return false;
      key=v.source;
      return true;
    });
  }
  return Object.prototype.hasOwnProperty.call(names,key)?names[key]:'';
}
function ssLyricStatus(s){
  var r=s.lyrics_search||{},d=s.desktop_lyrics||{},words=0;
  if(s.lyrics_instrumental)return '纯音乐';
  if(s.lyrics_policy==='hide')return '已隐藏';
  if(ssLyricsIssue&&ssLyricsWaitKey===ssLyricsKey())return ssLyricsIssue;
  if(d.experimental_lyrics===false){
    if(s.lyrics_eslyric==='running')return '插件搜索中…';
    if(d.has_lyrics)return s.lyrics_quality===1?'纯文本歌词':'逐句歌词';
    return s.lyrics_loading?'读取歌词中…':'暂无歌词';
  }
  if(s.lyrics_upgrading)return '下句切换';
  var cov=s.lyrics_coverage||{};
  if(cov.ai&&d.source==='local_ai'){
    if(ssChosenLyricProvider(s)&&cov.timed>cov.ai)return '逐字 '+cov.timed+'/'+cov.total+' 行';
    return 'AI '+cov.ai+'/'+cov.total+' 行';
  }
  if(r.state==='running')return '搜索逐字中…';
  if(s.lyrics_alignment==='running')return '本地对齐中…';
  if(s.lyrics_eslyric==='running'&&!cov.timed)return '插件搜索中…';
  if(cov.timed&&cov.timed<cov.total)return '逐字 '+cov.timed+'/'+cov.total+' 行';
  if(r.state==='metadata'||r.reason==='metadata')return '曲目信息不足';
  if(r.state==='error')return '搜索工具异常';
  if(s.lyrics_choice==='local')return '仅用本地';
  (s.lyrics_versions||[]).forEach(function(v){if(v.quality>=3)words++;});
  if(r.reason==='conflict')return '请选择版本';
  if(words)return '逐字 '+words+' 版';
  if(s.lyrics_quality>=3)return d.source==='local_ai'?'AI 对齐':'已有逐字';
  var results=[r.lrclib,r.amll,r.qq,r.netease].filter(Boolean);
  var failed=results.filter(function(v){return /^(error|invalid|http_|service)/.test(v);}).length;
  if(failed)return failed===results.length?'搜索失败':'部分来源失败';
  if(r.state==='done'||r.state==='cache')return '未找到逐字';
  if(!d.online_lyrics)return '在线已关';
  return s.lyrics_loading?'读取歌词中…':'歌词详情';
}
function ssLyricPolicyMenu(x,y){
  var id=ssState.now_id;
  var items=[['auto','自动识别'],['instrumental','标记为纯音乐'],['hide','歌词有误，隐藏本曲歌词'],['vocal','允许查找人声歌词']];
  var menu=items.map(function(item){
    return {label:item[1],checked:ssState.lyrics_policy===item[0],run:function(){
      if(ssState.now_id===id)ssSend('lyrics_policy',{track_id:id,policy:item[0]});
    }};
  });
  if(ssLyricsIssue&&ssCanReadLyricDocument())menu.unshift({label:'重新读取当前歌词',run:function(){
    if(ssState.now_id!==id||!ssCanReadLyricDocument())return;
    lyricsFor=null;loadLyrics();ssLyricRefresh();
  }});
  if(ssState.lyrics_search){
    menu.push({separator:true},{label:ssLyricStatus(ssState),disabled:true});
    var report=ssLyricWordsEnabled()&&ssLyricReport(ssState);
    if(report)menu.push({label:report,disabled:true});
  }
  if(ssLyricWordsEnabled())ssAppendWordLyricMenu(menu);
  var ms=ssState.lyrics_offset_ms||0;
  function adjust(label,value){
    return {label:label,disabled:value===ms||Math.abs(value)>10000,run:function(){
      if(ssState.now_id===id)ssSend('lyrics_offset',{track_id:id,offset_ms:value});
    }};
  }
  menu.push({separator:true},{label:'本曲时间 · '+(ms>0?'+':'')+ms+' ms',children:[
    adjust('提前 0.1 秒',ms+100),adjust('延后 0.1 秒',ms-100),
    adjust('提前 0.5 秒',ms+500),adjust('延后 0.5 秒',ms-500),adjust('恢复原始时间',0)
  ]});
  if(ssLyricWordsEnabled()&&Array.isArray(ssState.lyrics_versions))ssAppendLyricVersions(menu,id);
  ssShowPopup(menu,x,y,'',false,'context');
  return true;
}
function ssAppendWordLyricMenu(menu){
  var d=ssState.desktop_lyrics||{},cov=ssState.lyrics_coverage;
  var es={running:'已请求，等待保存',unavailable:'未能启动搜索',no_save:'未检测到新文件',
          word:'已读取逐字文件',line:'已读取普通歌词'};
  var sources=[];
  if(cov&&cov.total){
    sources.push({label:'可逐词高亮 '+cov.timed+' / '+cov.total+' 行',disabled:true});
    var provider=ssChosenLyricProvider(ssState);
    if(provider)sources.push({label:'已采用 '+provider+' · 原有逐字 '+Math.max(0,cov.timed-(cov.ai||0))+' 行',disabled:true});
    if(cov.ai)sources.push({label:'其中 AI 补齐 '+cov.ai+' 行',disabled:true});
    if(typeof lyrics!=='undefined'&&lyrics&&lyrics.synced&&lyricsFor===ssLyricsKey()){
      var active=currentLyricLine();
      while(active>0&&lyrics.lines[active-1].t===lyrics.lines[active].t)active--;
      var line=lyrics.lines[active];
      if(line&&line.text)sources.push({label:line.words&&line.words.length>1?'当前行有词时间':'当前行仅逐句',disabled:true});
    }
    if(d.enabled&&d.karaoke_fill===false)sources.push({label:'桌面逐字填充已关闭',disabled:true});
  }
  if(ssState.lyrics_search){
    sources.push({label:'ESLyric · '+(es[ssState.lyrics_eslyric]||(d.auto_search_eslyric?'未请求':'自动补词已关')),disabled:true});
    sources.push({label:'网易云 · '+ssPlatformResult(ssState,'netease'),disabled:true});
    sources.push({label:'QQ 音乐 · '+ssPlatformResult(ssState,'qq'),disabled:true});
  }
  if(sources.length)menu.push({label:'逐字覆盖与来源',children:sources});
  var ai={partial:'AI 仅对齐部分行',running:'正在分析人声',no_voice:'未检测到清晰人声',voice:'检测到人声',aligned:'已使用本地 AI 对齐',
    unmatched:'匹配不足，保留原时间',model_unavailable:'模型或音频不可用',unavailable:'分析器不可用'};
  if(ai[ssState.lyrics_alignment])menu.push({label:ai[ssState.lyrics_alignment],disabled:true});
}
function ssAppendLyricVersions(menu,id){
    var d=ssState.desktop_lyrics||{};
    var rev=ssState.lyrics_revision,pinned=ssState.lyrics_choice||'';
    var names={qq:'QQ 音乐',netease:'网易云音乐',netease_yrc:'网易云 YRC',sidecar_yrc:'本地 YRC',qq_qrc:'QQ 音乐 QRC',sidecar_qrc:'本地 QRC',sidecar_qrcjson:'本地 QRC',amll:'AMLL',lrclib:'LRCLIB',local_ai:'本地 AI',embedded:'内嵌歌词',profile_lyrics:'歌词目录'};
    function pick(label,key,disabled){
      return {label:label,checked:pinned===key,disabled:!!disabled,run:function(){
        if(!disabled&&ssLyricWordsEnabled()&&ssState.now_id===id&&ssState.lyrics_revision===rev)
          ssSend('lyrics_version',{track_id:id,revision:rev,choice:key});
      }};
    }
    var versions=[pick('自动选择',''),pick('仅用本地原版','local')];
    ssState.lyrics_versions.forEach(function(v){
      var quality=['','纯文本','逐句','逐字','双语逐字'][v.quality]||'歌词';
      var tag=(v.version||v.id).slice(-6);
      versions.push(pick((names[v.source]||'歌词')+' · '+quality+' · '+tag,v.id,!ssState.lyrics_cached));
    });
    var source=ssChosenLyricProvider(ssState)||names[d.source]||(d.has_lyrics?'本地文件':'暂无歌词');
    menu.push({separator:true},{label:'歌词版本 · '+source,children:versions});
    menu.push(pick('重新搜索歌词','refresh',!d.online_lyrics||ssState.lyrics_instrumental||ssState.lyrics_policy==='hide'));
    if(ssState.lyrics_upgrading)menu.push({label:'下一句切换版本',disabled:true});
    else if(ssState.lyrics_cached)menu.push({label:'候选版本已缓存',disabled:true});
}
function ssInstrumentalStage(){
  return !!(NP&&ssThemeLyrics()&&ssState.lyrics_instrumental&&
    ssState.now_id===(NP.RawPath||NP.Path)+'|'+(NP.SubSong||0)&&
    (!ssState.desktop_lyrics||!ssState.desktop_lyrics.has_lyrics));
}
function ssCanReadLyricDocument(){
  return !!(NP&&ssThemeLyrics()&&ssState.now_id===(NP.RawPath||NP.Path)+'|'+(NP.SubSong||0)&&
    (!ssState.desktop_lyrics||ssState.desktop_lyrics.has_lyrics!==false));
}
function ssLyricWaiting(){
  var key=ssLyricsKey(),now=Date.now();
  if(key!==ssLyricsWaitKey){ssLyricsWaitKey=key;ssLyricsWaitUntil=0;ssLyricsIssue='';}
  if(!key||!(ssLyricsPending||(ssThemeLyrics()&&ssState.lyrics_loading))){
    ssLyricsWaitUntil=0;if(ssLyricsIssue==='歌词查找超时')ssLyricsIssue='';
    return false;
  }
  if(!ssLyricsWaitUntil)ssLyricsWaitUntil=now+12000;
  if(now>=ssLyricsWaitUntil)ssLyricsIssue='歌词查找超时';
  return !ssLyricsIssue;
}
function loadLyrics(){
  var key=ssLyricsKey();
  if(key===lyricsFor) return;
  ssReleaseWordInk(lyLay);
  ssLyricsWaitKey=key;ssLyricsWaitUntil=0;ssLyricsIssue='';
  lyricsFor=key; lyrics='none'; lyScroll=0; lyTarget=0; lyCur=0; lyPrevCur=-1; lyLineFade=1; lySnap=true; lyLay={lyr:null,w:-1};

  lyStScroll=0; lyStMax=0;   // a new track's lyrics start at the top
  ssLyricsPending=false;
  if(!key) return;
  if(ssThemeLyrics()){
    var id=(NP.RawPath||NP.Path)+'|'+(NP.SubSong||0);
    if(ssCanReadLyricDocument())
      ssLoadResolvedLyrics(key,id,ssState.lyrics_revision,0,[]);
    return;
  }
  key=NP.Path;
  var base=key.replace(/\.[^.\\\/]+$/,'');
  var title=TF.title.EvalWithMetadb(NP), artist=TF.artist.EvalWithMetadb(NP);
  function clean(s){ return String(s||'').replace(/[<>:"/\\|?*]/g,'_').replace(/[. ]+$/,''); }
  var dir=fb.ProfilePath+'lyrics\\', stems=artist?[artist+' - '+title,artist+'-'+title]:[title], candidates=[base+'.lrc',base+'.txt'];
  for(var i=0;i<stems.length;i++){
    candidates.push(dir+clean(stems[i])+'.lrc',dir+clean(stems[i])+'.txt');
  }
  candidates.push(dir+clean(artist)+'\\'+clean(title)+'.lrc');
  var text=readFirst(candidates);
  if(text) lyrics=parseLyrics(text);
}
