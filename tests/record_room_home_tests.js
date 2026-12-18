const assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm'),test=require('node:test');
function harness(){
 const paints=[],layers=[],texts=[],c={ssDensity:1,M:{cpad:24,cardTextH:58,pad:8},FONT:{},COL:{},HB_CARD:[],HB_PLPLAY:[],homeScroll:0,homeScrollT:0,plScroll:0,plScrollT:0,drag:'',NP:null,npTitleStr:'',npArtistStr:'',fb:{IsPlaying:false},shelfHandles:[],warmed:{},artistList:[],
 visiblePlaylists:()=>[],getAlbumCatalog:()=>({albums:Array.from({length:44},(_,i)=>({id:'album-'+i,album:'Album '+i,artist:'Artist '+i,year:i===7?'2025':'',handle:{i}}))}),ensureBuilt:()=>true,gateReady:()=>true,clampPx:(n,m)=>Math.max(0,Math.min(n,m)),hv:()=>false,ssArtistName:String,ssFontLineHeight:()=>0,ssTextClusters:Array.from,
 ssMeasureText:(gr,text,font)=>gr.CalcTextWidth(text,font),ssDrawFixedLabel:(gr,s,f,col,x,y,w,h)=>texts.push(s),ssAlpha:()=>0,
 ssDrawIdleRecord(){},drawIcon(){},drawRounded:(gr,x,y,w)=>paints.push({gr,x,y,w}),tL:(gr,text)=>texts.push(text),tC(){},tR(){},drawScrollbar(){},drawScrollbarH(){},drawPlaylistCard(){},startWarmHome(){},
 ssBeginViewport:(key,gr,x,y,w,h)=>{const layer={key,x,y,w,h,gr:{FillRoundRect(){},FillSolidRect(){},CalcTextWidth:s=>s.length*8},done:false};layers.push(layer);return {gr:layer.gr,finish(){layer.done=true;}};}};
 vm.createContext(c);vm.runInContext("Math.random=()=>0",c);for(const file of ['../core/corners','cards','home'])vm.runInContext(fs.readFileSync('theme/verdant/views/'+file+'.js','utf8'),c);
 return {c,paints,layers,texts,gr:{FillSolidRect(){},FillGradRect(){},FillRoundRect(){},FillPolygon(){},DrawPolygon(){},FillEllipse(){},SetSmoothingMode(){},DrawLine(){},CalcTextWidth:s=>s.length*8}};
}
test('track thumbnails apply the requested corners once per cached size and radius',()=>{
 const c={},masks=[];
 vm.runInNewContext(fs.readFileSync('theme/verdant/data/art.js','utf8'),c);
 const art={Width:400,Height:400,Resize:()=>({ApplyMask:m=>masks.push(m)})};
 Object.assign(c,{getArtK:()=>art,artLoaded:()=>true,roundMask:(w,r)=>r,thumbCache:{},thumbOrder:[],THUMB_CAP:50,capPut:(cache,order,limit,k,v)=>cache[k]=v});
 const first=c.getThumb({},'album',44,6);
 assert.ok(first);assert.equal(c.getThumb({},'album',44,6),first);
 assert.notEqual(c.getThumb({},'album',44,8),first);
 assert.deepEqual(masks,[6,8]);
});
test('masked album art uses one centered square crop and never distorts or masks the source',()=>{
 for(const [Width,Height,expected] of [[500,300,[100,0,300,300]],[300,501,[0,100,300,300]]]){
  const crops=[],masks=[],released=[],art={Width,Height},mask={},gr={DrawImage:(...args)=>crops.push(args)};
  const copy={GetGraphics:()=>gr,ReleaseGraphics:g=>released.push(g),ApplyMask:m=>masks.push(m)};
  const c={gdi:{CreateImage:(w,h)=>w===96&&h===96?copy:null},cArtOrder:[],CART_CAP:10,capPut:(cache,order,limit,k,v)=>cache[k]=v};
  vm.runInNewContext(fs.readFileSync('theme/verdant/data/art.js','utf8'),c);
  Object.assign(c,{getArt:()=>art,artLoaded:()=>true,albKey:()=> 'cover'});
  for(let i=0;i<2;i++)assert.equal(c.maskedArt({},'album',96,mask,'r10'),copy);
  assert.deepEqual(crops,[[art,0,0,96,96,...expected,0,255]]);
  assert.deepEqual(masks,[mask]);assert.deepEqual(released,[gr]);
 }
});

test('home shows real album navigation when verified artist list is empty inside a clipped viewport',()=>{
 const {c,paints,layers,texts,gr}=harness(),r={x:240,y:40,w:580,h:400};c.drawHome(gr,r);
 const cards=c.HB_CARD.filter(a=>a.kind==='album');assert.ok(cards.length>=3);assert.equal(c.HB_HOME_CONTINUE.album.id,'album-7');assert.equal(cards[0].id,'album-0');assert.equal(cards[0].y0,cards[1].y0);assert.ok(cards[0].x1<cards[1].x0);
 assert.equal(layers.length,1);assert.equal(layers[0].done,true);assert.ok(paints.every(a=>a.gr===layers[0].gr));assert.ok(cards.every(a=>a.y0>=layers[0].y&&a.y1<=r.y+r.h));assert.ok(texts.includes('今日推荐'));
 c.homeScroll=c.homeScrollT=c.HOME_MAXROW;paints.length=0;c.drawHome(gr,r);assert.equal(c.ssHomeAlbums.length,9);assert.equal(c.HB_CARD.at(-1).id,'album-4');assert.ok(c.HB_CARD.every(a=>a.y0>=layers[1].y&&a.y1<=r.y+r.h));
});

test('home primary control retains the discovery action while playing or paused',()=>{
 const {c,gr}=harness(),r={x:240,y:40,w:900,h:750};
 let playCalls=0;
 c.getAlbumCatalog=()=>({albums:[]});
 Object.assign(c,{view:'home',songsScroll:25,songsScrollT:25,repaintAll(){},ssPlayOrPause(){playCalls++;}});
 c.drawHome(gr,r);
 assert.equal(c.HB_HOME_CONTINUE.act,'browse');
 c.ssActivateHomeAction(c.HB_HOME_CONTINUE);
 assert.equal(c.view,'songs');assert.equal(c.songsScroll,0);assert.equal(playCalls,0);
 Object.assign(c,{view:'home',NP:{},npTitleStr:'Paused track',npArtistStr:'Artist'});c.fb.IsPaused=true;
 c.drawHome(gr,r);
 assert.equal(c.HB_HOME_CONTINUE.act,'browse');
 c.ssActivateHomeAction(c.HB_HOME_CONTINUE);
 assert.equal(playCalls,0);assert.equal(c.view,'songs');
 c.getAlbumCatalog=()=>({albums:[{id:'album',album:'A real release',artist:'Artist',handle:{}}]});
 c.drawHome(gr,r);assert.equal(c.HB_HOME_CONTINUE.act,'featured');assert.equal(c.HB_HOME_CONTINUE.album.id,'album');
});
test('home fills a panoramic recommendation and a responsive shelf at desktop widths',()=>{
 for(const [w,h] of [[1125,750],[1350,780],[2200,1320]]){
  const {c,gr,texts}=harness(),images=[];
  const art={Width:700,Height:900};
  const filters=[];gr.SetInterpolationMode=mode=>filters.push(mode);
  c.getArt=()=>art;gr.DrawImage=(...args)=>images.push(args);
  c.drawHome(gr,{x:300,y:40,w,h});
  assert.ok(texts.includes('首页')&&texts.includes('今日推荐')&&texts.includes('专辑选览'));
  assert.equal(images.length,1);assert.deepEqual(filters,[3,5]);
  const [image,x,y,dw,dh,sx,sy,sw,sh]=images[0];
  assert.equal(image,art);assert.ok(dw>w*.5&&dh>h*.32);
  assert.ok(Math.abs(dw/dh-sw/sh)<.03);
  assert.ok(sx>0&&sy>=0&&sx+sw<art.Width&&sy+sh<=art.Height,'crop printed margins away from banner edges');
  const cards=c.HB_CARD;
  assert.equal(cards.length,w===2200?8:5);assert.equal(c.HOME_MAXROW,0);
  assert.equal(cards[0].x0,300+c.M.cpad);
  assert.equal(cards.at(-1).x1,300+w-c.M.cpad);
  assert.equal(c.HB_HOME_ALBUMS.x1,cards.at(-1).x1);
  assert.ok(cards.every(a=>a.y0===cards[0].y0&&a.y0>y+dh&&a.y1<=40+h));
  const gaps=cards.slice(1).map((a,i)=>a.x0-cards[i].x1);
  assert.ok(Math.max(...gaps)-Math.min(...gaps)<=1);
 }
});

test('the shelf uses distinct recent catalog albums only when history is available',()=>{
 const {c,gr,texts}=harness(),r={x:300,y:40,w:1125,h:750};
 const albums=c.getAlbumCatalog().albums,byKey=new Map(albums.map(a=>[JSON.stringify([a.artist.toLowerCase(),a.album.toLowerCase()]),a]));
 const page=[12,12,16,23,25,29].map(i=>albums[i]);
 let calls=0;
 Object.assign(c,{ssState:{pid:12,personal:{enabled:true,history_enabled:true,history_count:6,revision:10}},getAlbumCatalog:()=>({albums,byKey}),
   ssSend(op,args,reply){calls++;assert.equal(op,'personal_list');reply({personal:{kind:'history',revision:10,items:page}});}});
 c.drawHome(gr,r);c.drawHome(gr,r);
 assert.equal(calls,1);assert.ok(texts.includes('最近播放'));
 assert.deepEqual(Array.from(c.HB_CARD,x=>x.id),['album-12','album-16','album-23','album-25','album-29']);
 c.ssState.personal.enabled=false;texts.length=0;c.drawHome(gr,r);
 assert.ok(texts.includes('专辑选览')&&!texts.includes('最近播放'));
});

test('old history replies cannot repopulate a cleared or newer home shelf',()=>{
 const {c,gr,texts}=harness(),r={x:300,y:40,w:1125,h:750},pending=[];
 const albums=c.getAlbumCatalog().albums,byKey=new Map(albums.map(a=>[JSON.stringify([a.artist.toLowerCase(),a.album.toLowerCase()]),a]));
 Object.assign(c,{ssState:{pid:1,personal:{enabled:true,history_enabled:true,history_count:12,revision:1}},
   getAlbumCatalog:()=>({albums,byKey}),ssSend(op,args,reply){pending.push(reply);}});
 c.drawHome(gr,r);
 c.ssState.personal={...c.ssState.personal,revision:2};c.drawHome(gr,r);
 pending[1]({personal:{kind:'history',revision:2,items:albums.slice(10,15)}});
 pending[0]({personal:{kind:'history',revision:1,items:albums.slice(15,20)}});
 c.drawHome(gr,r);assert.equal(c.HB_CARD[0].id,'album-10');
 c.ssState.personal={...c.ssState.personal,revision:3,history_count:0};texts.length=0;c.drawHome(gr,r);
 assert.equal(pending.length,2);assert.ok(texts.includes('专辑选览'));
});

test('high density and narrow panes keep the banner button and shelf actions in bounds',()=>{
 for(const ssDensity of [1,1.3,1.75])for(const w of [260,460,700,1080,1800]){
  const {c,gr}=harness(),r={x:220,y:40,w,h:640};
  c.ssDensity=ssDensity;c.getArt=()=>({Width:2048,Height:512});
  gr.DrawImage=(img,x,y,width,height,sx,sy,sw,sh)=>{
   assert.ok(sx>=0&&sy>=0&&sx+sw<=img.Width&&sy+sh<=img.Height);
   assert.ok(Math.abs(sw/sh-width/height)<.03);
  };
  c.drawHome(gr,r);
  for(const a of [c.HB_HOME_CONTINUE,c.HB_HOME_ALBUMS,...c.HB_CARD]){
   assert.ok(a&&a.x0>=r.x&&a.x1<=r.x+r.w&&a.y0>=r.y&&a.y1<=r.y+r.h);
  }
 }
});

test('a short window keeps the primary action inside the main panel and clears old scroll targets',()=>{
 const {c,gr}=harness(),r={x:182,y:40,w:350,h:95};
 c.SB={};c.SBH={};c.drawHome(gr,r);
 assert.ok(c.HB_HOME_CONTINUE.y1<=r.y+r.h);
 assert.equal(c.HB_HOME_ALBUMS,null);assert.equal(c.HB_CARD.length,0);
 assert.equal(c.SB,null);assert.equal(c.SBH,null);
});


test('the idle homepage can play its featured album through the native collection action',()=>{
 const {c,gr}=harness(),r={x:240,y:40,w:1125,h:750};
 let sent;
 c.ssPlayCollection=(op,albums)=>{sent={op,albums};};
 c.drawHome(gr,r);
 assert.equal(c.HB_HOME_CONTINUE.act,'featured');
 assert.ok(c.HB_HOME_CONTINUE.y1<c.HB_CARD[0].y0);
 c.ssActivateHomeAction(c.HB_HOME_CONTINUE);
 assert.equal(sent.op,'play_album');assert.equal(sent.albums[0].id,'album-7');
});
test('the home recommendation uses a contrasting play capsule in both themes',()=>{
 const {c,gr}=harness(),r={x:240,y:40,w:1125,h:750};
 const palette={UISCALE:1,gdi:{Font:()=>({})}};
 vm.runInNewContext(fs.readFileSync('theme/verdant/core/tokens.js','utf8'),palette);
 function luminance(color){
  return [0.2126,0.7152,0.0722].reduce((total,weight,i)=>{
   const channel=((color>>((2-i)*8))&255)/255;
   return total+weight*(channel<=0.04045?channel/12.92:((channel+0.055)/1.055)**2.4);
  },0);
 }
 function contrast(a,b){const values=[luminance(a),luminance(b)];return (Math.max(...values)+0.05)/(Math.min(...values)+0.05);}
 for(const mode of ['dark','light']){
  const circles=[],plays=[];
  c.COL=palette.ssPalette(mode);
  c.ssFillCapsule=(g,x,y,w,h,color)=>circles.push({x,y,w,h,color});
  c.drawIcon=(g,name,color)=>{if(name==='play')plays.push(color);};
  c.drawHome(gr,r);
  assert.equal(circles.length,1);assert.equal(plays.length,1);
  const circle=circles[0],hit=c.HB_HOME_CONTINUE;
  assert.ok(contrast(circle.color,c.COL.base)>=3,mode+' button against the page');
  assert.ok(contrast(plays[0],circle.color)>=3,mode+' icon against the button');
  assert.ok(circle.w>circle.h*2);assert.ok(circle.h>=38);
  assert.deepEqual([circle.x,circle.y],[hit.x0,hit.y0]);
  assert.equal(hit.x1,hit.x0+circle.w);
 }
});
test('album names reserve two title lines and the selection avoids repeated names',()=>{
 const {c}=harness(),gr={CalcTextWidth:s=>Array.from(s).length*8};
 const long='TV Soundtrack Special Edition';
 const wrapped=Array.from(c.ssAlbumTitleLines(gr,long,112));
 assert.equal(wrapped.length,2);assert.equal(wrapped.join(' '),long);
 const duplicate=[{album:'Same Work',artist:'A',year:'2026'},{album:'Same Work',artist:'B',year:'2026'},{album:'Another Work',artist:'B',year:'2025'}];
 assert.deepEqual(Array.from(c.ssHomeAlbumSelection(duplicate),a=>a.album),['Same Work','Another Work']);
 const discs=[{album:'Soundtrack [Disc 1]',artist:'A'},{album:'Soundtrack [Disc 2]',artist:'B'},{album:'Another Work',artist:'C'}];
 assert.deepEqual(Array.from(c.ssHomeAlbumSelection(discs),a=>a.album),['Soundtrack [Disc 1]','Another Work']);
});

test('featured album advances through the catalog, survives reload and stays stable during repaints',()=>{
 const {c}=harness(),albums=c.getAlbumCatalog().albums,saved=new Map();
 c.window={SetProperty:(key,value)=>saved.set(key,value),GetProperty:(key,fallback)=>saved.get(key)||fallback};
 vm.runInContext('Math.random=()=>0.5',c);
 const seen=new Set();
 assert.notEqual(c.ssHomeAlbumSelection(albums)[0].id,'album-7');
 for(let i=0;i<albums.length;i++){
   const id=c.ssHomeAlbumSelection(albums)[0].id;
   assert.equal(seen.has(id),false);seen.add(id);
   assert.equal(c.ssHomeAlbumSelection(albums.slice())[0].id,id);
   c.ssAdvanceHomeRecommendation();
 }
 const last=c.ssHomeLastId;
 vm.runInContext(fs.readFileSync('theme/verdant/views/home.js','utf8'),c);
 assert.equal(c.ssHomeLastId,last);
 assert.notEqual(c.ssHomeAlbumSelection(albums)[0].id,last);
});

test('one real history album is enough for a listening shortcut without enabling recording',()=>{
 const {c,gr,texts}=harness(),albums=c.getAlbumCatalog().albums.slice(0,2),byKey=new Map(albums.map(a=>[JSON.stringify([a.artist.toLowerCase(),a.album.toLowerCase()]),a]));
 Object.assign(c,{ssState:{pid:1,personal:{enabled:true,history_enabled:true,history_count:1,revision:2}},getAlbumCatalog:()=>({albums,byKey}),
 ssSend(op,args,reply){reply({personal:{kind:'history',revision:2,items:[albums[1]]}});}});
 c.drawHome(gr,{x:0,y:0,w:1640,h:930});
 assert.ok(texts.includes('继续收听'));assert.equal(c.HB_HOME_LISTEN.album,albums[1]);
 assert.ok(c.HB_HOME_LISTEN.x0>c.HB_HOME_CONTINUE.x1);
 c.ssState.personal.history_enabled=false;c.drawHome(gr,{x:0,y:0,w:1640,h:930});assert.equal(c.HB_HOME_LISTEN,null);
});
