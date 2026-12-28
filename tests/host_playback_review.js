/* Only loaded into the generated isolated player. Never evaluate arbitrary jobs. */
(function(){
 var seen='',send=ssSend;
 var last,suppressResult=false,held=null,accept=ssAcceptDiscovery;
 ssAcceptDiscovery=function(state){
   var result=state.metadata&&state.metadata.search;
   if(suppressResult&&result&&!result.pending&&result.id===ssSearchRequest){
     held={metadata:{search:result}};return;
   }
   accept(state);
 };
 ssSend=function(op,args,reply){
   if(op==='play_match')last=args;
   if(op==='metadata'&&args.task!=='search')return '';
   return send(op,args,reply);
 };
 function capture(name,w,h,refresh){
   if(w){W=w;H=h;layout(true);}
   var image=gdi.CreateImage(W,H),gr=image.GetGraphics();
   try{
     if(refresh!==false)dirtyAll=true;
     on_paint(gr);
   }finally{image.ReleaseGraphics(gr);}
   image.SaveAs(REVIEW_ROOT+name+'.png','image/png');if(image.Dispose)image.Dispose();
 }
 // Record the isolated host's paint callbacks. Keep partial paints on the same
 // backing surface. Clone now, encode after playback so PNG I/O can't pace the animation.
 var trace=null,paintFrame=ssPaintFrame;
 function pressStage(name){
   var b=HB_FS.find(function(box){return box.act==='fs-'+name;});
   if(!b)throw Error('missing stage button '+name);
   var x=Math.round((b.x0+b.x1)/2),y=Math.round((b.y0+b.y1)/2);
   on_mouse_move(x,y,0);on_mouse_lbtn_down(x,y,1);on_mouse_lbtn_up(x,y,0);
 }
 function startTrace(name){
   if(trace)throw Error('unfinished trace');
   var surface=gdi.CreateImage(W,H);
   trace={name:name,surface:surface,start:Date.now(),frames:[],images:[],motion:ssReducedMotion,
     limit:name==='marquee'?70:Math.min(32,Math.max(6,Math.floor(50000000/(W*H))))};
   dirtyAll=true;
 }
 ssPaintFrame=function(gr){
   var t=trace;
   if(!t||t.error||t.frames.length>=t.limit)return paintFrame(gr);
   if(W!==t.surface.Width||H!==t.surface.Height){
     if(t.name!=='enter'&&t.name!=='exit'){t.error='resized during '+t.name;return paintFrame(gr);}
     if(t.surface.Dispose)t.surface.Dispose();
     t.surface=gdi.CreateImage(W,H);dirtyAll=true;
     t.limit=Math.min(t.limit,Math.max(6,Math.floor(50000000/(W*H))));
   }
   var start=Date.now(),g=t.surface.GetGraphics(),result;
   try{result=paintFrame(g);}finally{t.surface.ReleaseGraphics(g);}
   gr.DrawImage(t.surface,0,0,W,H,0,0,W,H);
   try{
     var moving=fsMode&&ssFsTransFrom,box=fsMode&&ssFsCoverFrame(ssFsStageBottom(W,H));
     var y=t.name==='marquee'?Math.floor(R.barY):0;
     var frame={name:'motion-'+t.name+'-'+t.frames.length,ms:start-t.start,paint:Date.now()-start,
       w:W,h:H,full:fsMode,view:fsMode?fsView:view,tab:ssStats.tab,fade:ssFadeStart?ssTransPaintedRemaining:0,oldLayer:!!ssTransImg,
       art:!!ssFsBlurImg,offset:ssFooterMarquee?ssFooterMarquee.offset:null,t:moving?ssFsTransT:1,box:box};
     t.images.push(t.surface.Clone(0,y,W,H-y));t.frames.push(frame);
     if(t.name==='reverse'&&moving&&!t.turn&&frame.t>0&&frame.t<.95){
       t.turn=true;
       window.SetTimeout(function(){
         if(trace!==t)return;
         try{
           t.before=ssFsCoverFrame(ssFsStageBottom(W,H));t.at=ssFsTransT;
           pressStage('lyrics');
           t.after=ssFsCoverFrame(ssFsStageBottom(W,H));
         }catch(e){t.error=String(e);}
       },1);
     }
   }catch(e){t.error=String(e);}
   return result;
 };
 function flushTrace(){
   var t=trace;trace=null;ssReducedMotion=t.motion;
   try{
     if(t.error)throw Error(t.error);
     for(var n=0;n<t.images.length;n++)t.images[n].SaveAs(REVIEW_ROOT+t.frames[n].name+'.png','image/png');
     return {name:t.name,frames:t.frames,before:t.before,after:t.after,at:t.at,
       main:[R.main.x,R.main.y,R.main.x+R.main.w,R.main.y+R.main.h],
       settled:!ssFsTransFrom&&!ssFadeStart,stage:fsView};
   }finally{
     t.images.concat([t.surface]).forEach(function(image){if(image&&image.Dispose)image.Dispose();});
   }
 }
 function run(job){
   var a=job.action;
   if(a==='search'){
     suppressResult=!!job.stall;
     view='search';searchQuery='';searchQ2=null;ssInvalidateSearch();
     for(var ch of job.query)on_char(ch.charCodeAt(0));
     computeSearch();repaintAll();
   }else if(a==='replace'){
     on_char(1);
     for(var ch of job.query)on_char(ch.charCodeAt(0));
   }else if(a==='retry'){
     suppressResult=false;
     capture('delayed',1265,720);
     var previous=ssSearchError;
     on_char(13);
     if(held)accept(held);
     return {held:!!held,previous:previous,retrying:ssSearchBusy};
   }else if(a==='double'){
     capture('double',1265,720);
     var d=HB_TR.find(function(b){return b.srch;});
     if(!d)throw Error('double missing');
     on_mouse_lbtn_dblclk(Math.round((d.pgx1+d.more.x0)/2),Math.round(d.rowY+d.rowH/2));
   }else if(a==='cancel'){
     on_char(27);computeSearch();
   }else if(a==='menu'){
     capture('before-'+job.choice,1265,740);
     var row=HB_TR.find(function(b){return b.srch;});
     if(!row)throw Error('no menu row');
     var rx=Math.round((row.more.x0+row.more.x1)/2),ry=Math.round((row.more.y0+row.more.y1)/2);
     on_mouse_lbtn_down(rx,ry,1);on_mouse_lbtn_up(rx,ry,0);
     var choices=ssPopup&&ssPopup.extra||[];
     var clicked=choices.find(function(b){return b.label&&b.label.indexOf(job.choice==='front'?'下一首播放':'排到待播队尾')===0;});
     if(!clicked)throw Error('missing action '+choices.map(function(b){return b.label;}));
     ssPopupChoose(clicked);
   }else if(a==='queueShot'){
     ssSetRightPane('queue',true);capture(job.name,1265,720);
     var next=HB_Q.find(function(b){return b.next;});
     return {mode:pbShuffle,repeat:!!(next&&next.repeat),next:next?next.track_id:'',source:ssQueueSourceSummary().label,back:HB_QUEUE_HDR.some(function(b){return b.act==='return-source';})};
   }else if(a==='returnClick'){
     capture('before-return',1265,720);
     var target=HB_QUEUE_HDR.find(function(row){return row.act==='return-source';});
     var xx=(target.x0+target.x1)/2,yy=(target.y0+target.y1)/2;
     on_mouse_lbtn_down(xx,yy,1);on_mouse_lbtn_up(xx,yy,0);
   }else if(a==='openPlaylist'){
     view='playlist';plman.ActivePlaylist=job.pl;revealPlaylist(job.pl);firstRow=firstRowT=0;
     ssSetRightPane('queue',false);repaintAll();
   }else if(a==='playPlaylistRow'){
     capture('playlist-direct',1265,720);
     var targetRow=HB_TR.find(function(row){return row.pl===job.pl&&row.item===job.item;});
     if(!targetRow)return {clicked:false};
     var px=Math.round((targetRow.pgx0+targetRow.pgx1)/2),py=Math.round(targetRow.rowY+targetRow.rowH/2);
     on_mouse_move(px,py,0);on_mouse_lbtn_down(px,py,1);on_mouse_lbtn_up(px,py,0);
     return {clicked:true};
   }else if(a==='playSearch'){
     capture('search',1265,720);
     var b=HB_TR.find(function(row){return row.srch;});
     if(!b)throw Error('no search row');
     var x=Math.round((b.pgx0+b.pgx1)/2),y=Math.round(b.rowY+b.rowH/2);
     on_mouse_lbtn_down(x,y,1);on_mouse_lbtn_up(x,y,0);
   }else if(a==='frames'){
     view='playlist';ssSetRightPane('queue',true);
     capture('ordinary',1265,720);ssDropTransition();
     W=720;H=540;ssSetRightPane('queue',true);
     capture('narrow',720,540);ssDropTransition();
     var compact=R.queue.w,seekWidth=HB_SEEK.w;
     var nextBox=HB_CTRL.find(function(b){return b.act==='next';}),modeBox=HB_CTRL.find(function(b){return b.act==='playback_mode';});
     var gap=nextBox&&modeBox?modeBox.x0-nextBox.x1:-1;
     capture('short',1000,490);ssDropTransition();
     view='settings';capture('settings',720,540);
     var settingsWidth=R.queue.w;
     ssSettingsTab='playback';capture('settings-audio',1265,780);ssDropTransition();
     ssSettingsTab='shortcuts';capture('settings-keys',1265,780);ssDropTransition();
     ssSettingsTab='appearance';
     view='stats';capture('stats',720,540);
     var statsWidth=R.queue.w;
     ssStats.tab='rank';capture('rank',1265,720);ssDropTransition();
     ssStatsActivate({tab:'overview'});capture('overview',1265,720);
     ssFadeStart=Date.now()-30;ssTransDirty=true;capture('overview-mid',0,0,false);ssDropTransition();
     view='playlist';ssSetRightPane('queue',false);
     capture('closed',720,540);ssDropTransition();
     capture('marquee',1265,720);ssDropTransition();
     var m=ssFooterMarquee;
     if(m)for(var i=1;i<=3;i++){
       m.started=Date.now()-1000-i*400;ssFooterMarqueeTick();capture('title-'+i,0,0,false);
     }
     if(m){m.started=Date.now()-3300;ssFooterMarqueeTick();ssMeterDirty=true;capture('title-merged',0,0,false);}
     fsMode=true;fsView='viz';ssFsWakeControls();capture('viz',1265,720);
     capture('viz-small',720,540);
     var back=HB_CTRL.find(function(z){return z.act==='fullscreen';});
     if(!back)throw Error('missing compact back control');
     on_mouse_move(Math.round((back.x0+back.x1)/2),Math.round((back.y0+back.y1)/2),0);
     capture('viz-hover');
     on_mouse_move(Math.round(W/2),Math.round(H/2),0);
     fsView='default';ssStartFsEnterTransition({x:10,y:644,size:54,h:720});
     for(var j=0;j<3;j++){ssFsTransT=[.15,.48,.81][j];capture('entry-'+j,1265,720);}
     ssStopFsTransition();
     fsView='lyrics';capture('fullscreen',1265,720);
     capture('fullscreen-small',720,540);
     fsMode=false;ssFsStopIdle();view='home';capture('home',1265,720);ssDropTransition();
     view='albums';capture('albums',1265,720);
     if(ssFadeStart){ssFadeStart=Date.now()-38;ssTransDirty=true;capture('transition',0,0,false);}
     ssDropTransition();
     var savedMotion=ssReducedMotion;ssReducedMotion=true;
     view='home';capture('reduced',1265,720);var still=!ssFadeStart;ssReducedMotion=savedMotion;
     repaintAll();return {albums:getAlbumCatalog().albums.length,gap:gap,seek:seekWidth,still:still,marquee:!!m,drawer:compact,settings:settingsWidth,stats:statsWidth};
   }else if(a==='resize'){
     if(UIWizard.WindowState===1)UIWizard.ExitMaximize();
     UIWizard.SetWindowPosition(80,80);
     UIWizard.SetWindowSize(job.width,job.height);
   }else if(a==='window'){
     on_size(window.Width,window.Height);
     view='playlist';ssSetRightPane('queue',true);capture('window-'+job.width);
     var result={w:window.Width,h:window.Height,q:R.queue.w,main:R.main.w,seek:HB_SEEK&&HB_SEEK.w};
     var first=HB_Q.find(function(row){return row.next;});
     if(first&&first.more&&first.remove){
       result.first=first.track_id;result.text=first.remove.x0-first.x0-14;
       result.clear=first.remove.x1<=first.more.x0&&first.more.x1<=first.x1&&first.more.y1<=first.y1;
     }
     if(job.width===720&&first)on_mouse_move(Math.round(first.x0+28),Math.round((first.y0+first.y1)/2),0);
     return result;
   }else if(a==='peek'){
     var peek=ssQueuePeekState&&ssQueuePeekState.ready&&ssQueuePeekState.box;
     var q=HB_Q.find(function(row){return row.next;});
     capture('queue-title');
     on_mouse_move(Math.round((q.more.x0+q.more.x1)/2),Math.round((q.more.y0+q.more.y1)/2),0);
     capture('queue-more');
     var whole=peek&&peek.lines.join('').replace(/ /g,'')===q.title.replace(/ /g,'');
     on_mouse_move(0,0,0);
     return {complete:!!whole,cleared:!ssQueuePeekState};
   }else if(a==='openStats'){
     view='settings';ssSettingsTab='playback';capture('window-settings-'+job.width);
     view='stats';ssStatsOpen();capture('window-stats-'+job.width);
     return {};
   }else if(a==='loadedStats'){
     capture('window-rank-'+job.width);ssDropTransition();
     ssStatsActivate({tab:'overview'});capture('window-overview-'+job.width);
     if(!ssFadeStart)throw Error('no stats transition');
     ssFadeStart=Date.now()-32;ssTransDirty=true;capture('window-mid-'+job.width,0,0,false);
     ssDropTransition();
     var loaded=!!ssStats.data;
     return {loaded:loaded,rows:loaded?ssStats.data.rows.length:0};
   }else if(a==='statsPeriod'){
     var o=ssStats.data&&ssStats.data.overview;
     if(!o||!o.period||ssStats.request)return {ready:false};
     capture('period-'+job.width+'-'+o.periodDays);
     var res={ready:true,days:o.periodDays,cells:o.heatmap_90d.length,dates:[o.period.from,o.period.to],
       filter:[ssStats.from,ssStats.to],seconds:o.total_seconds,hours:o.hourly_24.reduce(function(x,y){return x+y;},0)};
     if(job.next)ssStatsActivate({days:job.next});
     else{ssStatsStop();view='playlist';repaintAll();}
     return res;
   }else if(a==='prepareTrace'){
     if(job.name==='stats')ssStatsActivate({tab:'rank'});
     else{view='home';ssSetRightPane('queue',false);repaintAll();}
   }else if(a==='trace'){
     if(job.name==='albums'||job.name==='stats')capture('before-'+job.name);
     startTrace(job.name);
     if(job.name==='stats')ssStatsActivate({tab:'overview'});
     else if(job.name==='albums'){view='albums';repaintAll();}
     else if(job.name==='marquee')repaintAll();
     else{
       if(job.name==='reduced')ssReducedMotion=true;
       ssFsWakeControls();pressStage(job.name==='lyrics'?'lyrics':'default');
     }
     return {stage:fsView};
   }else if(a==='flushTrace'){
     return flushTrace();
   }else if(a==='actual'){
     on_size(window.Width,window.Height);capture('actual');
     var before={w:W,h:H};startTrace('enter');enterFullscreen();return before;
   }else if(a==='actualFull'){
     if(ssFsBlurImg)ssFsBlurImg.SaveAs(REVIEW_ROOT+'stage-background.png','image/png');
     capture('actual-fullscreen');var size={w:W,h:H,full:fsMode};return size;
   }else if(a==='lyricStall'){
     // Fault injection only. Keep the actual track and document revision,
     // but model an uncompleted document read, then use the visible retry.
     fsView='lyrics';ssFsWakeControls();ssLyricVisible=false;
     ssLyricsWaitKey=lyricsFor=ssLyricsKey();ssLyricsIssue='';lyrics='none';ssLyricsPending=true;
     ssLyricsWaitUntil=Date.now()-10;ssTickLyricLine();capture('lyrics-timeout');
     var button=HB_FS.find(function(b){return b.act==='retry-lyrics';});
     if(!button)return {retry:false};
     var lx=(button.x0+button.x1)/2,ly=(button.y0+button.y1)/2;
     on_mouse_lbtn_down(lx,ly,1);on_mouse_lbtn_up(lx,ly,0);
     return {retry:true};
   }else if(a==='lyricsBack'){
     capture('lyrics-recovered');
     return {ready:!noLyrics()&&!ssLyricsPending&&!ssLyricsIssue,retry:HB_FS.some(function(b){return b.act==='retry-lyrics';})};
   }else if(a==='mini'){view='home';fsMode=false;doCtrl('mini_player');}
   else if(a==='miniControls'){
     capture('mini');
     var hit=HB_MINI.find(function(b){return b.act==='seek';});
     if(!hit)throw Error('no mini seek '+W+' '+H);
     var volume=HB_MINI.some(function(b){return b.act==='volume';});
     ssMiniMove(Math.round(W/2),Math.round(H*.21));capture('mini-title');ssMiniMove(-1,-1);
     if(volume){ssMiniAction('volume');capture('mini-volume');ssMiniAction('volume');}
     var y=Math.round((hit.y0+hit.y1)/2);
     on_mouse_lbtn_down(Math.round(W*.25),y,1);
     on_mouse_move(Math.round(W*.6),y,1);capture('mini-seek');on_mouse_lbtn_up(Math.round(W*.6),y,0);
     ssMiniAction('pin');return {volume:volume,mini:ssMiniPlayerActive(),rail:hit.y1-hit.y0,w:W,h:H};
   }else if(a==='move'){
     var oldX=UIWizard.WindowX,oldY=UIWizard.WindowY;
     UIWizard.SetWindowPosition(oldX+18,oldY+8);
     return {x:oldX,y:oldY};
   }else if(a==='position'){
     return {x:UIWizard.WindowX,y:UIWizard.WindowY,pinned:ssState.mini_player.always_on_top};
   }else if(a==='leaveFull'){startTrace('exit');exitFullscreen();}
   else if(a==='restore')ssMiniAction('restore');
   return {last:last,id:searchTrks[0]&&searchTrks[0].id,query:searchQuery,busy:ssSearchBusy,matches:searchTrks.length,issue:ssSearchError};
 }
 window.SetInterval(function(){
   var j;
   try{j=JSON.parse(utils.ReadTextFile(REVIEW_ROOT+'job.json',65001));}catch(e){return;}
   if(!j||seen===j.key||!/^[a-f0-9]{32}$/.test(j.key))return;
   seen=j.key;
   var result;
   try{result=run(j);}catch(e){result={error:String(e)+' '+e.stack};}
   utils.WriteTextFile(REVIEW_ROOT+j.key+'.json',JSON.stringify(result),false);
 },60);
})();
