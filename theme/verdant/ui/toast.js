/* Transient feedback painted above the current view. No input surface. */
var ssToast=null,ssToastTimer=0,ssToastAnimTimer=0;
function ssToastBounds(){
  var h=Math.min(H,Math.round(34*UISCALE)),w=Math.min(W-8,Math.max(108,Math.min(500,ssToast.text.length*15+48))*UISCALE);
  return {x:Math.floor((W-w)/2),y:Math.max(2,H-h-Math.round((ssMiniPlayerActive()?6:108)*UISCALE)),w:Math.ceil(w),h:h};
}
function ssToastDamage(){
  var b=ssToastBounds(),pad=Math.ceil(10*UISCALE);
  window.RepaintRect(b.x-2,b.y-2,b.w+4,b.h+pad+4,false);
}
function ssToastStopAnim(){
  if(ssToastAnimTimer){try{window.ClearTimeout(ssToastAnimTimer);}catch(e){}ssToastAnimTimer=0;}
}
function ssToastTick(){
  ssToastStopAnim();
  if(ssToastTimer)window.ClearTimeout(ssToastTimer);
  ssToastTimer=0;
  if(ssToast)ssToastDamage();
  ssToast=null;
}
function ssShowToast(text,kind){
  ssToastTick();
  ssToast={text:String(text),kind:kind,at:Date.now()};
  ssToastDamage();
  ssToastTimer=window.SetTimeout(ssToastTick,2200);
}
function ssDrawToast(gr){
  if(!ssToast)return;
  var b=ssToastBounds(),isDark=typeof SS_APPEARANCE!=='undefined'&&SS_APPEARANCE==='dark';
  var reduced=typeof ssReducedMotion!=='undefined'&&ssReducedMotion;
  var elapsed=Math.max(0,Date.now()-(ssToast.at||0)),dur=160;
  var p=reduced||elapsed>=dur?1:(1-Math.pow(1-elapsed/dur,3));
  var dy=Math.round((1-p)*8*UISCALE),y=b.y+dy;
  var bgBase=isDark?(COL.popupAlt||COL.elev):COL.base;
  var lineBase=isDark?(COL.submenuLine||COL.line):COL.line;
  var aScale=p<1?Math.max(40,Math.round(255*p)):255;
  var bg=p<1&&typeof ssAlpha==='function'?ssAlpha(bgBase,aScale):bgBase;
  var stroke=p<1&&typeof ssAlpha==='function'?ssAlpha(lineBase,aScale):lineBase;
  if(typeof ssFillCapsule==='function'){
    if(COL.shadow)ssFillCapsule(gr,b.x,y+2,b.w,b.h,p<1&&typeof ssAlpha==='function'?ssAlpha(COL.shadow,Math.round(18*p)):COL.shadow);
    ssFillCapsule(gr,b.x,y,b.w,b.h,bg);
  }
  if(typeof ssStrokeCapsule==='function')ssStrokeCapsule(gr,b.x,y,b.w,b.h,1,stroke);
  var dot=Math.max(5,Math.round(6*UISCALE)),dotCol=ssToast.kind==='error'?COL.error:COL.green;
  if(p<1&&typeof ssAlpha==='function')dotCol=ssAlpha(dotCol,aScale);
  if(typeof gr.FillEllipse==='function')gr.FillEllipse(b.x+Math.round(14*UISCALE),y+Math.round((b.h-dot)/2),dot,dot,dotCol);
  var fgBase=ssToast.kind==='error'?COL.error:COL.text;
  var fg=p<1&&typeof ssAlpha==='function'?ssAlpha(fgBase,aScale):fgBase;
  tC(gr,ssToast.text,FONT.plSub,fg,b.x+Math.round(18*UISCALE),y,Math.max(1,b.w-Math.round(26*UISCALE)),b.h);
  if(p<1&&!ssToastAnimTimer)ssToastAnimTimer=window.SetTimeout(function(){ssToastAnimTimer=0;if(ssToast)ssToastDamage();},16);
}
