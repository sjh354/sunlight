// Build page-local rectangles even when a browser selection crosses page boundaries.
export function collectPageSelection(container, selection) {
  if(!container||!selection||selection.rangeCount===0||selection.isCollapsed)return null;
  const range=selection.getRangeAt(0),text=selection.toString().trim();
  if(!text||!container.contains(range.commonAncestorContainer))return null;
  const groups=[];
  for(const page of container.querySelectorAll('.page-slot .page')){
    const layer=page.querySelector('.textLayer');
    if(!layer||!range.intersectsNode(layer))continue;
    const local=document.createRange();local.selectNodeContents(layer);
    if(range.compareBoundaryPoints(Range.START_TO_START,local)>0)local.setStart(range.startContainer,range.startOffset);
    if(range.compareBoundaryPoints(Range.END_TO_END,local)<0)local.setEnd(range.endContainer,range.endOffset);
    const value=local.toString().trim(),box=page.getBoundingClientRect();
    if(!value||!box.width||!box.height)continue;
    const rects=Array.from(local.getClientRects()).filter(r=>r.width>0&&r.height>0).map(r=>{
      const left=Math.max(box.left,r.left),top=Math.max(box.top,r.top),right=Math.min(box.right,r.right),bottom=Math.min(box.bottom,r.bottom);
      return {x:(left-box.left)/box.width,y:(top-box.top)/box.height,w:(right-left)/box.width,h:(bottom-top)/box.height};
    }).filter(r=>r.w>0&&r.h>0);
    const number=Number(page.closest('.page-slot')?.id.replace('page-',''));
    if(rects.length&&Number.isSafeInteger(number))groups.push({page:number,text:value,rects});
  }
  if(!groups.length)return null;
  const bounds=range.getBoundingClientRect();
  return {text,groups,page:groups[0].page,rects:groups[0].rects,x:Math.max(0,Math.min(window.innerWidth-290,bounds.right)),y:Math.max(0,Math.min(window.innerHeight-280,bounds.bottom+8))};
}
