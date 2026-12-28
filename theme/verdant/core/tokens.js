/* verdant/core/tokens.js -- design tokens: colours, metrics, fonts, glyphs, text + icon drawing
   Part of Verdant, an Apple Music-style theme for foobar2000. Loaded by main.js;
   every module shares one global scope, so load order is set there. */

/* ------------------------- colour helpers ------------------------- */
function RGB(r,g,b){ return (0xff000000|(r<<16)|(g<<8)|b); }
function RGBA(r,g,b,a){ return ((a<<24)|(r<<16)|(g<<8)|b); }

/* ------------------------- tokens -------------------------
   The two knobs worth touching are UISCALE (a panel property now -- see core/props.js) and
   M.navW / M.queueW (sidebar and queue-pane widths). Everything else is derived layout. */
var SS_APPEARANCE='light';try{if(window.GetProperty('SmartShuffle: appearance','light')==='dark')SS_APPEARANCE='dark';}catch(e){}
function ssAlpha(c,a){return ((a<<24)|(c&0xffffff));}
function ssInk(a){return ssAlpha(COL.text,a);}
function ssAccent(a){return ssAlpha(COL.green,a);}
/* Historical green names remain aliases for the single record-room accent. */
function ssPalette(mode){
  if(mode==='light')return {
    fsBase:RGB(8,13,35),fsInk:RGB(255,255,255),fsVeil:RGB(4,8,29),footer:RGB(255,255,255),
    black:RGB(245,245,247),base:RGB(255,255,255),elev:RGB(246,247,249),hover:RGB(235,236,240),
    text:RGB(29,29,31),text2:RGB(90,90,95),text3:RGB(115,115,120),
    textSecondary:RGB(82,82,88),textMuted:RGB(108,108,114),
    green:RGB(10,110,240),greenC:RGB(10,110,240),greenHover:RGB(0,92,214),
    playingAccent:RGB(10,110,240),lyricAccent:RGB(10,110,240),buttonAccent:RGB(4,85,193),
    accentFill:RGB(4,85,193),accentFillHover:RGB(0,73,173),accentFillPress:RGB(0,58,146),onAccentFill:RGB(255,255,255),
    accentText:RGB(10,110,240),accentTint:RGBA(0,122,255,26),onDisabled:RGB(122,124,132),
    listStripe:RGB(246,248,251),rowHover:RGBA(16,17,19,10),rowActive:RGBA(10,110,240,18),line:RGB(228,230,234),seekbg:RGB(219,222,227),
    splitter:RGB(210,212,218),gridLine:RGBA(16,17,19,40),gridAxis:RGBA(16,17,19,80),
    popup:RGB(255,255,255),popupAlt:RGB(249,250,252),submenuLine:RGB(212,216,224),button:RGB(238,239,243),buttonHover:RGB(228,230,235),
    input:RGB(242,243,246),banner:RGB(246,247,250),cardHover:RGB(242,243,246),skeleton:RGB(236,237,241),
    pill:RGB(240,241,245),accentMuted:RGB(214,228,252),onAccent:RGB(255,255,255),onDanger:RGB(255,255,255),
    danger:RGB(215,38,61),dangerHover:RGB(180,28,48),error:RGB(200,40,60),
    shadow:RGBA(10,12,16,18),scrim:RGBA(10,12,16,54),modalScrim:RGBA(10,12,16,72),
    play:RGB(10,110,240),onPlay:RGB(255,255,255)
  };
  return {
    fsBase:RGB(8,13,35),fsInk:RGB(255,255,255),fsVeil:RGB(4,8,29),footer:RGB(30,30,33),
    black:RGB(24,24,26),base:RGB(30,30,33),elev:RGB(42,42,46),hover:RGB(40,42,47),
    text:RGB(245,245,247),text2:RGB(205,208,216),text3:RGB(181,185,196),
    textSecondary:RGB(216,218,224),textMuted:RGB(182,186,194),
    green:RGB(64,156,255),greenC:RGB(64,156,255),greenHover:RGB(100,180,255),
    playingAccent:RGB(64,156,255),lyricAccent:RGB(152,210,255),buttonAccent:RGB(14,101,209),
    accentFill:RGB(14,101,209),accentFillHover:RGB(9,89,199),accentFillPress:RGB(6,67,161),onAccentFill:RGB(255,255,255),
    accentText:RGB(152,210,255),accentTint:RGBA(10,132,255,44),onDisabled:RGB(182,186,196),
    listStripe:RGB(40,40,44),rowHover:RGBA(255,255,255,14),rowActive:RGBA(64,156,255,26),
    line:RGB(48,50,55),splitter:RGB(55,55,60),gridLine:RGBA(255,255,255,26),gridAxis:RGBA(255,255,255,64),seekbg:RGB(62,65,72),
    popup:RGB(43,43,47),popupAlt:RGB(54,54,60),submenuLine:RGB(76,79,87),button:RGB(44,46,52),buttonHover:RGB(54,57,64),
    input:RGB(38,40,45),banner:RGB(32,34,39),cardHover:RGB(38,40,45),skeleton:RGB(36,38,43),
    pill:RGB(36,38,43),accentMuted:RGB(34,48,72),onAccent:RGB(8,10,14),onDanger:RGB(255,255,255),
    danger:RGB(198,30,44),dangerHover:RGB(214,42,56),error:RGB(255,120,110),
    shadow:RGBA(0,0,0,110),scrim:RGBA(0,0,0,150),modalScrim:RGBA(6,9,16,88),
    play:RGB(64,156,255),onPlay:RGB(8,10,14)
  };
}
var COL=ssPalette(SS_APPEARANCE);
var ssStageColors=ssPalette('dark');
function ssWithStageColors(draw){
  if(SS_APPEARANCE!=='light'||typeof fsMode==='undefined'||!fsMode||
     typeof ssFsUseBlurBg!=='function'||!ssFsUseBlurBg())return draw();
  var saved=COL,mode=SS_APPEARANCE;
  try{COL=ssStageColors;SS_APPEARANCE='dark';return draw();}
  finally{COL=saved;SS_APPEARANCE=mode;}
}
var M = { pad:8, gap:10, navW:240, queueW:300, barH:96, navTopH:94, rowH:58, cardTextH:52, radius:6, cpad:24, headH:280, artSz:200 };
var SS_RAD={sm:4,md:8,lg:12,xl:16};
// WebView uses document-local faces only. Keep the fallback stack usable without the embedded files.
var SS_WEB_FONT='"Inter", "Segoe UI Variable", "Segoe UI", "SS Kana", "Microsoft YaHei UI", "Yu Gothic UI", sans-serif';
var SS_WEB_INTER={400:'Regular',500:'Medium',600:'SemiBold'};
var SS_WEB_KANA={400:'Yu Gothic UI Regular',600:'Yu Gothic UI Semibold',700:'Yu Gothic UI Bold'};
var SS_WEB_TYPE={
  bodySize:'15px',controlSize:'14px',captionSize:'13px',fineSize:'12px',
  headingSize:'clamp(26px,2.3vw,36px)',sectionSize:'clamp(20px,1.6vw,26px)',
  heroSize:'clamp(34px,min(4.1vw,5.9vh),68px)',lyricSize:'clamp(22px,2.4vw,44px)',
  regular:400,medium:500,semibold:600,bold:700
};
var SS_WINDOW_COLORS={
  closeFill:RGB(255,95,87),closeEdge:RGBA(224,68,62,185),closeMark:RGBA(96,0,4,195),
  minimizeFill:RGB(254,188,46),minimizeEdge:RGBA(218,158,28,185),minimizeMark:RGBA(153,87,0,215),
  maximizeFill:RGB(40,200,64),maximizeEdge:RGBA(24,166,40,185),maximizeMark:RGBA(0,101,0,215)
};
M.rad=SS_RAD;
function ssRad(tier,scale){
  var base=SS_RAD[tier]||M.radius;
  var s=scale===undefined?(typeof ssDensity==='number'?ssDensity:1):scale;
  return Math.max(2,Math.round(base*s));
}
var PALETTE=[RGB(105,75,68),RGB(108,95,78),RGB(130,74,85),RGB(81,91,101),RGB(133,108,76),RGB(102,105,87),RGB(119,93,100),RGB(95,107,111),RGB(115,87,66),RGB(94,86,91)];

/* ------------------------- fonts (create once) -------------------------
   Every font is built here at load time from UISCALE, which core/props.js has already resolved
   from the panel property (or the display DPI). That is why props.js loads first, and why a
   scale change needs a panel reload rather than just a repaint.
   Titles, controls and metadata are distinguished by size and colour. */
var ssDensity=1;
var SS_FONT_META=[],SS_FIT_FONTS=[],SS_SCRIPT_FONTS={};
var SS_MIN_TEXT_SIZE=12;
function ssFontFloor(name){return name==='Segoe MDL2 Assets'?1:SS_MIN_TEXT_SIZE;}
function ssCreateFont(name,sz,style){
  style=style||0;
  var size=Math.max(ssFontFloor(name),Math.round(sz*UISCALE)),font=gdi.Font(name,size,style);
  SS_FONT_META.push({font:font,name:name,size:size,style:style});
  return font;
}
function ssHasFont(name){
  try{return typeof utils!=='undefined'&&utils&&typeof utils.CheckFont==='function'&&!!utils.CheckFont(name);}catch(e){return false;}
}
var ssHeadingLatinCache=null,ssCjkHeadingCache=null;
function ssResetFontWeightCache(){ssHeadingLatinCache=null;ssCjkHeadingCache=null;SS_SCRIPT_FONTS={};}
function ssHeadingLatinSpec(){
  if(ssHeadingLatinCache)return ssHeadingLatinCache;
  ssHeadingLatinCache=ssHasFont('Segoe UI Semibold')?{name:'Segoe UI Semibold',style:0}:{name:'Segoe UI',style:1};
  return ssHeadingLatinCache;
}
function ssCjkHeadingSpec(){
  if(ssCjkHeadingCache)return ssCjkHeadingCache;
  var mediums=['PingFang SC Medium','HarmonyOS Sans SC Medium','MiSans Medium','Source Han Sans SC Medium','Source Han Sans CN Medium','Noto Sans SC Medium'];
  for(var i=0;i<mediums.length;i++){
    if(ssHasFont(mediums[i])){ssCjkHeadingCache={name:mediums[i],style:0};return ssCjkHeadingCache;}
  }
  if(ssHasFont('DengXian')){ssCjkHeadingCache={name:'DengXian',style:1};return ssCjkHeadingCache;}
  ssCjkHeadingCache={name:'Microsoft YaHei UI',style:1};
  return ssCjkHeadingCache;
}
function ssUIFont(sz,style){
  if(style===1){
    var spec=ssHeadingLatinSpec();
    return ssCreateFont(spec.name,sz,spec.style);
  }
  return ssCreateFont('Segoe UI',sz,style||0);
}
function ssCreateFonts(){return {
  // Page titles, sections and artwork captions.
  title:ssUIFont(28,1), sect2:ssUIFont(21,1), sect:ssUIFont(17,1),
  card:ssUIFont(16,1), meta:ssUIFont(14), eyebrow:ssUIFont(14),
  // Navigation, menus and search input.
  searchTxt:ssUIFont(15), tab:ssUIFont(15), lib:ssUIFont(14),
  action:ssUIFont(13,1), nav:ssUIFont(15), navSection:ssUIFont(12), pl:ssUIFont(13), plSub:ssUIFont(12), menuPrimary:ssUIFont(13), menu:ssUIFont(12),
  titleMenu:ssCreateFont('Segoe UI',14),
  // Track lists, lyrics and now playing.
  rowTitle:ssUIFont(16), rowArtist:ssUIFont(13), rowNum:ssUIFont(13), rowCell:ssUIFont(14),
  head:ssUIFont(12), qName:ssUIFont(13), qArtist:ssUIFont(12), lyric:ssUIFont(16),
  npTitle:ssUIFont(17,1), npArtist:ssUIFont(14), time:ssUIFont(13),
  // Fullscreen text.
  fsCurrent:ssUIFont(40,1), fsTitle:ssUIFont(26,1), fsArtist:ssCreateFont('Segoe UI',18),
  fsSrc:ssCreateFont('Segoe UI',13), fsSrcName:ssCreateFont('Segoe UI',13), fsLyric:ssCreateFont('Segoe UI',28),
  // Fallback symbols.
  icon:ssCreateFont('Segoe MDL2 Assets',15), iconBtn:ssCreateFont('Segoe MDL2 Assets',18),
  navIco:ssCreateFont('Segoe MDL2 Assets',24)
};}
var FONT=ssCreateFonts();
function chr(c){ return String.fromCharCode(c); }
// MDL2 fallbacks for legacy icons when gdi.LoadSVG is unavailable.
var GLYPH = {
  play:chr(0xE768), pause:chr(0xE769), prev:chr(0xE892), next:chr(0xE893),
  volume:chr(0xE767),
  search:chr(0xE721), home:chr(0xE80F), add:chr(0xE710), more:chr(0xE712), close:chr(0xE711), clock:chr(0xE823),
  songs:chr(0xE8D6), album:chr(0xE93C), artist:chr(0xE77B), stats:chr(0xE9D2), back:chr(0xE76B)
};
var CH_DOT=chr(0xB7), CH_BULL=chr(0x2022);

/* ------------------------- DrawText flags ------------------------- */
var DT_L = 0x4|0x20|0x800|0x8000;        // left + vcenter + singleline + noprefix + end-ellipsis
var DT_R = 0x2|0x4|0x20|0x800;           // right + vcenter + singleline + noprefix
var DT_C = 0x1|0x4|0x20|0x800;           // center + vcenter + singleline + noprefix
// Labels own their supplied rectangles. Fit their height down to the readable floor.
var ssLineHeights=new Map();
function lineH(gr,f){
  var key=f.Name+'|'+f.Size+'|'+(f.Style||0);
  if(ssLineHeights.has(key))return ssLineHeights.get(key);
  // ssTextRuns measures CJK with its own face. Asking GDI+ to look up missing
  // ideographs for each new Segoe size stalls the first large fullscreen frame.
  var sample=/^Segoe UI(?: Semibold)?$/.test(f.Name)?'Ag':'国Agあ';
  var n=0; try{ n=Math.ceil(gr.CalcTextHeight(sample,f)); }catch(e){ n=0; }
  if(ssLineHeights.size>=512)ssLineHeights.clear();
  if(n>0)ssLineHeights.set(key,n);
  return n;
}
var fitY=0, fitH=0;
function fitV(gr,f,y,h){fitY=y;fitH=h;}
function ssFitFont(gr,font,height,text,width){
  var limit=Math.max(1,Math.floor(height)),fitWidth=width!==undefined;
  var floor=fitWidth?Math.min(ssFontFloor(font.Name),8):ssFontFloor(font.Name);
  if((font.Size||floor)>=floor&&lineH(gr,font)<=limit+2&&(!fitWidth||gr.CalcTextWidth(text,font)<=width))return font;
  var key=fitWidth?String(text)+'|'+Math.floor(width):'';
  for(var i=0;i<SS_FIT_FONTS.length;i++){var c=SS_FIT_FONTS[i];if(c.base===font&&c.height===limit&&c.key===key)return c.font;}
  var meta=null;for(i=0;i<SS_FONT_META.length;i++)if(SS_FONT_META[i].font===font){meta=SS_FONT_META[i];break;}
  if(!meta)meta={name:font.Name||'Segoe UI',size:font.Size||14,style:font.Style||0};
  var ratio=Math.min(1,limit/Math.max(1,lineH(gr,font)));if(fitWidth)ratio=Math.min(ratio,width/Math.max(1,gr.CalcTextWidth(text,font)));
  var size=Math.max(floor,Math.floor(meta.size*ratio)),f;
  do{f=gdi.Font(meta.name,size,meta.style);if(lineH(gr,f)<=limit&&(!fitWidth||gr.CalcTextWidth(text,f)<=width))break;}while(--size>=floor);
  if(SS_FIT_FONTS.length>=192)SS_FIT_FONTS=[];
  SS_FIT_FONTS.push({base:font,height:limit,key:key,font:f});
  if(SS_FONT_META.length<512)SS_FONT_META.push({font:f,name:meta.name,size:size,style:meta.style});
  return f;
}
var SS_CJK=/[⺀-鿿぀-ヿ가-퟿豈-﫿＀-￯\u{20000}-\u{323af}]/u;
var SS_WESTERN=/[A-Za-z0-9À-ʯ]/;
var SS_BIDI=/[֐-ࣿ‎‏‪-‮⁦-⁩יִ-﷿ﹰ-﻿\u{10800}-\u{10fff}\u{1e800}-\u{1eeff}]/u;
var SS_FONT_MARK=/[̀-゙ͯ-゚︀-️\u{e0100}-\u{e01ef}]/u;
var SS_RUN_FORMAT=0x1800; // NoWrap and MeasureTrailingSpaces
var SS_GRAPHEMES=typeof Intl!=='undefined'&&typeof Intl.Segmenter==='function'?new Intl.Segmenter():null;
function ssUiFontCutoff(){
  var u=(typeof UISCALE==='number'&&UISCALE>0)?UISCALE:1;
  var d=(typeof ssDensity==='number'&&ssDensity>0)?ssDensity:1;
  return Math.round(22*Math.max(1,u)*Math.max(1,d));
}
function ssCjkFont(font){
  var meta=null;for(var i=0;i<SS_FONT_META.length;i++)if(SS_FONT_META[i].font===font){meta=SS_FONT_META[i];break;}
  if(!meta||(meta.name!=='Inter'&&meta.name!=='Segoe UI'&&meta.name!=='Segoe UI Semibold'))return font;
  var heading=!!(meta.style&1)||meta.name==='Segoe UI Semibold';
  var spec=heading?ssCjkHeadingSpec():{name:'Microsoft YaHei UI',style:meta.style||0};
  var size=meta.size;
  // CFF OpenType fonts (Source Han / Noto Sans) and DengXian lack TrueType grid-fitting instructions
  // at UI sizes (<=22px logical, scaled by DPI/density), causing spindly/uneven strokes under GDI+.
  // Always use TrueType-hinted Microsoft YaHei UI for body/card/section/menu sizes; reserve Medium
  // CJK faces for large display titles (> cutoff).
  if(heading&&size<=ssUiFontCutoff())spec={name:'Microsoft YaHei UI',style:font===FONT.action||SS_APPEARANCE==='dark'?0:1};
  var key=spec.name+'|'+size+'|'+spec.style;
  // Prefer refined Medium/Semibold CJK heading faces over heavy 700 YaHei UI Bold when installed.
  if(!SS_SCRIPT_FONTS[key]){
    var face=gdi.Font(spec.name,size,spec.style);
    SS_FONT_META.push({font:face,name:spec.name,size:size,style:spec.style});
    SS_SCRIPT_FONTS[key]=face;
  }
  return SS_SCRIPT_FONTS[key];
}
function ssScriptFont(text,font){return SS_CJK.test(text)?ssCjkFont(font):font;}
function ssTextClusters(text){
  if(SS_GRAPHEMES)return Array.from(SS_GRAPHEMES.segment(text),function(part){return part.segment;});
  var clusters=[];
  for(var ch of text){
    var last=clusters.length-1;
    if(last>=0&&(SS_FONT_MARK.test(ch)||ch==='‍'||clusters[last].endsWith('‍')))clusters[last]+=ch;
    else clusters.push(ch);
  }
  return clusters;
}
function ssLatinInk(font){
  if(SS_APPEARANCE!=='dark'||!font||font.Name!=='Segoe UI'||font.Style||font.Size>24)return font;
  var key='medium|'+font.Size;
  if(!SS_SCRIPT_FONTS[key])SS_SCRIPT_FONTS[key]=ssHasFont('Segoe UI Semibold')?gdi.Font('Segoe UI Semibold',font.Size,0):font;
  return SS_SCRIPT_FONTS[key];
}
function ssTextRuns(text,font){
  if(SS_BIDI.test(text))return [{text:text,font:font}];
  var original=font;font=ssLatinInk(font);
  if(!SS_CJK.test(text))return [{text:text,font:font}];
  var cjk=ssCjkFont(original);
  if(!SS_WESTERN.test(text)||cjk===font)return [{text:text,font:cjk}];
  var runs=[],part='',face=null;
  for(var ch of text){
    var next=SS_CJK.test(ch)?cjk:SS_WESTERN.test(ch)?font:face||font;
    if(face&&next!==face){runs.push({text:part,font:face});part='';}
    part+=ch;face=next;
  }
  runs.push({text:part,font:face||font});
  return runs;
}
function ssFontLineHeight(font){
  var cjk=ssCjkFont(font);
  return Math.ceil(Math.max(font.Height||font.Size*1.3||0,cjk.Height||cjk.Size*1.3||0));
}
var SS_TRACK_LINE_HEIGHTS=null;
function ssTrackTextMetrics(s,compact){
  var lines=SS_TRACK_LINE_HEIGHTS;
  if(!lines||lines.fonts!==FONT)lines=SS_TRACK_LINE_HEIGHTS={fonts:FONT,title:ssFontLineHeight(FONT.rowTitle)+1,detail:ssFontLineHeight(FONT.rowArtist)+1};
  var title=Math.max(Math.round((compact?20:22)*s),lines.title);
  var detail=Math.max(Math.round((compact?16:18)*s),lines.detail);
  return {title:title,detail:detail,height:title+detail+Math.round((compact?5:8)*s)};
}
M.rowH=Math.max(M.rowH,ssTrackTextMetrics(1,false).height);
function ssDisplayOption(key,values,fallback){
  try{var v=window.GetProperty('SmartShuffle: '+key,fallback);return values.indexOf(v)>=0?v:fallback;}
  catch(e){return fallback;}
}
var ssRowDensity=ssDisplayOption('list density',['auto','compact','standard','airy'],'auto');
var ssLyricGap=ssDisplayOption('lyric spacing',[22,28,40],28);
function ssListRowHeight(s){
  var dpi=Math.max(1,UISCALE),logical=(typeof H==='number'?H:1080)/dpi;
  var target=ssRowDensity==='compact'?50:ssRowDensity==='standard'?58:ssRowDensity==='airy'?68:
    logical<900?54:logical<1260?58:logical<1800?62:66;
  return Math.max(Math.round(target*dpi),ssTrackTextMetrics(Math.min(s,1.10),false).height,Math.round(40*s),M.rowH>58?Math.round(M.rowH):0);
}
function ssRunWidth(gr,text,font){
  if(!text)return 0;
  var measure=typeof gr.MeasureString==='function'&&gr.MeasureString(text,font,0,0,Math.max(4096,text.length*(font.Size||32)*2),1024,SS_RUN_FORMAT);
  return measure&&measure.Width>0?measure.Width:gr.CalcTextWidth(text,font,true);
}
function ssFontSizeOf(font){
  for(var i=0;i<SS_FONT_META.length;i++)if(SS_FONT_META[i].font===font)return SS_FONT_META[i].size;
  return font&&font.Size?font.Size:14;
}
function ssResizeRunFont(font,size){
  if(!font||ssFontSizeOf(font)<=size)return font;
  var meta=null;for(var i=0;i<SS_FONT_META.length;i++)if(SS_FONT_META[i].font===font){meta=SS_FONT_META[i];break;}
  var name=meta?meta.name:(font.Name||'Segoe UI'),style=meta?meta.style:(font.Style||0);
  var key='sync|'+name+'|'+size+'|'+style;
  for(i=0;i<SS_FIT_FONTS.length;i++)if(SS_FIT_FONTS[i].key===key)return SS_FIT_FONTS[i].font;
  var f=gdi.Font(name,size,style);
  SS_FONT_META.push({font:f,name:name,size:size,style:style});
  if(SS_FIT_FONTS.length>=192)SS_FIT_FONTS=[];
  SS_FIT_FONTS.push({base:font,height:0,key:key,font:f});
  return f;
}
function ssFitRuns(gr,runs,h,fixed){
  if(fixed||h===undefined)return;
  var minSize=Infinity;
  for(var i=0;i<runs.length;i++){
    runs[i].font=ssFitFont(gr,runs[i].font,h);
    var sz=ssFontSizeOf(runs[i].font);
    if(sz<minSize)minSize=sz;
  }
  if(runs.length>1&&isFinite(minSize)){
    for(i=0;i<runs.length;i++){
      if(ssFontSizeOf(runs[i].font)>minSize)runs[i].font=ssResizeRunFont(runs[i].font,minSize);
    }
  }
}
function ssMeasuredRuns(gr,text,font,h,fixed){
  var runs=ssTextRuns(String(text),font);
  ssFitRuns(gr,runs,h,fixed);
  for(var run of runs)run.width=ssRunWidth(gr,run.text,run.font);
  return runs;
}
function ssMeasureText(gr,text,font,h){
  var width=0;
  for(var run of ssMeasuredRuns(gr,text,font,h,false))width+=run.width;
  return width;
}
var ssTextRenderingHint=4; // GDI+ AntiAlias (unhinted grayscale): used for large display headings (>22px logical) in light mode.
var ssPaneTextFade=false,ssPaneTextBg=null,ssPaneLabelWidths=new Map(),ssPaneLabelImages=new Map();
// Store only the final transparent ink, at its display size. The limit is in pixels
// so one set of long titles cannot pin an unbounded amount of native bitmap memory.
var ssInkTiles=new Map(),ssInkPixels=0,ssInkFaces=new Map();
function ssReleaseInk(img){if(img&&typeof img.Dispose==='function')try{img.Dispose();}catch(e){}}
function ssClearPaneLabelCaches(){
  ssInkTiles.forEach(function(item){ssReleaseInk(item.image);});
  ssInkTiles.clear();ssInkFaces.clear();ssInkPixels=0;
  ssPaneLabelImages.forEach(function(img){if(img&&typeof img.Dispose==='function')try{img.Dispose();}catch(e){}});
  ssPaneLabelImages.clear();
  ssPaneLabelWidths.clear();
}
function ssDrawPaneLabels(gr,draw,bgColor){
  var old=ssPaneTextFade,oldBg=ssPaneTextBg;
  ssPaneTextFade=true;
  if(bgColor!==undefined)ssPaneTextBg=bgColor;
  try{draw(gr);}finally{ssPaneTextFade=old;ssPaneTextBg=oldBg;}
}
function ssDrawOverflowLabel(gr,s,font,col,x,y,w,h,fixed){
  x=Math.round(x);y=Math.round(y);w=Math.max(1,Math.floor(w));h=Math.max(1,Math.round(h));
  var textKey=JSON.stringify([SS_APPEARANCE,s,font.Name,font.Size,font.Style||0,h,!!fixed]);
  var measured=ssPaneLabelWidths.get(textKey);
  if(measured===undefined){
    measured=ssMeasuredRuns(gr,s,font,h,fixed).reduce(function(sum,run){return sum+run.width;},0);
    if(ssPaneLabelWidths.size>=768)ssPaneLabelWidths.delete(ssPaneLabelWidths.keys().next().value);
    ssPaneLabelWidths.set(textKey,measured);
  }
  if(measured<=w+2)return false;
  var fade=Math.max(1,Math.min(Math.floor(w*0.28),Math.round(22*Math.max(1,UISCALE)))),body=w-fade;
  // Cache ink only. A pane can contain several opaque, tinted or selected surfaces.
  var textW=Math.min(Math.ceil(measured)+3,w+Math.ceil(h*2));
  var imageKey=textKey+'|'+col+'|'+textW,image=ssPaneLabelImages.get(imageKey);
  if(!image){
    if(ssPaneLabelImages.size>=96){
      var oldest=ssPaneLabelImages.keys().next().value,previous=ssPaneLabelImages.get(oldest);
      if(previous&&typeof previous.Dispose==='function')previous.Dispose();
      ssPaneLabelImages.delete(oldest);
    }
    image=gdi.CreateImage(textW,h);var raster=image.GetGraphics();
    try{ssText(raster,s,font,col,0,0,textW,h,0,false,fixed);}finally{image.ReleaseGraphics(raster);}
    ssPaneLabelImages.set(imageKey,image);
  }
  // Copy at 1:1; only the last few source columns lose opacity.
  if(body>0)gr.DrawImage(image,x,y,body,h,0,0,body,h);
  for(var step=0;step<fade;step+=2){
    var span=Math.min(2,fade-step),opacity=(fade-step-span)/fade;
    var alpha=Math.round(255*opacity*opacity*(3-2*opacity));
    if(alpha>0)gr.DrawImage(image,x+body+step,y,span,h,body+step,0,span,h,0,alpha);
  }
  return true;
}
function ssResolveTextHint(fontSize){
  var isDark=typeof SS_APPEARANCE!=='undefined'&&SS_APPEARANCE==='dark';
  var isSmall=!(fontSize>ssUiFontCutoff());
  // Use AntiAliasGridFit (3) for all UI/body/menu/card/section text (<=22px logical, scaled by DPI/density)
  // in both light and dark modes: pixel-aligned TrueType stems stay crisp with ZERO ClearType cyan/red RGB
  // color fringes on 32bpp PARGB offscreen bitmaps and blue-tinted pills. Large display headings in light
  // mode keep unhinted AntiAlias (4) for smooth curves.
  if(isDark||isSmall)return 3;
  return ssTextRenderingHint;
}
// Use the actual selected script face at the destination resolution. Measure the same
// no-wrap run as DrawString, including a small overhang allowance inside the label.
function ssFitActionInk(gr,text,font,w,h){
  var available=Math.max(1,Math.floor(w)-4);
  var fitted=ssFitFont(gr,font,h);
  var size=ssFontSizeOf(fitted);
  while(size>SS_MIN_TEXT_SIZE&&Math.max(ssRunWidth(gr,text,fitted),gr.CalcTextWidth(text,fitted))>available)
    fitted=ssResizeRunFont(font,--size);
  return fitted;
}
function ssPaintSmoothInk(gr,text,font,col,x,y,w,h,format){
  if(!text||!font||!gr.DrawImage||!gr.CalcTextHeight||typeof gdi.CreateImage!=='function'||font.Name==='Segoe MDL2 Assets'||
     font.Size>24||h<1||w<1||text.length>180||(col>>>24)!==255||
     (((col>>>16)&255)<135&&(col&255)<180))return false;
  // Bright glyphs on dark or coloured surfaces. Let GDI+ handle scrolling fades,
  // clipped text and very large labels directly when a complete tile cannot fit.
  if(SS_APPEARANCE!=='dark'&&(col&0xffffff)!==0xffffff)return false;
  var width=Math.max(1,Math.round(w)),height=Math.max(1,Math.round(h));
  var align=(format>>>28)&3,faceKey=[font.Name,font.Size,font.Style||0].join('|');
  var key=[faceKey,col,height,format&0xfffff,text].join('|'),item=ssInkTiles.get(key);
  if(!item){
    var face=ssInkFaces.get(faceKey);
    if(!face){
      face=gdi.Font(font.Name,Math.round(font.Size*3),font.Style||0);
      if(ssInkFaces.size>=64)ssInkFaces.clear();
      ssInkFaces.set(faceKey,face);
    }
    var measured=Math.ceil(ssRunWidth(gr,text,face)/3);
    if(measured>width+1||measured>900)return false;
    var tw=measured+8,th=Math.max(height,Math.ceil(gr.CalcTextHeight(text,face)/3)+2);
    if(tw*th>60000)return false;
    var large=null,ink=null;
    try{
      large=gdi.CreateImage(tw*3,th*3);
      if(!large||typeof large.Resize!=='function')return false;
      var g=large.GetGraphics();
      try{
        g.SetTextRenderingHint(4);
        g.DrawString(text,face,col,0,0,tw*3,th*3,(1<<28)|(1<<24)|(format&0xfffff));
      }finally{large.ReleaseGraphics(g);}
      ink=large.Resize(tw,th,7);
    }catch(e){return false;}
    finally{ssReleaseInk(large);}
    if(!ink)return false;
    item={image:ink,w:tw,h:th};
    while(ssInkPixels+tw*th>2097152||ssInkTiles.size>=512){
      var first=ssInkTiles.keys().next().value,old=ssInkTiles.get(first);
      ssInkTiles.delete(first);ssInkPixels-=old.w*old.h;ssReleaseInk(old.image);
    }
    ssInkPixels+=tw*th;ssInkTiles.set(key,item);
  }
  if(item.w-8>width+1)return false;
  var dw=Math.min(width,item.w-(align===1?0:6)),dh=Math.min(height,item.h);
  var dx=Math.round(x)+(align===1?Math.round((width-dw)/2):align===2?width-dw:0);
  var dy=Math.round(y),sx=Math.floor((item.w-dw)/2),sy=Math.floor((item.h-dh)/2);
  gr.DrawImage(item.image,dx,dy,dw,dh,sx,sy,dw,dh);
  gr.DrawImage(item.image,dx,dy,dw,dh,sx,sy,dw,dh,0,150);
  return true;
}
function ssText(gr,s,f,c,x,y,w,h,align,ellipsis,fixed){
  if(w<=0||h<=0)return;
  s=String(s);
  var action=!fixed&&f===FONT.action;
  // The blue used for rails and icons is too dim for fine text on raised dark surfaces.
  if(SS_APPEARANCE==='dark'&&c===COL.green&&f!==FONT.icon&&f!==FONT.iconBtn&&f!==FONT.navIco)c=COL.accentText;
  if(!action&&ssPaneTextFade&&ellipsis&&align===0){
    if(ssDrawOverflowLabel(gr,s,f,c,x,y,w,h,fixed))return;
    ellipsis=false;
  }
  var runs=ssTextRuns(s,f);
  if(runs.length===1){
    var font=fixed?runs[0].font:ssFitFont(gr,runs[0].font,h);
    if(action)font=ssFitActionInk(gr,s,font,w,h);
    if(ssPaintSmoothInk(gr,s,font,c,x,y,w,h,(align<<28)|0x1000))return;
    gr.SetTextRenderingHint(ssResolveTextHint(ssFontSizeOf(font)));
    gr.DrawString(s,font,c,Math.round(x),Math.round(y),Math.max(1,Math.round(w)),Math.max(1,Math.round(h)),
      (align<<28)|(1<<24)|((ellipsis?3:0)<<20)|0x1000);
    return;
  }
  ssFitRuns(gr,runs,h,fixed);
  var minRunSize=Infinity;
  for(var r0 of runs){var rsz=ssFontSizeOf(r0.font);if(rsz<minRunSize)minRunSize=rsz;}
  gr.SetTextRenderingHint(ssResolveTextHint(isFinite(minRunSize)?minRunSize:ssFontSizeOf(f)));
  var width=0;
  for(var run of runs){
    run.width=ssRunWidth(gr,run.text,run.font);width+=run.width;
  }
  if(width>w&&ellipsis&&!action){
    var suffix='…',suffixFont=fixed?f:ssFitFont(gr,f,h),suffixW=ssRunWidth(gr,suffix,suffixFont);
    var budget=Math.max(0,w-suffixW),visible=[];
    width=0;
    for(var run of runs){
      if(width+run.width<=budget){visible.push(run);width+=run.width;continue;}
      var chars=ssTextClusters(run.text),lo=0,hi=chars.length;
      while(lo<hi){
        var mid=(lo+hi+1)>>1;
        if(width+ssRunWidth(gr,chars.slice(0,mid).join(''),run.font)<=budget)lo=mid;else hi=mid-1;
      }
      var prefix=chars.slice(0,lo).join('').trimEnd(),prefixW=ssRunWidth(gr,prefix,run.font);
      if(prefix){visible.push({text:prefix,font:run.font,width:prefixW});width+=prefixW;}
      break;
    }
    if(suffixW<=w){visible.push({text:suffix,font:suffixFont,width:suffixW});width+=suffixW;}
    runs=visible;
  }
  if(action&&width>w-4){
    var ratio=Math.max(1,w-4)/width;width=0;
    for(var part of runs){
      part.font=ssResizeRunFont(part.font,Math.max(SS_MIN_TEXT_SIZE,Math.floor(ssFontSizeOf(part.font)*ratio)));
      part.width=ssRunWidth(gr,part.text,part.font);width+=part.width;
    }
  }
  var offset=align===0?0:Math.max(0,(w-width)/(align===1?2:1));
  for(var run of runs){
    var span=Math.min(w-offset,Math.ceil(run.width)+2);
    if(span<=0)break;
    if(!ssPaintSmoothInk(gr,run.text,run.font,c,x+offset,y,span,h,SS_RUN_FORMAT))
      gr.DrawString(run.text,run.font,c,Math.round(x+offset),Math.round(y),Math.max(1,Math.round(span)),Math.max(1,Math.round(h)),(1<<24)|SS_RUN_FORMAT);
    offset+=run.width;
  }
}
function tL(gr,s,f,c,x,y,w,h,fixed){ssText(gr,s,f,c,x,y,w,h,0,true,fixed);}
function tR(gr,s,f,c,x,y,w,h){ssText(gr,s,f,c,x,y,w,h,2,false);}
function tRE(gr,s,f,c,x,y,w,h){ssText(gr,s,f,c,x,y,w,h,2,true);}
function tC(gr,s,f,c,x,y,w,h){ssText(gr,s,f,c,x,y,w,h,1,false);}
function tCE(gr,s,f,c,x,y,w,h){ssText(gr,s,f,c,x,y,w,h,1,true);}
function ssDrawFixedLabel(gr,s,f,c,x,y,w,h){tL(gr,s,f,c,x,y,w,h,true);}

/* ------------------------- vector icons (SVG rasterized via gdi.LoadSVG, tinted + cached) ------------------------- */
var ICONS={
 play:"<path d='M8 5v14l11-7z'/>",
 pause:"<rect x='6' y='5' width='4' height='14' rx='1.3'/><rect x='14' y='5' width='4' height='14' rx='1.3'/>",
 prev:"<path d='M6 6h2.2v12H6zm3 6l9 6V6z'/>",
 next:"<path d='M15.8 6H18v12h-2.2zM6 18l9-6-9-6z'/>",
 order:"<path d='M5 6h14v2H5zm0 5h14v2H5zm0 5h14v2H5z'/>",
 volume:"<path d='M3 9v6h4l5 5V4L7 9zm13.5 3c0-1.77-1.02-3.29-2.5-4.03v8.05c1.48-.73 2.5-2.25 2.5-4.02zM14 3.23v2.06c2.89.86 5 3.54 5 6.71s-2.11 5.85-5 6.71v2.06c4.01-.91 7-4.49 7-8.77s-2.99-7.86-7-8.77z'/>",
 home:"<path d='M10 20v-6h4v6h5v-8h3L12 3 2 12h3v8z'/>",
 search:"<path d='M15.5 14h-.79l-.28-.27A6.47 6.47 0 0 0 16 9.5 6.5 6.5 0 1 0 9.5 16c1.61 0 3.09-.59 4.23-1.57l.27.28v.79l5 4.99L20.49 19zm-6 0A4.5 4.5 0 1 1 14 9.5 4.49 4.49 0 0 1 9.5 14z'/>",
 add:"<path d='M19 13h-6v6h-2v-6H5v-2h6V5h2v6h6z'/>",
 more:"<path d='M6 10a2 2 0 1 0 0 4 2 2 0 0 0 0-4zm12 0a2 2 0 1 0 0 4 2 2 0 0 0 0-4zm-6 0a2 2 0 1 0 0 4 2 2 0 0 0 0-4z'/>",
 close:"<path d='M6.4 5l5.6 5.6L17.6 5 19 6.4 13.4 12 19 17.6 17.6 19 12 13.4 6.4 19 5 17.6 10.6 12 5 6.4z'/>",
 clock:"<path d='M11.99 2A10 10 0 1 0 22 12 10 10 0 0 0 11.99 2zM12 20a8 8 0 1 1 8-8 8 8 0 0 1-8 8zm.5-13H11v6l5.25 3.15.75-1.23-4.5-2.67z'/>",
 expand:"<path d='M7 14H5v5h5v-2H7zm-2-4h2V7h3V5H5zm12 7h-3v2h5v-5h-2zM14 5v2h3v3h2V5z'/>",
 compress:"<path d='M5 16h3v3h2v-5H5zm3-8H5v2h5V5H8zm6 11h2v-3h3v-2h-5zm2-11V5h-2v5h5V8z'/>",
 mic:"<path d='M12 14a3 3 0 0 0 3-3V5a3 3 0 0 0-6 0v6a3 3 0 0 0 3 3zm5-3a5 5 0 0 1-10 0H5a7 7 0 0 0 6 6.92V21h2v-3.08A7 7 0 0 0 19 11z'/>",
 queue:"<path d='M3 6h11v2H3zm0 4h11v2H3zm0 4h7v2H3zm12-1 6 3.5-6 3.5z'/>",
 adjust:"<path d='M3 6h4V4h3v2h11v2H10v2H7V8H3zm0 10h11v-2h3v2h4v2h-4v2h-3v-2H3z'/>",
 equalizer:"<path d='M10 20h4V4h-4zm-6 0h4v-8H4zm12-11v11h4V9z'/>",
 chevron:"<path d='M7 10l5 5 5-5z'/>",
 sortAsc:"<path d='M4 12l1.41 1.41L11 7.83V20h2V7.83l5.59 5.58L20 12l-8-8-8 8z'/>",
 sortDesc:"<path d='M20 12l-1.41-1.41L13 16.17V4h-2v12.17l-5.59-5.58L4 12l8 8 8-8z'/>",
 songs:"<path d='M12 3v10.55A4 4 0 1 0 14 17V7h4V3h-6zm-2 16a2 2 0 1 1 0-4 2 2 0 0 1 0 4z'/>",
 album:"<path d='M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20zm0 18a8 8 0 1 1 0-16 8 8 0 0 1 0 16zm0-11a3 3 0 1 0 0 6 3 3 0 0 0 0-6zm0 4a1 1 0 1 1 0-2 1 1 0 0 1 0 2z'/>",
 artist:"<path d='M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8zm0-6a2 2 0 1 1 0 4 2 2 0 0 1 0-4zm0 8c-3.87 0-7 1.79-7 4v2h2v-2c0-1.1 2.24-2 5-2s5 .9 5 2v2h2v-2c0-2.21-3.13-4-7-4z'/>",
 stats:"<path d='M5 13h3v7H5zm5.5-5h3v12h-3zM16 4h3v16h-3z'/>",
 back:"<path d='M15.41 7.41 14 6l-6 6 6 6 1.41-1.41L10.83 12z'/>"
};
var STROKE_ICONS={
 home:"<path d='M15 21v-8a1 1 0 0 0-1-1h-4a1 1 0 0 0-1 1v8'/><path d='M3 10a2 2 0 0 1 .71-1.53l7-6a2 2 0 0 1 2.58 0l7 6A2 2 0 0 1 21 10v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z'/>",
 search:"<circle cx='11' cy='11' r='7.5'/><path d='m20 20-3.8-3.8'/>",
 songs:"<path d='M9 18V5l12-2v13'/><circle cx='6' cy='18' r='3'/><circle cx='18' cy='16' r='3'/>",
 album:"<circle cx='12' cy='12' r='9.5'/><circle cx='12' cy='12' r='2.5'/>",
 artist:"<circle cx='12' cy='8' r='4.5'/><path d='M19.5 20.5a7.5 7.5 0 0 0-15 0'/>",
 stats:"<path d='M6 20v-6'/><path d='M12 20V4'/><path d='M18 20v-10'/>",
 clock:"<circle cx='12' cy='12' r='9.5'/><path d='M12 7v5l3.5 2'/>",
 add:"<path d='M5 12h14'/><path d='M12 5v14'/>",
 back:"<path d='m15 18-6-6 6-6'/>",
 sparkle:"<path d='M12 3l2.2 5.8L20 11l-5.8 2.2L12 19l-2.2-5.8L4 11l5.8-2.2z'/>",
 duplicates:"<rect x='8' y='8' width='12' height='12' rx='2'/><path d='M4 16V6a2 2 0 0 1 2-2h10'/>",
 keyboard:"<rect x='2.5' y='5.5' width='19' height='13' rx='2.5'/><path d='M6.5 9.5h1M10 9.5h1M13.5 9.5h1M17 9.5h.5M7 14h10'/>",
 chevronRight:"<path d='m9 6 6 6-6 6'/>",
 chevronLeft:"<path d='m15 6-6 6 6 6'/>",
 chevronUp:"<path d='m6 15 6-6 6 6'/>",
 chevronDown:"<path d='m6 9 6 6 6-6'/>",
 pin:"<path d='M12 17v5'/><path d='M9 10.76a2 2 0 0 1-1.11 1.79l-1.78.9A2 2 0 0 0 5 15.24V16a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-.76a2 2 0 0 0-1.11-1.79l-1.78-.9A2 2 0 0 1 15 10.76V7a1 1 0 0 1 1-1 2 2 0 0 0 0-4H8a2 2 0 0 0 0 4 1 1 0 0 1 1 1z'/>"
};
var svgCache={},ssIconSources={};
var SS_SVG_FILES={lyric:'captions',heart:'heart',heartFilled:'heart',bookmark:'bookmark',bookmarkFilled:'bookmark',
  settings:'settings',refresh:'refresh-cw',headphones:'headphones',folderOpen:'folder-open',tag:'tag',
  tools:'wrench',sun:'sun',moon:'moon',windowClose:'x',windowMinimize:'minus',
  windowMaximize:'maximize-2',windowRestore:'minimize-2',
  shuffle:'shuffle',check:'check',sequence:'list-ordered',repeat:'repeat',repeat1:'repeat-1'};
function ssAssetSvg(name,color){
  var file=SS_SVG_FILES[name];
  if(!ssIconSources.hasOwnProperty(file)){
    try{ssIconSources[file]=utils.ReadTextFile(fb.ProfilePath+'verdant\\assets\\icons\\'+file+'.svg',65001);}
    catch(e){ssIconSources[file]='';}
  }
  var xml=ssIconSources[file].replace(/currentColor/g,color);
  if(name==='windowClose'||name==='windowMinimize'||name==='windowMaximize'||name==='windowRestore')xml=xml.replace('stroke-width="2"','stroke-width="2.6"');
  return name==='heartFilled'||name==='bookmarkFilled'?xml.replace('fill="none"','fill="'+color+'"'):xml;
}
// keyed on the numeric colour (alpha stripped -- drawIcon applies that at blit time), so a hit
// costs one concat instead of unpacking the channels into a string on every icon of every frame
function iconImg(name,size,col,variant){
  var v=variant||'';
  var key=(v?v+':':'')+name+'|'+size+'|'+(col&0xffffff);
  if(svgCache.hasOwnProperty(key)) return svgCache[key];
  var color='#'+(col&0xffffff).toString(16).padStart(6,'0');
  var strokeXml=STROKE_ICONS.hasOwnProperty(name)?"<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' width='"+size+"' height='"+size+"' fill='none' stroke='"+color+"' stroke-width='1.75' stroke-linecap='round' stroke-linejoin='round'>"+STROKE_ICONS[name]+"</svg>":'';
  var fillXml=ICONS.hasOwnProperty(name)?"<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' width='"+size+"' height='"+size+"'><g fill='"+color+"'>"+ICONS[name]+"</g></svg>":'';
  var xml='';
  if(v==='stroke')xml=strokeXml||(SS_SVG_FILES.hasOwnProperty(name)?ssAssetSvg(name,color):'')||fillXml;
  else if(v==='filled')xml=fillXml||(SS_SVG_FILES.hasOwnProperty(name)?ssAssetSvg(name,color):'')||strokeXml;
  else xml=(SS_SVG_FILES.hasOwnProperty(name)?ssAssetSvg(name,color):'')||strokeXml||fillXml;
  var bmp=null; try{ if(xml)bmp=gdi.LoadSVG(xml,size); }catch(e){ bmp=null; }
  svgCache[key]=bmp; return bmp;
}
// draw a crisp size-px vector icon centred in [x,y,w,h]; falls back to the MDL2 glyph if LoadSVG is unavailable
function drawIcon(gr,name,col,x,y,w,h,size){
  if((name==='windowClose'||name==='windowMinimize'||name==='windowMaximize'||name==='windowRestore')&&gr&&typeof gr.DrawLine==='function'&&typeof gr.FillPolygon==='function'){
    var cx=x+w/2,cy=y+h/2,lw=Math.max(1.2,w*0.11);
    if(name==='windowClose'){
      var r=Math.max(2.1,w*0.205);
      gr.DrawLine(cx-r,cy-r,cx+r,cy+r,lw,col);
      gr.DrawLine(cx+r,cy-r,cx-r,cy+r,lw,col);
      return;
    }
    if(name==='windowMinimize'){
      var rm=Math.max(2.6,w*0.265);
      gr.DrawLine(cx-rm,cy,cx+rm,cy,lw,col);
      return;
    }
    if(name==='windowMaximize'){
      var rg=Math.max(2.4,w*0.24),leg=rg*1.18;
      // Real macOS green button triangles sit on the top-right / bottom-left diagonal.
      gr.FillPolygon(col,0,[cx+rg,cy-rg,cx+rg-leg,cy-rg,cx+rg,cy-rg+leg]);
      gr.FillPolygon(col,0,[cx-rg,cy+rg,cx-rg+leg,cy+rg,cx-rg,cy+rg-leg]);
      return;
    }
    var ro=Math.max(0.45,w*0.04),rl=Math.max(2.4,w*0.235);
    gr.FillPolygon(col,0,[cx+ro,cy-ro,cx+ro+rl,cy-ro,cx+ro,cy-ro-rl]);
    gr.FillPolygon(col,0,[cx-ro,cy+ro,cx-ro-rl,cy+ro,cx-ro,cy+ro+rl]);
    return;
  }
  var s=Math.max(1,Math.round(size||Math.min(w,h))), img=iconImg(name,s,col);
  if(img){ var a=(col>>>24)&0xff; if(!a) a=255; gr.DrawImage(img,Math.round(x+(w-s)/2),Math.round(y+(h-s)/2),s,s,0,0,img.Width,img.Height,0,a); return; }
  if(name==='bookmark'||name==='bookmarkFilled'){
    var left=x+(w-s)/2,top=y+(h-s)/2,points=[.22,.12,.78,.12,.78,.88,.5,.68,.22,.88];
    for(var i=0;i<points.length;i+=2){points[i]=left+points[i]*s;points[i+1]=top+points[i+1]*s;}
    if(name==='bookmarkFilled')gr.FillPolygon(col,0,points);else gr.DrawPolygon(col,Math.max(1,s*.08),points);
    return;
  }
  if(!SS_SVG_FILES.hasOwnProperty(name))tC(gr,GLYPH[name]||'?',(s>=26?FONT.navIco:(s>=18?FONT.iconBtn:FONT.icon)),col,x,y,w,h);
}
