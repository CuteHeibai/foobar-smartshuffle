/* Statistics requests are scoped to this page and the active filter. */
var ssStats={tab:'rank',from:'',to:'',order:'score',ascending:false,offset:0,limit:20,
  mergeByTrack:false,data:null,error:'',edit:null,timer:0,request:'',key:'',next:0,revision:null,dirty:false};
var HB_STATS=[],ssStatsDown=null,ssStatsScroll=0,ssStatsScrollT=0,ssStatsMax=0;
var ssFsStatsPrevious='default';
function ssStatsActive(){return fsMode?fsView==='stats':view==='stats';}
function ssStatsRepaint(){if(fsMode)repaintAll();else repaintMain();}
function ssStatsDate(d){
  function pad(n){return String(n).padStart(2,'0');}
  return d.getFullYear()+'-'+pad(d.getMonth()+1)+'-'+pad(d.getDate());
}
function ssStatsRange(days,now){
  var end=new Date(now===undefined?Date.now():now),start=new Date(end.getTime());
  start.setDate(start.getDate()-days+1);
  return [ssStatsDate(start),ssStatsDate(end)];
}
function ssStatsOpen(){
  if(fsMode){if(fsView!=='stats'){ssFsStatsPrevious=fsView;setFsView('stats');}}
  else view='stats';
  ssStats.tab='rank';ssStats.edit=null;ssStats.previousPeriod=null;
  if(!ssStats.from){var range=ssStatsRange(30);ssStats.from=range[0];ssStats.to=range[1];}
  ssStatsStart();
  var state=typeof ssState==='undefined'?null:ssState;
  if(ssStats.data&&ssStats.key===ssStatsFilterKey()&&ssStats.dataRevision===ssStatsRevision(state)){
    ssStatsScroll=ssStatsScrollT=0;
    ssStatsRepaint();
    if(ssStats.dirty||Date.now()>=ssStats.next)ssStatsQuery();
    return;
  }
  ssStatsChanged();
}
function ssStatsStart(){if(!ssStats.timer)ssStats.timer=window.SetInterval(ssStatsTick,1000);}
function ssStatsStop(){
  if(ssStats.timer)window.ClearInterval(ssStats.timer);
  ssStats.timer=0;ssStats.edit=null;ssStatsDown=null;
}
function ssStatsRevision(state){
  var st=state||{},p=st.personal||{};
  return JSON.stringify([st.pid,p.revision,p.history_enabled,st.revision,st.enabled,st.source,st.shuffle_strategy]);
}
function ssStatsQuery(){
  if(ssStats.request||!ssStatsActive())return;
  ssStats.requestRevision=ssStatsRevision(typeof ssState==='undefined'?null:ssState);
  ssStats.dirty=false;ssStats.next=Date.now()+15000;
  ssStats.request=ssSend('listening_stats',{from:ssStats.from,to:ssStats.to,order:ssStats.order,
    ascending:ssStats.ascending,offset:ssStats.offset,limit:ssStats.limit,merge_by_track:!!ssStats.mergeByTrack});
  ssStats.key=ssStatsFilterKey();
}
function ssStatsFilterKey(){
  return [ssStats.from,ssStats.to,ssStats.order,ssStats.ascending,ssStats.offset,ssStats.limit,ssStats.mergeByTrack?1:0].join('|');
}
function ssStatsNormalizeOverview(raw){
  var o=raw&&typeof raw==='object'?raw:{};
  var sec=typeof o.seconds==='number'&&isFinite(o.seconds)&&o.seconds>=0?o.seconds:0;
  var period=o.period,days=0;
  if(period&&ssStatsValidDate(period.from)&&ssStatsValidDate(period.to)&&period.from<=period.to){
    // Date-only ISO strings are UTC. Measure calendar days, including silent days and DST changes.
    days=1+(Date.parse(period.to)-Date.parse(period.from))/86400000;
    var selected=[],counts=period.daily_tracks||{},active=0;
    for(var date in o.daily)if(o.daily[date]>0)active++;
    for(var n=Math.min(days,90)-1;n>=0;n--){
      var stamp=new Date(Date.parse(period.to)-n*86400000).toISOString().slice(0,10);
      selected.push({date:stamp,seconds:o.daily&&o.daily[stamp],tracks:counts[stamp]});
    }
    o=Object.assign({},o,{total_seconds:sec,daily_avg_seconds:sec/days,active_days:active,
      heatmap_90d:selected,hourly_24:period.hourly_24,hourly_24_tracks:period.hourly_24_tracks,
      top_artists:period.top_artists,periodDays:days});
  }
  var totalSec=(typeof o.total_seconds==='number'&&isFinite(o.total_seconds)&&o.total_seconds>=0)?o.total_seconds:sec;
  var dailyAvg=(typeof o.daily_avg_seconds==='number'&&isFinite(o.daily_avg_seconds)&&o.daily_avg_seconds>=0)?o.daily_avg_seconds:(totalSec/90);
  var dailyMap=o.daily&&typeof o.daily==='object'?o.daily:{};
  var hm=[];
  if(Array.isArray(o.heatmap_90d)&&o.heatmap_90d.length>0){
    for(var i=0;i<o.heatmap_90d.length;i++){
      var d=o.heatmap_90d[i]||{};
      var ds=Number(d.seconds);
      var dt=Number(d.tracks!==undefined?d.tracks:d.plays);
      hm.push({date:String(d.date||''),seconds:isFinite(ds)&&ds>0?ds:0,tracks:isFinite(dt)&&dt>0?Math.round(dt):0});
    }
  }else{
    var end=new Date();
    for(var hi=89;hi>=0;hi--){
      var hd=new Date(end.getFullYear(),end.getMonth(),end.getDate()-hi,12);
      var hdate=ssStatsDate(hd),hs=Number(dailyMap[hdate]);
      hm.push({date:hdate,seconds:isFinite(hs)&&hs>0?hs:0,tracks:0});
    }
  }
  var activeDays;
  if(typeof o.active_days==='number'&&isFinite(o.active_days)&&o.active_days>=0){
    activeDays=Math.round(o.active_days);
  }else{
    activeDays=0;
    for(var ai=0;ai<hm.length;ai++)if(hm[ai].seconds>0||hm[ai].tracks>0)activeDays++;
  }
  var h24=[],h24t=[];
  var srcH=Array.isArray(o.hourly_24)?o.hourly_24:[],srcHT=Array.isArray(o.hourly_24_tracks)?o.hourly_24_tracks:[];
  for(var hr=0;hr<24;hr++){
    var hv=Number(srcH[hr]),htv=Number(srcHT[hr]);
    h24.push(isFinite(hv)&&hv>0?hv:0);
    h24t.push(isFinite(htv)&&htv>0?Math.round(htv):0);
  }
  var topSrc=Array.isArray(o.top_artists)?o.top_artists:(Array.isArray(o.artists)?o.artists:[]);
  var topArtists=[];
  for(var ti=0;ti<topSrc.length&&topArtists.length<5;ti++){
    var ta=topSrc[ti]||{};
    var tSec=Number(ta.seconds);tSec=isFinite(tSec)&&tSec>0?tSec:0;
    var tShare=typeof ta.share==='number'&&isFinite(ta.share)?Math.max(0,Math.min(1,ta.share)):(totalSec>0?Math.max(0,Math.min(1,tSec/totalSec)):0);
    topArtists.push({artist:String(ta.artist||ta.name||'未知歌手'),seconds:tSec,share:tShare});
  }
  return Object.assign({},o,{
    seconds:sec,
    plays:Math.max(0,Math.round(Number(o.plays)||0)),
    unique:Math.max(0,Math.round(Number(o.unique)||0)),
    daily:dailyMap,
    artists:Array.isArray(o.artists)?o.artists:[],
    albums:Array.isArray(o.albums)?o.albums:[],
    total_seconds:totalSec,
    daily_avg_seconds:dailyAvg,
    active_days:activeDays,
    heatmap_90d:hm,
    hourly_24:h24,
    hourly_24_tracks:h24t,
    top_artists:topArtists
  });
}
function ssStatsChanged(){
  ssStats.error='';ssStats.data=null;ssStats.dirty=true;ssStatsScroll=ssStatsScrollT=0;
  ssStatsRepaint();ssStatsQuery();
}
function ssStatsTick(){
  if(!ssStatsActive()){ssStatsStop();return;}
  if(ssStats.dirty||Date.now()>=ssStats.next)ssStatsQuery();
}
function ssAcceptStats(done,state){
  if(done&&done.id===ssStats.request){
    ssStats.request='';
    if(ssStatsActive()&&ssStats.key===ssStatsFilterKey()){
      var result=state.response&&state.response.stats;
      if(result){
        if(ssStats.offset>=result.total&&ssStats.offset){ssStats.offset=0;ssStatsChanged();}
        else{
          if(result.overview)result.overview=ssStatsNormalizeOverview(result.overview);
          ssStats.data=result;ssStats.dataRevision=ssStats.requestRevision;ssStats.error='';
        }
      }else ssStats.error=state.response&&state.response.message||'当前组件无法读取统计';
    }else if(ssStatsActive()&&ssStats.dirty){
      ssStatsQuery();
    }
  }
  if(!ssStatsActive())return;
  var key=ssStatsRevision(state);
  if(ssStats.revision!==null&&ssStats.revision!==key)ssStats.dirty=true;
  ssStats.revision=key;
}
function ssStatsApplyRange(from,to){
  if(!ssStatsValidDate(from)||!ssStatsValidDate(to)||from>to){
    ssStats.error='请输入有效的日期范围，格式 YYYY-MM-DD';ssStatsRepaint();return false;
  }
  if(ssStats.edit)ssStats.previousPeriod=null;
  ssStats.from=from;ssStats.to=to;ssStats.offset=0;ssStats.edit=null;applyKeyMode();ssStatsChanged();return true;
}
function ssStatsValidDate(s){
  if(!/^\d{4}-\d{2}-\d{2}$/.test(s))return false;
  var d=new Date(s+'T12:00:00');return isFinite(d.getTime())&&ssStatsDate(d)===s;
}
function ssStatsInput(code){
  if(!ssStatsActive()||!ssStats.edit)return false;
  var e=ssStats.edit;
  if(code===27){ssStats.edit=null;ssStats.error='';applyKeyMode();}
  else if(code===13){if(e.field==='from'){e.field='to';e.replace=true;}else ssStatsApplyRange(e.from,e.to);}
  else if(code===9){e.field=e.field==='from'?'to':'from';e.replace=true;}
  else if(code===8){e[e.field]=e.replace?'':e[e.field].slice(0,-1);e.replace=false;}
  else if(code===45||(code>=48&&code<=57)){
    if(e.replace){e[e.field]='';e.replace=false;}
    if(e[e.field].length<10)e[e.field]+=String.fromCharCode(code);
  }
  ssStatsRepaint();return true;
}
function ssStatsActivate(item){
  if(!item||item.hoverOnly)return;
  if(item.toggleDates){ssStats.showDates=!ssStats.showDates;ssStatsRepaint();return;}
  if(item.heatmapCell&&ssStatsValidDate(item.heatmapCell.date)){
    var day=item.heatmapCell.date;
    ssStats.previousPeriod=[ssStats.from,ssStats.to];
    ssStats.tab='rank';ssStatsApplyRange(day,day);return;
  }
  if(item.tab==='overview'&&ssStats.previousPeriod){
    var period=ssStats.previousPeriod;ssStats.previousPeriod=null;ssStats.tab='overview';
    ssStatsApplyRange(period[0],period[1]);return;
  }
  if(item.settings){if(typeof ssOpenSettings==='function')ssOpenSettings(false);else ssSend('settings');return;}
  if(item.tab){ssStats.tab=item.tab;ssStatsScroll=ssStatsScrollT=0;ssStatsRepaint();return;}
  if(item.mergeToggle){ssStats.mergeByTrack=!ssStats.mergeByTrack;ssStats.offset=0;ssStatsChanged();return;}
  if(item.days||item.apply)ssStats.previousPeriod=null;
  if(item.days){var r=ssStatsRange(item.days);ssStatsApplyRange(r[0],r[1]);return;}
  if(item.field){
    if(!ssStats.edit)ssStats.edit={from:ssStats.from,to:ssStats.to};
    ssStats.edit.field=item.field;ssStats.edit.replace=true;applyKeyMode();ssStatsRepaint();return;
  }
  if(item.apply){var e=ssStats.edit;if(e)ssStatsApplyRange(e.from,e.to);return;}
  if(item.order){
    ssStats.ascending=item.order===ssStats.order?!ssStats.ascending:false;ssStats.order=item.order;ssStats.offset=0;
  }
  if(item.page)ssStats.offset=Math.max(0,ssStats.offset+item.page*ssStats.limit);
  ssStatsChanged();
}
function ssStatsPointerDown(x,y){
  ssStatsDown=ssStatsActive()?hit(HB_STATS,x,y):null;return !!ssStatsDown;
}
function ssStatsPointerUp(x,y){
  var item=ssStatsDown;ssStatsDown=null;
  if(!item)return false;
  if(ssStatsActive()&&!ssPopup&&!ssModal&&inRect(x,y,item))ssStatsActivate(item);
  return true;
}
