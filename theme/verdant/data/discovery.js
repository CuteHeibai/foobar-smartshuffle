/* Background local search and separately verified artist identities. */
var ssSearchTimer=0,ssSearchRequest='',ssSearchQuery='',ssSearchCatalog='',ssSearchBusy=false,ssSearchError='';
var ssArtists={},ssArtistImages={},ssArtistRequest='',ssArtistAction='',ssArtistRaw='',SS_ARTIST_HB=null;
var ssSearchDeadline=0,ssSearchEpoch=0;
function ssSetSearchInput(value){
  searchQuery=value;ssSearchSelected=false;
  ssEndSearch();ssSearchQuery='';searchQ2=null;
  searchScroll=searchScrollT=0;caretOn=true;repaintAll();
}
function ssEndSearch(issue){
  if(ssSearchDeadline)window.ClearTimeout(ssSearchDeadline);
  if(ssSearchTimer)window.ClearTimeout(ssSearchTimer);
  if(ssSearchRequest&&typeof ssOut!=='undefined')ssOut=ssOut.filter(function(q){return q.id!==ssSearchRequest;});
  ssSearchEpoch++;ssSearchTimer=ssSearchDeadline=0;ssSearchRequest='';ssSearchBusy=false;ssSearchError=issue||'';
  if(issue&&typeof view!=='undefined'&&view==='search')repaintMain();
}
function ssInvalidateSearch(){ssEndSearch();searchIdx=null;searchQ2=null;ssSearchCatalog='';ssSearchQuery='';}
function ssLoadArtists(){
  try{ssArtists=JSON.parse(utils.ReadTextFile(SS_ROOT+'artists.json',65001).replace(/^\uFEFF/,''));}catch(e){ssArtists={};}
  ssArtistImages={};artCardCache={};artCardN=0;
  artistList=null;artistTracksMap=null;artistCandCache={};
  if(typeof ssAlbumCatalog!=='undefined'){ssAlbumCatalog=null;ssOpenCatalog=null;}
  if(typeof searchQ2!=='undefined'&&searchQ2){
    var hits=new Set(searchTrks.map(function(t){return t.artist;}));
    searchArts=getArtistList().filter(function(a){return hits.has(a.name)||a.name.toLowerCase().indexOf(searchQ2)>=0;}).slice(0,24);
  }
}
function ssArtistName(name){var r=ssArtists[name];return r&&r.verified?r.name:name;}
function ssArtistRecord(name){return ssArtists[name]&&ssArtists[name].verified?ssArtists[name]:null;}
function ssDrawArtistAvatar(gr,x,y,size,name){
  var record=ssArtistRecord(name),key=name+'|'+size,img=ssArtistImages[key];
  if(img===undefined){
    img=null;
    if(record&&record.portrait)try{
      var source=gdi.Image(record.portrait),ratio=Math.min(size/source.Width,size/source.Height);
      var dw=Math.round(source.Width*ratio),dh=Math.round(source.Height*ratio);
      img=gdi.CreateImage(size,size);var graphics=img.GetGraphics();graphics.SetInterpolationMode(7);
      graphics.FillSolidRect(0,0,size,size,COL.elev);
      graphics.DrawImage(source,Math.round((size-dw)/2),Math.round((size-dh)/2),dw,dh,0,0,source.Width,source.Height);
      img.ReleaseGraphics(graphics);
    }catch(e){img=null;}
    if(Object.keys(ssArtistImages).length>120)ssArtistImages={};ssArtistImages[key]=img;
  }
  if(img)gr.DrawImage(img,x,y,size,size,0,0,size,size);
  else{
    gr.FillEllipse(x,y,size,size,coverCol(name));var letters=Array.from(String(ssArtistName(name))).slice(0,2).join(''),pad=Math.ceil(size*.2),box=size-pad*2;
    var font=ssFitFont(gr,ssScriptFont(letters,FONT.title),box,letters,box);tC(gr,letters,font,RGB(255,255,255),x+pad,y+pad,box,box);
  }
}
var ssArtistAutoRequest='',ssArtistAutoQueue=new Map(),ssArtistAutoSeen=new Map(),ssArtistIDFormat=null,ssAlbumArtistIDFormat=null;
var ssArtistAutoActive=null;
function ssMediaFileExists(path){
  if(!path)return false;
  try{return typeof utils.IsFile!=='function'||utils.IsFile(path);}
  catch(e){return false;}
}
function ssQueueArtistAuto(name,album,handle,refresh,report,requireCredit){
  if(!name||name==='?'||name==='未知歌手'||!name.trim())return;
  var record=ssArtistRecord(name);
  if(!refresh&&record&&ssMediaFileExists(record.portrait))return;
  var seen=ssArtistAutoSeen.get(name),job=ssArtistAutoQueue.get(name);
  if(!job)job={albums:seen?seen.albums.slice():[],mbids:seen?seen.mbids.slice():[],refresh:false,readyAt:Date.now()+450,requireCredit:!!requireCredit};
  if(!requireCredit)job.requireCredit=false;
  var albumsBefore=job.albums.length,idsBefore=job.mbids.length;
  if(album&&album!=='未知专辑'&&job.albums.length<3&&job.albums.indexOf(album)<0)job.albums.push(album);
  if(handle){
    if(!ssArtistIDFormat)ssArtistIDFormat=fb.TitleFormat('[%musicbrainz_artistid%]');
    if(!ssAlbumArtistIDFormat)ssAlbumArtistIDFormat=fb.TitleFormat('[%musicbrainz_albumartistid%]');
    var artistIDs=name===TF.artist.EvalWithMetadb(handle)?ssArtistIDFormat:ssAlbumArtistIDFormat;
    var ids=String(artistIDs.EvalWithMetadb(handle)).match(/[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}/ig)||[];
    for(var id of ids){id=id.toLowerCase();if(job.mbids.indexOf(id)<0)job.mbids.push(id);}
  }
  if(seen&&!refresh&&albumsBefore===job.albums.length&&idsBefore===job.mbids.length)return;
  if(refresh){job.refresh=true;job.readyAt=0;}
  if(report){
    job.report=report;
    ssArtistAutoQueue.delete(name);
    ssArtistAutoQueue=new Map([[name,job]].concat(Array.from(ssArtistAutoQueue)));
  }else ssArtistAutoQueue.set(name,job);
  ssStartMediaTimer();return true;
}
function ssPumpArtistAuto(){
  for(var pair of ssArtistAutoQueue){
    var name=pair[0],job=pair[1],record=ssArtistRecord(name);
    if(job.readyAt>Date.now())continue;
    ssArtistAutoQueue.delete(name);
    if(!job.refresh&&record&&ssMediaFileExists(record.portrait))continue;
    ssArtistAutoSeen.set(name,{albums:job.albums,mbids:job.mbids});
    ssArtistAutoActive={name:name,job:job};
    var args={task:'artist_auto',name:name,albums:job.albums,mbids:job.mbids};
    if(job.requireCredit)args.require_credit=true;
    var request=ssSend('metadata',args,function(reply){
      if(reply&&reply.ok===false&&request===ssArtistAutoRequest)ssAcceptDiscovery({metadata:{artist_auto:{id:request,ok:false,error:reply.error}}});
    });
    ssArtistAutoRequest=request;
    return true;
  }
  return false;
}
function ssArtistLookup(name,x,y){
  ssArtistRaw=name;ssArtistAction='artist_lookup';
  var request=ssSend('metadata',{task:'artist_lookup',name:name},function(reply){
    if(reply&&reply.ok===false&&request===ssArtistRequest)
      ssAcceptDiscovery({metadata:{artist_lookup:{id:request,ok:false,error:reply.error}}});
  });
  ssArtistRequest=request;
  ssShowPopup([{label:'正在联网核验歌手身份…',disabled:true}],x,y);
  ssPopup.discovery=ssArtistRequest;
}
function ssArtistMenu(name,x,y){
  var r=ssArtistRecord(name),items=[];
  function details(){loadArtist(name);view='artist';repaintAll();}
  function resource(kind){ssSend('artist_resource',{name:name,resource:kind});}
  if(r){
    items.push({label:r.name,run:details},{label:'MusicBrainz · '+(r.country||r.type||'歌手资料'),run:function(){resource('source');}});
    if(r.description)items.push({label:r.description,run:details});
    if(r.portrait)items.push({label:'头像：在资源管理器中定位图片',run:function(){resource('portrait');}});
    if(r.portrait_source)items.push({label:'头像来源',run:function(){resource('picture_source');}});
    items.push({label:'本地资料缓存',run:function(){resource('metadata');}});
    items.push({separator:true});
  }
  items.push({label:r?'重新联网核验…':'联网核验歌手…',run:function(){ssArtistLookup(name,x,y);}});
  ssShowPopup(items,x,y,'',false,'context');
}
function ssPlaySearchHit(index){
  var row=searchTrks[index];if(!row)return false;
  var args={track_id:row.id,tracks:searchTrks.map(function(t){return t.id;})};
  if(row.lyric_time!==null&&row.lyric_time!==undefined&&isFinite(row.lyric_time)&&row.lyric_time>=0)args.seconds=Number(row.lyric_time);
  rightTab='lyrics';ssSend('play_match',args);repaintAll();return true;
}
function ssScheduleSearch(query){
  if(query&&query===ssSearchQuery&&ssSearchCatalog&&!ssSearchError)return;
  ssEndSearch();ssSearchQuery=query;if(!query)return;
  ssSearchBusy=true;
  var epoch=ssSearchEpoch;
  ssSearchDeadline=window.SetTimeout(function(){
    if(epoch===ssSearchEpoch)ssEndSearch('增强搜索超时 · 按 Enter 重试');
  },8000);
  ssSearchTimer=window.SetTimeout(function(){
    if(epoch!==ssSearchEpoch)return;
    ssSearchTimer=0;
    var index=getSearchIdx();
    if(!ssSearchCatalog){
      ssSearchCatalog=ssSession+'-'+Date.now();
      var rows=index.map(function(t){return {id:t.id,path:t.h.Path,title:t.title,artist:t.artist,album:t.album,lyrics:t.lyrics||''};});
      try{if(utils.WriteTextFile(SS_ROOT+'metadata-catalog.json',JSON.stringify({catalog:ssSearchCatalog,rows:rows}),false)===false)throw Error('无法保存搜索索引');}
      catch(e){ssSearchCatalog='';ssEndSearch('索引写入失败 · 按 Enter 重试');return;}
    }
    ssSearchRequest=ssSend('metadata',{task:'search',query:ssSearchQuery,catalog:ssSearchCatalog},function(reply){
      if(epoch===ssSearchEpoch&&reply&&reply.ok===false)ssEndSearch('增强搜索暂不可用 · 按 Enter 重试');
    });
  },220);
}
function ssAcceptDiscovery(state){
  var tasks=state.metadata||{},search=tasks.search,automatic=tasks.artist_auto;
  if(automatic&&ssArtistAutoRequest&&automatic.id===ssArtistAutoRequest&&!automatic.pending){
    var active=ssArtistAutoActive,record=automatic.ok&&automatic.result&&automatic.result.artist;
    ssArtistAutoRequest='';ssArtistAutoActive=null;
    if(record){ssLoadArtists();repaintMain();}
    if(active){
      if(!automatic.ok)ssArtistAutoSeen.delete(active.name);
      var status=!automatic.ok?'error':!record?'review':record.portrait?'ready':record.portrait_error?'error':'noImage';
      ssMediaDone(active.job.report,'artist',status);
    }
  }
  if(search&&ssSearchRequest&&search.id===ssSearchRequest&&!search.pending){
    ssEndSearch();
    if(search.ok&&search.result&&search.result.query===ssSearchQuery&&search.result.catalog===ssSearchCatalog){
      var index=getSearchIdx(),matches=search.result.matches||[];
      searchTrks=[];
      for(var i=0;i<matches.length;i++){
        var match=matches[i],t=index[match.index];if(!t||t.id!==match.id)continue;
        var copy={};for(var k in t)copy[k]=t[k];copy.reason=match.reason;copy.snippet=match.snippet;copy.lyric_time=match.lyric_time;searchTrks.push(copy);
      }
      var names={};for(i=0;i<searchTrks.length;i++)names[searchTrks[i].artist]=true;
      searchArts=getArtistList().filter(function(a){return names[a.name];}).slice(0,24);
    }else ssSearchError='增强搜索暂不可用 · 按 Enter 重试';
    if(typeof view!=='undefined'&&view==='search')repaintMain();
  }
  var artist=tasks[ssArtistAction];
  if(artist&&artist.id===ssArtistRequest&&!artist.pending){
    var request=ssArtistRequest;ssArtistRequest='';
    if(!ssPopup||ssPopup.discovery!==request)return;
    var x=ssPopup.x,y=ssPopup.y,raw=ssArtistRaw;
    if(!artist.ok){
      var reason=/503|429/.test(artist.error)?'资料服务繁忙，请稍后重试':/timed? ?out|超时/i.test(artist.error)?'查询超时，请稍后重试':'歌手核验失败，请检查网络或稍后重试';
      ssShowPopup([{label:reason,disabled:true},{label:'重试',run:function(){ssArtistLookup(raw,x,y);}}],x,y);return;
    }
    if(ssArtistAction==='artist_lookup'){
      var items=(artist.result.candidates||[]).map(function(c){return {label:c.name+' · '+(c.country||c.type||'')+(c.description?' · '+c.description:''),run:function(){
        ssArtistAction='artist_confirm';ssArtistRequest=ssSend('metadata',{task:'artist_confirm',name:raw,mbid:c.mbid});
        ssShowPopup([{label:'正在保存歌手资料及独立头像…',disabled:true}],x,y);ssPopup.discovery=ssArtistRequest;
      }};});
      ssShowPopup([{label:'请选择正确的歌手身份',disabled:true}].concat(items.length?items:[{label:'没有找到可核验资料',disabled:true}]),x,y);
    }else{
      ssLoadArtists();ssClosePopup();repaintMain();
      if(typeof ssShowToast==='function')ssShowToast(artist.result.artist&&artist.result.artist.portrait?'歌手资料和头像已更新':'歌手已核验，暂无头像');
    }
  }
}
