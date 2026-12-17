/* verdant/views/track_info.js -- in-theme Apple Music Track Info / Properties sheet
   Part of Verdant, an Apple Music-style theme for foobar2000. Loaded by main.js;
   every module shares one global scope, so load order is set there. */

var SS_TRACK_EDIT_FIELDS=[
  {key:'TITLE',label:'标题'},
  {key:'ARTIST',label:'歌手'},
  {key:'ALBUM',label:'专辑'},
  {key:'ALBUM ARTIST',label:'专辑歌手'},
  {key:'GENRE',label:'流派'},
  {key:'DATE',label:'日期'},
  {key:'TRACKNUMBER',label:'音轨号'}
];
var ssTrackInfo=null,HB_TRACK_INFO=[],ssTrackInfoBox=null,ssTrackInfoCaretTimer=0;

function ssEvalTrackField(h,expr){
  if(!h)return '';
  try{
    var tf=fb.TitleFormat(expr),v=tf.EvalWithMetadb(h);
    return v&&v!=='?'?String(v):'';
  }catch(e){return '';}
}
function ssFormatFileSize(bytes){
  var n=Number(bytes)||0;
  if(n<=0)return '';
  if(n>=1024*1024)return (n/(1024*1024)).toFixed(1)+' MB';
  if(n>=1024)return Math.round(n/1024)+' KB';
  return n+' B';
}
function ssFormatDuration(sec){
  var n=Math.max(0,Math.round(Number(sec)||0)),m=Math.floor(n/60),s=n%60;
  return m+':'+(s<10?'0':'')+s;
}
function ssTrackInfoScale(){
  if(typeof R!=='undefined'&&R&&R.libraryScales&&R.libraryScales.main>0)return R.libraryScales.main;
  return typeof ssDensity==='number'&&ssDensity>0?ssDensity:1;
}
function ssTrackInfoIsDark(){
  return typeof SS_APPEARANCE!=='undefined'&&SS_APPEARANCE==='dark';
}
function ssTrackInfoTrackId(h){
  if(!h)return '';
  if(typeof ssTrackID==='function'){try{return ssTrackID(h);}catch(e){}}
  return String(h.RawPath||h.Path||'')+'|'+(h.SubSong||0);
}
function ssTrackInfoCloneTags(src){
  var out={};
  for(var i=0;i<SS_TRACK_EDIT_FIELDS.length;i++){
    var k=SS_TRACK_EDIT_FIELDS[i].key;
    out[k]=src&&src[k]!==undefined?String(src[k]):'';
  }
  return out;
}
function ssTrackInfoMeasure(gr,text,font,h){
  var s=String(text||'');
  if(!s)return 0;
  if(!gr)return s.length*((font&&font.Size)||13)*0.6;
  if(typeof ssMeasureText==='function'){try{return ssMeasureText(gr,s,font,h);}catch(e){}}
  if(typeof gr.CalcTextWidth==='function'){try{return gr.CalcTextWidth(s,font);}catch(e){}}
  return s.length*((font&&font.Size)||13)*0.6;
}
function ssTrackInfoRepaint(boxOnly){
  var open=!!ssTrackInfo,hasScene=typeof ssSceneImage!=='undefined'&&!!ssSceneImage;
  if((!open||!hasScene)&&typeof dirtyAll!=='undefined')dirtyAll=true;
  if(typeof window!=='undefined'&&window){
    if(boxOnly&&open&&hasScene&&ssTrackInfoBox&&typeof window.RepaintRect==='function'){
      var bx=Math.max(0,Math.floor(ssTrackInfoBox.x0)-6),by=Math.max(0,Math.floor(ssTrackInfoBox.y0)-6);
      var bw=Math.ceil(ssTrackInfoBox.x1-ssTrackInfoBox.x0)+12,bh=Math.ceil(ssTrackInfoBox.y1-ssTrackInfoBox.y0)+14;
      if(bw>0&&bh>0){window.RepaintRect(bx,by,bw,bh,false);return;}
    }
    if(typeof window.Repaint==='function'){window.Repaint();return;}
  }
  if(typeof repaintAll==='function')repaintAll();
}
function ssTrackInfoKeyPressed(vk){
  try{return typeof utils!=='undefined'&&utils&&typeof utils.IsKeyPressed==='function'&&!!utils.IsKeyPressed(vk);}
  catch(e){return false;}
}
function ssStopTrackInfoCaret(){
  if(ssTrackInfoCaretTimer){
    try{if(typeof window!=='undefined'&&window&&typeof window.ClearInterval==='function')window.ClearInterval(ssTrackInfoCaretTimer);}catch(e){}
    ssTrackInfoCaretTimer=0;
  }
}
function ssStartTrackInfoCaret(){
  ssStopTrackInfoCaret();
  if(!ssTrackInfo||!ssTrackInfo.editing)return;
  ssTrackInfo.caretOn=true;
  try{
    if(typeof window!=='undefined'&&window&&typeof window.SetInterval==='function'){
      ssTrackInfoCaretTimer=window.SetInterval(function(){
        if(!ssTrackInfo||!ssTrackInfo.editing){ssStopTrackInfoCaret();return;}
        ssTrackInfo.caretOn=!ssTrackInfo.caretOn;
        ssTrackInfoRepaint(true);
      },530);
    }
  }catch(e){ssTrackInfoCaretTimer=0;}
}
function ssTrackInfoEditing(){
  return !!(ssTrackInfo&&ssTrackInfo.editing);
}
function ssTrackInfoStepLeft(str,idx){
  if(idx<=0)return 0;
  var prev=idx-1;
  if(prev>0){
    var lo=str.charCodeAt(prev),hi=str.charCodeAt(prev-1);
    if(lo>=0xDC00&&lo<=0xDFFF&&hi>=0xD800&&hi<=0xDBFF)prev--;
  }
  return prev;
}
function ssTrackInfoStepRight(str,idx){
  if(idx>=str.length)return str.length;
  var next=idx+1;
  if(next<str.length){
    var hi=str.charCodeAt(idx),lo=str.charCodeAt(next);
    if(hi>=0xD800&&hi<=0xDBFF&&lo>=0xDC00&&lo<=0xDFFF)next++;
  }
  return next;
}
function ssTrackInfoSnapCaret(str,idx){
  var pos=Math.max(0,Math.min(str.length,idx|0));
  if(pos>0&&pos<str.length){
    var lo=str.charCodeAt(pos),hi=str.charCodeAt(pos-1);
    if(lo>=0xDC00&&lo<=0xDFFF&&hi>=0xD800&&hi<=0xDBFF)pos=ssTrackInfoStepLeft(str,pos);
  }
  return pos;
}
function ssTrackInfoCharStops(gr,info,key,val,font,boxH){
  if(!val)return [{idx:0,px:0}];
  var fSize=(font&&font.Size)||13;
  var cKey=val+'\u0000'+fSize+'\u0000'+(gr?1:0);
  if(info&&info._measCache&&info._measCache[key]&&info._measCache[key].k===cKey){
    return info._measCache[key].stops;
  }
  var stops=[{idx:0,px:0}],idx=0,count=0;
  while(idx<val.length&&count<512){
    idx=ssTrackInfoStepRight(val,idx);
    stops.push({idx:idx,px:ssTrackInfoMeasure(gr,val.slice(0,idx),font,boxH)});
    count++;
  }
  if(info){
    if(!info._measCache)info._measCache={};
    info._measCache[key]={k:cKey,stops:stops};
  }
  return stops;
}
function ssTrackInfoActiveField(){
  var idx=ssTrackInfo?Math.max(0,Math.min(SS_TRACK_EDIT_FIELDS.length-1,ssTrackInfo.focusIndex||0)):0;
  return SS_TRACK_EDIT_FIELDS[idx];
}
function ssTrackInfoSelectionRange(len){
  if(!ssTrackInfo||ssTrackInfo.selAnchor===null||ssTrackInfo.selAnchor===undefined)return null;
  var a=Math.max(0,Math.min(len,ssTrackInfo.selAnchor));
  var b=Math.max(0,Math.min(len,ssTrackInfo.caret));
  if(a===b)return null;
  return a<b?{start:a,end:b}:{start:b,end:a};
}
function ssTrackInfoEditLayout(){
  var s=ssTrackInfoScale();
  var wAvail=typeof W==='number'&&W>0?W:1280;
  var hAvail=typeof H==='number'&&H>0?H:800;
  var mxMargin=Math.min(Math.round(48*s),Math.max(16,Math.round(wAvail*0.06)));
  var myMargin=Math.min(Math.round(36*s),Math.max(16,Math.round(hAvail*0.06)));
  var mw=Math.min(Math.round(540*s),Math.max(240,wAvail-mxMargin));
  var mh=Math.min(Math.round(528*s),Math.max(220,hAvail-myMargin));
  var x=Math.round((wAvail-mw)/2),y=Math.round((hAvail-mh)/2);
  var compact=mh<Math.round(420*s);
  var pad=compact?Math.min(Math.round(22*s),Math.max(10,Math.round(mh*0.045))):Math.round(22*s);
  var botPad=compact?Math.min(Math.round(16*s),Math.max(8,Math.round(mh*0.035))):Math.round(16*s);
  var bh=compact?Math.min(Math.round(34*s),Math.max(24,Math.round(mh*0.095))):Math.round(34*s);
  var by=y+mh-botPad-bh;
  var statusH=compact?Math.min(Math.round(20*s),Math.max(14,Math.round(mh*0.055))):Math.round(20*s);
  var statusGap=compact?Math.min(Math.round(6*s),Math.max(3,Math.round(mh*0.015))):Math.round(6*s);
  var statusY=by-statusGap-statusH;
  var bodyBot=statusY-statusGap;
  var art=compact?Math.min(Math.round(56*s),Math.max(32,Math.round(mh*0.14))):Math.round(56*s);
  var hx=x+pad,hy=y+pad;
  var headGap=compact?Math.min(Math.round(14*s),Math.max(6,Math.round(mh*0.025))):Math.round(14*s);
  var bodyY=hy+art+headGap;
  var bodyH=Math.max(0,bodyBot-bodyY);
  var n=SS_TRACK_EDIT_FIELDS.length;
  var rowGap=compact?Math.min(Math.round(8*s),Math.max(3,Math.floor(bodyH*0.02))):Math.round(8*s);
  var minRowH=Math.min(Math.round(26*s),Math.max(20,Math.floor(bodyH*0.45)));
  var rowH=bodyH<=0?0:Math.max(minRowH,Math.min(Math.round(36*s),Math.floor((bodyH-rowGap*(n-1))/n)));
  if(bodyH>0&&rowH>bodyH)rowH=bodyH;
  var rowStep=rowH+rowGap,contentH=n*rowH+(n-1)*rowGap;
  var scrollMax=Math.max(0,contentH-bodyH);
  return {s:s,wAvail:wAvail,hAvail:hAvail,mw:mw,mh:mh,x:x,y:y,pad:pad,art:art,hx:hx,hy:hy,bodyY:bodyY,bodyBot:bodyBot,bodyH:bodyH,statusY:statusY,statusH:statusH,bh:bh,by:by,rowH:rowH,rowGap:rowGap,rowStep:rowStep,scrollMax:scrollMax};
}
function ssTrackInfoEnsureFocusedVisible(){
  if(!ssTrackInfo||!ssTrackInfo.editing)return;
  var lay=ssTrackInfoEditLayout();
  ssTrackInfo.editScrollMax=lay.scrollMax;
  var cur=Math.max(0,Math.min(lay.scrollMax,ssTrackInfo.editScroll||0));
  var top=ssTrackInfo.focusIndex*lay.rowStep,bot=top+lay.rowH;
  if(top<cur)cur=top;
  else if(bot>cur+lay.bodyH)cur=bot-lay.bodyH;
  ssTrackInfo.editScroll=Math.max(0,Math.min(lay.scrollMax,cur));
}
function ssTrackInfoFocusField(idx,selectAll){
  if(!ssTrackInfo)return;
  var n=SS_TRACK_EDIT_FIELDS.length;
  ssTrackInfo.focusIndex=((idx%n)+n)%n;
  var k=SS_TRACK_EDIT_FIELDS[ssTrackInfo.focusIndex].key;
  var val=String(ssTrackInfo.draft[k]||'');
  ssTrackInfo.caret=val.length;
  ssTrackInfo.selAnchor=selectAll&&val.length?0:null;
  ssTrackInfo.caretOn=true;
  ssTrackInfoEnsureFocusedVisible();
}
function ssTrackInfoReplaceSelection(insertText){
  if(!ssTrackInfo||!ssTrackInfo.editing||ssTrackInfo.saving)return;
  var f=ssTrackInfoActiveField(),val=String(ssTrackInfo.draft[f.key]||'');
  var sel=ssTrackInfoSelectionRange(val.length);
  var start=sel?sel.start:Math.max(0,Math.min(val.length,ssTrackInfo.caret));
  var end=sel?sel.end:start;
  ssTrackInfo.draft[f.key]=val.slice(0,start)+insertText+val.slice(end);
  ssTrackInfo.caret=start+insertText.length;
  ssTrackInfo.selAnchor=null;
  ssTrackInfo.caretOn=true;
  ssTrackInfo.error='';
  ssTrackInfo.feedback='';
}
function ssTrackInfoBeginEdit(){
  if(!ssTrackInfo||ssTrackInfo.editing||ssTrackInfo.coverBusy)return;
  ssTrackInfo.draft=ssTrackInfoCloneTags(ssTrackInfo.tags);
  ssTrackInfo.editing=true;
  ssTrackInfo.error='';
  ssTrackInfo.feedback='';
  ssTrackInfo.editScroll=0;
  ssTrackInfoFocusField(0,false);
  ssStartTrackInfoCaret();
  if(typeof applyKeyMode==='function')applyKeyMode();
  ssTrackInfoRepaint();
}
function ssTrackInfoCancelEdit(){
  if(!ssTrackInfo||!ssTrackInfo.editing||ssTrackInfo.saving)return;
  ssStopTrackInfoCaret();
  ssTrackInfo.draft=ssTrackInfoCloneTags(ssTrackInfo.tags);
  ssTrackInfo.editing=false;
  ssTrackInfo.selAnchor=null;
  ssTrackInfo.error='';
  ssTrackInfo.editScroll=0;
  ssTrackInfo.editScrollMax=0;
  if(typeof applyKeyMode==='function')applyKeyMode();
  ssTrackInfoRepaint();
}
function ssTrackInfoSave(){
  if(!ssTrackInfo||!ssTrackInfo.editing||ssTrackInfo.saving||ssTrackInfo.coverBusy)return;
  if(typeof ssSend!=='function'){
    ssTrackInfo.error='当前环境不支持写入标签';
    ssTrackInfoRepaint();
    return;
  }
  var payloadTags=ssTrackInfoCloneTags(ssTrackInfo.draft);
  ssTrackInfo.saving=true;
  ssTrackInfo.error='';
  ssTrackInfo.feedback='';
  ssTrackInfo.requestOp='update_tags';
  var reqId=ssSend('update_tags',{track_id:ssTrackInfo.trackId,tags:payloadTags});
  var rid=reqId!==undefined&&reqId!==null?reqId:'';
  ssTrackInfo.tagRequestId=rid;
  ssTrackInfo.requestId=rid;
  ssTrackInfoRepaint();
}
function ssTrackInfoReplaceCover(){
  if(!ssTrackInfo||ssTrackInfo.saving||ssTrackInfo.coverBusy)return;
  if(typeof ssSend!=='function'){
    ssTrackInfo.error='当前环境不支持更换封面';
    ssTrackInfoRepaint();
    return;
  }
  ssTrackInfo.coverBusy=true;
  ssTrackInfo.error='';
  ssTrackInfo.feedback='';
  ssTrackInfo.requestOp='update_cover';
  var editor=ssTrackInfo;
  var reqId=ssSend('update_cover',{track_id:editor.trackId,browse:true},function(reply){
    if(ssTrackInfo!==editor&&reply.updated_track_id===editor.trackId&&(reply.ok||reply.audio_committed)){
      if(typeof ssInvalidateTrackCoverCache==='function')ssInvalidateTrackCoverCache(editor.trackId,editor.handle);
      else if(typeof updateNP==='function')updateNP();
    }
  });
  var rid=reqId!==undefined&&reqId!==null?reqId:'';
  ssTrackInfo.coverRequestId=rid;
  ssTrackInfo.requestId=rid;
  ssTrackInfoRepaint();
}
function ssTrackInfoApplySavedTags(tagsObj){
  if(!ssTrackInfo)return;
  var saved=ssTrackInfoCloneTags(tagsObj);
  ssTrackInfo.tags=saved;
  ssTrackInfo.draft=ssTrackInfoCloneTags(saved);
  ssTrackInfo.title=saved.TITLE||'未知曲目';
  ssTrackInfo.artist=saved.ARTIST||'未知歌手';
  ssTrackInfo.album=saved.ALBUM||'未知专辑';
  ssTrackInfo.albumArtist=saved['ALBUM ARTIST']||'';
  ssTrackInfo.genre=saved.GENRE||'';
  ssTrackInfo.year=saved.DATE||'';
  ssTrackInfo.track=saved.TRACKNUMBER||'';
}
function ssAcceptTrackEdit(done,s){
  if(!ssTrackInfo||!s)return;
  var info=ssTrackInfo;
  var tagRid=info.tagRequestId||(info.requestOp==='update_tags'?info.requestId:'');
  var covRid=info.coverRequestId||(info.requestOp==='update_cover'?info.requestId:'');
  if(done){
    var resp=s.response||{};
    if(done.op==='update_tags'&&info.saving&&tagRid!==''&&done.id===tagRid){
      var te=s.tag_edit&&s.tag_edit.id===done.id?s.tag_edit:null;
      if(resp.pending&&(!te||te.pending))return;
      var tagRes=te||resp;
      info.saving=false;
      info.tagRequestId='';
      if(info.requestOp==='update_tags'){info.requestId='';info.requestOp='';}
      if(tagRes.ok===false){
        info.error=tagRes.error||tagRes.message||'保存标签失败';
      }else{
        ssStopTrackInfoCaret();
        ssTrackInfoApplySavedTags(tagRes.tags||done.tags||info.draft);
        info.editing=false;
        info.selAnchor=null;
        info.error='';
        info.feedback='标签已保存';
        if(typeof applyKeyMode==='function')applyKeyMode();
        if(typeof updateNP==='function')updateNP();
      }
      ssTrackInfoRepaint();
      return;
    }
    if(done.op==='update_cover'&&info.coverBusy&&covRid!==''&&done.id===covRid){
      info.coverBusy=false;
      info.coverRequestId='';
      if(info.requestOp==='update_cover'){info.requestId='';info.requestOp='';}
      if(resp.cancelled){
        ssTrackInfoRepaint();
        return;
      }
      if(resp.ok===false){
        info.error=resp.error||resp.message||'更换封面失败';
      }else{
        info.error='';
        info.feedback='封面已更新';
      }
      if(resp.ok!==false||(resp.audio_committed&&resp.updated_track_id===info.trackId)){
        if(typeof ssInvalidateTrackCoverCache==='function')ssInvalidateTrackCoverCache(info.trackId,info.handle);
        else if(typeof updateNP==='function')updateNP();
      }
      ssTrackInfoRepaint();
      return;
    }
  }
  if(info.saving&&s.tag_edit&&(!tagRid||s.tag_edit.id===tagRid)&&!s.tag_edit.pending){
    var asyncRes=s.tag_edit;
    info.saving=false;
    info.tagRequestId='';
    if(info.requestOp==='update_tags'){info.requestId='';info.requestOp='';}
    if(asyncRes.ok===false){
      info.error=asyncRes.error||asyncRes.message||'保存标签失败';
    }else{
      ssStopTrackInfoCaret();
      ssTrackInfoApplySavedTags(asyncRes.tags||info.draft);
      info.editing=false;
      info.selAnchor=null;
      info.error='';
      info.feedback='标签已保存';
      if(typeof applyKeyMode==='function')applyKeyMode();
      if(typeof updateNP==='function')updateNP();
    }
    ssTrackInfoRepaint();
  }
}

// Read metadata once on open so paint never performs handle/TF evaluation.
function ssOpenTrackInfo(handle,nativeProp){
  if(!handle){if(typeof nativeProp==='function')nativeProp();return;}
  ssStopTrackInfoCaret();
  var rawTitle=ssEvalTrackField(handle,'%title%');
  var rawArtist=ssEvalTrackField(handle,'%artist%');
  var rawAlbum=ssEvalTrackField(handle,'%album%');
  var rawAlbumArtist=ssEvalTrackField(handle,'%album artist%');
  var rawGenre=ssEvalTrackField(handle,'%genre%');
  var rawDate=ssEvalTrackField(handle,'%date%');
  var rawTrack=ssEvalTrackField(handle,'%tracknumber%');
  var tags={
    TITLE:rawTitle,
    ARTIST:rawArtist,
    ALBUM:rawAlbum,
    'ALBUM ARTIST':rawAlbumArtist,
    GENRE:rawGenre,
    DATE:rawDate,
    TRACKNUMBER:rawTrack
  };
  var title=rawTitle||'未知曲目';
  var artist=rawArtist||'未知歌手';
  var album=rawAlbum||'未知专辑';
  var year=rawDate;
  var track=rawTrack;
  var genre=rawGenre;
  var codec=ssEvalTrackField(handle,'%codec%');
  var bitrate=ssEvalTrackField(handle,'%bitrate%');
  var rate=ssEvalTrackField(handle,'%samplerate%');
  var bits=ssEvalTrackField(handle,'%__bitspersample%');
  var ch=ssEvalTrackField(handle,'%channels%');
  var specs=[];
  if(codec)specs.push(codec);
  if(bitrate)specs.push(bitrate+' kbps');
  if(rate)specs.push((Number(rate)>=1000?(Number(rate)/1000).toFixed(Number(rate)%1000?1:0)+' kHz':rate+' Hz'));
  if(bits)specs.push(bits+' bit');
  if(ch)specs.push(ch);
  ssTrackInfo={
    handle:handle,
    trackId:ssTrackInfoTrackId(handle),
    title:title,artist:artist,album:album,albumArtist:rawAlbumArtist,year:year,track:track,genre:genre,
    tags:tags,
    draft:ssTrackInfoCloneTags(tags),
    editing:false,focusIndex:0,caret:0,selAnchor:null,caretOn:true,editScroll:0,editScrollMax:0,
    saving:false,coverBusy:false,tagRequestId:'',coverRequestId:'',requestId:'',requestOp:'',error:'',feedback:'',_measCache:{},
    tech:specs.join(' · ')||'未知格式',
    duration:ssFormatDuration(handle.Length),
    size:ssFormatFileSize(handle.FileSize),
    path:String(handle.Path||handle.RawPath||''),
    nativeProp:typeof nativeProp==='function'?nativeProp:null
  };
  if(typeof applyKeyMode==='function')applyKeyMode();
  ssTrackInfoRepaint();
}
function ssCloseTrackInfo(){
  if(!ssTrackInfo)return;
  ssStopTrackInfoCaret();
  ssTrackInfo=null;HB_TRACK_INFO=[];ssTrackInfoBox=null;
  if(typeof applyKeyMode==='function')applyKeyMode();
  ssTrackInfoRepaint();
}
function ssTrackInfoVisibleSlice(gr,val,caret,font,boxH,textW,s){
  var caretPx=ssTrackInfoMeasure(gr,val.slice(0,caret),font,boxH);
  var padRight=Math.max(4,Math.round(6*s));
  var hOff=Math.max(0,caretPx-Math.max(8,textW-padRight));
  if(hOff<=0||!val.length)return {startIdx:0,visText:val,actualOff:0,caretPx:caretPx};
  var startIdx=0;
  while(startIdx<caret){
    var w=ssTrackInfoMeasure(gr,val.slice(0,startIdx),font,boxH);
    if(w>=hOff)break;
    startIdx=ssTrackInfoStepRight(val,startIdx);
  }
  var actualOff=ssTrackInfoMeasure(gr,val.slice(0,startIdx),font,boxH);
  return {startIdx:startIdx,visText:val.slice(startIdx),actualOff:actualOff,caretPx:caretPx};
}
function ssDrawTrackInfoEdit(gr,info){
  var lay=ssTrackInfoEditLayout();
  var s=lay.s,mw=lay.mw,mh=lay.mh,x=lay.x,y=lay.y,pad=lay.pad,hx=lay.hx,hy=lay.hy;
  ssTrackInfoBox={x0:x,y0:y,x1:x+mw,y1:y+mh};
  info.editScrollMax=lay.scrollMax;
  info.editScroll=Math.max(0,Math.min(lay.scrollMax,info.editScroll||0));

  var rLg=typeof ssRad==='function'?ssRad('lg',s):Math.round(12*s);
  var rMd=typeof ssRad==='function'?ssRad('md',s):Math.round(8*s);
  var rSm=typeof ssRad==='function'?ssRad('sm',s):Math.round(4*s);
  gr.FillSolidRect(0,0,lay.wAvail,lay.hAvail,COL.modalScrim);
  ssFillContinuousRect(gr,x-4,y+6,mw+8,mh+6,rLg+4,rLg+4,COL.shadow);
  ssFillContinuousRect(gr,x,y,mw,mh,rLg,rLg,COL.popup||COL.base);
  if(typeof strokeRound==='function')strokeRound(gr,x,y,mw,mh,rLg,1,COL.line);

  drawRounded(gr,hx,hy,lay.art,rMd,info.handle,info.draft.ALBUM||info.draft.TITLE||info.title);
  var covW=Math.min(Math.round(108*s),Math.max(Math.round(82*s),Math.round(mw*0.24)));
  var covH=Math.min(Math.round(30*s),lay.art),covX=x+mw-pad-covW,covY=hy+Math.round((lay.art-covH)/2);
  var tx=hx+lay.art+Math.round(14*s),tw=Math.max(40,covX-Math.round(12*s)-tx);
  var subInk=COL.textSecondary||COL.text2,mutedInk=COL.textMuted||COL.text3,accInk=COL.accentText||COL.green,disInk=COL.onDisabled||COL.text3;
  tL(gr,info.draft.TITLE||'编辑曲目信息',FONT.sect2,COL.text,tx,hy+Math.round(lay.art*0.06),tw,Math.min(Math.round(26*s),Math.max(16,Math.round(lay.art*0.48))));
  tL(gr,info.draft.ARTIST||'未知歌手',FONT.pl,subInk,tx,hy+Math.round(lay.art*0.54),tw,Math.min(Math.round(20*s),Math.max(14,Math.round(lay.art*0.4))));

  var covDisabled=info.coverBusy||info.saving;
  var covHot=!covDisabled&&hv(covX,covY,covX+covW,covY+covH);
  ssFillContinuousRect(gr,covX,covY,covW,covH,rMd,rMd,covHot?(COL.buttonHover||COL.hover):(COL.button||COL.elev));
  if(typeof strokeRound==='function')strokeRound(gr,covX,covY,covW,covH,rMd,1,COL.line);
  tC(gr,info.coverBusy?'正在更换…':'更换封面…',FONT.plSub,covDisabled?disInk:COL.text,covX,covY,covW,covH);
  HB_TRACK_INFO.push({x0:covX,y0:covY,x1:covX+covW,y1:covY+covH,act:'cover'});

  var labelW=Math.min(Math.round(92*s),Math.round((mw-pad*2)*0.3));
  var ix=hx+labelW,iw=Math.max(80,x+mw-pad-ix),textPad=Math.round(10*s);
  var dark=ssTrackInfoIsDark(),selCol=typeof ssAccent==='function'?ssAccent(dark?105:55):(COL.accentMuted||COL.hover);
  var clipped=false;
  if(lay.bodyH>0&&lay.scrollMax>0&&typeof gr.SetClip==='function'&&typeof gr.ResetClip==='function'){
    gr.SetClip(hx,lay.bodyY,mw-pad*2,lay.bodyH);
    clipped=true;
  }
  if(lay.bodyH>0&&lay.rowH>0){
    for(var i=0;i<SS_TRACK_EDIT_FIELDS.length;i++){
      var f=SS_TRACK_EDIT_FIELDS[i];
      var ry=lay.bodyY+i*lay.rowStep-info.editScroll;
      if(ry+lay.rowH<=lay.bodyY||ry>=lay.bodyBot)continue;
      if(!clipped&&(ry<lay.bodyY||ry+lay.rowH>lay.bodyBot))continue;
      var isFocused=i===info.focusIndex;
      var isHot=hv(ix,ry,ix+iw,ry+lay.rowH);
      tL(gr,f.label,FONT.plSub,isFocused?COL.text:subInk,hx,ry,labelW-Math.round(8*s),lay.rowH);
      ssFillContinuousRect(gr,ix,ry,iw,lay.rowH,rSm,rSm,COL.input||COL.elev);
      if(typeof strokeRound==='function'){
        strokeRound(gr,ix,ry,iw,lay.rowH,rSm,isFocused?2:1,isFocused?COL.green:(isHot?mutedInk:COL.line));
      }
      var val=String(info.draft[f.key]||'');
      var textX=ix+textPad,textW=Math.max(20,iw-textPad*2);
      var curCaret=isFocused?Math.max(0,Math.min(val.length,info.caret)):0;
      var slice=isFocused?ssTrackInfoVisibleSlice(gr,val,curCaret,FONT.pl,lay.rowH,textW,s):{startIdx:0,visText:val,actualOff:0,caretPx:0};
      if(isFocused){
        var sel=ssTrackInfoSelectionRange(val.length);
        if(sel){
          var s0Px=ssTrackInfoMeasure(gr,val.slice(0,sel.start),FONT.pl,lay.rowH)-slice.actualOff;
          var s1Px=ssTrackInfoMeasure(gr,val.slice(0,sel.end),FONT.pl,lay.rowH)-slice.actualOff;
          var sx0=Math.max(textX,Math.min(textX+textW,textX+s0Px));
          var sx1=Math.max(textX,Math.min(textX+textW,textX+s1Px));
          if(sx1>sx0){
            gr.FillSolidRect(sx0,ry+Math.round(5*s),sx1-sx0,Math.max(8,lay.rowH-Math.round(10*s)),selCol);
          }
        }
      }
      if(slice.visText){
        tL(gr,slice.visText,FONT.pl,info.saving?subInk:COL.text,textX,ry,textW,lay.rowH);
      }
      if(isFocused&&info.caretOn&&!info.saving){
        var caretX=Math.max(textX,Math.min(textX+textW-2,textX+slice.caretPx-slice.actualOff));
        var caretH=Math.max(12,lay.rowH-Math.round(12*s));
        gr.FillSolidRect(Math.round(caretX),ry+Math.round((lay.rowH-caretH)/2),Math.max(2,Math.round(2*s)),caretH,COL.green);
      }
      var hy0=Math.max(lay.bodyY,ry),hy1=Math.min(lay.bodyBot,ry+lay.rowH);
      if(hy1>hy0){
        HB_TRACK_INFO.push({
          x0:ix,y0:hy0,x1:ix+iw,y1:hy1,
          act:'field',index:i,textX:textX,textW:textW,hOff:slice.actualOff,startIdx:slice.startIdx,
          stops:ssTrackInfoCharStops(gr,info,f.key,val,FONT.pl,lay.rowH)
        });
      }
    }
  }
  if(clipped)gr.ResetClip();

  var msg=info.error||(info.saving?'正在保存标签…':(info.coverBusy?'正在更换封面…':info.feedback));
  var msgCol=info.error?COL.error:(info.saving||info.coverBusy?subInk:accInk);
  if(msg)tL(gr,msg,FONT.plSub,msgCol,hx,lay.statusY,mw-pad*2,lay.statusH);

  var gap=Math.round(10*s),btnW=Math.min(Math.round(96*s),Math.floor((mw-pad*2-gap)/2));
  var saveX=x+mw-pad-btnW,cancelX=saveX-gap-btnW;
  var cancelHot=!info.saving&&hv(cancelX,lay.by,cancelX+btnW,lay.by+lay.bh);
  ssFillContinuousRect(gr,cancelX,lay.by,btnW,lay.bh,rMd,rMd,cancelHot?(COL.buttonHover||COL.hover):(COL.button||COL.elev));
  if(typeof strokeRound==='function')strokeRound(gr,cancelX,lay.by,btnW,lay.bh,rMd,1,COL.line);
  tC(gr,'取消',FONT.pl,info.saving?disInk:COL.text,cancelX,lay.by,btnW,lay.bh);
  HB_TRACK_INFO.push({x0:cancelX,y0:lay.by,x1:cancelX+btnW,y1:lay.by+lay.bh,act:'cancel'});

  var saveDisabled=info.saving||info.coverBusy;
  var saveHot=!saveDisabled&&hv(saveX,lay.by,saveX+btnW,lay.by+lay.bh);
  var pFill=COL.accentFill||COL.green,pHover=COL.accentFillHover||COL.greenHover,pFg=COL.onAccentFill||COL.onAccent;
  var saveFill=saveDisabled?(COL.accentMuted||COL.button):(saveHot?pHover:pFill);
  ssFillContinuousRect(gr,saveX,lay.by,btnW,lay.bh,rMd,rMd,saveFill);
  tC(gr,info.saving?'保存中…':'保存',FONT.action||FONT.pl,saveDisabled?disInk:pFg,saveX,lay.by,btnW,lay.bh);
  HB_TRACK_INFO.push({x0:saveX,y0:lay.by,x1:saveX+btnW,y1:lay.by+lay.bh,act:'save'});
}
function drawTrackInfo(gr){
  if(!ssTrackInfo)return;
  HB_TRACK_INFO=[];
  var info=ssTrackInfo;
  if(info.editing){ssDrawTrackInfoEdit(gr,info);return;}
  var s=ssTrackInfoScale();
  var wAvail=typeof W==='number'&&W>0?W:1280;
  var hAvail=typeof H==='number'&&H>0?H:800;
  var hasMsg=!!(info.error||info.feedback||info.coverBusy);
  var mxMargin=Math.min(Math.round(48*s),Math.max(16,Math.round(wAvail*0.06)));
  var myMargin=Math.min(Math.round(36*s),Math.max(16,Math.round(hAvail*0.06)));
  var mw=Math.min(Math.round(540*s),Math.max(240,wAvail-mxMargin));
  var mh=Math.min(Math.round((hasMsg?456:430)*s),Math.max(200,hAvail-myMargin));
  var x=Math.round((wAvail-mw)/2),y=Math.round((hAvail-mh)/2);
  ssTrackInfoBox={x0:x,y0:y,x1:x+mw,y1:y+mh};
  var rLg=typeof ssRad==='function'?ssRad('lg',s):Math.round(12*s);
  var rMd=typeof ssRad==='function'?ssRad('md',s):Math.round(8*s);
  var subInk=COL.textSecondary||COL.text2,mutedInk=COL.textMuted||COL.text3,accInk=COL.accentText||COL.green,disInk=COL.onDisabled||COL.text3;
  gr.FillSolidRect(0,0,wAvail,hAvail,COL.modalScrim);
  ssFillContinuousRect(gr,x-4,y+6,mw+8,mh+6,rLg+4,rLg+4,COL.shadow);
  ssFillContinuousRect(gr,x,y,mw,mh,rLg,rLg,COL.popup||COL.base);
  if(typeof strokeRound==='function')strokeRound(gr,x,y,mw,mh,rLg,1,COL.line);

  var compact=mh<Math.round(390*s);
  var pad=compact?Math.min(Math.round(24*s),Math.max(10,Math.round(mh*0.05))):Math.round(24*s);
  var botPad=compact?Math.min(Math.round(16*s),Math.max(8,Math.round(mh*0.04))):Math.round(16*s);
  var bh=compact?Math.min(Math.round(34*s),Math.max(24,Math.round(mh*0.1))):Math.round(34*s);
  var by=y+mh-botPad-bh;
  var statusH=hasMsg?(compact?Math.min(Math.round(18*s),Math.max(14,Math.round(mh*0.055))):Math.round(18*s)):0;
  var statusGap=hasMsg?(compact?Math.min(Math.round(6*s),Math.max(3,Math.round(mh*0.015))):Math.round(6*s)):0;
  var statusY=by-statusGap-statusH;
  var cardBot=(hasMsg?statusY:by)-(compact?Math.min(Math.round(10*s),Math.max(6,Math.round(mh*0.025))):Math.round(10*s));

  var hy=y+pad;
  var minCardH=Math.min(Math.round(110*s),Math.max(48,Math.floor((cardBot-hy)*0.48)));
  var maxArt=Math.max(32,cardBot-hy-minCardH-Math.round(8*s));
  var art=Math.min(Math.round(76*s),maxArt);
  var hx=x+pad;
  drawRounded(gr,hx,hy,art,rMd,info.handle,info.album||info.title);
  var tx=hx+art+Math.round(16*s),tw=Math.max(40,x+mw-pad-tx);
  var hTitleH=Math.min(Math.round(28*s),Math.max(16,Math.round(art*0.38)));
  var hSub1H=Math.min(Math.round(20*s),Math.max(14,Math.round(art*0.28)));
  var hSub2H=Math.min(Math.round(18*s),Math.max(12,Math.round(art*0.24)));
  tL(gr,info.title,FONT.sect2,COL.text,tx,hy+Math.round(art*0.05),tw,hTitleH);
  tL(gr,info.artist,FONT.pl,subInk,tx,hy+Math.round(art*0.44),tw,hSub1H);
  tL(gr,info.album+(info.year?' · '+info.year:''),FONT.plSub,mutedInk,tx,hy+Math.round(art*0.72),tw,hSub2H);

  var headGap=compact?Math.min(Math.round(18*s),Math.max(6,Math.round((cardBot-(hy+art))*0.12))):Math.round(18*s);
  var cardY=hy+art+headGap;
  var cardH=Math.max(0,cardBot-cardY);
  if(cardH>0){
    ssFillContinuousRect(gr,hx,cardY,mw-pad*2,cardH,rMd,rMd,COL.elev);
    if(typeof strokeRound==='function')strokeRound(gr,hx,cardY,mw-pad*2,cardH,rMd,1,COL.line);
    var rows=[
      ['专辑歌手',info.albumArtist||'—'],
      ['音质规格',info.tech],
      ['时长 / 大小',[info.duration,info.size].filter(Boolean).join(' · ')||'—'],
      ['音轨 / 流派',[info.track?'第 '+info.track+' 首':'',info.genre].filter(Boolean).join(' · ')||'—'],
      ['文件路径',info.path||'—']
    ];
    var cardClipped=false;
    if(typeof gr.SetClip==='function'&&typeof gr.ResetClip==='function'){
      gr.SetClip(hx,cardY,mw-pad*2,cardH);
      cardClipped=true;
    }
    var rh=Math.floor(cardH/rows.length),labelW=Math.min(Math.round(88*s),Math.round((mw-pad*2)*0.32));
    var valX=hx+Math.round(14*s)+labelW,valW=Math.max(40,x+mw-pad-Math.round(14*s)-valX);
    if(rh>=12){
      for(var i=0;i<rows.length;i++){
        var ry=cardY+i*rh;
        if(i>0)gr.DrawLine(hx+Math.round(14*s),ry,x+mw-pad-Math.round(14*s),ry,1,COL.line);
        tL(gr,rows[i][0],FONT.plSub,mutedInk,hx+Math.round(14*s),ry,labelW,rh);
        tL(gr,rows[i][1],FONT.pl,COL.text,valX,ry,valW,rh);
      }
    }
    if(cardClipped)gr.ResetClip();
  }

  if(hasMsg){
    var msg=info.error||(info.coverBusy?'正在更换封面…':info.feedback);
    var msgCol=info.error?COL.error:(info.coverBusy?subInk:accInk);
    tL(gr,msg,FONT.plSub,msgCol,hx,statusY,mw-pad*2,statusH);
  }

  var gap=Math.round(8*s),availW=Math.max(120,mw-pad*2);
  var closeW=Math.round(78*s),editW=Math.round(88*s),coverW=Math.round(98*s),nativeW=info.nativeProp?Math.round(118*s):0;
  var totalW=closeW+editW+coverW+nativeW+gap*(info.nativeProp?3:2);
  if(totalW>availW){
    var minGap=Math.max(4,Math.round(4*s)),gaps=minGap*(info.nativeProp?3:2);
    var rawSum=closeW+editW+coverW+nativeW;
    var k=Math.max(0.5,(availW-gaps)/Math.max(1,rawSum));
    gap=minGap;
    closeW=Math.floor(closeW*k);editW=Math.floor(editW*k);coverW=Math.floor(coverW*k);
    if(nativeW)nativeW=Math.max(40,availW-gaps-closeW-editW-coverW);
  }

  var closeX=x+mw-pad-closeW;
  var closeHot=hv(closeX,by,closeX+closeW,by+bh);
  var cFill=COL.accentFill||COL.green,cHover=COL.accentFillHover||COL.greenHover,cFg=COL.onAccentFill||COL.onAccent;
  ssFillContinuousRect(gr,closeX,by,closeW,bh,rMd,rMd,closeHot?cHover:cFill);
  tC(gr,'完成',FONT.action||FONT.pl,cFg,closeX,by,closeW,bh);
  HB_TRACK_INFO.push({x0:closeX,y0:by,x1:closeX+closeW,y1:by+bh,act:'close'});

  var editX=closeX-gap-editW;
  var editHot=!info.coverBusy&&hv(editX,by,editX+editW,by+bh);
  ssFillContinuousRect(gr,editX,by,editW,bh,rMd,rMd,editHot?(COL.buttonHover||COL.hover):(COL.button||COL.elev));
  if(typeof strokeRound==='function')strokeRound(gr,editX,by,editW,bh,rMd,1,COL.line);
  tC(gr,'编辑信息',FONT.pl,info.coverBusy?disInk:COL.text,editX,by,editW,bh);
  HB_TRACK_INFO.push({x0:editX,y0:by,x1:editX+editW,y1:by+bh,act:'edit'});

  var leftX=hx;
  if(info.nativeProp){
    var natHot=hv(leftX,by,leftX+nativeW,by+bh);
    ssFillContinuousRect(gr,leftX,by,nativeW,bh,rMd,rMd,natHot?(COL.buttonHover||COL.hover):(COL.button||COL.elev));
    if(typeof strokeRound==='function')strokeRound(gr,leftX,by,nativeW,bh,rMd,1,COL.line);
    tC(gr,'原生标签编辑…',FONT.pl,COL.text,leftX,by,nativeW,bh);
    HB_TRACK_INFO.push({x0:leftX,y0:by,x1:leftX+nativeW,y1:by+bh,act:'native'});
    leftX+=nativeW+gap;
  }

  var covHot=!info.coverBusy&&hv(leftX,by,leftX+coverW,by+bh);
  ssFillContinuousRect(gr,leftX,by,coverW,bh,rMd,rMd,covHot?(COL.buttonHover||COL.hover):(COL.button||COL.elev));
  if(typeof strokeRound==='function')strokeRound(gr,leftX,by,coverW,bh,rMd,1,COL.line);
  tC(gr,info.coverBusy?'更换中…':'更换封面…',FONT.pl,info.coverBusy?disInk:COL.text,leftX,by,coverW,bh);
  HB_TRACK_INFO.push({x0:leftX,y0:by,x1:leftX+coverW,y1:by+bh,act:'cover'});
}
function ssTrackInfoClick(x,y){
  if(!ssTrackInfo)return false;
  var b=hit(HB_TRACK_INFO,x,y);
  if(b){
    if(b.act==='field'){
      if(!ssTrackInfo.saving){
        ssTrackInfoFocusField(b.index,false);
        var f=SS_TRACK_EDIT_FIELDS[b.index],val=String(ssTrackInfo.draft[f.key]||'');
        if(typeof b.textX==='number'&&val.length){
          var relX=Math.max(0,x-b.textX+(b.hOff||0));
          var caretIdx;
          if(b.stops&&b.stops.length){
            var best=b.stops[0].idx,bestDist=Math.abs(relX-b.stops[0].px);
            var lo=0,hi=b.stops.length-1;
            while(lo<=hi){
              var mid=(lo+hi)>>1;
              var px=b.stops[mid].px,d=Math.abs(relX-px);
              if(d<bestDist){bestDist=d;best=b.stops[mid].idx;}
              if(px<relX)lo=mid+1;
              else if(px>relX)hi=mid-1;
              else break;
            }
            var lastStop=b.stops[b.stops.length-1];
            if(relX>lastStop.px&&val.length>lastStop.idx){
              var avgW=lastStop.px>0?lastStop.px/Math.max(1,lastStop.idx):Math.max(6,b.textW/Math.max(1,val.length));
              caretIdx=lastStop.idx+Math.round((relX-lastStop.px)/avgW);
            }else{
              caretIdx=best;
            }
          }else{
            caretIdx=Math.round((relX/Math.max(1,b.textW))*val.length);
          }
          ssTrackInfo.caret=ssTrackInfoSnapCaret(val,caretIdx);
        }
        ssTrackInfo.selAnchor=null;
        ssTrackInfo.caretOn=true;
        ssTrackInfoRepaint(true);
      }
      return true;
    }
    if(b.act==='edit'){ssTrackInfoBeginEdit();return true;}
    if(b.act==='cancel'){ssTrackInfoCancelEdit();return true;}
    if(b.act==='save'){ssTrackInfoSave();return true;}
    if(b.act==='cover'){ssTrackInfoReplaceCover();return true;}
    var fn=b.act==='native'?ssTrackInfo.nativeProp:null;
    ssCloseTrackInfo();
    if(fn)fn();
    return true;
  }
  if(!ssTrackInfo.editing&&(!ssTrackInfoBox||!inRect(x,y,ssTrackInfoBox)))ssCloseTrackInfo();
  return true;
}
function ssTrackInfoKey(key){
  if(!ssTrackInfo)return false;
  if(!ssTrackInfo.editing){
    if(key===27){ssCloseTrackInfo();return true;}
    return true;
  }
  if(ssTrackInfo.saving)return true;
  var ctrl=ssTrackInfoKeyPressed(17),shift=ssTrackInfoKeyPressed(16);
  if(key===27){ssTrackInfoCancelEdit();return true;}
  if(key===13||(ctrl&&key===83)){ssTrackInfoSave();return true;}
  if(key===9){ssTrackInfoFocusField(ssTrackInfo.focusIndex+(shift?-1:1),false);ssTrackInfoRepaint(true);return true;}
  if(key===38){ssTrackInfoFocusField(ssTrackInfo.focusIndex-1,false);ssTrackInfoRepaint(true);return true;}
  if(key===40){ssTrackInfoFocusField(ssTrackInfo.focusIndex+1,false);ssTrackInfoRepaint(true);return true;}
  var f=ssTrackInfoActiveField(),val=String(ssTrackInfo.draft[f.key]||'');
  var sel=ssTrackInfoSelectionRange(val.length);
  if(ctrl&&key===65){
    ssTrackInfo.selAnchor=0;ssTrackInfo.caret=val.length;ssTrackInfo.caretOn=true;ssTrackInfoRepaint(true);return true;
  }
  if(ctrl&&key===67){
    if(sel&&typeof utils!=='undefined'&&utils&&typeof utils.SetClipboardText==='function'){
      try{utils.SetClipboardText(val.slice(sel.start,sel.end));}catch(e){}
    }
    return true;
  }
  if(ctrl&&key===88){
    if(sel){
      if(typeof utils!=='undefined'&&utils&&typeof utils.SetClipboardText==='function'){
        try{utils.SetClipboardText(val.slice(sel.start,sel.end));}catch(e){}
      }
      ssTrackInfoReplaceSelection('');
      ssTrackInfoRepaint(true);
    }
    return true;
  }
  if(ctrl&&key===86){
    if(typeof utils!=='undefined'&&utils&&typeof utils.GetClipboardText==='function'){
      try{
        var clip=String(utils.GetClipboardText()||'').replace(/[\r\n]+/g,' ');
        if(clip){ssTrackInfoReplaceSelection(clip);ssTrackInfoRepaint(true);}
      }catch(e){}
    }
    return true;
  }
  if(key===37){
    if(shift){
      if(ssTrackInfo.selAnchor===null||ssTrackInfo.selAnchor===undefined)ssTrackInfo.selAnchor=ssTrackInfo.caret;
      ssTrackInfo.caret=ssTrackInfoStepLeft(val,ssTrackInfo.caret);
    }else if(sel){
      ssTrackInfo.caret=sel.start;ssTrackInfo.selAnchor=null;
    }else{
      ssTrackInfo.caret=ssTrackInfoStepLeft(val,ssTrackInfo.caret);ssTrackInfo.selAnchor=null;
    }
    ssTrackInfo.caretOn=true;ssTrackInfoRepaint(true);return true;
  }
  if(key===39){
    if(shift){
      if(ssTrackInfo.selAnchor===null||ssTrackInfo.selAnchor===undefined)ssTrackInfo.selAnchor=ssTrackInfo.caret;
      ssTrackInfo.caret=ssTrackInfoStepRight(val,ssTrackInfo.caret);
    }else if(sel){
      ssTrackInfo.caret=sel.end;ssTrackInfo.selAnchor=null;
    }else{
      ssTrackInfo.caret=ssTrackInfoStepRight(val,ssTrackInfo.caret);ssTrackInfo.selAnchor=null;
    }
    ssTrackInfo.caretOn=true;ssTrackInfoRepaint(true);return true;
  }
  if(key===36){
    if(shift){if(ssTrackInfo.selAnchor===null||ssTrackInfo.selAnchor===undefined)ssTrackInfo.selAnchor=ssTrackInfo.caret;}
    else ssTrackInfo.selAnchor=null;
    ssTrackInfo.caret=0;ssTrackInfo.caretOn=true;ssTrackInfoRepaint(true);return true;
  }
  if(key===35){
    if(shift){if(ssTrackInfo.selAnchor===null||ssTrackInfo.selAnchor===undefined)ssTrackInfo.selAnchor=ssTrackInfo.caret;}
    else ssTrackInfo.selAnchor=null;
    ssTrackInfo.caret=val.length;ssTrackInfo.caretOn=true;ssTrackInfoRepaint(true);return true;
  }
  if(key===8){
    if(sel){
      ssTrackInfoReplaceSelection('');
    }else if(ssTrackInfo.caret>0){
      var prev=ssTrackInfoStepLeft(val,ssTrackInfo.caret);
      ssTrackInfo.draft[f.key]=val.slice(0,prev)+val.slice(ssTrackInfo.caret);
      ssTrackInfo.caret=prev;
      ssTrackInfo.error='';ssTrackInfo.feedback='';
    }
    ssTrackInfo.caretOn=true;ssTrackInfoRepaint(true);return true;
  }
  if(key===46){
    if(sel){
      ssTrackInfoReplaceSelection('');
    }else if(ssTrackInfo.caret<val.length){
      var next=ssTrackInfoStepRight(val,ssTrackInfo.caret);
      ssTrackInfo.draft[f.key]=val.slice(0,ssTrackInfo.caret)+val.slice(next);
      ssTrackInfo.error='';ssTrackInfo.feedback='';
    }
    ssTrackInfo.caretOn=true;ssTrackInfoRepaint(true);return true;
  }
  return true;
}
function ssTrackInfoChar(code){
  if(!ssTrackInfo||!ssTrackInfo.editing)return false;
  if(ssTrackInfo.saving||ssTrackInfoKeyPressed(17))return true;
  if(code<32||code===127)return true;
  ssTrackInfoReplaceSelection(String.fromCharCode(code));
  ssTrackInfoRepaint(true);
  return true;
}
function ssTrackInfoWheel(step){
  if(!ssTrackInfo)return false;
  if(ssTrackInfo.editing&&ssTrackInfo.editScrollMax>0){
    var s=ssTrackInfoScale();
    ssTrackInfo.editScroll=Math.max(0,Math.min(ssTrackInfo.editScrollMax,(ssTrackInfo.editScroll||0)-step*Math.round(32*s)));
    ssTrackInfoRepaint(true);
  }
  return true;
}
