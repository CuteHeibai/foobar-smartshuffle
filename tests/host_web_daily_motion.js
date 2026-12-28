// Temporary document only. Sample the WebView's own CSS/WAAPI timelines, never interpolate screenshots.
function dailyMotionTester({one,all,pause,wait,ensure,hit,go,shot,button}) {
  const root=document.documentElement;
  const animations=new Set(), transitions=new Set();
  document.addEventListener('animationstart',e=>animations.add(e.animationName),true);
  document.addEventListener('transitionrun',e=>transitions.add(e.propertyName),true);
  let view;
  if (document.startViewTransition) {
    const original=document.startViewTransition.bind(document);
    document.startViewTransition=(...args)=>view=original(...args);
  }

  function targets(a,selector,property) {
    return a.effect?.target?.matches?.(selector) &&
      (a.transitionProperty===property || a.animationName===property);
  }
  async function observe(predicate,reason) {
    for (let i=0;i<90;i++) {
      const result=predicate();
      if(result)return result;
      await pause(12);
    }
    throw Error('motion: '+reason);
  }
  const running=(selector,property)=>observe(
    ()=>document.getAnimations().find(a=>targets(a,selector,property)),selector+' '+property);
  const timing=a=>a.effect?.getComputedTiming();
  const time=a=>timing(a)?.endTime;
  async function sample(first,label,ms,start,anchor) {
    await pause(440);
    await start();
    const target=await anchor();
    ensure(target,label+' missing timeline');
    const duration=time(target);
    ensure(Math.abs(duration-ms)<8,label+' expected '+ms+'ms, measured '+duration+'ms');
    // Freeze all finite effects in the same change, including nested fades and backdrops.
    const group=document.getAnimations().filter(a=>time(a)>0 && time(a)<1200 && a.playState!=='finished');
    ensure(group.includes(target),label+' inactive on arrival');
    for(const a of group){a.pause();a.currentTime=0}
    const measurements=[];
    for(let i=0;i<8;i++){
      for(const a of group){
        if(a.playState!=='idle' && time(a))a.currentTime=Math.min(time(a)-.01,i*ms/7);
      }
      await pause(68);
      if (label.startsWith('album-')) {
        const list=one('main');
        ensure(list.offsetHeight===list.clientHeight && list.scrollLeft===0,label+' scrollbar at frame '+i);
        ensure(parseFloat(getComputedStyle(one('.page')).opacity)>.15,label+' empty page at frame '+i);
      }
      measurements.push(timing(target)?.progress);
      await shot(first+i);
    }
    // Resolve actual transition promises for the component's own exit cleanup.
    for(const a of group)if(a.playState!=='idle')a.finish();
    ensure(measurements[0]<.02 && measurements[3]>0 && measurements[3]<1.1 && measurements[7]>.97,
      label+' did not progress '+JSON.stringify(measurements));
    await pause(180);
  }
  async function viewTimeline(){
    ensure(view,'shared cover transition did not start');
    await view.ready;
    const a=document.getAnimations().find(a=>Math.abs(time(a)-350)<5 &&
      (a.animationName?.includes('view-transition') || a.effect?.pseudoElement?.includes('view-transition')));
    ensure(a,'shared cover transition unavailable');
    return a;
  }

  // DOM pointer events do not toggle :hover/:active. Reuse the exact selectors and declarations
  // under temporary attributes in this isolated document. No system input or global preferences.
  async function pseudo(element,state,check){
    const changed=[];
    const attr='data-check-'+state;
    function mapRules(rules) {
      for(const rule of rules){
        if(rule.selectorText?.includes(':'+state)){
          changed.push([rule,rule.selectorText]);
          rule.selectorText+=','+rule.selectorText.replaceAll(':'+state,'['+attr+']');
        }else if(rule.cssRules) mapRules(rule.cssRules);
      }
    }
    try{
      for(const sheet of document.styleSheets)mapRules(sheet.cssRules);
      void element.offsetWidth;
      element.setAttribute(attr,'');
      await check();
    }finally{
      element.removeAttribute(attr);
      for(const [rule,before] of changed)rule.selectorText=before;
    }
    await pause(320);
  }

  async function albumHover(){
    const tile=one('.albums:not(.shelf) article');
    await pause(300);
    await pseudo(tile,'hover',async()=>{
      await running('article .art','transform');
      await pause(300);
      ensure(getComputedStyle(tile.querySelector('.albumPlay')).opacity==='1','album hover');
    });
    ensure(getComputedStyle(tile.querySelector('.albumPlay')).opacity==='0','album hover release');
  }

  async function lift(selector,cover){
    const tile=one(selector),art=tile.querySelector(cover);
    await pseudo(tile,'hover',async()=>{
      await running(selector+' '+cover,'transform');
      await pause(320);
      ensure(new DOMMatrix(getComputedStyle(art).transform).m42 < -2,selector+' did not lift');
    });
    ensure(getComputedStyle(art).transform==='none',selector+' did not settle');
  }

  async function searchFocus() {
    one('input[type=search]').focus({preventScroll:true});
    await running('.search','box-shadow');
  }

  async function longTitle() {
    const label=one('footer .openDetail strong'), run=label?.firstElementChild;
    ensure(run,'title clip unavailable');
    const title=run.textContent;
    try{
      // No metadata writes. Restore the text before capturing a page.
      run.textContent='长标题混排测试 · Midnight Transit · 夜の航路 '.repeat(6);
      // The real title may already scroll. Wait for ResizeObserver to measure the replacement.
      await wait(()=>label.classList.contains('scrollTitle') &&
        Math.abs(parseFloat(label.style.getPropertyValue('--distance'))+run.clientWidth-label.clientWidth)<=1,'marquee measurement');
      await running('footer .openDetail strong span','scrollTitle');
      ensure(Math.abs(parseFloat(label.style.getPropertyValue('--distance'))+run.clientWidth-label.clientWidth)<=1,
        'marquee distance escaped title box');
    }finally{run.textContent=title}
    await pause(250);
  }

  async function reel() {
    await go('现在就听');
    await wait(()=>one('.listenGrid'),'home');
    await hit('查看精选');
    await wait(()=>one('.feature .sceneLayer'),'feature');
    // Warm the same two covers and verify that an interrupted change discards the outgoing layer.
    await hit('下一张精选');
    await pause(90);
    await hit('上一张精选');
    await wait(()=>all('.sceneLayer').length===1 && one('.dots button')?.getAttribute('aria-pressed')==='true','feature interruption');
    await sample(19,'feature',320,()=>hit('下一张精选'),()=>running('.sceneLayer','featureBlend'));
    await wait(()=>all('.sceneLayer').length===1,'feature settle');
    await go('专辑');
    const album=await wait(()=>one('.albums:not(.shelf) article button'),'first album');
    await sample(27,'album-in',230,()=>album.click(),()=>running('.page','pageIn'));
    await wait(()=>one('.hasCover'),'album detail');
    await sample(35,'album-back',230,()=>hit('返回'),()=>running('.page','pageIn'));
    await sample(43,'queue-in',260,()=>hit('待播队列'),()=>running('.queue','transform'));
    await sample(51,'queue-out',160,()=>hit('关闭队列'),()=>running('.queue','transform'));
    await wait(()=>!one('.queueLayer'),'queue unmount');
    await sample(59,'sheet-in',250,()=>hit('调整随机偏好'),()=>running('.preferenceSheet','transform'));
    await wait(()=>one('.preferenceSheet .pill:enabled'),'preference loaded');
    await sample(67,'sheet-out',150,()=>hit('关闭偏好'),()=>running('.preferenceSheet','transform'));
    await wait(()=>!one('.preferenceSheet'),'sheet unmount');
    view=null;
    await sample(75,'record-in',350,()=>hit('展开正在播放'),viewTimeline);
    await view.finished;
    ensure(all('.shared').length===1 && one('.stage .shared'),'ambiguous stage artwork');
    view=null;
    await sample(83,'record-out',350,()=>hit('收起正在播放'),viewTimeline);
    await view.finished;
    await wait(()=>!one('.stage') && one('footer .shared'),'return to cover');
  }

  async function interrupt(){
    const toggle=button('待播队列');
    toggle.click();
    const element=await wait(()=>one('.queueLayer[data-open]'),'queue open');
    await pause(320);
    toggle.click();
    await running('.queue','transform');
    await pause(32);
    toggle.click();
    await wait(()=>one('.queueLayer[data-open]'),'queue reverse');
    await pause(345);
    ensure(element.isConnected && all('.queue').length===1,'drawer remounted on reversal');
    fixtureMotion.matches=true;
    fixtureMotion.dispatchEvent(new Event('change'));
    await wait(()=>root.dataset.reduce==='true','reduced motion enabled');
    toggle.click();
    await wait(()=>!one('.queueLayer'),'reduced motion close');
    view=null;
    await hit('展开正在播放');
    await wait(()=>one('.stage'),'instant lyrics');
    ensure(!view && !document.getAnimations().some(a=>a.playState==='running'),'motion survived reduced setting');
    await hit('收起正在播放');
    await wait(()=>!one('.stage'),'instant lyrics close');
    fixtureMotion.matches=false;
    fixtureMotion.dispatchEvent(new Event('change'));
    await wait(()=>root.dataset.reduce==='false','motion restored');
    try{
      Object.defineProperty(document,'hidden',{value:true,configurable:true});
      document.dispatchEvent(new Event('visibilitychange'));
      await wait(()=>root.dataset.reduce==='true','hidden document');
    }finally{
      delete document.hidden;
      document.dispatchEvent(new Event('visibilitychange'));
    }
    await wait(()=>root.dataset.reduce==='false','visibility restored');
  }

  async function controls() {
    await pseudo(one('footer .primaryPlay'),'active',async()=>{
      await running('footer .primaryPlay','transform');
      await pause(120);
      ensure(getComputedStyle(one('footer .primaryPlay')).transform!=='none','play press');
    });
    const seek=one('footer .seek input');
    const box=seek.getBoundingClientRect();
    seek.dispatchEvent(new PointerEvent('pointermove',{bubbles:true,clientX:box.left+box.width/2}));
    const tip=await running('footer .seek b','tipIn');
    // A CSS animation can already be in getAnimations() before the first paint.
    // Keep the simulated pointer in place until the tooltip actually appears.
    await tip.finished;
    await observe(()=>animations.has('tipIn'),'tipIn did not start');
    ensure(one('footer .seek b').textContent==='0:30','preview time');
    seek.dispatchEvent(new PointerEvent('pointerout',{bubbles:true}));
    await wait(()=>!one('footer .seek b'),'tooltip close');
  }
  async function lyrics() {
    ensure(getComputedStyle(one('.stage .wash')).animationPlayState==='paused','paused wash');
    const wash=await running('.stage .wash','breathe');
    one('.stage .primaryPlay').click();
    await wait(()=>wash.playState==='running' && one('.stage [aria-label="暂停"]'),'resume wash');
    const start=wash.currentTime;
    await pause(220);
    ensure(wash.currentTime>start,'backdrop not moving during playback');
    one('.stage .primaryPlay').click();
    await wait(()=>wash.playState==='paused' && one('.stage [aria-label="播放"]'),'stop wash');
    const lines=one('.stage .lines');
    lines.dispatchEvent(new WheelEvent('wheel',{bubbles:true,deltaY:70}));
    const follow=await running('.follow','enter');
    await follow.finished;
    await hit('回到当前歌词');
    await wait(()=>!button('回到当前歌词'),'lyric reset');
  }
  async function toast(){
    const notify=()=>window.dispatchEvent(new CustomEvent('feedback',{detail:'已加入优先待播'}));
    notify();
    await running('.toast','noteIn');
    const out=await running('.toast','noteOut');
    out.finish();
    notify();
    await pause(280);
    ensure(getComputedStyle(one('.toast')).opacity==='1','replacement toast hidden');
    await wait(()=>!one('.toast'),'toast exit');
  }
  async function finish(){
    for(const name of ['breathe','meter','scrollTitle','pageIn','featureBlend','coverReady','tipIn','enter','noteIn','noteOut']){
      ensure(animations.has(name),'missing animation '+name);
    }
    for(const name of ['opacity','transform','color','box-shadow']){
      ensure(transitions.has(name),'missing transition '+name);
    }
  }
  return {reel,lift,albumHover,searchFocus,longTitle,interrupt,controls,lyrics,toast,finish,running};
}
