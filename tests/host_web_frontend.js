// Runs only in the copied document on the private desktop. No OS input simulation.
(async function() {
  const pause = ms => new Promise(resolve=>setTimeout(resolve,ms));
  const byName = name => document.querySelector('button[aria-label="' + name + '"]');
  let live;
  window.chrome.webview.addEventListener('message',e=>{if(e.data?.state)live=e.data.state});
  const wait = async test => {
    for (let i=0; i<150; i++) { const value=test(); if (value) return value; await pause(65); }
    throw Error('fixture timeout '+test.toString());
  };
  let saved=0;
  window.chrome.webview.addEventListener('message',e=>{ if(e.data==='frame-saved') saved++; });
  const capture = async () => {
    await pause(800);
    const frame = saved + 1;
    window.chrome.webview.postMessage('capture-fixture');
    await wait(()=>saved===frame);
  };
  const send = (op,id) => window.chrome.webview.postMessage(JSON.stringify({version:1,id,op,fields:{}}));
  const request = (op,id,fields={})=>new Promise(resolve=>{
    const receive=e=>{
      if(e.data?.id!==id)return;
      window.chrome.webview.removeEventListener('message',receive);
      resolve(e.data);
    };
    window.chrome.webview.addEventListener('message',receive);
    window.chrome.webview.postMessage(JSON.stringify({version:1,id,op,fields}));
  });
  async function checkType() {
    for (const weight of [400,500,600]) {
      const faces = await document.fonts.load(weight + ' 15px Inter','Midnight 0123456789');
      if (!faces.some(f=>f.status==='loaded' && f.weight===String(weight))) throw Error('Inter '+weight+' unavailable');
    }
    await document.fonts.ready;
    const [elapsed,total] = document.querySelectorAll('footer .seek > span:not(.slider)');
    if (elapsed.clientWidth!==total.clientWidth || !getComputedStyle(total).fontVariantNumeric.includes('tabular-nums'))
      throw Error('unstable playback time widths');
  }
  function checkCaptions() {
    for (const el of document.querySelectorAll('.shelf .meta strong,.shelf .meta small,.lead h2,.lead p')) {
      if (!el.getClientRects().length) continue;
      if ((el.scrollWidth>el.clientWidth+1 && getComputedStyle(el).textOverflow!=='ellipsis') || el.scrollHeight>el.clientHeight+1)
        throw Error('unexpected caption clipping: '+el.textContent);
    }
    const play = document.querySelector('.featureTools .pill').getBoundingClientRect();
    const picker = document.querySelector('.feature .switch').getBoundingClientRect();
    if(Math.abs(play.y+play.height/2-picker.y-picker.height/2)>1 || play.right>picker.left)
      throw Error('featured actions overlap or are not centered');
  }
  async function checkLongTitle() {
    // Use only the preview copy after the screenshots. Resize the text without resizing the shell.
    const footer = document.querySelector('.openDetail strong');
    const row = document.querySelector('.row .meta strong');
    const run = footer.firstElementChild, original = run.textContent;
    row.textContent = run.textContent = '夜の航路 · 长标题测试 — Midnight Transit (Instrumental) '.repeat(4);
    await document.fonts.ready;
    await wait(()=>footer.classList.contains('scrollTitle'));
    const distance = run.clientWidth - footer.clientWidth;
    if (distance<1 || parseFloat(footer.style.getPropertyValue('--distance'))!==-distance ||
        footer.getBoundingClientRect().right > document.querySelector('.now .icon').getBoundingClientRect().left ||
        row.scrollWidth<=row.clientWidth || getComputedStyle(row).textOverflow!=='ellipsis')
      throw Error('mixed-script title escaped its viewport');
    run.textContent = original;
    await wait(()=>!footer.classList.contains('scrollTitle'));
  }
  function checkLights() {
    const buttons = [...document.querySelectorAll('.windowLights > button')];
    const colors = ['rgb(255, 95, 87)','rgb(254, 188, 46)','rgb(40, 200, 64)'];
    if (buttons.length!==3) throw Error('missing preview window controls');
    const next = document.querySelector('.mast nav');
    if(document.querySelector('.mast .brand') || /SmartShuffle/.test(document.querySelector('.mast').innerText))
      throw Error('unexpected wordmark in navigation');
    const side = document.querySelector('.mast').getBoundingClientRect();
    let edge = side.left;
    buttons.forEach((b,i)=>{
      const dot = b.querySelector('svg'), box = dot.getBoundingClientRect();
      if (getComputedStyle(dot).backgroundColor!==colors[i] || box.left<edge ||
          box.right>next.getBoundingClientRect().left || box.top<side.top || box.bottom>side.bottom || box.width!==12 || box.height!==12)
        throw Error('clipped, overlapping or incorrect traffic light '+i);
      edge = box.right;
    });
  }
  async function checkZoom() {
    // Only a real user gesture may enter browser fullscreen. Stub that boundary in the private copy.
    const root = document.documentElement;
    function change(element) {
      Object.defineProperty(document,'fullscreenElement',{configurable:true,value:element});
      document.dispatchEvent(new Event('fullscreenchange'));
    }
    root.requestFullscreen = async ()=>change(root);
    document.exitFullscreen = async ()=>change(null);
    try {
      byName('全屏预览').click();
      (await wait(()=>byName('退出全屏'))).click();
      await wait(()=>byName('全屏预览'));
    } finally {
      delete root.requestFullscreen;
      delete document.exitFullscreen;
      delete document.fullscreenElement;
    }
  }
  function typeQuery(value) {
    const input = document.querySelector('input[type=search]');
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input,value);
    input.dispatchEvent(new Event('input',{bubbles:true}));
  }
  async function checkMotion() {
    const root=document.documentElement;
    document.querySelector('nav button[title="全部歌曲"]').click();
    const toggle=await wait(()=>byName('待播队列'));
    toggle.click();
    const original=await wait(()=>document.querySelector('.queueLayer[data-open]'));
    await pause(280);
    toggle.click();
    await pause(40);
    toggle.click();
    const layer=await wait(()=>document.querySelector('.queueLayer[data-open]'));
    await pause(330);
    if (layer!==original || !layer.isConnected || document.querySelectorAll('.queue').length!==1)
      throw Error('interrupted queue was unmounted');
    fixtureMotion.matches=true;
    fixtureMotion.dispatchEvent(new Event('change'));
    await wait(()=>root.dataset.reduce==='true');
    toggle.click();
    await wait(()=>!document.querySelector('.queue'));
    document.querySelector('nav button[title="现在就听"]').click();
    (await wait(()=>byName('查看精选'))).click();
    (await wait(()=>byName('下一张精选'))).click();
    await wait(()=>document.querySelectorAll('.sceneLayer').length===1);
    if (document.getAnimations().some(a=>a.playState==='running')) throw Error('motion survived reduce preference');
    byName('上一张精选').click();
    fixtureMotion.matches=false;
    fixtureMotion.dispatchEvent(new Event('change'));
    await wait(()=>root.dataset.reduce==='false');
  }
  async function checkFeedback() {
    const notify = () => window.dispatchEvent(new CustomEvent('feedback',{detail:'已加入待播队列'}));
    notify();
    const first=await wait(()=>document.querySelector('.toast'));
    const exit=first.getAnimations().find(animation=>animation.animationName==='noteOut');
    if (!exit) throw Error('missing toast animation');
    exit.finish();
    notify();
    await pause(260);
    const next=document.querySelector('.toast');
    if (!next || getComputedStyle(next).opacity!=='1') throw Error('replacement toast remained hidden');
  }
  async function checkBrowse() {
    const main = document.querySelector('main');
    byName('定位当前播放').click();
    await wait(()=>main.scrollTop>40);
    await pause(650);
    const before = main.scrollTop;
    const now = document.querySelector('.row.current').getBoundingClientRect();
    const bounds = main.getBoundingClientRect();
    if (now.top<bounds.top || now.bottom>bounds.bottom) throw Error('current song not visible');
    byName('待播队列').click();
    await wait(()=>document.querySelector('.queueNow strong')?.textContent==='落日航线' && document.querySelector('.queue .miniRow'));
    await capture();
    document.querySelector('.queueShade').click();
    await wait(()=>!document.querySelector('.queue'));
    typeQuery('Midnight');
    await wait(()=>document.querySelector('h1')?.textContent==='搜索结果' && document.querySelectorAll('.row').length===2);
    await capture();
    byName('清除搜索').click();
    await wait(()=>document.querySelector('h1')?.textContent==='全部歌曲' && Math.abs(main.scrollTop-before)<2);
    document.querySelector('nav button[title="歌单"]').click();
    (await wait(()=>document.querySelector('.playlistTile[title="海边散步"]'))).click();
    await wait(()=>document.querySelector('.hasCover') && document.querySelectorAll('.row').length===6);
    await capture();
    byName('返回').click();
    await wait(()=>document.querySelector('.playlistTile'));
    byName('返回').click();
    await wait(()=>Math.abs(main.scrollTop-before)<2);
    document.querySelector('nav button[title="专辑"]').click();
    const albums=await wait(()=>document.querySelector('.albums:not(.shelf)'));
    // Pick an album while the page is still sliding in. A temporary horizontal
    // scrollbar would change the bottom of the scroller and lose this position.
    if (main.offsetHeight!==main.clientHeight) throw Error('horizontal scrollbar during album entry');
    main.scrollTop=140;
    const albumPosition=main.scrollTop;
    albums.querySelector('article button').click();
    await wait(()=>document.querySelector('.hasCover'));
    byName('返回').click();
    const restored=await wait(()=>document.querySelector('.albums:not(.shelf)'));
    await Promise.all(restored.closest('.page').getAnimations().map(animation=>animation.finished));
    if (Math.abs(main.scrollTop-albumPosition)>=2)
      throw Error('album scroll lost '+JSON.stringify({albumPosition,restored:main.scrollTop,max:main.scrollHeight-main.clientHeight}));
    window.dispatchEvent(new KeyboardEvent('keydown',{key:'k',ctrlKey:true}));
    await wait(()=>document.activeElement===document.querySelector('input[type=search]'));
    typeQuery('no matching album');
    await wait(()=>document.querySelector('.empty .quiet'));
    window.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape'}));
    await wait(()=>document.querySelector('.albums:not(.shelf)') && !document.querySelector('input[type=search]').value);
    if(document.querySelector('.now strong')?.textContent!=='落日航线') throw Error('browsing changed playback');
  }
  if (fixturePreview) {
    (await wait(()=>byName('查看精选'))).click();
    await wait(()=>document.querySelector('.feature'));
    send('ready',700001);
    await checkType();
    checkCaptions();
    checkLights();
    await capture();
    const seek = byName('展开正在播放').closest('footer').querySelector('.seek input');
    const rect = seek.getBoundingClientRect(), oldTime = seek.value;
    seek.dispatchEvent(new PointerEvent('pointermove',{bubbles:true,clientX:rect.left+rect.width/2}));
    await wait(()=>document.querySelector('.seek .slider b')?.textContent==='2:09');
    if (seek.value!==oldTime) throw Error('hover unexpectedly committed a seek');
    seek.dispatchEvent(new PointerEvent('pointerout',{bubbles:true}));
    const dots = document.querySelectorAll('.dots button');
    dots[1].click();
    await wait(()=>document.querySelector('.lead h2').textContent===dots[1].title);
    byName('上一张精选').click();
    await wait(()=>dots[0].getAttribute('aria-pressed')==='true');
    await wait(()=>document.querySelectorAll('.sceneLayer').length===1);
    await checkMotion();
    for(const [action,restore] of [['关闭预览','重新打开播放器'],['最小化预览','还原播放器']]){
      byName(action).click();
      (await wait(()=>document.querySelector('dialog[open]') && byName(restore))).click();
      await wait(()=>!document.querySelector('dialog[open]'));
    }
    await checkZoom();
    checkLights();
    if (!document.querySelector('.listenGrid .playerBar.hero') || document.querySelector('aside'))
      throw Error('listening page lost its main transport');
    byName('展开正在播放').click();
    await capture();
    if (getComputedStyle(document.querySelector('.stage .wash')).animationPlayState!=='paused')
      throw Error('ambient animation during pause');
    if (document.querySelectorAll('.shared').length!==1 || !document.querySelector('.stage .shared'))
      throw Error('ambiguous album view transition');
    document.querySelector('.lines').dispatchEvent(new WheelEvent('wheel',{bubbles:true,deltaY:75}));
    (await wait(()=>byName('回到当前歌词'))).click();
    await wait(()=>!byName('回到当前歌词'));
    byName('收起正在播放').click();
    await pause(550);
    byName('调整随机偏好').click();
    const preferences = await wait(()=>document.querySelector('dialog[open] .pad')?.closest('dialog'));
    await Promise.all(preferences.getAnimations().map(animation=>animation.finished));
    await capture();
    const rows=preferences.querySelectorAll('.miniRow').length;
    byName('关闭偏好').click();
    await pause(40);
    const collapsed=preferences.isConnected && (!rows || preferences.querySelectorAll('.miniRow').length!==rows);
    await wait(()=>!document.querySelector('dialog[open]'));
    byName('深色模式').click();
    window.chrome.webview.postMessage('resize-fixture');
    await wait(()=>document.documentElement.dataset.theme==='dark' && window.innerWidth<1000);
    checkLights();
    checkCaptions();
    await capture();
    document.querySelector('nav button[title="全部歌曲"]').click();
    await capture();
    await checkLongTitle();
    await checkBrowse();
    const issues=collapsed ? ['preview collapsed during exit'] : [];

    document.querySelector('nav button[title="现在就听"]').click();
    (await wait(()=>document.querySelector('.feed .moreLists'))).click();
    const popup=await wait(()=>document.querySelector('.listPopup'));
    const bounds=popup.getBoundingClientRect();
    if(bounds.left<0||bounds.right>innerWidth||bounds.bottom>innerHeight)throw Error('clipped playlist actions');
    const group=document.querySelector('.feed .fastLists').getBoundingClientRect();
    if(bounds.left<group.left-1||!document.querySelector('.moreLists svg').getBoundingClientRect().width)
      throw Error('menu outside listening column or missing chevron');
    await capture();
    document.querySelector('.feedHead').dispatchEvent(new PointerEvent('pointerdown',{bubbles:true}));
    await wait(()=>!document.querySelector('.listPopup'));
    document.querySelector('nav button[title="全部歌曲"]').click();
    const trigger=await wait(()=>document.querySelector('.row .queueTrigger'));
    trigger.click();
    const section=await wait(()=>document.querySelector('.songPopup [data-branch="更多播放方式"]'));
    await capture();
    section.click();
    await wait(()=>document.querySelector('.songPopup [data-position=replace]'));
    await capture();
    document.querySelector('.mast').dispatchEvent(new PointerEvent('pointerdown',{bubbles:true}));
    await wait(()=>!document.querySelector('.songPopup'));
    await checkFeedback().catch(error=>issues.push(error.message));
    if (issues.length) throw Error(issues.join(', '));
    send('close',700002);
    return;
  }
  (await wait(()=>document.querySelector('nav button[title="歌单"]'))).click();
  (await wait(()=>document.querySelector('.playlistTile[title="海边散步"]'))).click();
  if(document.querySelector('.windowLights')) throw Error('duplicate native controls');
  await checkType();
  (await wait(()=>document.querySelector('.row .index'))).click();
  await wait(()=>byName('暂停'));
  await pause(900);
  byName('展开正在播放').click();
  await wait(()=>document.querySelector('.lines')?.innerText.includes('第二行'));
  await wait(()=>live?.immersive);
  if(!document.querySelector('.stage .volume input') || !byName('查看待播队列'))
    throw Error('missing stage tools');
  await wait(()=>document.querySelector('.record .art img'));
  const art = document.querySelector('.record .art img');
  await wait(()=>art.naturalWidth>0);
  if(art.naturalWidth>768 || art.src.length>512*1024) throw Error('unbounded cover message');
  const cases=live.playlists.find(p=>p.name==='封面验证');
  const probes=(await request('list',700811,{guid:cases.guid,offset:0})).result.items;
  const images=[];
  for(const [i,t] of probes.entries()){
    const reply=await request('art',700812+i,{track_id:t.id});
    if(!reply.ok)throw Error('cover request rejected');
    images.push(!!reply.result);
  }
  if(images.join()!=='true,true,false')throw Error('disc / online cache / outside cache '+images);
  const denied = await request('outputs',700101);
  if(denied.ok) throw Error('unexpected raw bridge passthrough');
  for(const [i,op,fields] of [[1,'show_panel',{destination:'settings:unlisted'}],[2,'play_order',{order:99}],[3,'show_panel',{destination:'menu:execute'}]]){
    if((await request(op,700110+i,fields)).ok) throw Error('unexpected panel or mode');
  }
  const stale = await request('seek',700102,{track_id:'stale',seconds:15});
  if(stale.ok) throw Error('stale seek succeeded');
  const outside = await request('art',700103,{track_id:'unlisted|0'});
  if(outside.ok) throw Error('unlisted cover succeeded');
  document.querySelector('.stage [aria-label="暂停"]').click();
  await wait(()=>document.querySelector('.stage [aria-label="播放"]'));
  document.querySelectorAll('.lines button')[1].click();
  await wait(()=>document.querySelector('.stage .seek span')?.textContent==='0:05');
  byName('查看待播队列').click();
  await wait(()=>document.querySelector('.stageQueue .miniRow'));
  window.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape'}));
  await wait(()=>!document.querySelector('.stageQueue')&&document.querySelector('.stage .lines'));
  if(!live.paused||Math.abs(live.position-5)>.45)throw Error('opening the queue disturbed playback');
  document.querySelector('.stage [aria-label="播放"]').click();
  await wait(()=>document.querySelector('.stage [aria-label="暂停"]'));
  await pause(500);
  byName('收起正在播放').click();
  await pause(600);
  byName('调整随机偏好').click();
  const pad = await wait(()=>document.querySelector('.pad'));
  pad.dispatchEvent(new KeyboardEvent('keydown',{key:'ArrowRight',bubbles:true}));
  (await wait(()=>document.querySelector('dialog .pill:enabled'))).click();
  await wait(()=>!document.querySelector('dialog'));
  (await wait(()=>document.querySelectorAll('.row .index')[1])).click();
  await wait(()=>document.querySelector('.now strong')?.textContent.includes('02'));
  await pause(500);
  document.querySelector('nav button[title="全部歌曲"]').click();
  await wait(()=>document.querySelectorAll('.row .index').length>=3);
  (await wait(()=>document.querySelector('.row button[aria-label="播放 Fixture 03"]'))).click();
  await wait(()=>document.querySelector('.now strong')?.textContent.includes('03'));
  byName('待播队列').click();
  await wait(()=>document.querySelector('.queue .miniRow'));
  await pause(400);
  byName('关闭队列').click();
  await wait(()=>!document.querySelector('.queue'));
  byName('设置与工具').click();
  const choice=label=>[...document.querySelectorAll('.toolPanel button')].find(b=>b.textContent===label);
  for(const name of ['列表循环','单曲循环','顺序','智能随机']){
    (await wait(()=>choice(name))).click();
    await wait(()=>choice(name)?.getAttribute('aria-pressed')==='true');
    if(name.endsWith('循环') && (!byName(name+'，开启智能随机') ||
        !document.querySelector('footer .transport .lucide-repeat'+(name==='单曲循环'?'-1':''))))
      throw Error('transport does not reflect '+name);
    if(name==='单曲循环'){
      const page=await request('upcoming',700150,{offset:0});
      if(!page.ok || page.result.total!==1 || !page.result.items[0]?.title.includes('03'))
        throw Error('repeat one must only show the current song, got '+page.result?.total);
    }
    if(name==='列表循环'){
      const page=(await request('upcoming',700151,{offset:0})).result;
      const songs=(await request('library',700154,{offset:0})).result.items;
      const pos=songs.findIndex(t=>t.id===live.current.id);
      if(pos<0 || page?.total!==songs.length || page.items.some((t,i)=>
          t.item!==(pos+1+i)%songs.length||t.id!==songs[t.item]?.id))
        throw Error('wrong wrap '+pos+' '+page?.items.map(t=>t.item));
    }
    if(name==='顺序'){
      byName('关闭工具').click();
      document.querySelector('nav button[title="歌单"]').click();
      (await wait(()=>document.querySelector('.playlistTile[title="重复位置"]'))).click();
      await wait(()=>document.querySelectorAll('.row').length===5);
      const rows=()=>document.querySelectorAll('.row');
      rows()[0].querySelector('.index').click();
      await wait(()=>live.current?.title.includes('01')&&live.sourceItem===0);
      byName('待播队列').click();
      const next=()=>[...document.querySelectorAll('.queue .miniRow')];
      await wait(()=>next().length===4);
      next()[2].click();
      await wait(()=>live.current?.title.includes('03'));
      await pause(360);
      if(next().length!==1){
        const reply=await request('upcoming',700156,{offset:0});
        throw Error('repeat cursor '+live.sourceItem+' rows '+next().length+' SDK '+reply.result.items.map(t=>t.item));
      }
      if(live.sourceItem!==3||!next()[0].innerText.includes('04')||!rows()[3].classList.contains('current')||
          rows()[1].classList.contains('current'))throw Error('wrong repeated occurrence');
      byName('关闭队列').click();
      await wait(()=>!document.querySelector('.queue'));
      const popupItem=label=>[...document.querySelectorAll('.songPopup button')].find(b=>b.textContent.includes(label)&&!b.disabled);
      const keyOnMenu=key=>document.activeElement.dispatchEvent(new KeyboardEvent('keydown',{key,bubbles:true,cancelable:true}));
      const rightClick=el=>el.dispatchEvent(new MouseEvent('contextmenu',{bubbles:true,cancelable:true,button:2}));
      rightClick(document.querySelector('.orderToggle'));
      await wait(()=>document.querySelectorAll('.orderMenu [role=menuitemradio]').length===4);
      keyOnMenu('Escape');
      await wait(()=>!document.querySelector('.orderMenu'));
      rightClick(rows()[2]);
      (await wait(()=>popupItem('加入歌单'))).click();
      await wait(()=>document.querySelector('.listDialog [aria-label="新歌单名称"]')&&document.querySelector('.listPicker'));
      document.querySelector('.transferOptions button:last-child').click();
      await wait(()=>document.querySelector('.listDialog[aria-label="移动到歌单"] .listPicker button:disabled'));
      byName('关闭歌单操作').click();
      await wait(()=>!document.querySelector('.listDialog'));
      rightClick(rows()[2]);
      (await wait(()=>popupItem('更多播放方式'))).focus();
      keyOnMenu('ArrowRight');
      await wait(()=>popupItem('播放相似歌曲'));
      keyOnMenu('ArrowLeft');
      await wait(()=>popupItem('更多播放方式')===document.activeElement);
      popupItem('收藏与稍后听').click();
      const personalBefore=live.personalRevision;
      (await wait(()=>popupItem('加入稍后听'))).click();
      await wait(()=>live.personalRevision!==personalBefore);
      await wait(()=>!document.querySelector('.songPopup'));
      rightClick(rows()[2]);
      (await wait(()=>popupItem('收藏与稍后听'))).click();
      (await wait(()=>popupItem('从稍后听移除'))).click();
      await wait(()=>!document.querySelector('.songPopup'));
      rightClick(rows()[2]);
      (await wait(()=>popupItem('文件与标签'))).click();
      await wait(()=>document.querySelector('[data-panel="selection"] .menuCommand'));
      const commands=[...document.querySelectorAll('.toolDetail .menuCommand')];
      if(!commands.some(b=>/Scan per-file track gain|扫描每个文件的音轨增益|逐个扫描音轨增益/i.test(b.textContent)))
        throw Error('missing host per-file ReplayGain command');
      const filter=document.querySelector('.commandSearch input');
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(filter,'NoSuchCommand-938');
      filter.dispatchEvent(new Event('input',{bubbles:true}));
      await wait(()=>!document.querySelector('.menuCommand'));
      filter.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true,cancelable:true}));
      await wait(()=>document.querySelector('.menuCommand'));
      byName('关闭工具').click();
      await wait(()=>!document.querySelector('.toolPanel'));
      if(live.sourceItem!==3||!live.playing)throw Error('song menu changed playback');
      const add=async(i,label)=>{
        const rev=live.queueRevision;
        rows()[i].querySelector('.queueTrigger').click();
        (await wait(()=>document.querySelector('.queueEntryMenu [aria-label="'+label+'"]'))).click();
        await wait(()=>live.queueRevision!==rev);
      };
      await add(2,'下一首播放');
      const stale=live.queueRevision;
      await add(4,'加入队尾');
      const queue=(await request('priority',700152,{offset:0})).result;
      if(queue.total!==2 || !queue.items[0].title.includes('02') || !queue.items[1].title.includes('04'))
        throw Error('priority insertion order');
      if((await request('queue_remove',700153,{index:0,track_id:queue.items[0].id,queueRevision:stale})).ok)
        throw Error('stale removal accepted');
      byName('待播队列').click();
      const order=()=>[...document.querySelectorAll('.queue .priorityRow strong')].map(b=>b.innerText.slice(-2)).join(',');
      await wait(()=>order()==='02,04');
      const front=()=>document.querySelector('.queue .priorityRow .miniRow');
      front().dispatchEvent(new MouseEvent('contextmenu',{bubbles:true,cancelable:true,button:2}));
      (await wait(()=>[...document.querySelectorAll('.queueMenu button')].find(b=>b.textContent.includes('下移一位')))).click();
      await wait(()=>order()==='04,02');
      front().dispatchEvent(new KeyboardEvent('keydown',{key:'ArrowDown',altKey:true,bubbles:true}));
      await wait(()=>order()==='02,04');
      for(const expected of ['04,02','02,04']){
        rightClick(front());
        const field=await wait(()=>document.querySelector('.slotForm input'));
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(field,'2');
        field.dispatchEvent(new Event('input',{bubbles:true}));
        await wait(()=>document.querySelector('.slotForm button:last-child:enabled'));
        field.form.requestSubmit();
        await wait(()=>order()===expected);
      }
      byName('清空优先插播').click();
      await wait(()=>live.priorityCount===0&&live.canUndoQueue&&byName('撤销队列操作'));
      if(live.sourceItem!==3||!live.playing)throw Error('clear disturbed playback');
      byName('撤销队列操作').click();
      await wait(()=>order()==='02,04');
      for(const left of [2,1]){
        const remove=()=>document.querySelectorAll('.queue .removePriority');
        await wait(()=>remove().length===left);
        const rev=live.queueRevision;
        remove()[0].click();
        await wait(()=>live.queueRevision!==rev);
      }
      await wait(()=>next().length===1&&!document.querySelector('.queue .removePriority'));
      if(!live.current.title.includes('03') || live.sourceItem!==3 || rows().length!==5)
        throw Error('queue edits disturbed source or playback');
      byName('关闭队列').click();
      await wait(()=>!document.querySelector('.queue'));
      byName('展开正在播放').click();
      await wait(()=>live.immersive&&document.querySelector('.stage .lines'));
      const stage=document.querySelector('.stage');
      stage.querySelector('[aria-label="下一首"]').click();
      await wait(()=>live.current?.title.includes('04')&&live.sourceItem===4);
      if(!stage.isConnected||!live.immersive)throw Error('next closed lyrics during a track change');
      stage.querySelector('[aria-label="上一首"]').click();
      await wait(()=>live.current?.title.includes('03')&&live.sourceItem===3);
      if(!stage.isConnected||!live.immersive)throw Error('previous closed lyrics during a track change');
      byName('桌面歌词设置').click();
      await wait(()=>byName('增大窗口宽度'));
      byName('关闭工具').click();
      await wait(()=>!document.querySelector('.toolPanel'));
      if(!stage.isConnected||!live.immersive)throw Error('desktop settings dismissed full screen');
      byName('收起正在播放').click();
      await wait(()=>!document.querySelector('.stage'));
      byName('设置与工具').click();
    }
  }
  byName('关闭工具').click();
  await wait(()=>!document.querySelector('.toolPanel'));
  window.dispatchEvent(new KeyboardEvent('keydown',{key:',',ctrlKey:true}));
  (await wait(()=>byName('播放与音频'))).click();
  await wait(()=>document.querySelector('.toolDetail[data-panel="settings:playback"] select'));
  const gain=()=>[...document.querySelectorAll('.toolDetail label')].find(el=>el.textContent.includes('回放增益'))?.querySelector('select');
  if(!gain())throw Error('missing ReplayGain');
  const oldGain=gain().value;
  for(const label of ['扫描当前歌曲','扫描整个音乐库']){
    const button=[...document.querySelectorAll('.toolDetail button')].find(b=>b.textContent.startsWith(label));
    if(!button)throw Error('missing '+label);
    button.click();
    await wait(()=>document.querySelector('.toolDetail p')?.textContent.includes('更新标签'));
    [...document.querySelectorAll('.toolDetail button')].find(b=>b.textContent==='取消').click();
    await wait(()=>gain()&&gain().value===oldGain);
  }
  for(const mode of ['track','album','off',oldGain]){
    gain().value=mode;gain().dispatchEvent(new Event('change',{bubbles:true}));
    await wait(()=>gain()&&!gain().disabled&&gain().value===mode);
  }
  byName('返回设置').click();
  await wait(()=>!document.querySelector('.toolDetail')&&byName('播放与音频'));
  (await wait(()=>byName('关闭工具'))).click();
  await wait(()=>!document.querySelector('.toolPanel'));
  byName('歌词').dispatchEvent(new MouseEvent('contextmenu',{bubbles:true,cancelable:true}));
  const opt=label=>[...document.querySelectorAll('.toolDetail [role=switch]')].find(b=>b.textContent===label);
  const flag=async(label,value)=>{
    const button=await wait(()=>!opt(label)?.disabled&&opt(label));
    if(button.getAttribute('aria-checked')!==String(value))button.click();
    await wait(()=>opt(label)?.getAttribute('aria-checked')===String(value)&&!opt(label)?.disabled);
  };
  await wait(()=>byName('减小不透明度'));
  const original=(await request('tool_read',701050,{key:'settings:desktop_lyrics'})).result;
  await flag('显示桌面歌词',true);
  await wait(()=>live.desktopLyrics);
  await flag('锁定并穿透鼠标',!original.locked);
  await wait(()=>live.desktopLocked!==original.locked);
  byName('减小不透明度').click();
  await wait(()=>byName('减小不透明度').parentElement.querySelector('output').textContent.includes(String(Math.round(original.opacity*100)-5)));
  const changed=(await request('tool_read',701051,{key:'settings:desktop_lyrics'})).result;
  if(Math.abs(changed.opacity-original.opacity+.05)>.001)throw Error('opacity failed');
  byName('增大不透明度').click();
  await wait(()=>byName('减小不透明度').parentElement.querySelector('output').textContent.includes(String(Math.round(original.opacity*100))));
  await flag('锁定并穿透鼠标',original.locked);
  await flag('显示桌面歌词',original.enabled);
  await wait(()=>live.desktopLyrics===original.enabled&&live.desktopLocked===original.locked);
  byName('关闭工具').click();
  await wait(()=>!document.querySelector('.toolPanel'));
  if(!live.playing || !live.current?.title.includes('03'))throw Error('settings interrupted playback');
  const homeLists=async()=>{
    document.querySelector('nav button[title="现在就听"]').click();
    await wait(()=>document.querySelector('.feed .newList'));
    byName('查看待播').click();
  };
  const listButton=(selector,title)=>[...document.querySelectorAll(selector+' button')].find(b=>b.textContent.includes(title)&&!b.disabled);
  await homeLists();
  document.querySelector('.feed .newList').click();
  const field=await wait(()=>document.querySelector('.listDialog input'));
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(field,'临时歌单');
  field.dispatchEvent(new Event('input',{bubbles:true}));
  await wait(()=>document.querySelector('.listDialog form button:enabled'));
  field.form.requestSubmit();
  const created=()=>live.playlists.find(p=>p.name==='临时歌单');
  await wait(()=>created()&&!document.querySelector('.listDialog'));
  await homeLists();
  const more=()=>document.querySelector('.feed .moreLists');
  const menuKey=key=>document.activeElement.dispatchEvent(new KeyboardEvent('keydown',{key,bubbles:true,cancelable:true}));
  if(!more()||document.querySelectorAll('.feed .fastLists button').length!==2)throw Error('unexpected inline actions');
  if(!document.querySelector('.menuCue'))throw Error('missing first use hint');
  more().focus();
  if(more().matches(':focus-visible'))await wait(()=>document.querySelector('.controlHint')?.textContent.includes('整单待播'));
  menuKey('ArrowUp');
  await wait(()=>document.activeElement===listButton('.listPopup','稍后听')&&document.querySelector('.listPopup'));
  menuKey('Home');
  await wait(()=>document.activeElement===listButton('.listPopup','加入歌单'));
  menuKey('Escape');
  await wait(()=>!document.querySelector('.listPopup')&&document.activeElement===more());
  if(document.querySelector('.menuCue'))throw Error('discovery hint did not retire');
  const fromMore=async title=>{
    more().click();
    (await wait(()=>listButton('.listPopup',title))).click();
  };
  await fromMore('加入歌单');
  (await wait(()=>listButton('.listPicker','临时歌单'))).click();
  await wait(()=>created()?.count===1&&!document.querySelector('.listDialog'));
  for(const option of ['加入队尾','下一首播放']){
    await fromMore('整单待播');
    (await wait(()=>listButton('.listPicker','临时歌单'))).click();
    if(option==='下一首播放')listButton('.listDialog','智能随机排列').click();
    (await wait(()=>listButton('.listPair',option))).click();
    await wait(()=>live.priorityCount===1&&!document.querySelector('.listDialog'));
    (await wait(()=>byName('清空优先插播'))).click();
    await wait(()=>live.priorityCount===0);
  }
  if(!live.playing||live.sourceItem!==3||created()?.count!==1)throw Error('playlist actions disturbed playback or contents');
  send('close',700260);
})().catch(async error=>{
  // Preserve the exact failed assertion in an extra test frame when the fixture is available.
  const details=document.createElement('pre');
  details.style.cssText='position:fixed;inset:0;background:white;color:black;font:18px monospace;white-space:pre-wrap';
  details.textContent=String(error.stack||error);
  document.body.replaceChildren(details);
  await new Promise(resolve=>setTimeout(resolve,250));
  window.chrome.webview.postMessage('capture-fixture');
  throw error;
});
