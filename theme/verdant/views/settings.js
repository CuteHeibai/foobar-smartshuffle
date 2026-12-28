/* verdant/views/settings.js -- Apple Music / macOS two-column Settings view with dirty-rect micro-animations
   Part of Verdant, an Apple Music-style theme for foobar2000. Loaded by main.js;
   every module shares one global scope, so load order is set there. */

var ssSettingsScroll=0,ssSettingsScrollT=0,SS_SETTINGS_MAX=0,HB_SETTINGS=[];
var ssSettingsBackView='home',ssSettingsOutputName='',ssSettingsTab='appearance';
var ssSettingsFeedback='',ssSettingsFeedbackAt=0,ssSettingsDown='',ssSettingsHoverId='';
var ssSettingsAnim=Object.create(null),ssSettingsPending={};
var ssSettingsWidgets=Object.create(null),ssSettingsDamage=null,ssSettingsScale=1;
var SS_SETTINGS_TABS=[
  {id:'appearance',label:'外观',icon:'sun'},
  {id:'playback',label:'播放与音频',icon:'headphones'},
  {id:'personal',label:'个人与统计',icon:'heart'},
  {id:'updates',label:'软件更新',icon:'refresh'},
  {id:'advanced',label:'高级',icon:'tools'},
  {id:'desktop_lyrics',label:'桌面歌词',icon:'lyric'},
  {id:'shortcuts',label:'快捷键',icon:'keyboard'},
  {id:'duplicates',label:'重复文件体检',icon:'duplicates'}
];

var ssDuplicateRows=[],ssDuplicateStatus='',ssDuplicateLoading=false;
var ssRestoreChoice=false,ssBackupDetail='';
var ssShortcutCapture='';
var SS_GLOBAL_HOTKEY_DEFAULTS=[
  {id:'favorite',label:'收藏或取消收藏当前曲',key:'Ctrl+Alt+L',registered:false,error:''},
  {id:'later',label:'加入或移出稍后听',key:'',registered:false,error:''},
  {id:'play_pause',label:'播放 / 暂停',key:'',registered:false,error:''},
  {id:'next',label:'下一首',key:'',registered:false,error:''},
  {id:'previous',label:'上一首',key:'',registered:false,error:''},
  {id:'shuffle_strategy',label:'切换整轮 / 自由偏好',key:'',registered:false,error:''},
  {id:'desktop_lyrics_toggle',label:'开关桌面歌词',key:'',registered:false,error:''},
  {id:'desktop_lyrics_lock',label:'锁定 / 解锁桌面歌词',key:'',registered:false,error:''}
];
var SS_DESKTOP_LYRICS_TOGGLE_FIELDS={enabled:'enabled','auto-search':'auto_search_eslyric',experimental:'experimental_lyrics','online':'online_lyrics','align':'align_lyrics',locked:'locked',karaoke:'karaoke_fill'};
function ssFormatCapturedHotkey(vkey){
  var name='';
  if(vkey>=65&&vkey<=90)name=String.fromCharCode(vkey);
  else if(vkey>=48&&vkey<=57)name=String.fromCharCode(vkey);
  else if(vkey>=112&&vkey<=135)name='F'+(vkey-111);
  else if(vkey>=96&&vkey<=105)name='Num'+(vkey-96);
  else{
    var map={
      38:'Up',40:'Down',37:'Left',39:'Right',32:'Space',13:'Enter',9:'Tab',
      36:'Home',35:'End',33:'PageUp',34:'PageDown',45:'Insert',46:'Delete',
      189:'-',187:'=',219:'[',221:']',186:';',222:"'",188:',',190:'.',191:'/',220:'\\',192:'`',
      107:'NumAdd',109:'NumSub',106:'NumMul',111:'NumDiv',
      179:'MediaPlayPause',176:'MediaNextTrack',177:'MediaPrevTrack',178:'MediaStop',
      175:'VolumeUp',174:'VolumeDown',173:'VolumeMute'
    };
    name=map[vkey]||'';
  }
  if(!name)return '';
  var ctrl=utils.IsKeyPressed(17),alt=utils.IsKeyPressed(18),shift=utils.IsKeyPressed(16);
  var isFn=(vkey>=112&&vkey<=135),isMedia=(vkey>=173&&vkey<=179);
  if(!ctrl&&!alt&&!isFn&&!isMedia)return null;
  var parts=[];
  if(ctrl)parts.push('Ctrl');
  if(alt)parts.push('Alt');
  if(shift)parts.push('Shift');
  parts.push(name);
  return parts.join('+');
}
function ssSettingsShortcutKey(vkey){
  if(view!=='settings'||ssSettingsTab!=='shortcuts'||!ssShortcutCapture)return false;
  if(vkey===27){
    ssShortcutCapture='';
    if(typeof applyKeyMode==='function')applyKeyMode();
    ssSettingsRepaint();
    return true;
  }
  if(vkey===16||vkey===17||vkey===18||vkey===91||vkey===92)return true;
  if((vkey===8||vkey===46)&&!utils.IsKeyPressed(17)&&!utils.IsKeyPressed(18)&&!utils.IsKeyPressed(16)){
    var clearTarget=ssShortcutCapture;
    ssShortcutCapture='';
    if(typeof applyKeyMode==='function')applyKeyMode();
    ssSend('global_hotkeys',{action:clearTarget,key:''});
    ssSettingsRepaint();
    return true;
  }
  var combo=ssFormatCapturedHotkey(vkey);
  if(combo===null){
    if(typeof ssShowToast==='function')ssShowToast('请搭配 Ctrl 或 Alt（或使用 F1–F24 / 媒体键）','error');
    return true;
  }
  if(!combo)return true;
  var target=ssShortcutCapture;
  ssShortcutCapture='';
  if(typeof applyKeyMode==='function')applyKeyMode();
  ssSend('global_hotkeys',{action:target,key:combo});
  ssSettingsRepaint();
  return true;
}
var SS_EQ_CHOICES=[
  ['平坦','flat'],['低音增强','bass_boost'],['人声清晰','vocal'],['流行','pop'],
  ['ACG 摇滚','acg_rock'],['爵士','jazz'],['古典','classical']
];
function ssScanDuplicates(){
  if(ssDuplicateLoading)return;
  ssDuplicateLoading=true;ssDuplicateRows=[];ssDuplicateStatus='正在检查曲库…';
  ssSettingsRepaint();
  ssSend('library_duplicates',{},function(reply){
    ssDuplicateLoading=false;
    ssDuplicateStatus=reply.ok?'未发现重复文件':(reply.error||reply.message||'体检失败');
    if(!reply.ok){ssSettingsRepaint();return;}
    (reply.groups||[]).forEach(function(group){
      ssDuplicateRows.push({group:group});
      (group.items||[]).forEach(function(copy){ssDuplicateRows.push({copy:copy});});
    });
    ssSettingsRepaint();
  });
}
function ssBackupStamp(value){
  if(!value)return '';
  var date=new Date(typeof value==='number'&&value<1e12?value*1000:value);
  return isNaN(date.getTime())?'':date.toISOString().slice(0,19).replace('T',' ')+' UTC';
}
function ssSettingsBackup(mode){
  ssRestoreChoice=false;ssBackupDetail='';ssToastTick();
  ssSend(mode?'backup_import':'backup_export',mode?{browse:true,mode:mode}:{browse:true},function(reply){
    if(!reply.ok||reply.cancelled){ssSettingsRepaint();return;}
    var backup=ssState.backup||{},label;
    if(mode){
      backup.last_restore_at=reply.restored_at||backup.last_restore_at;
      var stats=reply.stats||{};
      label='恢复成功';
      if(stats.favorites!==undefined)ssBackupDetail='收藏 '+stats.favorites+' · 稍后听 '+(stats.later||0)+' · 历史 '+(stats.history||0);
    }else{
      backup.last_backup_path=reply.path||backup.last_backup_path;
      backup.last_backup_at=reply.created_at||backup.last_backup_at;
      label='备份成功';
      if(reply.file_count!==undefined)ssBackupDetail=reply.file_count+' 个文件';
    }
    ssState.backup=backup;ssShowToast(label);
    ssSettingsRepaint();
  });
}
function ssSettingsRepaint(){
  ssSettingsDamage=null;
  if(typeof repaintMain==='function')repaintMain(true);
  else repaintAll();
}
function ssSettingsWidgetKey(animKey){
  if(!animKey)return '';
  if(animKey.indexOf('h-')===0||animKey.indexOf('p-')===0||animKey.indexOf('a-')===0)return animKey.slice(2);
  return animKey;
}
function ssSettingsRegisterWidget(keys,desc){
  for(var i=0;i<keys.length;i++)ssSettingsWidgets[keys[i]]=desc;
}
function ssSettingsMainDirty(){
  return !!((typeof dirtyAll!=='undefined'&&dirtyAll)||(typeof dirtyMain!=='undefined'&&dirtyMain)||
            (typeof dirtyPanes!=='undefined'&&dirtyPanes)||(typeof dirtySearch!=='undefined'&&dirtySearch));
}
function ssSettingsQueueWidgets(keys){
  if(view!=='settings'||typeof ssSceneImage==='undefined'||!ssSceneImage||ssSettingsMainDirty()||
     (typeof ssTransDirty!=='undefined'&&ssTransDirty)||(typeof ssFadeStart!=='undefined'&&ssFadeStart>0)||
     (typeof ssModal!=='undefined'&&ssModal)||(typeof ssPopup!=='undefined'&&ssPopup)||
     (typeof ssTrackInfo!=='undefined'&&ssTrackInfo)||
     (typeof fsMode!=='undefined'&&fsMode))return false;
  if(!keys||!keys.length)return false;
  var queued=[];
  for(var i=0;i<keys.length;i++){
    var w=ssSettingsWidgets[ssSettingsWidgetKey(keys[i])];
    if(!w)return false;
    if(queued.indexOf(w)<0)queued.push(w);
  }
  if(!queued.length)return false;
  if(!ssSettingsDamage)ssSettingsDamage=[];
  for(var j=0;j<queued.length;j++){
    if(ssSettingsDamage.indexOf(queued[j])>=0)continue;
    ssSettingsDamage.push(queued[j]);
    var b=queued[j].bounds;
    if(b&&b.w>0&&b.h>0&&typeof window!=='undefined'&&typeof window.RepaintRect==='function')
      window.RepaintRect(Math.floor(b.x),Math.floor(b.y),Math.ceil(b.w),Math.ceil(b.h),false);
  }
  return true;
}
function ssSettingsAnimCancel(key){
  delete ssSettingsAnim[key];
  if(typeof ssAnimCancel==='function')ssAnimCancel('settings:'+key);
}
function ssSettingsAnimStop(){
  Object.keys(ssSettingsAnim).forEach(ssSettingsAnimCancel);
}
function ssSettingsAnimStart(key,from,to,dur){
  if(typeof ssAnimEnabled!=='function'||!ssAnimEnabled()){
    ssSettingsAnimCancel(key);return;
  }
  var id='settings:'+key;
  if(Math.abs(to-from)<0.0005&&!ssAnimHas(id))return;
  var opts={from:from,onUpdate:function(){
    if(view==='settings'&&!(typeof fsMode!=='undefined'&&fsMode)&&
       !ssSettingsQueueWidgets([key])&&!ssSettingsMainDirty())ssSettingsRepaint();
  },onDone:function(){delete ssSettingsAnim[key];}};
  ssSettingsAnim[key]=true;
  if(key==='tab'||/^(sw|seg)-/.test(key)){
    opts.omega=46;opts.damping=1;
    ssAnimSpring(id,to,opts);
  }else ssAnimEase(id,to,Math.min(85,dur||80),opts);
}
function ssSettingsAnimVal(key,target){
  return ssSettingsAnim[key]&&ssAnimEnabled()?ssAnimGet('settings:'+key,target):target;
}
function ssSettingsSetPending(key,val){
  ssSettingsPending[key]={val:val,expires:Date.now()+900};
}
function ssSettingsResolve(key,actual){
  var p=ssSettingsPending[key];
  if(!p)return actual;
  if(p.val===actual||Date.now()>p.expires){delete ssSettingsPending[key];return actual;}
  return p.val;
}
function ssSettingsTabIndex(id){
  for(var i=0;i<SS_SETTINGS_TABS.length;i++)if(SS_SETTINGS_TABS[i].id===id)return i;
  return 0;
}
function ssSettingsHoverChange(sig){
  var nextId='';
  if(sig&&sig.indexOf('set')===0){
    var idx=Number(sig.slice(3));
    if(HB_SETTINGS[idx])nextId=HB_SETTINGS[idx].id||'';
  }
  if(nextId===ssSettingsHoverId)return true;
  var prevId=ssSettingsHoverId;
  ssSettingsHoverId=nextId;
  var keys=[];
  if(prevId){ssSettingsAnimStart('h-'+prevId,ssSettingsAnimVal('h-'+prevId,1),0,75);keys.push(prevId);}
  if(nextId){ssSettingsAnimStart('h-'+nextId,ssSettingsAnimVal('h-'+nextId,0),1,60);keys.push(nextId);}
  return ssSettingsQueueWidgets(keys);
}
function ssSettingsMouseLeave(){
  var keys=[];
  if(ssSettingsDown){
    var prevDown=ssSettingsDown;ssSettingsDown='';
    ssSettingsAnimStart('p-'+prevDown,ssSettingsAnimVal('p-'+prevDown,1),0,60);
    keys.push(prevDown);
  }
  if(ssSettingsHoverId){
    var prevHov=ssSettingsHoverId;ssSettingsHoverId='';
    ssSettingsAnimStart('h-'+prevHov,ssSettingsAnimVal('h-'+prevHov,1),0,75);
    keys.push(prevHov);
  }
  if(keys.length&&view==='settings'&&!ssSettingsQueueWidgets(keys))ssSettingsRepaint();
}
function ssRefreshSettingsOutput(){
  ssSettingsOutputName='';
  try{
    if(typeof fb!=='undefined'&&typeof fb.GetOutputDevices==='function'&&typeof ssParseOutputs==='function'){
      var list=ssParseOutputs(fb.GetOutputDevices());
      for(var i=0;i<list.length;i++){
        if(list[i].active){ssSettingsOutputName=typeof ssOutputLabel==='function'?ssOutputLabel(list[i]):list[i].name;break;}
      }
    }
  }catch(e){}
}
function ssOpenSettings(checkUpdate,tab){
  if(view!=='settings')ssSettingsBackView=view||'home';
  view='settings';
  ssRestoreChoice=false;
  ssSettingsTab=checkUpdate?'updates':SS_SETTINGS_TABS.some(function(t){return t.id===tab;})?tab:'appearance';
  ssSettingsScroll=ssSettingsScrollT=0;
  ssSettingsDown='';ssSettingsHoverId='';ssSettingsPending={};
  ssSettingsWidgets=Object.create(null);ssSettingsDamage=null;
  ssSettingsAnimStop();
  ssRefreshSettingsOutput();
  if(ssSettingsTab==='playback'&&ssState&&ssState.version===1)ssSend('dsp_state');
  if(ssSettingsTab==='duplicates')ssScanDuplicates();
  if(checkUpdate&&typeof ssSend==='function')ssSend('update_check');
  repaintAll();
}
function ssSettingsLiveToggleVal(animKey){
  var st=typeof ssState!=='undefined'&&ssState?ssState:{};
  var upd=st.update||{};
  if(animKey==='sw-eq')return ssSettingsResolve('sw-eq',!!(st.dsp&&st.dsp.equalizer&&st.dsp.equalizer.enabled));
  if(animKey==='sw-reduced')return typeof ssReducedMotion!=='undefined'&&!!ssReducedMotion;
  if(animKey==='sw-personal')return ssSettingsResolve('sw-personal',!!(st.personal&&st.personal.enabled));
  if(animKey==='sw-stats'){
    var raw=st.listening_stats!==undefined?!!st.listening_stats:!(st.personal&&st.personal.history_enabled===false);
    return ssSettingsResolve('sw-stats',raw);
  }
  if(animKey==='sw-auto')return ssSettingsResolve('sw-auto',upd.automatic!==false);
  if(animKey==='sw-sig-fav'){
    var ps=st.preference_signals||{};
    return ssSettingsResolve('sw-sig-fav',ps.favorites!==false);
  }
  if(animKey==='sw-sig-score'){
    var ps2=st.preference_signals||{};
    return ssSettingsResolve('sw-sig-score',ps2.listening!==false);
  }
  if(animKey==='sw-global-hotkeys'){
    var gh=st.global_hotkeys||{};
    return ssSettingsResolve('sw-global-hotkeys',gh.enabled!==false);
  }
  if(animKey.indexOf('sw-dly-')===0){
    var cfg=st.desktop_lyrics||{};
    var field=SS_DESKTOP_LYRICS_TOGGLE_FIELDS[animKey.slice(7)];
    return !!(typeof ssDesktopLyricsTarget==='function'?ssDesktopLyricsTarget(field):cfg[field]);
  }
  return false;
}
function ssSettingsLiveEqPreset(){
  var st=typeof ssState!=='undefined'&&ssState?ssState:{};
  var raw=st.dsp&&st.dsp.equalizer&&st.dsp.equalizer.preset?String(st.dsp.equalizer.preset):'flat';
  return ssSettingsResolve('eq-preset',raw);
}
function ssSettingsLiveBtnPrimary(actId,fallback){
  if(actId&&actId.indexOf('eq-')===0){
    return ssSettingsLiveToggleVal('sw-eq')&&ssSettingsLiveEqPreset()===actId.slice(3);
  }
  return !!fallback;
}
function ssSettingsLiveSegVal(animKey){
  if(animKey==='seg-density')return typeof ssRowDensity==='string'?ssRowDensity:'auto';
  if(animKey==='seg-spacing')return typeof ssLyricGap==='number'?ssLyricGap:28;
  if(animKey==='seg-wheel'){var w=typeof WHEEL_PX==='number'?WHEEL_PX:72;return w<=56?48:(w>=90?108:72);}
  if(animKey==='seg-ceil'){var c=typeof VOL_CEIL==='number'?VOL_CEIL:0;return c<=-9?-12:(c<=-3?-6:0);}
  var st=typeof ssState!=='undefined'&&ssState?ssState:{};
  if(animKey==='seg-crossfade'){
    var cf=st.dsp&&st.dsp.crossfade;
    var rawCf=cf&&cf.enabled?Number(cf.duration_ms):0;
    return ssSettingsResolve('seg-crossfade',rawCf);
  }
  if(animKey==='seg-strategy')return ssSettingsResolve('seg-strategy',st.shuffle_strategy==='free'?'free':'round');
  if(animKey==='seg-dly-mode')return st.desktop_lyrics?st.desktop_lyrics.mode:'bilingual';
  var raw=st.enabled?'smart':String(typeof st.native_order==='number'?st.native_order:0);
  return ssSettingsResolve('seg-mode',raw);
}
function ssDesktopLyricsToggleRows(dly){
  var rows=[
    {id:'enabled',label:'开启桌面歌词',desc:'在播放器之外显示当前歌曲的同步歌词'},
    {id:'auto-search',label:'用 ESLyric 自动补词',desc:'缺少歌词时搜索，需开启插件的本地自动保存'},
    {id:'locked',label:'锁定鼠标穿透',desc:'锁定时可在这里或底栏右键菜单解锁'}
  ];
  if(dly.experimental_lyrics!==undefined){
    var hint=dly.experimental_lyrics?'适用于歌词面板、全屏和桌面，部分歌词可能不准':
      dly.online_lyrics?'当前按句显示，开启将恢复在线搜索与预取':'当前按句显示，开启后恢复原有选项和缓存';
    rows.push({id:'experimental',label:'逐字歌词与 AI 对齐（实验性）',desc:hint});
    if(!dly.experimental_lyrics)return rows;
  }
  if(dly.online_lyrics!==undefined)rows.push(
    {id:'online',label:'在线歌词与预取',desc:'按歌名和歌手查询网易云、QQ 音乐、LRCLIB，本地匹配 AMLL'},
    {id:'align',label:'本地 AI 对齐',desc:'需要本机 Whisper tiny 模型，音频留在本机'});
  rows.push({id:'karaoke',label:'桌面逐字填色',desc:'有逐字时间时，跟随演唱进度高亮'});
  return rows;
}
function ssSettingsAnimateDesktopLyrics(previous,next,done){
  if(ssSettingsTab!=='desktop_lyrics'||!previous||!next)return;
  var keys=[];
  Object.keys(SS_DESKTOP_LYRICS_TOGGLE_FIELDS).forEach(function(id){
    var field=SS_DESKTOP_LYRICS_TOGGLE_FIELDS[id],key='sw-dly-'+id;
    var from=previous[field]?1:0,to=next[field]?1:0;
    if(from!==to||(done&&done.op==='desktop_lyrics'&&done[field]!==undefined))keys.push(key);
    if(done&&done.op==='desktop_lyrics'&&done[field]!==undefined){
      // A rapid second click supersedes the first acknowledgement.
      var target=ssSettingsLiveToggleVal(key)?1:0;
      if(target!==to)return;
      if(target!==(done[field]?1:0))ssSettingsAnimStart(key,ssSettingsAnimVal(key,done[field]?1:0),target);
      return;
    }
    if(from!==to)ssSettingsAnimStart(key,ssSettingsAnimVal(key,from),to);
  });
  if(previous.mode!==next.mode){
    var modes=SS_DESKTOP_LYRICS_MODES.map(function(item){return item[0];});
    var key='seg-dly-mode',from=Math.max(0,modes.indexOf(previous.mode)),to=Math.max(0,modes.indexOf(next.mode));
    ssSettingsAnimStart(key,ssSettingsAnimVal(key,from),to);
    return false;
  }
  if(previous.experimental_lyrics!==next.experimental_lyrics||
     previous.font_size!==next.font_size||previous.offset_ms!==next.offset_ms||
     previous.color_preset!==next.color_preset||(previous.online_lyrics===undefined)!==(next.online_lyrics===undefined))return false;
  return keys.length>0&&ssSettingsQueueWidgets(keys);
}
// Clean macOS toggle switch: true circular-arc capsule + crisp pure FillEllipse circle (zero deformation).
function ssDrawToggleSwitch(gr,x,y,on,disabled,s,animKey,actId){
  var w=Math.round(42*s),h=Math.round(24*s),pad=Math.max(2,Math.round(2.5*s));
  var isDark=typeof SS_APPEARANCE!=='undefined'&&SS_APPEARANCE==='dark';
  var hot=!disabled&&hv(x,y,x+w,y+h);
  var pressed=!disabled&&ssSettingsDown===actId&&hot;
  var slide=ssSettingsAnimVal(animKey,on?1:0),t=Math.max(0,Math.min(1,slide));
  var hoverT=disabled?0:ssSettingsAnimVal('h-'+actId,hot?1:0);
  var pressT=disabled?0:ssSettingsAnimVal('p-'+actId,pressed?1:0);

  var offFill=typeof blend==='function'?blend(COL.seekbg,COL.text,Math.max(hoverT*(isDark?0.07:0.05),pressT*0.1)):COL.seekbg;
  var onFill=typeof blend==='function'?blend(COL.green,COL.greenHover,Math.max(hoverT*0.35,pressT*0.7)):COL.green;
  var fill=disabled?COL.seekbg:(typeof blend==='function'?blend(offFill,onFill,t):(on?COL.green:COL.seekbg));
  if(typeof ssFillCapsule==='function')ssFillCapsule(gr,x,y,w,h,fill);
  else ssFillContinuousRect(gr,x,y,w,h,h/2,h/2,fill);
  if(!disabled&&t<0.98&&typeof ssStrokeCapsule==='function'){
    var rimA=Math.round((isDark?28:22)*(1-t));
    if(rimA>2)ssStrokeCapsule(gr,x,y,w,h,1,isDark?RGBA(255,255,255,rimA):RGBA(0,0,0,rimA));
  }

  var d=h-pad*2;
  var kx=x+pad+(w-pad*2-d)*Math.max(-0.07,Math.min(1.07,slide)),ky=y+pad;
  gr.FillEllipse(kx,ky+1,d,d,RGBA(0,0,0,34));
  gr.FillEllipse(kx,ky,d,d,RGB(255,255,255));
  return {x0:x,y0:y,x1:x+w,y1:y+h};
}
// Tactile macOS push button with smooth animated hover/press/active tint & concentric 7px radius.
function ssDrawSettingsActionBtn(gr,x,y,w,h,label,primary,disabled,s,actId){
  var rBtn=Math.max(5,Math.round(7*s));
  var hot=!disabled&&hv(x,y,x+w,y+h),pressed=!disabled&&ssSettingsDown===actId&&hot;
  var isDark=typeof SS_APPEARANCE!=='undefined'&&SS_APPEARANCE==='dark';
  var hoverT=disabled?0:ssSettingsAnimVal('h-'+actId,hot?1:0);
  var pressT=disabled?0:ssSettingsAnimVal('p-'+actId,pressed?1:0);
  var activeT=disabled?(primary?1:0):Math.max(0,Math.min(1,ssSettingsAnimVal('a-'+actId,primary?1:0)));
  var pFill=COL.accentFill||COL.green;
  var pHover=COL.accentFillHover||COL.greenHover;
  var pPress=COL.accentFillPress||(isDark?RGB(6,84,196):RGB(6,88,200));
  var pFg=COL.onAccentFill||COL.onAccent;
  var disFg=COL.onDisabled||COL.text3;
  var baseSec=isDark?COL.button:COL.base;
  var hotSec=isDark?COL.buttonHover:COL.elev;
  var downSec=isDark?COL.hover:COL.rowActive;
  var secBg=disabled?COL.elev:(typeof blend==='function'?blend(blend(baseSec,hotSec,hoverT),downSec,pressT):(pressed?COL.hover:(hot?hotSec:baseSec)));
  var priBg=disabled?(COL.accentMuted||COL.seekbg):(typeof blend==='function'?blend(blend(pFill,pHover,hoverT),pPress,pressT):(pressed||hot?pHover:pFill));
  var bg=typeof blend==='function'?blend(secBg,priBg,activeT):(activeT>=0.5?priBg:secBg);
  // Interpolating both inks through grey creates an unreadable midpoint.
  var fg=disabled?disFg:(isDark||activeT<0.65?(activeT>=.98?pFg:COL.text):pFg);
  if(!disabled&&!isDark){
    var shA=Math.round(15*(1-pressT));
    if(shA>1)ssFillContinuousRect(gr,x,y+1,w,h,rBtn,rBtn,RGBA(0,0,0,shA));
  }
  ssFillContinuousRect(gr,x,y,w,h,rBtn,rBtn,bg);
  if(activeT<0.98&&typeof strokeRound==='function'){
    var borderCol=typeof blend==='function'?blend(COL.line,COL.text3,Math.max(hoverT*0.65,pressT)):(hot?COL.text3:COL.line);
    if(activeT>0.02&&typeof blend==='function')borderCol=blend(borderCol,priBg,activeT);
    strokeRound(gr,x,y,w,h,rBtn,1,borderCol);
  }
  tC(gr,label,primary&&FONT.action||FONT.pl,fg,x+6,y,Math.max(1,w-12),h);
  return {x0:x,y0:y,x1:x+w,y1:y+h};
}
// macOS recessed-well segmented control with smooth floating pill thumb.
function ssDrawSegmented(gr,x,y,w,h,items,activeVal,s,pushHit,animKey){
  var isDark=typeof SS_APPEARANCE!=='undefined'&&SS_APPEARANCE==='dark';
  var rOuter=Math.max(6,Math.round(8*s)),pad=Math.max(2,Math.round(3*s)),rInner=Math.max(3,rOuter-pad);
  var wellBg=typeof ssInk==='function'?ssInk(isDark?20:11):COL.input;
  ssFillContinuousRect(gr,x,y,w,h,rOuter,rOuter,wellBg);
  var innerW=w-pad*2,segW=innerW/items.length,activeIdx=0;
  for(var k=0;k<items.length;k++)if(items[k].val===activeVal){activeIdx=k;break;}
  var curIdx=Math.max(0,Math.min(items.length-1,ssSettingsAnimVal(animKey,activeIdx)));
  var thumbX=x+pad+curIdx*segW,thumbW=segW,thumbH=h-pad*2;
  if(!isDark)ssFillContinuousRect(gr,thumbX,y+pad+1,thumbW,thumbH,rInner,rInner,RGBA(0,0,0,20));
  ssFillContinuousRect(gr,thumbX,y+pad,thumbW,thumbH,rInner,rInner,isDark?(COL.buttonHover||COL.hover):COL.base);
  if(typeof strokeRound==='function')strokeRound(gr,thumbX,y+pad,thumbW,thumbH,rInner,1,COL.accentText||COL.green);
  var subInk=COL.textSecondary||COL.text2;
  for(var i=0;i<items.length;i++){
    var sx=Math.round(x+pad+i*segW),sw=i===items.length-1?(x+w-pad-sx):Math.round(segW);
    var segId=ssSettingsControlId(items[i].act,items[i].val);
    var segHot=!items[i].disabled&&hv(sx,y+pad,sx+sw,y+h-pad);
    var segHoverT=ssSettingsAnimVal('h-'+segId,segHot?1:0);
    var prox=Math.max(0,1-Math.abs(curIdx-i));
    var textCol=typeof blend==='function'?blend(subInk,COL.text,Math.max(prox,segHoverT*0.55)):(items[i].val===activeVal?COL.text:subInk);
    if(items[i].disabled)textCol=COL.onDisabled||COL.text3;
    else if(i===activeIdx)textCol=COL.accentText||COL.green;
    tC(gr,items[i].label,FONT.plSub,textCol,sx,y+pad,sw,thumbH);
    if(pushHit)pushHit({x0:sx,y0:y+pad,x1:sx+sw,y1:y+h-pad},items[i].act,!items[i].disabled,items[i].val,animKey,activeIdx,i);
  }
}
function ssSettingsControlId(act,val){
  return val!==undefined&&act.indexOf(':')<0?act+':'+val:act;
}
// Miniature macOS window preview card with concentric radii & exterior selection ring.
function ssDrawAppearanceCard(gr,x,y,w,h,label,darkMode,active,s,actId){
  var rOuter=Math.round(12*s),pad=Math.round(7*s),rInner=Math.max(4,rOuter-pad);
  var hot=hv(x,y,x+w,y+h+Math.round(30*s)),pressed=ssSettingsDown===actId&&hot;
  var hoverT=ssSettingsAnimVal('h-'+actId,hot?1:0);
  var pressT=ssSettingsAnimVal('p-'+actId,pressed?1:0);
  var preview=typeof ssPalette==='function'?ssPalette(darkMode?'dark':'light'):null;
  var shellBg=preview?preview.black:darkMode?RGB(15,16,18):RGB(242,243,246);
  var paneBg=preview?preview.base:darkMode?RGB(26,27,31):RGB(255,255,255);
  var cardBg=darkMode?RGB(44,46,52):RGB(230,233,239);
  var accent=preview?preview.accentFill:darkMode?RGB(64,156,255):RGB(10,110,240);
  var lineCol=darkMode?RGB(50,52,58):RGB(222,225,230);
  if(active&&typeof strokeRound==='function')
    strokeRound(gr,x-3,y-3,w+6,h+6,rOuter+3,2,COL.green);
  ssFillContinuousRect(gr,x,y,w,h,rOuter,rOuter,shellBg);
  var tbH=Math.round(15*s),dot=Math.max(4,Math.round(5*s));
  gr.FillEllipse(x+pad+1,y+Math.round((tbH-dot)/2)+Math.round(2*s),dot,dot,RGB(255,98,92));
  gr.FillEllipse(x+pad+1+dot+Math.round(4*s),y+Math.round((tbH-dot)/2)+Math.round(2*s),dot,dot,RGB(243,185,72));
  gr.FillEllipse(x+pad+1+(dot+Math.round(4*s))*2,y+Math.round((tbH-dot)/2)+Math.round(2*s),dot,dot,RGB(85,192,109));
  var sideW=Math.round(w*.28),bodyY=y+tbH+Math.round(3*s),bodyH=Math.max(20,h-tbH-pad-Math.round(3*s));
  var mainX=x+sideW+Math.round(4*s),mainW=Math.max(24,w-sideW-pad-Math.round(4*s));
  ssFillContinuousRect(gr,x+pad,bodyY+Math.round(4*s),Math.max(12,sideW-pad*2+2),Math.round(8*s),3,3,accent);
  ssFillContinuousRect(gr,x+pad,bodyY+Math.round(17*s),Math.max(10,sideW-pad*2-Math.round(4*s)),Math.round(6*s),3,3,cardBg);
  ssFillContinuousRect(gr,x+pad,bodyY+Math.round(28*s),Math.max(10,sideW-pad*2-Math.round(1*s)),Math.round(6*s),3,3,cardBg);
  ssFillContinuousRect(gr,mainX,bodyY,mainW,bodyH,rInner,rInner,paneBg);
  var tileSz=Math.min(Math.round(26*s),Math.floor((mainW-Math.round(22*s))/2),Math.max(12,bodyH-Math.round(22*s)));
  if(tileSz>=10){
    var tx=mainX+Math.round(7*s),ty=bodyY+Math.round(7*s);
    ssFillContinuousRect(gr,tx,ty,tileSz,tileSz,Math.max(3,rInner-1),Math.max(3,rInner-1),accent);
    ssFillContinuousRect(gr,tx+tileSz+Math.round(6*s),ty,tileSz,tileSz,Math.max(3,rInner-1),Math.max(3,rInner-1),cardBg);
  }
  var barY=bodyY+bodyH-Math.round(8*s),barW=Math.max(12,mainW-Math.round(14*s));
  if(typeof ssFillCapsule==='function'){
    ssFillCapsule(gr,mainX+Math.round(7*s),barY,barW,Math.max(3,Math.round(3*s)),lineCol);
    ssFillCapsule(gr,mainX+Math.round(7*s),barY,Math.max(8,Math.round(barW*.46)),Math.max(3,Math.round(3*s)),accent);
  }
  if(!active&&typeof strokeRound==='function'){
    var bCol=typeof blend==='function'?blend(COL.line,COL.text3,Math.max(hoverT,pressT)):COL.line;
    strokeRound(gr,x,y,w,h,rOuter,1,bCol);
  }
  var lblCol=active?(COL.accentText||COL.green):(typeof blend==='function'?blend(COL.textSecondary||COL.text2,COL.text,hoverT):(hot?COL.text:(COL.textSecondary||COL.text2)));
  tC(gr,label,FONT.action||FONT.pl,lblCol,x,y+h+Math.round(8*s),w,Math.round(22*s));
  return {x0:x,y0:y,x1:x+w,y1:y+h+Math.round(30*s)};
}
function ssDrawSettingsBackBtn(gr,x,y,w,h,s,recordHit){
  var isDark=typeof SS_APPEARANCE!=='undefined'&&SS_APPEARANCE==='dark';
  var backHot=hv(x,y,x+w,y+h),backPressed=ssSettingsDown==='back'&&backHot;
  var backHoverT=ssSettingsAnimVal('h-back',backHot?1:0),backPressT=ssSettingsAnimVal('p-back',backPressed?1:0);
  var rSm=Math.max(4,Math.round(6*s));
  if(backHoverT>0.02||backPressT>0.02){
    var bFill=typeof ssInk==='function'?ssInk(Math.round((isDark?14:8)*backHoverT+(isDark?10:8)*backPressT)):COL.rowHover;
    ssFillContinuousRect(gr,x,y,w,h,rSm,rSm,bFill);
  }
  var bIco=Math.round(14*s),bFg=typeof blend==='function'?blend(COL.text2,COL.text,Math.max(backHoverT,backPressT)):(backHot?COL.text:COL.text2);
  drawIcon(gr,'back',bFg,x+Math.round(5*s),y+Math.round((h-bIco)/2),bIco,bIco,bIco);
  tL(gr,'返回',FONT.plSub,bFg,x+Math.round(23*s),y,Math.max(1,w-Math.round(25*s)),h);
  if(recordHit)HB_SETTINGS.push({id:'back',x0:x,y0:y,x1:x+w,y1:y+h,act:'back'});
}
function ssSettingsRailWidth(gr,s,totalW){
  var base=Math.round(174*s),isz=Math.round(16*s),maxLbl=0;
  if(typeof ssMeasureText==='function'){
    for(var i=0;i<SS_SETTINGS_TABS.length;i++){
      var lw=Math.ceil(ssMeasureText(gr,SS_SETTINGS_TABS[i].label,FONT.pl,Math.round(34*s)));
      if(lw>maxLbl)maxLbl=lw;
    }
  }
  var need=maxLbl>0?(Math.round(12*s)+isz+Math.round(10*s)+maxLbl+Math.round(26*s)):base;
  return Math.min(Math.max(base,need),Math.min(Math.round(224*s),Math.max(base,Math.floor(totalW*0.34))));
}
function ssDrawSettingsTabNav(gr,originX,bodyTop,totalW,wide,available,s,recordHit){
  var isDark=typeof SS_APPEARANCE!=='undefined'&&SS_APPEARANCE==='dark';
  var rMd=Math.max(6,Math.round(8*s));
  var selFill=COL.accentTint||COL.rowActive;
  var curTabIdx=ssSettingsTabIndex(ssSettingsTab);
  var animTabIdx=Math.max(0,Math.min(SS_SETTINGS_TABS.length-1,ssSettingsAnimVal('tab',curTabIdx)));
  if(wide){
    var railW=ssSettingsRailWidth(gr,s,totalW),tabH=Math.round(34*s),tabGap=Math.round(4*s);
    var selY=bodyTop+Math.round(animTabIdx*(tabH+tabGap));
    ssFillContinuousRect(gr,originX,selY,railW,tabH,rMd,rMd,selFill);
    for(var ti=0;ti<SS_SETTINGS_TABS.length;ti++){
      var tab=SS_SETTINGS_TABS[ti],ty=bodyTop+ti*(tabH+tabGap),tabId='tab:'+tab.id;
      var on=ssSettingsTab===tab.id,hot=hv(originX,ty,originX+railW,ty+tabH);
      var hovT=ssSettingsAnimVal('h-'+tabId,hot?1:0);
      if(!on&&hovT>0.02){
        var hCol=typeof ssInk==='function'?ssInk(Math.round((isDark?12:7)*hovT)):COL.rowHover;
        ssFillContinuousRect(gr,originX,ty,railW,tabH,rMd,rMd,hCol);
      }
      var prox=Math.max(0,1-Math.abs(animTabIdx-ti));
      var isz=Math.round(16*s),ix=originX+Math.round(12*s);
      var subInk=COL.textSecondary||COL.text2,accInk=COL.accentText||COL.green;
      var icoCol=typeof blend==='function'?blend(blend(subInk,COL.text,hovT),accInk,prox):(on?accInk:(hot?COL.text:subInk));
      var txtCol=typeof blend==='function'?blend(blend(subInk,COL.text,hovT),accInk,prox):(on?accInk:(hot?COL.text:subInk));
      drawIcon(gr,tab.icon,icoCol,ix,ty+Math.round((tabH-isz)/2),isz,isz,isz);
      tL(gr,tab.label,FONT.pl,txtCol,ix+isz+Math.round(10*s),ty,railW-isz-Math.round(36*s),tabH);
      if(tab.id==='updates'&&available){
        var dotSz=Math.max(6,Math.round(7*s));
        gr.FillEllipse(originX+railW-dotSz-Math.round(10*s),ty+Math.round((tabH-dotSz)/2),dotSz,dotSz,COL.green);
      }
      if(recordHit)HB_SETTINGS.push({id:tabId,x0:originX,y0:ty,x1:originX+railW,y1:ty+tabH,act:'tab',val:tab.id});
    }
    return {x:originX-2,y:bodyTop-2,w:railW+4,h:SS_SETTINGS_TABS.length*(tabH+tabGap)+4};
  }
  // The small strip keeps the main categories, with widths proportional to their labels.
  var dlyAvailable=typeof ssDesktopLyricsConfig==='function'&&ssDesktopLyricsConfig(ssState);
  var stripCount=ssSettingsTabIndex(dlyAvailable?'desktop_lyrics':'advanced')+1;
  if(curTabIdx>=stripCount)animTabIdx=ssSettingsTabIndex('advanced');
  animTabIdx=Math.min(stripCount-1,animTabIdx);
  var stripH=Math.round(32*s),gapP=Math.round(5*s),availW=Math.max(stripCount,totalW-gapP*(stripCount-1));
  var weights=[],sumW=0;
  for(var wi=0;wi<stripCount;wi++){
    var tw=typeof ssMeasureText==='function'?Math.ceil(ssMeasureText(gr,SS_SETTINGS_TABS[wi].label,FONT.plSub,stripH))+Math.round(18*s):Math.round(64*s);
    weights.push(tw);sumW+=tw;
  }
  var pills=[],curX=originX;
  for(var pi=0;pi<stripCount;pi++){
    var pw=pi===stripCount-1?Math.max(1,originX+totalW-curX):Math.max(1,Math.round(availW*weights[pi]/Math.max(1,sumW)));
    pills.push({x:curX,w:pw});curX+=pw+gapP;
  }
  var baseIdx=Math.min(stripCount-1,Math.floor(animTabIdx)),nextIdx=Math.min(stripCount-1,Math.ceil(animTabIdx)),frac=animTabIdx-baseIdx;
  var slideX=Math.round(pills[baseIdx].x+(pills[nextIdx].x-pills[baseIdx].x)*frac);
  var slideW=Math.round(pills[baseIdx].w+(pills[nextIdx].w-pills[baseIdx].w)*frac);
  ssFillContinuousRect(gr,slideX,bodyTop,slideW,stripH,rMd,rMd,selFill);
  for(var ci=0;ci<stripCount;ci++){
    var ct=SS_SETTINGS_TABS[ci],px=pills[ci].x,pw2=pills[ci].w;
    var cId='tab:'+ct.id,cOn=ssSettingsTab===ct.id,cHot=hv(px,bodyTop,px+pw2,bodyTop+stripH);
    var cHovT=ssSettingsAnimVal('h-'+cId,cHot?1:0);
    if(!cOn&&cHovT>0.02){
      var cFill=typeof ssInk==='function'?ssInk(Math.round((isDark?12:7)*cHovT)):COL.rowHover;
      ssFillContinuousRect(gr,px,bodyTop,pw2,stripH,rMd,rMd,cFill);
    }
    var cProx=Math.max(0,1-Math.abs(animTabIdx-ci));
    var cSub=COL.textSecondary||COL.text2;
    var cTxt=typeof blend==='function'?blend(cSub,COL.text,Math.max(cProx,cHovT)):(cOn||cHot?COL.text:cSub);
    tC(gr,ct.label,FONT.plSub,cTxt,px+2,bodyTop,Math.max(1,pw2-4),stripH);
    if(recordHit)HB_SETTINGS.push({id:cId,x0:px,y0:bodyTop,x1:px+pw2,y1:bodyTop+stripH,act:'tab',val:ct.id});
  }
  return {x:originX-2,y:bodyTop-2,w:totalW+4,h:stripH+4};
}
// Fast-path localized painter: redraws ONLY the tiny animating/hovered Settings widget onto
// ssSceneImage and blits its exact bounds to gr (<0.2ms, zero full-page redraws).
function ssPaintSettingsDamage(gr){
  if(!ssSettingsDamage||!ssSettingsDamage.length)return false;
  var list=ssSettingsDamage;ssSettingsDamage=null;
  if(view!=='settings'||typeof ssSceneImage==='undefined'||!ssSceneImage||ssSettingsMainDirty()||
     (typeof ssTransDirty!=='undefined'&&ssTransDirty)||(typeof ssFadeStart!=='undefined'&&ssFadeStart>0)||
     (typeof ssModal!=='undefined'&&ssModal)||(typeof ssPopup!=='undefined'&&ssPopup)||
     (typeof ssTrackInfo!=='undefined'&&ssTrackInfo)||
     (typeof fsMode!=='undefined'&&fsMode))return false;
  var sg=ssSceneImage.GetGraphics();
  sg.SetSmoothingMode(2);sg.SetInterpolationMode(5);
  var paintOne=function(g){
    for(var i=0;i<list.length;i++){
      var w=list[i],b=w.bounds;
      if(!b||b.w<=0||b.h<=0)continue;
      g.FillSolidRect(b.x,b.y,b.w,b.h,w.bg);
      if(w.kind==='toggle'){
        ssDrawToggleSwitch(g,w.x,w.y,ssSettingsLiveToggleVal(w.animKey),w.disabled,w.s,w.animKey,w.actId);
      }else if(w.kind==='button'){
        ssDrawSettingsActionBtn(g,w.x,w.y,w.w,w.h,w.label,ssSettingsLiveBtnPrimary(w.actId,w.primary),w.disabled,w.s,w.actId);
      }else if(w.kind==='segmented'){
        ssDrawSegmented(g,w.x,w.y,w.w,w.h,w.items,ssSettingsLiveSegVal(w.animKey),w.s,null,w.animKey);
      }else if(w.kind==='card'){
        var isDark=typeof SS_APPEARANCE!=='undefined'&&SS_APPEARANCE==='dark';
        ssDrawAppearanceCard(g,w.x,w.y,w.w,w.h,w.label,w.darkMode,w.darkMode?isDark:!isDark,w.s,w.actId);
      }else if(w.kind==='back'){
        ssDrawSettingsBackBtn(g,w.x,w.y,w.w,w.h,w.s,false);
      }else if(w.kind==='rail'){
        var avail=!!(typeof ssState!=='undefined'&&ssState&&ssState.update&&ssState.update.available);
        ssDrawSettingsTabNav(g,w.originX,w.bodyTop,w.totalW,w.wide,avail,w.s,false);
      }
    }
  };
  try{
    if(typeof ssDrawScaledLibrary==='function')ssDrawScaledLibrary(sg,paintOne,ssSettingsScale,false);
    else paintOne(sg);
  }finally{ssSceneImage.ReleaseGraphics(sg);}
  // Win32 may clear the entire bounding box between disjoint widget invalidations.
  var left=Infinity,top=Infinity,right=0,bottom=0;
  for(var j=0;j<list.length;j++){
    var r=list[j].bounds;
    if(!r||r.w<=0||r.h<=0)continue;
    left=Math.min(left,r.x);top=Math.min(top,r.y);
    right=Math.max(right,r.x+r.w);bottom=Math.max(bottom,r.y+r.h);
  }
  if(right>left&&bottom>top)gr.DrawImage(ssSceneImage,left,top,right-left,bottom-top,left,top,right-left,bottom-top);
  var otherDirty=(typeof anyDirty==='function'&&anyDirty())||
    (typeof ssTransDirty!=='undefined'&&ssTransDirty)||(typeof ssFadeStart!=='undefined'&&ssFadeStart>0)||
    (typeof ssHoverDirty!=='undefined'&&ssHoverDirty)||(typeof ssSelectionDirty!=='undefined'&&ssSelectionDirty)||
    (typeof ssControlDamage!=='undefined'&&!!ssControlDamage)||(typeof ssMeterDirty!=='undefined'&&!!ssMeterDirty);
  return !otherDirty;
}
function drawSettings(gr,r){
  HB_SETTINGS=[];
  ssSettingsWidgets=Object.create(null);
  ssSettingsDamage=null;
  var s=ssDensity;ssSettingsScale=s;
  var reading=ssLibraryReadingRect(r);
  var x0=reading.x,fullW=reading.w;
  var wide=fullW>=Math.round(640*s);
  var totalW=Math.min(fullW,Math.round(992*s));
  var originX=x0+Math.max(0,Math.floor((fullW-totalW)/2));
  var bottom=r.y+r.h;
  gr.FillSolidRect(r.x,r.y,r.w,r.h,COL.base);

  var backY=r.y+Math.round(14*s),backH=Math.round(28*s);
  var backTextW=typeof ssMeasureText==='function'?Math.ceil(ssMeasureText(gr,'返回',FONT.plSub,backH)):Math.round(36*s);
  var backW=Math.max(Math.round(76*s),backTextW+Math.round(32*s));
  var rLg=Math.max(10,Math.round(12*s));
  var isDark=typeof SS_APPEARANCE!=='undefined'&&SS_APPEARANCE==='dark';
  ssDrawSettingsBackBtn(gr,originX,backY,backW,backH,s,true);
  ssSettingsRegisterWidget(['back'],{kind:'back',x:originX,y:backY,w:backW,h:backH,s:s,bg:COL.base,bounds:{x:originX-2,y:backY-2,w:backW+4,h:backH+4}});

  var titleY=backY+backH+Math.round(4*s),titleH=Math.round(40*s);
  tL(gr,'设置',FONT.title,COL.text,originX,titleY,totalW,titleH);

  var st=typeof ssState!=='undefined'&&ssState?ssState:{};
  var upd=st.update||{};
  var dly=typeof ssDesktopLyricsConfig==='function'?ssDesktopLyricsConfig(st):null;
  var ghState=st.global_hotkeys||{},ghActions=ghState.actions;
  if(!Array.isArray(ghActions)||!ghActions.length)
    ghActions=dly?SS_GLOBAL_HOTKEY_DEFAULTS:SS_GLOBAL_HOTKEY_DEFAULTS.slice(0,6);
  var available=!!upd.available;
  var bodyTop=titleY+titleH+Math.round(16*s);

  var detailX=originX,detailW=totalW;
  var railBounds=ssDrawSettingsTabNav(gr,originX,bodyTop,totalW,wide,available,s,true);
  var tabKeys=['tab'];
  for(var tk=0;tk<SS_SETTINGS_TABS.length;tk++)tabKeys.push('tab:'+SS_SETTINGS_TABS[tk].id);
  ssSettingsRegisterWidget(tabKeys,{kind:'rail',originX:originX,bodyTop:bodyTop,totalW:totalW,wide:wide,s:s,bg:COL.base,bounds:railBounds});

  if(wide){
    var railW=ssSettingsRailWidth(gr,s,totalW),colGap=Math.round(28*s);
    var divX=originX+railW+Math.round(colGap/2);
    gr.DrawLine(divX,bodyTop,divX,Math.min(bottom-Math.round(24*s),bodyTop+Math.round(260*s)),1,COL.line);
    detailX=originX+railW+colGap;
    detailW=Math.max(240,totalW-railW-colGap);
  }else{
    bodyTop+=Math.round(32*s)+Math.round(18*s);
  }

  var viewH=Math.max(0,bottom-bodyTop);
  if(viewH<1)return;

  var personalOn=ssSettingsLiveToggleVal('sw-personal');
  var statsOn=ssSettingsLiveToggleVal('sw-stats');
  var reducedOn=ssSettingsLiveToggleVal('sw-reduced');
  var sigFavOn=ssSettingsLiveToggleVal('sw-sig-fav');
  var sigScoreOn=ssSettingsLiveToggleVal('sw-sig-score');
  var wheelBucket=ssSettingsLiveSegVal('seg-wheel');
  var ceilBucket=ssSettingsLiveSegVal('seg-ceil');
  var curMode=ssSettingsLiveSegVal('seg-mode');
  var curStrategy=ssSettingsLiveSegVal('seg-strategy');
  var phase=upd.phase||'',busy=phase==='downloading'||phase==='installing',checking=!!upd.checking;
  var autoUpdate=ssSettingsLiveToggleVal('sw-auto');
  var downloaded=Number(upd.downloaded)||0,total=Math.max(1,Number(upd.total)||1),frac=Math.max(0,Math.min(1,downloaded/total));
  var updTitle=checking?'正在检查更新…':phase==='downloading'?('正在下载更新 · '+Math.round(frac*100)+'%'):
    phase==='installing'?'正在校验与安装，完成后重新打开…':
    available?('发现新版本 '+(upd.release&&upd.release.version?upd.release.version:'')):
    upd.error?String(upd.error):upd.checked_at?'当前已是最新版本':'尚未检查更新';
  var updBadge='v'+(upd.current||'1.0.33')+' · '+(upd.edition==='core'?'独立插件版':'完整版');
  var hasFeedback=ssSettingsFeedback&&(Date.now()-ssSettingsFeedbackAt)<3500;

  var pad=Math.round(18*s),rowH=Math.round(62*s),secH=Math.round(28*s),segH=Math.round(32*s),btnH=Math.round(32*s),swW=Math.round(42*s),swH=Math.round(24*s);
  var toggleRows=dly?ssDesktopLyricsToggleRows(dly):[];
  var desktopLyricsRows=7+toggleRows.length;
  var estH=ssSettingsTab==='appearance'?Math.round(548*s):ssSettingsTab==='playback'?Math.round(586*s):Math.round(270*s);
  if(ssSettingsTab==='duplicates')estH=(ssDuplicateRows.length+2)*rowH;
  if(ssSettingsTab==='shortcuts')estH=(7+ghActions.length)*rowH+3*secH+Math.round(90*s);
  if(ssSettingsTab==='personal')estH=6*rowH+3*secH;
  if(ssSettingsTab==='playback')estH+=Math.round(236*s);
  if(ssSettingsTab==='desktop_lyrics'&&dly)estH=desktopLyricsRows*rowH+Math.round(16*s);
  SS_SETTINGS_MAX=Math.max(0,estH-viewH);
  ssSettingsScroll=clampPx(ssSettingsScroll,SS_SETTINGS_MAX);
  ssSettingsScrollT=clampPx(ssSettingsScrollT,SS_SETTINGS_MAX);
  var off=Math.round(ssSettingsScroll);

  var layer=ssBeginViewport('settings-list',gr,detailX-4,bodyTop-4,detailW+8,viewH+4);
  var g=layer.gr,y=bodyTop-off;
  function pushHit(box,act,enabled,val,animKey,fromIdx,toIdx){
    if(enabled===false)return;
    var y0=Math.max(bodyTop,box.y0),y1=Math.min(bottom,box.y1);
    var id=ssSettingsControlId(act,val);
    if(y1>y0)HB_SETTINGS.push({id:id,x0:box.x0,y0:y0,x1:box.x1,y1:y1,act:act,val:val,animKey:animKey,fromIdx:fromIdx,toIdx:toIdx});
  }
  function regIfVisible(keys,desc){
    var b=desc.bounds;
    if(b.y>=bodyTop-4&&b.y+b.h<=bottom)ssSettingsRegisterWidget(keys,desc);
  }
  function drawToggleRow(tx,ty,on,disabled,animKey,actId){
    var box=ssDrawToggleSwitch(g,tx,ty,on,disabled,s,animKey,actId);
    pushHit(box,actId,!disabled);
    regIfVisible([animKey,actId],{kind:'toggle',x:tx,y:ty,disabled:disabled,s:s,animKey:animKey,actId:actId,bg:COL.elev,bounds:{x:tx-3,y:ty-3,w:swW+6,h:swH+7}});
  }
  function drawBtnRow(bx,by,bw,bh,label,primary,disabled,actId,bgCol){
    bx=Math.round(bx);by=Math.round(by);bw=Math.round(bw);bh=Math.round(bh);
    var box=ssDrawSettingsActionBtn(g,bx,by,bw,bh,label,primary,disabled,s,actId);
    pushHit(box,actId,!disabled);
    regIfVisible([actId],{kind:'button',x:bx,y:by,w:bw,h:bh,label:label,primary:primary,disabled:disabled,s:s,actId:actId,bg:bgCol||COL.elev,bounds:{x:bx-2,y:by-2,w:bw+4,h:bh+5}});
  }
  function drawSegRow(sx,sy,sw,sh,items,activeVal,animKey){
    ssDrawSegmented(g,sx,sy,sw,sh,items,activeVal,s,pushHit,animKey);
    var keys=[animKey];
    for(var si=0;si<items.length;si++)keys.push(ssSettingsControlId(items[si].act,items[si].val));
    regIfVisible(keys,{kind:'segmented',x:sx,y:sy,w:sw,h:sh,items:items,s:s,animKey:animKey,bg:COL.elev,bounds:{x:sx-2,y:sy-2,w:sw+4,h:sh+5}});
  }
  function drawGroupBox(h){
    if(!isDark&&typeof RGBA==='function')ssFillContinuousRect(g,detailX,y+1,detailW,h,rLg,rLg,RGBA(0,0,0,10));
    ssFillContinuousRect(g,detailX,y,detailW,h,rLg,rLg,COL.elev);
    var boxRim=typeof ssInk==='function'?ssInk(isDark?20:14):COL.line;
    if(typeof strokeRound==='function')strokeRound(g,detailX,y,detailW,h,rLg,1,boxRim);
    var cy=y;y+=h+Math.round(16*s);return cy;
  }
  function drawRow(ry,label,desc,rightW,rowBg){
    var tw=Math.max(40,detailW-pad*2-rightW-Math.round(14*s));
    var paintText=function(tg){
      if(desc){
        tL(tg,label,FONT.pl,COL.text,detailX+pad,ry+Math.round(10*s),tw,Math.round(22*s));
        tL(tg,desc,FONT.plSub,COL.textSecondary||COL.text2,detailX+pad,ry+Math.round(33*s),tw,Math.round(20*s));
      }else tL(tg,label,FONT.pl,COL.text,detailX+pad,ry,tw,rowH);
    };
    if(typeof ssDrawPaneLabels==='function')ssDrawPaneLabels(g,paintText,rowBg||COL.elev);
    else paintText(g);
  }
  function spacingSample(ry,rightW,step){
    if(detailW-pad*2-rightW<286*s)return;
    var sx=detailX+detailW-pad-rightW-86*s,mid=ry+rowH/2;
    for(var i=-1;i<=1;i++){
      var sy=Math.round(mid+i*step*s);
      g.DrawLine(sx,sy,sx+(i?44:60)*s,sy,Math.max(2,Math.round(3*s)),i?COL.text2:COL.accentText||COL.green);
    }
  }
  function drawSep(dy){g.DrawLine(detailX+pad,dy,detailX+detailW-pad,dy,1,COL.line);}

  try{
    function segWidthFor(items,minW,maxRatio){
      var maxLbl=0;
      if(typeof ssMeasureText==='function'){
        for(var mi=0;mi<items.length;mi++){
          var mw=Math.ceil(ssMeasureText(g,items[mi].label,FONT.plSub,segH));
          if(mw>maxLbl)maxLbl=mw;
        }
      }
      var need=maxLbl>0?(maxLbl+Math.round(18*s))*items.length+Math.round(8*s):minW;
      var maxW=Math.max(minW,Math.floor(detailW*(maxRatio||0.62)));
      return Math.min(maxW,Math.max(minW,need));
    }
    var seg3W=segWidthFor([{label:'柔和'},{label:'标准'},{label:'快速'}],Math.round(176*s),0.46);

    if(ssSettingsTab==='appearance'){
      tL(g,'外观',FONT.sect2,COL.text,detailX,y,detailW,secH);
      y+=secH+Math.round(14*s);
      var cardGap=Math.round(18*s),cardW=Math.floor((detailW-cardGap)/2),cardH=Math.round(104*s);
      pushHit(ssDrawAppearanceCard(g,detailX,y,cardW,cardH,'浅色',false,!isDark,s,'appearance-light'),'appearance-light',true);
      regIfVisible(['appearance-light'],{kind:'card',x:detailX,y:y,w:cardW,h:cardH,label:'浅色',darkMode:false,s:s,actId:'appearance-light',bg:COL.base,bounds:{x:detailX-5,y:y-5,w:cardW+10,h:cardH+Math.round(38*s)}});
      var rCardX=detailX+cardW+cardGap,rCardW=detailW-cardW-cardGap;
      pushHit(ssDrawAppearanceCard(g,rCardX,y,rCardW,cardH,'深色',true,isDark,s,'appearance-dark'),'appearance-dark',true);
      regIfVisible(['appearance-dark'],{kind:'card',x:rCardX,y:y,w:rCardW,h:cardH,label:'深色',darkMode:true,s:s,actId:'appearance-dark',bg:COL.base,bounds:{x:rCardX-5,y:y-5,w:rCardW+10,h:cardH+Math.round(38*s)}});
      y+=cardH+Math.round(46*s);

      var g1=drawGroupBox(rowH*5);
      drawRow(g1,'减少动态效果','停用装饰动效并缩短界面过渡',swW);
      drawToggleRow(detailX+detailW-pad-swW,g1+Math.round((rowH-swH)/2),reducedOn,false,'sw-reduced','toggle-reduced-motion');

      drawSep(g1+rowH);
      drawRow(g1+rowH,'列表滚轮速度','调整歌单与曲库每次滚轮滑动距离',seg3W);
      drawSegRow(detailX+detailW-pad-seg3W,g1+rowH+Math.round((rowH-segH)/2),seg3W,segH,[
        {label:'柔和',val:48,act:'wheel-step'},{label:'标准',val:72,act:'wheel-step'},{label:'快速',val:108,act:'wheel-step'}
      ],wheelBucket,'seg-wheel');

      drawSep(g1+rowH*2);
      var densities=['自动','紧凑','标准','宽松'].map(function(label,i){return {label:label,act:'list-density',val:['auto','compact','standard','airy'][i]};});
      var densityW=Math.min(detailW-pad*2-68*s,segWidthFor(densities,Math.round(180*s),.64));
      drawRow(g1+rowH*2,'显示密度',typeof ssListRowHeight==='function'?'列表行高约 '+ssListRowHeight(s)+' px':'',densityW);
      if(typeof ssListRowHeight==='function')spacingSample(g1+rowH*2,densityW,ssListRowHeight(s)/(5*Math.max(1,UISCALE)));
      drawSegRow(detailX+detailW-pad-densityW,g1+rowH*2+Math.round((rowH-segH)/2),densityW,segH,densities,ssSettingsLiveSegVal('seg-density'),'seg-density');
      drawSep(g1+rowH*3);
      var spacing=[{label:'紧凑',val:22,act:'lyric-spacing'},{label:'标准',val:28,act:'lyric-spacing'},{label:'宽松',val:40,act:'lyric-spacing'}];
      drawRow(g1+rowH*3,'歌词行距','右栏和全屏同步生效',seg3W);
      spacingSample(g1+rowH*3,seg3W,5+ssSettingsLiveSegVal('seg-spacing')/4);
      drawSegRow(detailX+detailW-pad-seg3W,g1+rowH*3+Math.round((rowH-segH)/2),seg3W,segH,spacing,ssSettingsLiveSegVal('seg-spacing'),'seg-spacing');
      drawSep(g1+rowH*4);
      var resetW=Math.round(118*s);
      drawRow(g1+rowH*4,'窗口与栏位布局',hasFeedback?ssSettingsFeedback:'恢复默认侧栏宽度与窗口比例，保留歌单与记录',resetW);
      drawBtnRow(detailX+detailW-pad-resetW,g1+rowH*4+Math.round((rowH-btnH)/2),resetW,btnH,'恢复默认布局',false,false,'reset-layout');
    }else if(ssSettingsTab==='playback'){
      tL(g,'播放与音频',FONT.sect2,COL.text,detailX,y,detailW,secH);
      y+=secH+Math.round(14*s);

      if(st.version===1||st.dsp){
        var dsp=st.dsp||{},cf=dsp.available===false?dsp:(dsp.crossfade||{}),eq=dsp.available===false?dsp:(dsp.equalizer||{});
        var dspH=Math.round(204*s),p4=drawGroupBox(dspH);
        var innerX=detailX+pad,innerW=detailW-pad*2;
        var durations=[0,1000,2000,3000,5000],applied=ssSettingsLiveSegVal('seg-crossfade');
        if(applied>0&&durations.indexOf(applied)<0)durations.push(applied);
        var segments=durations.map(function(ms){return {label:ms===1000?'短':ms?(ms/1000)+' 秒':'关闭',act:'crossfade',val:ms};});
        var seg5W=segWidthFor(segments,Math.round(240*s),0.62);
        drawRow(p4,'淡入淡出',cf.available?'短档 1 秒 · 末尾提前叠合下首片头':cf.reason||'等待读取 DSP 状态',cf.available?seg5W:0);
        if(cf.available){
          drawSegRow(detailX+detailW-pad-seg5W,p4+Math.round((rowH-segH)/2),seg5W,segH,segments,applied,'seg-crossfade');
        }
        drawSep(p4+rowH);
        var eqOn=!!(eq.available&&ssSettingsLiveToggleVal('sw-eq')),eqPreset=ssSettingsLiveEqPreset();
        drawRow(p4+rowH,'均衡器',eq.available?(eqOn?'选择下方预设可切换音效':'选择预设会开启均衡器'):eq.reason||'等待读取 DSP 状态',swW);
        drawToggleRow(detailX+detailW-pad-swW,p4+rowH+Math.round((rowH-swH)/2),eqOn,!eq.available,'sw-eq','toggle-eq');
        if(eq.available){
          var gap=Math.round(5*s),pw=Math.floor((innerW-gap*3)/4);
          SS_EQ_CHOICES.forEach(function(choice,i){
            drawBtnRow(innerX+(i%4)*(pw+gap),p4+2*rowH+Math.floor(i/4)*(btnH+gap),pw,btnH,
              choice[0],eqOn&&eqPreset===choice[1],false,'eq-'+choice[1]);
          });
        }
      }
      var p1=drawGroupBox(rowH*2);
      var outW=Math.round(104*s);
      drawRow(p1,'音频输出设备',ssSettingsOutputName||'跟随 foobar2000 当前输出设置',outW);
      drawBtnRow(detailX+detailW-pad-outW,p1+Math.round((rowH-btnH)/2),outW,btnH,'切换设备…',false,false,'output-picker');
      drawSep(p1+rowH);
      drawRow(p1+rowH,'音量滑块上限衰减','适合后端增益较高的设备，限制最大输出电平',seg3W);
      drawSegRow(detailX+detailW-pad-seg3W,p1+rowH+Math.round((rowH-segH)/2),seg3W,segH,[
        {label:'0 dB',val:0,act:'vol-ceil'},{label:'-6 dB',val:-6,act:'vol-ceil'},{label:'-12 dB',val:-12,act:'vol-ceil'}
      ],ceilBucket,'seg-ceil');

      var p2=drawGroupBox(rowH*3);
      var modeItems=[
        {label:'智能随机',val:'smart',act:'playback-mode'},{label:'顺序',val:'0',act:'playback-mode'},
        {label:'列表循环',val:'1',act:'playback-mode'},{label:'单曲',val:'2',act:'playback-mode'}
      ];
      var seg4W=segWidthFor(modeItems,Math.round(268*s),0.64);
      drawRow(p2,'播放模式','切换智能随机或顺序与循环模式',seg4W);
      drawSegRow(detailX+detailW-pad-seg4W,p2+Math.round((rowH-segH)/2),seg4W,segH,modeItems,curMode,'seg-mode');
      drawSep(p2+rowH);
      var stratItems=[
        {label:'整轮不重复',val:'round',act:'shuffle-strategy'},{label:'自由偏好',val:'free',act:'shuffle-strategy'}
      ];
      var seg2W=segWidthFor(stratItems,Math.round(192*s),0.50);
      var cdHint=st&&typeof st.cooldown==='number'&&st.cooldown>0?('冷却 '+st.cooldown+' 首后平滑回归，同歌手防扎堆'):'过冷却间隔后平滑回归抽样，同歌手防扎堆';
      drawRow(p2+rowH,'智能随机策略',curMode!=='smart'?'切换到智能随机后生效':curStrategy==='free'?cdHint:'整轮全覆盖，跨轮边界自动防近距重复与同歌手扎堆',seg2W);
      drawSegRow(detailX+detailW-pad-seg2W,p2+rowH+Math.round((rowH-segH)/2),seg2W,segH,stratItems,curStrategy,'seg-strategy');
      drawSep(p2+rowH*2);
      var prefW=Math.round(112*s);
      drawRow(p2+rowH*2,'二维随机偏好','调节常听/少听与风格相似/跳跃权重',prefW);
      drawBtnRow(detailX+detailW-pad-prefW,p2+rowH*2+Math.round((rowH-btnH)/2),prefW,btnH,'调整偏好…',false,false,'open-preference');

      var p3=drawGroupBox(rowH*2);
      drawRow(p3,'收藏优先加成','已收藏曲目在偏好随机中温和加权，居中时保持纯随机',swW);
      drawToggleRow(detailX+detailW-pad-swW,p3+Math.round((rowH-swH)/2),sigFavOn,false,'sw-sig-fav','toggle-sig-fav');
      drawSep(p3+rowH);
      drawRow(p3+rowH,'聆听评分联动','高完播曲目温和加权，高频切歌仅在样本 ≥ 3 首时温和降权',swW);
      drawToggleRow(detailX+detailW-pad-swW,p3+rowH+Math.round((rowH-swH)/2),sigScoreOn,false,'sw-sig-score','toggle-sig-score');
    }else if(ssSettingsTab==='personal'){
      tL(g,'个人与统计',FONT.sect2,COL.text,detailX,y,detailW,secH);
      y+=secH+Math.round(14*s);
      var pe=drawGroupBox(rowH*2);
      drawRow(pe,'播放历史、收藏与稍后听','在左侧栏显示个人入口，仅保存于本地，不修改音乐文件',swW);
      drawToggleRow(detailX+detailW-pad-swW,pe+Math.round((rowH-swH)/2),personalOn,false,'sw-personal','toggle-personal');
      drawSep(pe+rowH);
      drawRow(pe+rowH,'记录听歌统计','统计有效收听时长与排行，关闭后保留已有记录',swW);
      drawToggleRow(detailX+detailW-pad-swW,pe+rowH+Math.round((rowH-swH)/2),statsOn,false,'sw-stats','toggle-stats');
      var backup=st.backup||{},actionW=Math.min(detailW*.46,Math.round(148*s));
      var backupY=drawGroupBox(rowH*(ssRestoreChoice?3:2));
      drawRow(backupY,'上次备份',ssBackupStamp(backup.last_backup_at)||'暂无备份',actionW);
      drawBtnRow(detailX+detailW-pad-actionW,backupY+(rowH-btnH)/2,actionW,btnH,'备份个人数据…',false,false,'backup-export');
      drawSep(backupY+rowH);
      drawRow(backupY+rowH,'上次恢复',ssBackupStamp(backup.last_restore_at)||'暂无恢复记录',actionW);
      drawBtnRow(detailX+detailW-pad-actionW,backupY+rowH+(rowH-btnH)/2,actionW,btnH,'从备份恢复…',false,false,'backup-choose');
      if(ssRestoreChoice){
        var half=(detailW-pad*3)/2,modeY=backupY+2*rowH+(rowH-btnH)/2;
        drawBtnRow(detailX+pad,modeY,half,btnH,'覆盖恢复',false,false,'backup-overwrite');
        drawBtnRow(detailX+2*pad+half,modeY,half,btnH,'合并收藏与历史',false,false,'backup-merge');
      }
      if(backup.last_backup_path)tL(g,backup.last_backup_path,FONT.plSub,COL.textSecondary||COL.text2,detailX,y,detailW,secH);
      if(ssBackupDetail)tL(g,ssBackupDetail,FONT.plSub,COL.textSecondary||COL.text2,detailX,y+secH,detailW,secH);
    }else if(ssSettingsTab==='desktop_lyrics'){
      if(!dly){
        tL(g,'桌面歌词需要支持此功能的智能随机组件。',FONT.pl,COL.text,detailX,y,detailW,secH);
      }else{
        var dy=drawGroupBox(desktopLyricsRows*rowH),controlRight=detailX+detailW-pad;
        toggleRows.forEach(function(row,i){
          var ry=dy+i*rowH,key='sw-dly-'+row.id;
          if(i)drawSep(ry);
          drawRow(ry,row.label,row.desc,swW);
          drawToggleRow(controlRight-swW,ry+Math.round((rowH-swH)/2),ssSettingsLiveToggleVal(key),false,key,'toggle-dly-'+row.id);
        });
        var modeY=dy+toggleRows.length*rowH,modeW=Math.min(Math.round(detailW*.55),Math.round(234*s));
        var modes=SS_DESKTOP_LYRICS_MODES.map(function(item){return {label:item[1],val:item[0],act:'dly-mode:'+item[0]};});
        drawSep(modeY);
        drawRow(modeY,'显示模式','',modeW);
        drawSegRow(controlRight-modeW,modeY+(rowH-segH)/2,modeW,segH,modes,ssSettingsLiveSegVal('seg-dly-mode'),'seg-dly-mode');
        var stepW=Math.round(36*s),stepGap=Math.round(6*s),stepPair=stepW*2+stepGap;
        function desktopLyricsStepRow(ry,label,detail,field,stem){
          var value=dly[field],bounds=SS_DESKTOP_LYRICS_STEPS[field],btnY=ry+(rowH-btnH)/2;
          drawSep(ry);
          drawRow(ry,label,detail,stepPair);
          drawBtnRow(controlRight-stepPair,btnY,stepW,btnH,'−',false,value<=bounds.min,'dly-'+stem+'-down');
          drawBtnRow(controlRight-stepW,btnY,stepW,btnH,'+',false,value>=bounds.max,'dly-'+stem+'-up');
        }
        desktopLyricsStepRow(modeY+rowH,'字号',dly.font_size+' pt','font_size','font');
        var colorY=modeY+2*rowH,colorGap=Math.round(6*s);
        var colorW=Math.floor((detailW-pad*2-colorGap*2)/3);
        drawSep(colorY);
        drawRow(colorY,'高亮配色','',0);
        SS_DESKTOP_LYRICS_COLORS.forEach(function(item,i){
          drawBtnRow(detailX+pad+(i%3)*(colorW+colorGap),colorY+(1+Math.floor(i/3))*rowH+(rowH-btnH)/2,colorW,btnH,item[1],dly.color_preset===item[0],false,'dly-color-'+item[0]);
        });
        desktopLyricsStepRow(modeY+5*rowH,'时间偏移',(dly.offset_ms>0?'+':'')+(dly.offset_ms/1000)+' 秒','offset_ms','offset');
        var resetY=modeY+6*rowH,resetW=Math.min(Math.round(detailW*.43),Math.round(112*s));
        drawSep(resetY);
        drawRow(resetY,'窗口位置','',resetW);
        drawBtnRow(controlRight-resetW,resetY+(rowH-btnH)/2,resetW,btnH,'重置位置',false,false,'dly-reset-position');
      }
    }else if(ssSettingsTab==='shortcuts'){
      tL(g,'应用内快捷键',FONT.sect2,COL.text,detailX,y,detailW,secH);y+=secH+Math.round(12*s);
      var shortcutsY=drawGroupBox(2*rowH);
      var keyInk=COL.textSecondary||COL.text2;
      function shortcutRow(ry,name,key){
        var keyW=Math.min(detailW*.42,142*s);
        drawRow(ry,name,'',keyW);
        var kbW=Math.min(keyW,Math.max(Math.round(58*s),Math.ceil(ssMeasureText(g,key,FONT.plSub,Math.round(24*s)))+Math.round(20*s))),kbH=Math.round(24*s);
        var kbX=detailX+detailW-pad-kbW,kbY=ry+Math.round((rowH-kbH)/2),kbR=Math.max(4,Math.round(6*s));
        ssFillContinuousRect(g,kbX,kbY,kbW,kbH,kbR,kbR,isDark?COL.button:COL.base);
        if(typeof strokeRound==='function')strokeRound(g,kbX,kbY,kbW,kbH,kbR,1,COL.line);
        tC(g,key,FONT.plSub,keyInk,kbX,kbY,kbW,kbH);
      }
      shortcutRow(shortcutsY,'收藏或取消收藏当前曲','Ctrl+L');
      drawSep(shortcutsY+rowH);
      shortcutRow(shortcutsY+rowH,'播放 / 暂停','Space');
      tL(g,'foobar2000 快捷键',FONT.sect2,COL.text,detailX,y,detailW,secH);y+=secH+Math.round(12*s);
      var bindings=st.shortcuts||[],bindingsY=drawGroupBox(rowH*4);
      ['收藏或取消收藏当前曲','加入或移出稍后听','切换整轮 / 自由偏好'].forEach(function(label,i){
        var binding=bindings.find(function(entry){return Number(entry.id)===12+i;})||{};
        var ry=bindingsY+i*rowH,keyW=Math.min(detailW*.48,200*s),keyX=detailX+detailW-pad-keyW;
        if(i>0)drawSep(ry);
        drawRow(ry,binding.label||label,'',keyW);
        if(binding.key&&binding.local_key===undefined&&binding.global_key===undefined){
          tL(g,'范围未知  '+binding.key,FONT.plSub,keyInk,keyX,ry,keyW,rowH);
        }else{
          tL(g,'应用内  '+(binding.local_key||'未绑定'),FONT.plSub,keyInk,keyX,ry,keyW,rowH/2);
          tL(g,'全局  '+(binding.global_key||'未绑定'),FONT.plSub,keyInk,keyX,ry+rowH/2,keyW,rowH/2);
        }
      });
      drawSep(bindingsY+3*rowH);
      drawBtnRow(detailX+pad,bindingsY+3*rowH+(rowH-btnH)/2,148*s,btnH,'打开快捷键设置',false,false,'open-shortcuts');

      tL(g,'后台全局快捷键',FONT.sect2,COL.text,detailX,y,detailW,secH);y+=secH+Math.round(12*s);
      var ghEnabled=ssSettingsLiveToggleVal('sw-global-hotkeys');
      var ghY=drawGroupBox(rowH*(1+ghActions.length));
      drawRow(ghY,'启用后台全局快捷键','切到其他应用或最小化时也能响应；点击右侧按键可改为 Ctrl+L 等任意组合',swW);
      drawToggleRow(detailX+detailW-pad-swW,ghY+Math.round((rowH-swH)/2),ghEnabled,false,'sw-global-hotkeys','toggle-global-hotkeys');
      for(var gi=0;gi<ghActions.length;gi++){
        var ga=ghActions[gi],gry=ghY+(gi+1)*rowH;
        var capturing=ssShortcutCapture===ga.id;
        var hasKey=!!(ga.key&&String(ga.key).length);
        var clearW=hasKey&&!capturing?Math.round(54*s):0,gapBtn=clearW?Math.round(8*s):0;
        var pillLabel=capturing?'请按下快捷键…':(hasKey?String(ga.key):'未设置');
        var pillW=Math.min(Math.round(detailW*.36),Math.max(Math.round(112*s),Math.ceil(ssMeasureText(g,pillLabel,FONT.pl,btnH))+Math.round(28*s)));
        var rightNeed=pillW+gapBtn+clearW;
        var subText=capturing?'按下组合键保存，Backspace 清除，Esc 取消'
          :(ga.error?String(ga.error)
          :(hasKey?(ghEnabled?(ga.registered?'全局生效中':'等待注册'):'已暂停（总开关关闭）'):'点击右侧设置后台快捷键'));
        drawSep(gry);
        if(ga.error&&!capturing){
          var twErr=Math.max(40,detailW-pad*2-rightNeed-Math.round(14*s));
          var paintErr=function(tg){
            tL(tg,ga.label||ga.id,FONT.pl,COL.text,detailX+pad,gry+Math.round(10*s),twErr,Math.round(22*s));
            tL(tg,subText,FONT.plSub,COL.danger||COL.red||keyInk,detailX+pad,gry+Math.round(33*s),twErr,Math.round(20*s));
          };
          if(typeof ssDrawPaneLabels==='function')ssDrawPaneLabels(g,paintErr,COL.elev);
          else paintErr(g);
        }else{
          drawRow(gry,ga.label||ga.id,subText,rightNeed);
        }
        var pillX=detailX+detailW-pad-rightNeed,btnY=gry+Math.round((rowH-btnH)/2);
        drawBtnRow(pillX,btnY,pillW,btnH,pillLabel,capturing,false,'capture-hotkey:'+ga.id);
        if(clearW){
          drawBtnRow(pillX+pillW+gapBtn,btnY,clearW,btnH,'清除',false,false,'clear-hotkey:'+ga.id);
        }
      }
    }else if(ssSettingsTab==='duplicates'){
      tL(g,'重复文件体检',FONT.sect2,COL.text,detailX,y,detailW,secH);
      y+=secH+Math.round(14*s);
      var scanW=Math.round(108*s),head=drawGroupBox(rowH);
      drawRow(head,'曲库体检',ssDuplicateRows.length?'':ssDuplicateStatus,scanW);
      drawBtnRow(detailX+detailW-pad-scanW,head+(rowH-btnH)/2,scanW,btnH,'重新检查',false,ssDuplicateLoading,'scan-duplicates');
      var first=Math.max(0,Math.floor((bodyTop-y)/rowH)),end=Math.min(ssDuplicateRows.length,Math.ceil((bottom-y)/rowH));
      for(var di=first;di<end;di++){
        var row=ssDuplicateRows[di],ry=y+di*rowH;
        if(row.group){
          drawRow(ry,row.group.title,row.group.artist+' · '+fmtTime(row.group.duration||0),0,COL.base);
        }else{
          var item=row.copy,bw=Math.round(Math.min(100*s,detailW*.18)),gapX=Math.round(5*s);
          var meta=item.format+' · 播放 '+(item.play_count||0)+' 次'+(item.shared_file?' · 共享文件 / 分轨':'');
          drawRow(ry,item.path,meta,bw*2+gapX,COL.base);
          var bx=Math.round(detailX+detailW-pad-2*bw-gapX),by=Math.round(ry+(rowH-btnH)/2);
          drawBtnRow(bx,by,bw,btnH,'定位文件',false,false,'locate-'+di,COL.base);
          drawBtnRow(bx+bw+gapX,by,bw,btnH,'移入回收站',false,false,'recycle-'+di,COL.base);
        }
      }
    }else if(ssSettingsTab==='updates'){
      tL(g,'软件更新',FONT.sect2,COL.text,detailX,y,detailW,secH);
      y+=secH+Math.round(14*s);
      var heroH=Math.round((phase==='downloading'?172:150)*s);
      var u1=drawGroupBox(heroH);
      var pillH=Math.round(24*s),pillW=Math.min(detailW-pad*2,Math.max(Math.round(134*s),Math.ceil(ssMeasureText(g,updBadge,FONT.plSub,pillH))+Math.round(24*s)));
      if(typeof ssFillCapsule==='function'){
        ssFillCapsule(g,detailX+pad,u1+pad,pillW,pillH,COL.base);
        if(typeof ssStrokeCapsule==='function')ssStrokeCapsule(g,detailX+pad,u1+pad,pillW,pillH,1,COL.line);
      }else ssFillContinuousRect(g,detailX+pad,u1+pad,pillW,pillH,pillH/2,pillH/2,COL.base);
      tC(g,updBadge,FONT.plSub,COL.textSecondary||COL.text2,detailX+pad,u1+pad,pillW,pillH);

      tL(g,updTitle,FONT.sect2,COL.text,detailX+pad,u1+pad+pillH+Math.round(10*s),detailW-pad*2,Math.round(28*s));
      tL(g,'仅读取本仓库 GitHub 公开发布，安装前自动校验并备份配置。',FONT.plSub,COL.textSecondary||COL.text2,detailX+pad,u1+pad+pillH+Math.round(40*s),detailW-pad*2,Math.round(20*s));
      if(phase==='downloading'){
        var barY=u1+pad+pillH+Math.round(68*s),barH=Math.round(6*s),barW=detailW-pad*2;
        if(typeof ssFillCapsule==='function'){
          ssFillCapsule(g,detailX+pad,barY,barW,barH,COL.seekbg);
          ssFillCapsule(g,detailX+pad,barY,Math.max(barH,Math.round(barW*frac)),barH,COL.green);
        }else{
          ssFillContinuousRect(g,detailX+pad,barY,barW,barH,barH/2,barH/2,COL.seekbg);
          ssFillContinuousRect(g,detailX+pad,barY,Math.max(barH,Math.round(barW*frac)),barH,barH/2,barH/2,COL.green);
        }
      }
      var actY=u1+heroH-pad-btnH,chkW=Math.round(100*s),insW=Math.round(112*s);
      if(available){
        drawBtnRow(detailX+pad,actY,insW,btnH,busy?'正在更新…':'更新并重启',true,busy||checking,'update-install');
        drawBtnRow(detailX+pad+insW+Math.round(10*s),actY,chkW,btnH,'立即检查',false,busy||checking,'update-check');
      }else{
        drawBtnRow(detailX+pad,actY,chkW,btnH,checking?'检查中…':'立即检查',true,busy||checking,'update-check');
      }

      var u2=drawGroupBox(rowH);
      drawRow(u2,'启动时自动检查更新','后台读取发布信息，不会打断当前播放',swW);
      drawToggleRow(detailX+detailW-pad-swW,u2+Math.round((rowH-swH)/2),autoUpdate,false,'sw-auto','toggle-auto-update');
    }else{
      tL(g,'高级',FONT.sect2,COL.text,detailX,y,detailW,secH);
      y+=secH+Math.round(14*s);
      var a1=drawGroupBox(rowH*(wide?3:4));
      var advW=Math.round(132*s);
      drawRow(a1,'音乐库监控目录','添加或管理 foobar2000 扫描的本地音乐文件夹',advW);
      drawBtnRow(detailX+detailW-pad-advW,a1+Math.round((rowH-btnH)/2),advW,btnH,'配置目录…',false,false,'library-configure');
      drawSep(a1+rowH);
      drawRow(a1+rowH,'foobar2000 原生设置','管理组件、DSP、快捷键、格式转换器与切回原版界面',advW);
      drawBtnRow(detailX+detailW-pad-advW,a1+rowH+Math.round((rowH-btnH)/2),advW,btnH,'打开原生设置…',false,false,'native-settings');
      drawSep(a1+2*rowH);
      drawRow(a1+2*rowH,'全局快捷键','管理可在其他应用中使用的按键',advW);
      drawBtnRow(detailX+detailW-pad-advW,a1+2*rowH+(rowH-btnH)/2,advW,btnH,'配置全局快捷键',false,false,'open-shortcuts');
      if(!wide){
        drawSep(a1+3*rowH);
        drawRow(a1+3*rowH,'曲库体检','按标题、歌手和时长检查副本',advW);
        drawBtnRow(detailX+detailW-pad-advW,a1+3*rowH+(rowH-btnH)/2,advW,btnH,'重复文件体检',false,false,'open-duplicates');
      }
    }
  }finally{layer.finish();}
  drawScrollbar(gr,r.x+r.w-10,bodyTop,viewH,ssSettingsScroll,SS_SETTINGS_MAX,viewH,estH,[r.x,bodyTop,r.x+r.w,bottom]);
}
function ssSettingsMouseDown(x,y){
  if(view!=='settings')return false;
  var b=hit(HB_SETTINGS,x,y);
  if(!b)return false;
  var id=b.id||b.act;
  ssSettingsDown=id;
  ssSettingsAnimStart('p-'+id,ssSettingsAnimVal('p-'+id,0),1,80);
  if(!ssSettingsQueueWidgets([id]))ssSettingsRepaint();
  return true;
}
function ssSettingsClick(x,y){
  if(view!=='settings')return false;
  var wasDown=ssSettingsDown;ssSettingsDown='';
  if(wasDown)ssSettingsAnimStart('p-'+wasDown,ssSettingsAnimVal('p-'+wasDown,1),0,95);
  var b=hit(HB_SETTINGS,x,y);
  if(!b){if(wasDown&&!ssSettingsQueueWidgets([wasDown]))ssSettingsRepaint();return false;}
  var id=b.id||b.act,dirtyKeys=wasDown&&wasDown!==id?[wasDown,id]:[id];
  var st=typeof ssState!=='undefined'&&ssState?ssState:{};
  if(b.act==='back'){
    ssShortcutCapture='';
    if(typeof applyKeyMode==='function')applyKeyMode();
    ssSettingsAnimStop();
    view=typeof ssSettingsBackView==='string'&&ssSettingsBackView?ssSettingsBackView:'home';
    if(typeof ssWebOrigin!=='undefined'&&ssWebOrigin.indexOf('settings:')===0)ssWebResume();
    repaintAll();return true;
  }
  if(b.act==='tab'){
    ssShortcutCapture='';
    if(typeof applyKeyMode==='function')applyKeyMode();
    var prevIdx=ssSettingsAnimVal('tab',ssSettingsTabIndex(ssSettingsTab)),nextIdx=ssSettingsTabIndex(b.val);
    if(typeof ssDropTransition==='function')ssDropTransition();
    ssSettingsTab=b.val;ssSettingsScroll=ssSettingsScrollT=0;
    ssSettingsAnimStart('tab',prevIdx,nextIdx,165);
    ssRestoreChoice=false;
    if(b.val==='playback'){ssRefreshSettingsOutput();if(st.version===1)ssSend('dsp_state');}
    if(b.val==='duplicates')ssScanDuplicates();
    ssSettingsRepaint();return true;
  }
  if(b.act.indexOf('toggle-dly-')===0){
    var toggleId=b.act.slice(11),toggleKey='sw-dly-'+toggleId;
    var before=ssSettingsLiveToggleVal(toggleKey);
    ssDesktopLyricsToggle(SS_DESKTOP_LYRICS_TOGGLE_FIELDS[toggleId]);
    var after=ssSettingsLiveToggleVal(toggleKey);
    if(before!==after)ssSettingsAnimStart(toggleKey,ssSettingsAnimVal(toggleKey,before?1:0),after?1:0,110);
    if(!ssSettingsQueueWidgets(dirtyKeys))ssSettingsRepaint();
    return true;
  }
  if(b.act.indexOf('dly-')===0){
    var step=b.act.match(/^dly-(font|offset)-(up|down)$/);
    if(step)ssDesktopLyricsStep(step[1]==='font'?'font_size':'offset_ms',step[2]==='up'?1:-1);
    else if(b.act.indexOf('dly-mode:')===0)ssSend('desktop_lyrics',{mode:b.val});
    else if(b.act.indexOf('dly-color-')===0)ssSend('desktop_lyrics',{color_preset:b.act.slice(10)});
    else if(b.act==='dly-reset-position')ssSend('desktop_lyrics',{reset_position:true});
    if(!ssSettingsQueueWidgets(dirtyKeys))ssSettingsRepaint();
    return true;
  }
  if(b.act==='toggle-global-hotkeys'){
    ssShortcutCapture='';
    if(typeof applyKeyMode==='function')applyKeyMode();
    var gOn=ssSettingsLiveToggleVal('sw-global-hotkeys');
    var gLive=ssSettingsAnimVal('sw-global-hotkeys',gOn?1:0),gNext=!gOn;
    ssSettingsSetPending('sw-global-hotkeys',gNext);
    ssSettingsAnimStart('sw-global-hotkeys',gLive,gNext?1:0,175);
    ssSend('global_hotkeys',{enabled:gNext});
    if(!ssSettingsQueueWidgets(['sw-global-hotkeys']))ssSettingsRepaint();return true;
  }
  if(b.act.indexOf('capture-hotkey:')===0){
    var targetAct=b.act.slice(15);
    ssShortcutCapture=ssShortcutCapture===targetAct?'':targetAct;
    if(typeof applyKeyMode==='function')applyKeyMode();
    ssSettingsRepaint();return true;
  }
  if(b.act.indexOf('clear-hotkey:')===0){
    ssShortcutCapture='';
    if(typeof applyKeyMode==='function')applyKeyMode();
    ssSend('global_hotkeys',{action:b.act.slice(13),key:''});
    ssSettingsRepaint();return true;
  }
  if(b.act==='open-shortcuts'){
    ssSettingsTab='shortcuts';ssSettingsScroll=ssSettingsScrollT=0;
    ssSend('open_shortcuts');ssSettingsRepaint();return true;
  }
  if(b.act==='open-duplicates'){
    ssSettingsTab='duplicates';ssSettingsScroll=ssSettingsScrollT=0;ssScanDuplicates();ssSettingsRepaint();return true;
  }
  if(b.act==='scan-duplicates'){ssScanDuplicates();ssSettingsRepaint();return true;}
  if(/^(locate|recycle)-\d+$/.test(b.act)){
    var copyRow=ssDuplicateRows[Number(b.act.split('-')[1])],copy=copyRow&&copyRow.copy;
    if(copy&&copy.track_id){
      if(b.act.indexOf('locate-')===0){
        ssSend('open_folder',{track_id:copy.track_id,path:copy.path});
        if(!ssSettingsQueueWidgets(dirtyKeys))ssSettingsRepaint();
      }else{
        ssRecyclePrepare(copy.track_id);
        confirmDel.shared_file=copy.shared_file===true;
        ssSettingsRepaint();
      }
    }else if(!ssSettingsQueueWidgets(dirtyKeys))ssSettingsRepaint();
    return true;
  }
  if(b.act==='backup-choose'){ssRestoreChoice=!ssRestoreChoice;ssSettingsRepaint();return true;}
  if(b.act==='backup-export'||b.act==='backup-overwrite'||b.act==='backup-merge'){
    ssSettingsBackup(b.act==='backup-export'?'':b.act.slice(7));ssSettingsRepaint();return true;
  }
  if(b.act==='crossfade'||b.act==='toggle-eq'||b.act.indexOf('eq-')===0){
    var dsp=st.dsp||{},patch;
    if(dsp.available===false){if(!ssSettingsQueueWidgets(dirtyKeys))ssSettingsRepaint();return true;}
    if(b.act==='crossfade'&&dsp.crossfade&&dsp.crossfade.available){
      var nextMs=Number(b.val)||0;
      patch={crossfade:nextMs>0?{enabled:true,duration_ms:nextMs}:{enabled:false}};
      if(b.toIdx!==undefined){
        var cfWidget=ssSettingsWidgets['seg-crossfade'],curCfVal=ssSettingsLiveSegVal('seg-crossfade');
        var curCfIdx=b.fromIdx!==undefined?b.fromIdx:0;
        if(cfWidget&&cfWidget.items){
          for(var ci=0;ci<cfWidget.items.length;ci++)if(cfWidget.items[ci].val===curCfVal){curCfIdx=ci;break;}
        }
        var liveCf=ssSettingsAnimVal('seg-crossfade',curCfIdx);
        ssSettingsAnimStart('seg-crossfade',liveCf,b.toIdx,180);
      }
      ssSettingsSetPending('seg-crossfade',nextMs);
      dirtyKeys.push('seg-crossfade');
    }else if(b.act!=='crossfade'&&dsp.equalizer&&dsp.equalizer.available){
      var prevOn=ssSettingsLiveToggleVal('sw-eq'),prevPreset=ssSettingsLiveEqPreset();
      var nextOn=b.act==='toggle-eq'?!prevOn:true;
      var nextPreset=b.act==='toggle-eq'?(prevPreset||'flat'):b.act.slice(3);
      patch={equalizer:nextOn?{enabled:true,preset:nextPreset}:{enabled:false}};
      ssSettingsSetPending('sw-eq',nextOn);
      if(nextOn)ssSettingsSetPending('eq-preset',nextPreset);
      if(prevOn!==nextOn){
        ssSettingsAnimStart('sw-eq',ssSettingsAnimVal('sw-eq',prevOn?1:0),nextOn?1:0,175);
        dirtyKeys.push('sw-eq');
      }
      if(b.act==='toggle-eq'){
        if(prevPreset){
          ssSettingsAnimStart('a-eq-'+prevPreset,ssSettingsAnimVal('a-eq-'+prevPreset,prevOn?1:0),nextOn?1:0,165);
          dirtyKeys.push('eq-'+prevPreset);
        }
      }else{
        if(prevOn&&prevPreset&&prevPreset!==nextPreset){
          ssSettingsAnimStart('a-eq-'+prevPreset,ssSettingsAnimVal('a-eq-'+prevPreset,1),0,165);
          dirtyKeys.push('eq-'+prevPreset);
        }
        ssSettingsAnimStart('a-eq-'+nextPreset,ssSettingsAnimVal('a-eq-'+nextPreset,prevOn&&prevPreset===nextPreset?1:0),1,165);
        dirtyKeys.push('eq-'+nextPreset);
      }
    }
    if(!ssSettingsQueueWidgets(dirtyKeys))ssSettingsRepaint();
    if(patch)ssSend('dsp_update',patch,function(reply){
      if(reply&&reply.ok){
        if(reply.dsp&&typeof ssState!=='undefined'&&ssState)ssState.dsp=reply.dsp;
      }else{
        delete ssSettingsPending['seg-crossfade'];
        delete ssSettingsPending['sw-eq'];
        delete ssSettingsPending['eq-preset'];
        ssSettingsAnimCancel('seg-crossfade');
        ssSettingsAnimCancel('sw-eq');
        Object.keys(ssSettingsAnim).forEach(function(k){if(k.indexOf('a-eq-')===0)ssSettingsAnimCancel(k);});
        ssSettingsRepaint();
      }
    });
    return true;
  }
  if(b.animKey&&b.fromIdx!==undefined&&b.toIdx!==undefined){
    var liveIdx=ssSettingsAnimVal(b.animKey,b.fromIdx);
    ssSettingsAnimStart(b.animKey,liveIdx,b.toIdx,180);
    dirtyKeys.push(b.animKey);
  }
  if(b.act==='appearance-light'){ssSend('theme_appearance',{appearance:'light'});if(!ssSettingsQueueWidgets(dirtyKeys))ssSettingsRepaint();return true;}
  if(b.act==='appearance-dark'){ssSend('theme_appearance',{appearance:'dark'});if(!ssSettingsQueueWidgets(dirtyKeys))ssSettingsRepaint();return true;}
  if(b.act==='toggle-reduced-motion'){
    var curR=typeof ssReducedMotion!=='undefined'&&ssReducedMotion?1:0;
    var liveR=ssSettingsAnimVal('sw-reduced',curR),nextR=curR?0:1;
    if(typeof ssReducedMotion!=='undefined'){ssReducedMotion=!ssReducedMotion;try{window.SetProperty('SmartShuffle: reduce motion',ssReducedMotion);}catch(e){}}
    if(typeof ssFadeStart!=='undefined')ssFadeStart=0;
    if(nextR){ssSettingsAnimStop();}
    else ssSettingsAnimStart('sw-reduced',liveR,0,175);
    if(!ssSettingsQueueWidgets(['sw-reduced']))ssSettingsRepaint();
    return true;
  }
  if(b.act==='list-density'||b.act==='lyric-spacing'){
    var density=b.act==='list-density';
    if(density)ssRowDensity=b.val;
    else{ssLyricGap=b.val;lySnap=true;}
    try{window.SetProperty('SmartShuffle: '+(density?'list density':'lyric spacing'),b.val);}catch(e){}
    if(typeof ssInvalidateRowRasters==='function')ssInvalidateRowRasters();
    repaintAll();return true;
  }
  if(b.act==='wheel-step'){
    WHEEL_PX=b.val;
    try{window.SetProperty('Scrolling: wheel step (px)',WHEEL_PX);}catch(e){}
    if(!ssSettingsQueueWidgets(dirtyKeys))ssSettingsRepaint();return true;
  }
  if(b.act==='vol-ceil'){
    VOL_CEIL=b.val;
    try{window.SetProperty('Playback: output ceiling (dB below max)',VOL_CEIL);}catch(e){}
    if(!ssSettingsQueueWidgets(dirtyKeys))ssSettingsRepaint();return true;
  }
  if(b.act==='output-picker'){
    ssSettingsAnimCancel('p-'+id);
    if(typeof ssDropSceneImage==='function')ssDropSceneImage();
    if(typeof ssShowOutputs==='function'){ssShowOutputs(b.x0,b.y1,b);return true;}
  }
  if(b.act==='playback-mode'){
    ssSettingsSetPending('seg-mode',String(b.val));
    if(b.val==='smart')ssSend('playback_mode',{mode:'smart'});
    else ssSend('playback_mode',{mode:'native',order:Number(b.val)||0});
    if(!ssSettingsQueueWidgets(dirtyKeys))ssSettingsRepaint();return true;
  }
  if(b.act==='shuffle-strategy'){
    ssSettingsSetPending('seg-strategy',String(b.val));
    ssSend('shuffle_strategy',{strategy:String(b.val)});
    if(!ssSettingsQueueWidgets(dirtyKeys))ssSettingsRepaint();return true;
  }
  if(b.act==='toggle-sig-fav'){
    var fOn=ssSettingsLiveToggleVal('sw-sig-fav');
    var fLive=ssSettingsAnimVal('sw-sig-fav',fOn?1:0),fNext=!fOn;
    ssSettingsSetPending('sw-sig-fav',fNext);
    ssSettingsAnimStart('sw-sig-fav',fLive,fNext?1:0,175);
    ssSend('preference_signals',{favorites:fNext});
    if(!ssSettingsQueueWidgets(['sw-sig-fav']))ssSettingsRepaint();return true;
  }
  if(b.act==='toggle-sig-score'){
    var lOn=ssSettingsLiveToggleVal('sw-sig-score');
    var lLive=ssSettingsAnimVal('sw-sig-score',lOn?1:0),lNext=!lOn;
    ssSettingsSetPending('sw-sig-score',lNext);
    ssSettingsAnimStart('sw-sig-score',lLive,lNext?1:0,175);
    ssSend('preference_signals',{listening:lNext});
    if(!ssSettingsQueueWidgets(['sw-sig-score']))ssSettingsRepaint();return true;
  }
  if(b.act==='open-preference'){
    ssSettingsAnimCancel('p-'+id);
    if(typeof ssDropSceneImage==='function')ssDropSceneImage();
    if(typeof ssOpen==='function'){ssOpen();return true;}
  }
  if(b.act==='reset-layout'){
    ssSend('reset_layout');
    ssSettingsFeedback='已恢复默认布局';ssSettingsFeedbackAt=Date.now();
    repaintAll();return true;
  }
  if(b.act==='toggle-personal'){
    var pOn=ssSettingsLiveToggleVal('sw-personal');
    var pLive=ssSettingsAnimVal('sw-personal',pOn?1:0),pNext=!pOn;
    ssSettingsSetPending('sw-personal',pNext);
    ssSettingsAnimStart('sw-personal',pLive,pNext?1:0,175);
    ssSend('personal_config',{enabled:pNext});
    if(!ssSettingsQueueWidgets(['sw-personal']))ssSettingsRepaint();return true;
  }
  if(b.act==='toggle-stats'){
    var sOn=ssSettingsLiveToggleVal('sw-stats');
    var sLive=ssSettingsAnimVal('sw-stats',sOn?1:0),sNext=!sOn;
    ssSettingsSetPending('sw-stats',sNext);
    ssSettingsAnimStart('sw-stats',sLive,sNext?1:0,175);
    ssSend('listening_stats_config',{enabled:sNext});
    if(!ssSettingsQueueWidgets(['sw-stats']))ssSettingsRepaint();return true;
  }
  if(b.act==='update-check'){ssSend('update_check');if(!ssSettingsQueueWidgets(dirtyKeys))ssSettingsRepaint();return true;}
  if(b.act==='update-install'){ssSend('update_install');if(!ssSettingsQueueWidgets(dirtyKeys))ssSettingsRepaint();return true;}
  if(b.act==='toggle-auto-update'){
    var aOn=ssSettingsLiveToggleVal('sw-auto');
    var aLive=ssSettingsAnimVal('sw-auto',aOn?1:0),aNext=!aOn;
    ssSettingsSetPending('sw-auto',aNext);
    ssSettingsAnimStart('sw-auto',aLive,aNext?1:0,175);
    ssSend('update_config',{automatic:aNext});
    if(!ssSettingsQueueWidgets(['sw-auto']))ssSettingsRepaint();return true;
  }
  if(b.act==='library-configure'){try{fb.RunMainMenuCommand('Library/Configure');}catch(e){ssSend('settings');}if(!ssSettingsQueueWidgets(dirtyKeys))ssSettingsRepaint();return true;}
  if(b.act==='native-settings'){ssSend('settings');if(!ssSettingsQueueWidgets(dirtyKeys))ssSettingsRepaint();return true;}
  if(!ssSettingsQueueWidgets(dirtyKeys))ssSettingsRepaint();
  return true;
}
