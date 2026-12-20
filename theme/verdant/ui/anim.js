/* verdant/ui/anim.js -- unified 16ms dt-driven animation manager (damped spring & cubic-bezier).
   Loaded after ui/motion.js and before views/* so every view and motion layer shares one timer and
   zone-scoped repaint scheduler without ever invalidating row rasters during motion. */

/* Request <=8ms so Windows' 15.625ms timer quantum never rounds up to 31.25ms; all physics use real dt. */
var SS_ANIM_MS=8;
var ssAnimMap=Object.create(null);
var ssAnimCount=0;
var ssAnimTimer=null;
var ssAnimLast=0;
var ssAnimCallbacks=Object.create(null);
var ssAnimCallbackCount=0;
var ssAnimSprings=Object.create(null);

function ssAnimEnabled(){
  if(typeof ssReducedMotion!=='undefined'&&ssReducedMotion)return false;
  try{
    if(typeof window!=='undefined'&&window&&typeof window.GetProperty==='function'){
      var v=window.GetProperty('Display: animations',1);
      if(v===0||v===false||v==='0')return false;
    }
  }catch(e){}
  return true;
}

/* Exact cubic-bezier(0.25, 0.1, 0.25, 1.0) -- Apple standard ease curve. */
function ssAnimEaseCurve(u){
  if(u<=0)return 0;
  if(u>=1)return 1;
  var cx=0.75,bx=-0.75,ax=1.0; // x(t) = ((ax*t + bx)*t + cx)*t for P1x=0.25, P2x=0.25
  var t=u;
  for(var i=0;i<5;i++){
    var x=((ax*t+bx)*t+cx)*t-u;
    var dx=(3*ax*t+2*bx)*t+cx;
    if(Math.abs(x)<1e-6||Math.abs(dx)<1e-6)break;
    t-=x/dx;
    if(t<0)t=0;else if(t>1)t=1;
  }
  var cy=0.3,by=2.4,ay=-1.7; // y(t) for P1y=0.1, P2y=1.0: 3*0.1=0.3, 3*(1-0.1)-0.3=2.4, 1-2.4-0.3=-1.7
  return ((ay*t+by)*t+cy)*t;
}

/* Advance displacement and velocity together so an interrupted spring keeps its momentum. */
function ssAnimAdvanceSpring(state,target,dt,omega,damping){
  var d=state.value-target,v=state.velocity;
  if(damping>0&&damping<1){
    var decay=omega*damping,wd=omega*Math.sqrt(1-damping*damping);
    var exp=Math.exp(-decay*dt),cos=Math.cos(wd*dt),sin=Math.sin(wd*dt)/wd;
    state.value=target+exp*(d*cos+(v+decay*d)*sin);
    state.velocity=exp*(v*cos-(decay*v+omega*omega*d)*sin);
  }else{
    var exp=Math.exp(-omega*dt),coeff=v+omega*d;
    state.value=target+(d+coeff*dt)*exp;
    state.velocity=(v-omega*coeff*dt)*exp;
  }
}

/* Exact closed-form critically-damped spring step (unconditionally stable for any dt).
   omega = natural angular frequency in rad/s (default 18 -> ~220ms settle, zero overshoot). */
function ssAnimStepSpring(key,current,target,dtMs,omega,epsilon){
  omega=omega||18;
  epsilon=epsilon===undefined?0.35:epsilon;
  var st=ssAnimSprings[key];
  if(!ssAnimEnabled()){
    delete ssAnimSprings[key];
    return {value:target,velocity:0,done:true};
  }
  if(!st){st=ssAnimSprings[key]={value:current,velocity:0};}
  else if(Math.abs(st.value-current)>1.5){
    // External snap/clamp occurred (e.g. view switch or drag sync); re-sync position cleanly.
    st.value=current;st.velocity=0;
  }
  // A wheel reversal or a snap must not carry momentum into the wrong row.
  if(key.indexOf('scroll:')===0&&(target-current)*st.velocity<=0){
    st.velocity=0;st.value=current;
  }
  var d=st.value-target;
  if(Math.abs(d)<epsilon&&Math.abs(st.velocity)<epsilon*2){
    delete ssAnimSprings[key];
    return {value:target,velocity:0,done:true};
  }
  ssAnimAdvanceSpring(st,target,Math.max(0,dtMs/1000),omega,1);
  var nextVal=st.value,nextVel=st.velocity;
  if(Math.abs(nextVal-target)<epsilon&&Math.abs(nextVel)<epsilon*2){
    delete ssAnimSprings[key];
    return {value:target,velocity:0,done:true};
  }
  return {value:nextVal,velocity:nextVel,done:false};
}

function ssAnimResetSpring(key){
  if(key)delete ssAnimSprings[key];
  else ssAnimSprings=Object.create(null);
}

function ssAnimStartTimer(){
  if(ssAnimTimer)return;
  ssAnimLast=Date.now();
  ssAnimTimer=window.SetInterval(ssAnimTick,SS_ANIM_MS);
}

function ssAnimStopTimer(){
  if(ssAnimTimer){window.ClearInterval(ssAnimTimer);ssAnimTimer=null;}
}

function ssAnimActiveCount(){return ssAnimCount+ssAnimCallbackCount;}

function ssAnimHas(key){return !!ssAnimMap[key];}

function ssAnimGet(key,fallback){
  var entry=ssAnimMap[key];
  if(entry)return entry.value;
  var sp=ssAnimSprings[key];
  if(sp)return sp.value;
  return fallback;
}

function ssAnimCancel(key){
  if(ssAnimMap[key]){delete ssAnimMap[key];ssAnimCount--;}
  if(ssAnimCallbacks[key]){delete ssAnimCallbacks[key];ssAnimCallbackCount--;}
  delete ssAnimSprings[key];
  if(ssAnimActiveCount()<=0)ssAnimStopTimer();
}

function ssAnimStopAll(){
  ssAnimMap=Object.create(null);ssAnimCount=0;
  ssAnimCallbacks=Object.create(null);ssAnimCallbackCount=0;
  ssAnimSprings=Object.create(null);
  ssAnimStopTimer();
}

/* Register a custom dt callback (e.g. scrollTick / lyTick / marquee) on the single 16ms clock. */
function ssAnimRegister(key,fn){
  if(!fn)return;
  if(!ssAnimCallbacks[key])ssAnimCallbackCount++;
  ssAnimCallbacks[key]=fn;
  ssAnimStartTimer();
}

function ssAnimUnregister(key){
  ssAnimCancel(key);
}

/* Animate key toward target using an optionally underdamped spring. */
function ssAnimSpring(key,target,opts){
  opts=opts||{};
  var cur=ssAnimMap[key]?ssAnimMap[key].value:(opts.from!==undefined?opts.from:target);
  var vel=ssAnimMap[key]?ssAnimMap[key].velocity:(opts.velocity||0);
  var eps=opts.epsilon!==undefined?opts.epsilon:0.005;
  if(!ssAnimEnabled()||Math.abs(target-cur)<=eps&&Math.abs(vel)<=eps){
    if(ssAnimMap[key]){delete ssAnimMap[key];ssAnimCount--;}
    if(opts.onUpdate)opts.onUpdate(target);
    if(opts.onDone)opts.onDone(target);
    ssAnimRepaintEntry(opts.zone,opts.rect);
    if(ssAnimActiveCount()<=0)ssAnimStopTimer();
    return target;
  }
  if(!ssAnimMap[key])ssAnimCount++;
  ssAnimMap[key]={
    mode:'spring',value:cur,velocity:vel,target:target,
    omega:opts.omega||18,damping:opts.damping>0&&opts.damping<1?opts.damping:1,epsilon:eps,
    zone:opts.zone||'',rect:opts.rect||null,
    onUpdate:opts.onUpdate||null,onDone:opts.onDone||null
  };
  ssAnimStartTimer();
  return cur;
}

/* Animate key from->target using cubic-bezier(0.25,0.1,0.25,1) over durationMs. */
function ssAnimEase(key,target,durationMs,opts){
  opts=opts||{};
  var cur=ssAnimMap[key]?ssAnimMap[key].value:(opts.from!==undefined?opts.from:target);
  durationMs=Math.max(1,Number(durationMs)||120);
  if(!ssAnimEnabled()||Math.abs(target-cur)<1e-6){
    if(ssAnimMap[key]){delete ssAnimMap[key];ssAnimCount--;}
    if(opts.onUpdate)opts.onUpdate(target);
    if(opts.onDone)opts.onDone(target);
    ssAnimRepaintEntry(opts.zone,opts.rect);
    if(ssAnimActiveCount()<=0)ssAnimStopTimer();
    return target;
  }
  if(!ssAnimMap[key])ssAnimCount++;
  ssAnimMap[key]={
    mode:'ease',from:cur,value:cur,velocity:0,target:target,
    elapsed:0,duration:durationMs,
    zone:opts.zone||'',rect:opts.rect||null,
    onUpdate:opts.onUpdate||null,onDone:opts.onDone||null
  };
  ssAnimStartTimer();
  return cur;
}

function ssAnimRepaintEntry(zone,rect){
  if(!zone)return;
  if(zone==='rect'&&rect&&rect.w>0&&rect.h>0){
    window.RepaintRect(Math.floor(rect.x),Math.floor(rect.y),Math.ceil(rect.w),Math.ceil(rect.h),false);
    return;
  }
  if(zone==='main'){if(typeof repaintMain==='function')repaintMain(true);}
  else if(zone==='nav'){if(typeof repaintNav==='function')repaintNav();}
  else if(zone==='queue'){if(typeof repaintQueue==='function')repaintQueue(true);}
  else if(zone==='bar'){if(typeof repaintBar==='function')repaintBar();}
  else if(zone==='pref'){if(typeof ssRepaintPreference==='function')ssRepaintPreference();}
  else if(zone==='fs_lyrics'){
    if(typeof ssRepaintFsLyrics==='function'&&ssRepaintFsLyrics())return;
    if(typeof repaintAll==='function')repaintAll();
  }
  else if(zone==='all'){if(typeof repaintAll==='function')repaintAll();}
}

function ssAnimTick(forcedDt){
  var now=Date.now();
  var springDt=Math.max(0,typeof forcedDt==='number'?forcedDt:now-ssAnimLast)/1000;
  var dt=typeof forcedDt==='number'?Math.max(1,Math.min(80,forcedDt)):Math.max(1,Math.min(50,now-ssAnimLast));
  ssAnimLast=now;
  var enabled=ssAnimEnabled();
  var zones=Object.create(null),rects=[],doneList=[];
  var keys=Object.keys(ssAnimMap);
  for(var i=0;i<keys.length;i++){
    var k=keys[i],e=ssAnimMap[k];
    if(!e)continue;
    var finished=false;
    if(!enabled){
      e.value=e.target;e.velocity=0;finished=true;
    }else if(e.mode==='ease'){
      e.elapsed+=dt;
      var u=Math.min(1,e.elapsed/e.duration);
      var eased=ssAnimEaseCurve(u);
      e.value=e.from+(e.target-e.from)*eased;
      if(u>=1){e.value=e.target;finished=true;}
    }else{
      ssAnimAdvanceSpring(e,e.target,springDt,e.omega,e.damping);
      if(Math.abs(e.value-e.target)<=e.epsilon&&Math.abs(e.velocity)<=e.epsilon*2){
        e.value=e.target;e.velocity=0;finished=true;
      }
    }
    if(e.onUpdate)e.onUpdate(e.value);
    if(e.zone==='rect'&&e.rect&&e.rect.w>0&&e.rect.h>0)rects.push(e.rect);
    else if(e.zone)zones[e.zone]=true;
    if(finished){
      delete ssAnimMap[k];ssAnimCount--;
      if(e.onDone)doneList.push({fn:e.onDone,val:e.value});
    }
  }
  var cbKeys=Object.keys(ssAnimCallbacks);
  for(i=0;i<cbKeys.length;i++){
    var fn=ssAnimCallbacks[cbKeys[i]];
    if(fn)fn(dt,now);
  }
  for(var z in zones)ssAnimRepaintEntry(z,null);
  for(i=0;i<rects.length;i++)ssAnimRepaintEntry('rect',rects[i]);
  for(i=0;i<doneList.length;i++)doneList[i].fn(doneList[i].val);
  if(ssAnimActiveCount()<=0)ssAnimStopTimer();
}

var ssBtnPressed='',_ssBtnVals={},_ssBtnTargets={};
function ssBtnAnim(key,target,dur,zone,rect){
  if(!ssAnimEnabled()){
    if(ssAnimHas('btn:'+key))ssAnimCancel('btn:'+key);
    _ssBtnTargets[key]=target;_ssBtnVals[key]=target;
    return target;
  }
  if(_ssBtnVals[key]===undefined){
    _ssBtnVals[key]=target;_ssBtnTargets[key]=target;
    return target;
  }
  if(_ssBtnTargets[key]!==target){
    _ssBtnTargets[key]=target;
    var start=_ssBtnVals[key];
    ssAnimSpring('btn:'+key,target,{omega:28,damping:0.80,epsilon:0.0002,
      from:start,zone:zone||'bar',rect:rect||null,
      onUpdate:function(v){_ssBtnVals[key]=v;},
      onDone:function(){_ssBtnVals[key]=target;}
    });
  }
  return _ssBtnVals[key];
}
function ssBtnReset(){
  ssBtnPressed='';_ssBtnVals={};_ssBtnTargets={};
}
