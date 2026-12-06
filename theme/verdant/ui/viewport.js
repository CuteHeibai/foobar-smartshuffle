/* RepaintRect is not a drawing clip. Row content is rendered into a reusable
   viewport bitmap, then copied through its exact bounds without masking headers. */
var ssViewports={};
function ssBeginViewport(key,parent,x,y,w,h){
  x=Math.round(x);y=Math.round(y);
  w=Math.max(1,Math.ceil(w));h=Math.max(1,Math.ceil(h));var entry=ssViewports[key];
  var resizing=typeof ssResizeAnimating==='function'&&ssResizeAnimating();
  if(!entry||entry.h!==h||entry.w<w||(!resizing&&entry.w!==w)){
    if(entry&&typeof entry.image.Dispose==='function')entry.image.Dispose();
    var capacity=resizing?Math.ceil(w/96)*96:w;
    entry={w:capacity,h:h,image:gdi.CreateImage(capacity,h)};ssViewports[key]=entry;
  }
  var target=entry.image.GetGraphics();target.SetSmoothingMode(2);target.SetInterpolationMode(5);target.FillSolidRect(0,0,w,h,COL.base);
  var proxy=ssTranslatedGraphics(target,x,y);
  return {gr:proxy,finish:function(){entry.image.ReleaseGraphics(target);parent.DrawImage(entry.image,x,y,w,h,0,0,w,h);}};
}
function ssResizeEdgeFade(gr,x,y,w,h,left,right){
  var fade=Math.min(Math.round(26*UISCALE),Math.floor(w/3)),clear=ssAlpha(COL.base,0);
  if(fade<1||h<1)return;
  if(left)gr.FillGradRect(x,y,fade,h,0,COL.base,clear);
  if(right)gr.FillGradRect(x+w-fade,y,fade,h,0,clear,COL.base);
}

function ssTranslatedGraphics(target,x,y){
  var proxy={};
  function shifted(name,xi,yi){proxy[name]=function(){var args=Array.prototype.slice.call(arguments);args[xi]-=x;args[yi]-=y;return target[name].apply(target,args);};}
  ['FillSolidRect','FillEllipse','DrawEllipse','DrawRect','FillGradRect'].forEach(function(name){shifted(name,0,1);});
  function shiftedPoints(points){
    var local=new Array(points.length);
    for(var i=0;i<points.length;i+=2){local[i]=points[i]-x;local[i+1]=points[i+1]-y;}
    return local;
  }
  proxy.FillPolygon=function(color,mode,points){return target.FillPolygon(color,mode,shiftedPoints(points));};
  proxy.DrawPolygon=function(color,width,points){return target.DrawPolygon(color,width,shiftedPoints(points));};
  shifted('DrawImage',1,2);shifted('DrawString',3,4);shifted('GdiDrawText',3,4);
  proxy.DrawLine=function(x0,y0,x1,y1,width,col){return target.DrawLine(x0-x,y0-y,x1-x,y1-y,width,col);};
  ['CalcTextHeight','CalcTextWidth','MeasureString','SetTextRenderingHint','SetSmoothingMode','SetInterpolationMode'].forEach(function(name){proxy[name]=function(){return target[name].apply(target,arguments);};});
  return proxy;
}

/* Only row pixels are reused. Hitboxes and visible indices are still rebuilt by
   the view on every frame; content/appearance paints invalidate the row cache. */
var ssRowRasters=Object.create(null),ssRowRasterCount=0;
function ssDisposeRowRaster(entry){if(entry&&entry.image&&typeof entry.image.Dispose==='function')entry.image.Dispose();}
function ssInvalidateRowRasters(prefix){
  if(!prefix){for(var key in ssRowRasters)ssDisposeRowRaster(ssRowRasters[key]);ssRowRasters=Object.create(null);ssRowRasterCount=0;return;}
  for(var k in ssRowRasters)if(k.indexOf(prefix)===0){ssDisposeRowRaster(ssRowRasters[k]);delete ssRowRasters[k];ssRowRasterCount--;}
}
function ssDrawCachedRow(parent,key,x,y,w,h,draw,enabled){
  if(enabled===false||!ssQuietRows||(typeof ssResizing!=='undefined'&&ssResizing)){draw(parent);return;}
  x=Math.round(x);y=Math.round(y);
  w=Math.max(1,Math.round(w));h=Math.max(1,Math.round(h));key=key+'|'+w+'|'+h;
  var entry=ssRowRasters[key];
  if(!entry){
    if(ssRowRasterCount>=96)for(var oldest in ssRowRasters){ssDisposeRowRaster(ssRowRasters[oldest]);delete ssRowRasters[oldest];ssRowRasterCount--;break;}
    var image=gdi.CreateImage(w,h),gr=image.GetGraphics();
    gr.SetSmoothingMode(2);gr.SetInterpolationMode(5);gr.FillSolidRect(0,0,w,h,COL.base);
    var prevBg=typeof ssPaneTextBg!=='undefined'?ssPaneTextBg:undefined;
    if(typeof ssPaneTextBg!=='undefined')ssPaneTextBg=COL.base;
    if(typeof ssRowArtFading!=='undefined')ssRowArtFading=false;
    try{draw(ssTranslatedGraphics(gr,x,y));}finally{if(prevBg!==undefined)ssPaneTextBg=prevBg;image.ReleaseGraphics(gr);}
    if(typeof ssRowArtFading!=='undefined'&&ssRowArtFading){
      ssRowArtFading=false;
      parent.DrawImage(image,x,y,w,h,0,0,w,h);
      if(typeof image.Dispose==='function')try{image.Dispose();}catch(e){}
      return;
    }
    entry=ssRowRasters[key]={image:image};ssRowRasterCount++;
  }
  parent.DrawImage(entry.image,x,y,w,h,0,0,w,h);
}
