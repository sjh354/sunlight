// Convert screen coordinates into the untransformed page's coordinate system.
export function pagePoint(element,clientX,clientY,width=1,height=1){
  const box=element.getBoundingClientRect();
  const clamp=(n,max)=>Math.max(0,Math.min(max,n));
  return {x:clamp((clientX-box.left)/box.width*width,width),y:clamp((clientY-box.top)/box.height*height,height)};
}
