'use strict';
const fs=require('node:fs'),vm=require('node:vm'),path=require('node:path'),assert=require('node:assert/strict');
const test=require('node:test');
function setup(){
  const timers=new Map();
  let id=0;
  const c=vm.createContext({W:1440,H:900,fsMode:true,fsView:'lyrics',NP:{},fb:{IsPaused:false,PlaybackTime:2},
    COL:{},blend:a=>a,ssInk:a=>a,repaintAll(){},window:{SetTimeout(fn){timers.set(++id,fn);return id;},ClearTimeout(i){timers.delete(i);}}});
  for(const file of ['data/lyrics.js','views/fullscreen.js'])
    vm.runInContext(fs.readFileSync(path.join(__dirname,'../theme/verdant',file),'utf8'),c);
  c.fire=()=>{const [i,fn]=timers.entries().next().value;timers.delete(i);fn();};
  c.timers=timers;
  return c;
}
test('wide cover and captions clear the live lyrics panel and transport',()=>{
  const c=setup();
  for(const [w,h] of [[920,560],[1280,720],[1920,1080],[3440,1440],[1024,1280]]){
    const b=c.ssFsStageBottom(w,h),m=c.ssFsSplitGeometry(w,h,b),r=c.ssFsLyricsRect(w,h,b);
    assert.ok(m.size>=200&&m.x>0&&m.x+m.size<r.x&&m.textY+76*c.ssFsScale(w,h)<=b);
    assert.ok(r.x+r.w<w&&r.y>60*c.ssFsScale(w,h)&&r.y+r.h<=b&&r.w>=w*.35);
  }
  assert.equal(c.ssFsSplitGeometry(800,520,391),null);
});
test('fullscreen groups same-time translations around one highlight without touching source lines',()=>{
  const c=setup(),drawn=[];
  c.lyrics=c.parseLyrics('[00:01]first\n[00:01]translation\n[00:05]next');
  Object.assign(c,{ssLyricVisible:false,ssFsFont:(f,s)=>({Size:f.Size*s}),FONT:{fsCurrent:{Size:40},fsLyric:{Size:28}},COL:{text:1,text2:2,lyricAccent:3,fsInk:4},
    clamp01:v=>Math.max(0,Math.min(1,v)),ssAlpha:a=>a,ssInk:a=>a,tL:(g,t,f,col,x,y)=>drawn.push({t,size:f.Size,col,y})});
  c.loadLyrics=()=>{};
  c.drawFsLyricsStage({CalcTextHeight:(t,f)=>f.Size,EstimateLineWrap:t=>[t,28]},c.ssFsLyricsRect(c.W,c.H,700));
  assert.deepEqual(drawn.map(l=>l.t),['first','translation','next']);
  assert.ok(drawn[0].size>drawn[1].size&&drawn[0].y<drawn[1].y&&drawn[1].y<drawn[2].y);
  assert.equal(drawn[0].col,4);
  assert.ok(drawn[0].size>drawn[2].size);
  assert.equal(c.lyrics.lines.length,3);
});
test('idle hide wakes on activity and avoids active input or paused playback',()=>{
  const c=setup();
  c.ssFsWakeControls();c.ssFsWakeControls();assert.equal(c.timers.size,1);
  c.ssFsLastInput=0;c.fire();assert.ok(c.ssFsControlsHidden());
  c.ssFsWakeControls();assert.ok(!c.ssFsControlsHidden());
  c.drag='seek';c.ssFsLastInput=0;c.fire();assert.ok(!c.ssFsControlsHidden());
  c.drag=null;c.fb.IsPaused=true;c.ssFsLastInput=0;c.fire();assert.ok(!c.ssFsControlsHidden());
  c.ssFsStopIdle();assert.equal(c.timers.size,0);
});
test('first playback opens lyrics, explicit cover view survives exit and re-entry',()=>{
  const c=setup();
  Object.assign(c,{fsMode:false,fsView:'default',view:'songs',loadLyrics(){},ssAbortResize(){},applyCaption(){},applyKeyMode(){},stopViz(){}});
  c.enterFullscreen();assert.equal(c.fsView,'lyrics');
  c.setFsView('default');c.exitFullscreen();assert.equal(c.timers.size,0);
  c.enterFullscreen();assert.equal(c.fsView,'default');
});
test('starting playback inside the idle fullscreen stage also opens lyrics',()=>{
  const c=setup();
  Object.assign(c,{fsView:'default',loadLyrics(){},stopViz(){},applyKeyMode(){}});
  c.ssFsPlaybackStarted();
  assert.equal(c.fsView,'lyrics');
  c.setFsView('default');c.ssFsPlaybackStarted();
  assert.equal(c.fsView,'default');
});
test('cover backdrop spans the frame and partial lyric paints restore the identical source crop',()=>{
  const c=setup(),r=c.ssFsLyricsRect(c.W,c.H,c.ssFsStageBottom(c.W,c.H)),ops=[];
  c.ssFsBlurImg={};c.COL.base=42;c.ssAlpha=()=>0;
  const gr={FillSolidRect:(...a)=>ops.push(a),DrawImage:(img,...a)=>ops.push(a),FillGradRect:(...a)=>ops.push(a)};
  c.ssPaintFsBg(gr,0,0,c.W,c.H);
  assert.deepEqual(ops,[[0,0,c.W,c.H,0,0,c.W,c.H,0,255]]);
  ops.length=0;c.ssPaintFsBg(gr,r.x,r.y,r.w,r.h);
  assert.deepEqual(ops,[[r.x,r.y,r.w,r.h,r.x,r.y,r.w,r.h,0,255]]);
  c.ssFsBlurImg=null;c.COL.fsBase=71;ops.length=0;
  c.ssPaintFsBg(gr,r.x,r.y,r.w,r.h);
  assert.deepEqual(ops,[[r.x,r.y,r.w,r.h,71]]);
});
test('immersive artwork aligns with white captions and leaves native lyrics untouched',()=>{
  const c=setup(),labels=[],covers=[];
  Object.assign(c,{W:1672,H:941,ssLyricVisible:true,ssFsFont:f=>f,FONT:{},COL:{fsInk:8},
    npTitleStr:'Title',npArtistStr:'Artist',ssAlpha:a=>a,ssRad:()=>20,drawRounded:(g,...a)=>covers.push(a),
    tL:(g,t,f,col,x,y,w)=>labels.push({t,col,x,y,w}),loadLyrics(){throw Error('native pane owns lyrics');}});
  c.drawFsLyrics({},c.ssFsStageBottom(c.W,c.H));
  const [x,y,size]=covers[0];
  assert.ok(size>=540&&x>=100&&x<=155&&y>=65&&y<=110);
  assert.deepEqual(labels.map(l=>l.t),['Title','Artist']);
  assert.ok(labels.every(l=>l.x===x&&l.y>y+size&&l.w<=size&&l.col===8));
});
test('cached cover shading spans both themes and releases bitmaps on stop or exit',()=>{
  const c=setup(),images=[],gradients=[];
  Object.assign(c,{COL:{fsVeil:91},ssAlpha:(color,a)=>[color,a],coverVisualKey:art=>art.id,
    getArt:handle=>({id:handle.id,Resize:()=>({Dispose(){}})}),
    gdi:{CreateImage(){
      const image={GetGraphics:()=>({SetSmoothingMode(){},DrawImage(){},FillGradRect:(...args)=>gradients.push(args)}),
        ReleaseGraphics(){},Dispose(){this.disposed=true;}};
      images.push(image);return image;
    }}});
  c.SS_APPEARANCE='light';c.ssEnsureFsBlur({id:'A'});
  c.SS_APPEARANCE='dark';c.ssEnsureFsBlur({id:'A'});
  assert.equal(images.length,1);assert.equal(gradients.length,2);
  assert.ok(gradients.every(a=>a[5][0]===91&&a[5][1]<a[6][1]));
  c.ssEnsureFsBlur({id:'B'});assert.equal(images[0].disposed,true);
  c.ssFsStopIdle();assert.equal(images[1].disposed,true);
});
