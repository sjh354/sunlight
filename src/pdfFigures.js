import {OPS,Util} from 'pdfjs-dist';

const union=(a,b)=>a?{x:Math.min(a.x,b.x),y:Math.min(a.y,b.y),right:Math.max(a.right,b.right),bottom:Math.max(a.bottom,b.bottom)}:b;
function box(matrix,rect){const points=[[rect[0],rect[1]],[rect[2],rect[1]],[rect[2],rect[3]],[rect[0],rect[3]]].map(p=>{Util.applyTransform(p,matrix);return p});return {x:Math.min(...points.map(p=>p[0])),y:Math.min(...points.map(p=>p[1])),right:Math.max(...points.map(p=>p[0])),bottom:Math.max(...points.map(p=>p[1]))}}

// Figure captions and PDF drawing operations provide a best-effort layout map without OCR.
export async function detectFigures(page,viewport,content){
  const ops=await page.getOperatorList(),stack=[],shapes=[],images=[];let transform=viewport.transform;
  for(let i=0;i<ops.fnArray.length;i++){
    const fn=ops.fnArray[i],args=ops.argsArray[i]||[];
    if(fn===OPS.save)stack.push(transform);
    else if(fn===OPS.restore||fn===OPS.paintFormXObjectEnd)transform=stack.pop()||viewport.transform;
    else if(fn===OPS.paintFormXObjectBegin){stack.push(transform);if(args[0])transform=Util.transform(transform,args[0])}
    else if(fn===OPS.transform)transform=Util.transform(transform,args);
    else if(fn===OPS.paintImageXObject||fn===OPS.paintInlineImageXObject){const image=box(transform,[0,0,1,1]);shapes.push(image);images.push(image)}
    else if(fn===OPS.constructPath&&args[2]?.length===4){const v=args[2];shapes.push(box(transform,[v[0],v[1],v[2],v[3]]))}
  }
  const items=content.items.filter(x=>typeof x.str==='string'&&x.str.trim()).map(item=>{const m=Util.transform(viewport.transform,item.transform),height=Math.hypot(m[2],m[3]);return {text:item.str,x:m[4],y:m[5]-height,right:m[4]+item.width*viewport.scale,bottom:m[5]+height*.2}});
  const captions=items.filter(item=>/^(?:fig(?:ure)?\.?|table)\s*\d+[.:]?\s*/i.test(item.text.trim()));
  const found=captions.flatMap(caption=>{
    const table=/^table/i.test(caption.text.trim()),side=table?1:-1,center=(caption.x+caption.right)/2;
    const nearby=shapes.filter(s=>{const w=s.right-s.x,h=s.bottom-s.y,mid=(s.y+s.bottom)/2;return (w>=1||h>=1)&&w<viewport.width*.95&&h<viewport.height*.75&&(side<0?mid<caption.y&&caption.y-s.bottom<viewport.height*.45:mid>caption.bottom&&s.y-caption.bottom<viewport.height*.45)&&s.right>caption.x-viewport.width*.15&&s.x<center+viewport.width*.45});
    if(!nearby.length&&table){
      const below=items.filter(t=>t!==caption&&t.y>caption.bottom&&t.y-caption.bottom<viewport.height*.28&&t.x>=caption.x-viewport.width*.1&&t.x<caption.x+viewport.width*.55).sort((a,b)=>a.y-b.y);
      const rows=[];for(const item of below){const row=rows.find(r=>Math.abs(r.y-item.y)<5*viewport.scale);if(row)row.items.push(item);else rows.push({y:item.y,items:[item]})}
      const grid=rows.filter(row=>row.items.length>=2);if(grid.length>=2){const selected=grid.slice(0,15).flatMap(row=>row.items);const r=selected.reduce(union,null);return [{...r,caption:caption.text.slice(0,500)}]}
    }
    if(!nearby.length)return [];
    const nearest=Math.min(...nearby.map(s=>side<0?Math.abs(caption.y-s.bottom):Math.abs(s.y-caption.bottom)));
    const group=nearby.filter(s=>(side<0?caption.y-s.bottom:s.y-caption.bottom)<nearest+viewport.height*.25);
    let r=group.reduce(union,null);if(!r||r.right-r.x<20||r.bottom-r.y<20)return [];
    r={x:Math.max(0,r.x-4),y:Math.max(0,r.y-4),right:Math.min(viewport.width,r.right+4),bottom:Math.min(viewport.height,r.bottom+4)};
    return [{...r,caption:caption.text.slice(0,500)}];
  });
  for(const image of images){const w=image.right-image.x,h=image.bottom-image.y;if(w<50*viewport.scale||h<50*viewport.scale||w>viewport.width*.95||h>viewport.height*.8)continue;if(found.some(f=>image.x<f.right&&image.right>f.x&&image.y<f.bottom&&image.bottom>f.y))continue;found.push({...image,caption:''})}
  return found;
}
