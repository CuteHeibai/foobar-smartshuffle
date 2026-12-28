// Only loaded in a disposable profile. The real front / disc decoder is used,
// while all external metadata jobs are replaced with an offline error.
(function(cfg){
  var send=ssSend,show=ssShowToast,serial=0,covers=0,auto=false,manual=false,message='';
  ssShowToast=function(text,kind){message=text;show(text,kind);};
  ssSend=function(op,args,reply){
    if(op!=='metadata')return send(op,args,reply);
    var id='fixture-'+(++serial);
    if(args.task==='covers')covers++;
    if(args.task==='artist_auto'){if(ssMediaReport)manual=true;else auto=true;}
    window.SetTimeout(function(){if(reply)reply({ok:false,error:'fixture offline'});},30);
    return id;
  };
  var sent=false,timer=window.SetInterval(function(){
    if(!utils.IsFile(cfg.ready))return;
    try{
      var index=plman.FindPlaylist('Media fixture');
      if(index<0)return;
      var items=plman.GetPlaylistItems(index);
      if(items.Count!==cfg.count)return;
      var widths=[],waiting=false;
      for(var i=0;i<items.Count;i++){
        var img=getArt(items[i]);
        widths.push(img?img.Width:0);
        if(!artLoaded(albKey(items[i])))waiting=true;
      }
      if(waiting||ssCoverBusy||ssCoverRows.length||ssCoverMissing.size||ssCoverRequest||
         ssArtistAutoQueue.size||ssArtistAutoRequest||ssMediaReport||!auto)return;
      if(!sent){sent=true;ssRefreshMedia(items);return;}
      utils.WriteTextFile(cfg.output,JSON.stringify({widths:widths,coverRequests:covers,
        auto:auto,manual:manual,message:message}),false);
    }catch(e){utils.WriteTextFile(cfg.output,JSON.stringify({error:String(e)}),false);}
    window.ClearInterval(timer);
  },100);
})(mediaFixture);
