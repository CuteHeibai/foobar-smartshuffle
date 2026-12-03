/* Transient feedback painted above the current view. No input surface. */
var ssToast=null,ssToastTimer=0;
function ssToastBounds(){
  var h=Math.min(H,Math.round(34*UISCALE)),w=Math.min(W-8,Math.max(100,Math.min(500,ssToast.text.length*15+36))*UISCALE);
  return {x:Math.floor((W-w)/2),y:Math.max(2,H-h-Math.round((ssMiniPlayerActive()?6:108)*UISCALE)),w:Math.ceil(w),h:h};
}
function ssToastDamage(){
  var b=ssToastBounds();
  window.RepaintRect(b.x-1,b.y-1,b.w+2,b.h+2,false);
}
function ssToastTick(){
  if(ssToastTimer)window.ClearTimeout(ssToastTimer);
  ssToastTimer=0;
  if(ssToast)ssToastDamage();
  ssToast=null;
}
function ssShowToast(text,kind){
  ssToastTick();
  ssToast={text:String(text),kind:kind};
  ssToastDamage();
  ssToastTimer=window.SetTimeout(ssToastTick,2200);
}
function ssDrawToast(gr){
  if(!ssToast)return;
  var b=ssToastBounds(),isDark=typeof SS_APPEARANCE!=='undefined'&&SS_APPEARANCE==='dark';
  ssFillCapsule(gr,b.x,b.y,b.w,b.h,isDark?(COL.popupAlt||COL.elev):COL.elev);
  ssStrokeCapsule(gr,b.x,b.y,b.w,b.h,1,isDark?(COL.submenuLine||COL.line):COL.line);
  tC(gr,ssToast.text,FONT.plSub,ssToast.kind==='error'?COL.error:COL.text,b.x+6,b.y,b.w-12,b.h);
}
