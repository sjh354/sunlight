import {buildRows,drawings,textItems} from './pdfFigures.js';

// 웹 캡처 때 확장이 모은 구조 정보(문서 좌표, CSS px)를 이 PDF 페이지의 화면 좌표로 옮긴다.
// 1) 기준점(글 블록의 첫 16글자)이 이 페이지 글줄에 한 번만 나오면 웹 위치와 PDF 위치의 차이로 페이지 이동량을 구한다.
// 2) 요소를 옮겨 여백 안으로 자르고, 다른 블록의 기준점이 들어오지 않는지와 PDF 글자·그리기가 요소와 맞는지 확인한다.
// 확인된 영역만 돌려준다. 형식과 기준값은 planning/web-capture.md를 따른다.
const clean=text=>(text||'').normalize('NFKC').toLowerCase().replace(/[\s\u00ad\u200b-\u200d\ufeff]/g,'');
const median=values=>{const sorted=[...values].sort((a,b)=>a-b);return sorted[Math.floor(sorted.length/2)]};
const inside=(p,r,pad=0)=>p.x>=r.x+pad&&p.x<=r.right-pad&&p.y>=r.y+pad&&p.y<=r.bottom-pad;
const overlaps=(a,b)=>a.x<b.right&&a.right>b.x&&a.y<b.bottom&&a.bottom>b.y;
const area=r=>Math.max(0,r.right-r.x)*Math.max(0,r.bottom-r.y);
const clip=(r,limit)=>({x:Math.max(r.x,limit.x),y:Math.max(r.y,limit.y),right:Math.min(r.right,limit.right),bottom:Math.min(r.bottom,limit.bottom)});
const iou=(a,b)=>{const both=area(clip(a,b));return both/(area(a)+area(b)-both||1)};
// PDF 글자 조각이 요소 글자 안에 있는 정도. 조각을 6글자씩(3글자 간격) 잘라 요소 글자에 있는지 보고 글자 수로 가중한다.
function found(pieces,want){
  let total=0,hit=0;
  for(const text of pieces){
    if(!text)continue;
    const windows=[];for(let i=0;i===0||i+6<=text.length;i+=3)windows.push(text.slice(i,i+6));
    total+=text.length;hit+=text.length*windows.filter(w=>want.includes(w)).length/windows.length;
  }
  return {total,hit};
}

// 글줄마다 정리한 글자와 글자별 x 위치(조각 안에서 고르게 나눔)를 만든다.
function lines(items){
  return buildRows(items).map(row=>{let text='';const xs=[];
    for(const item of [...row.items].sort((a,b)=>a.x-b.x)){const t=clean(item.text);for(let i=0;i<t.length;i++)xs.push(item.x+(item.right-item.x)*i/t.length);text+=t}
    return {text,xs,center:row.base-row.size*.34,size:row.size,left:Math.min(...row.items.map(i=>i.x)),right:Math.max(...row.items.map(i=>i.right))}});
}

export async function mapWebStructure(structure,page,viewport,content){
  const items=textItems(page,viewport,content),rows=lines(items),scale=viewport.scale*.75,none={calibrated:false,regions:[],missed:0};
  const matched=[];
  for(const a of structure.anchors){
    let hit=null,hits=0;
    for(const row of rows){for(let i=row.text.indexOf(a.k);i>=0&&hits<2;i=row.text.indexOf(a.k,i+1)){hits++;hit={row,i}}if(hits>1)break}
    if(hits===1)matched.push({anchor:a,x:hit.row.xs[hit.i],y:hit.row.center,size:hit.row.size,left:hit.row.left,right:hit.row.right});
  }
  if(matched.length<2)return none;
  const dx=m=>m.x-scale*m.anchor.x,dy=m=>m.y-scale*(m.anchor.y+m.anchor.h/2);
  let ox=median(matched.map(dx)),oy=median(matched.map(dy));
  const fits=matched.filter(m=>Math.abs(dx(m)-ox)<=Math.max(m.size,4*scale)&&Math.abs(dy(m)-oy)<=Math.max(m.size*.5,3*scale));
  if(fits.length<2||fits.length<matched.length*.6)return none;
  ox=median(fits.map(dx));oy=median(fits.map(dy));
  const place=r=>({x:scale*r.x+ox,y:scale*r.y+oy,right:scale*(r.x+r.w)+ox,bottom:scale*(r.y+r.h)+oy});
  const page_={x:0,right:viewport.width,y:structure.margin*scale-1,bottom:viewport.height-structure.margin*scale+1};
  let shapes=null;const getShapes=async()=>shapes??=await drawings(page,viewport);
  const centers=items.map(item=>({x:(item.x+item.right)/2,y:(item.y+item.bottom)/2,text:clean(item.text)}));
  const textIn=r=>centers.filter(c=>inside(c,r)).map(c=>c.text);
  const regions=[];let missed=0;
  for(const [index,element] of structure.elements.entries()){
    const full=place(element),part=clip(full,page_);
    // 이 페이지에 걸치지 않았거나 실처럼 얇게 걸친 요소는 이 페이지의 것이 아니다.
    if(part.right<=part.x||part.bottom-part.y<Math.min(full.bottom-full.y,8*scale))continue;
    const whole=part.y===full.y&&part.bottom===full.bottom,got=textIn(part).filter(Boolean),drawn=(await getShapes()).filter(s=>overlaps(s,part));
    // 다음 페이지로 밀린 요소는 이 페이지 끝의 빈 곳에 놓인다. 빈 곳이면 이 페이지의 것이 아니다.
    if(!whole&&!got.length&&!drawn.length)continue;
    const result=await check(element,index,part,whole,got,drawn);
    if(result==='absent')continue;
    if(!result){missed++;continue}
    const pad=2*viewport.scale;
    regions.push({x:Math.max(0,part.x-pad),y:Math.max(0,part.y-pad),right:Math.min(viewport.width,part.right+pad),bottom:Math.min(viewport.height,part.bottom+pad),kind:element.kind,caption:(element.kind==='equation'?element.tex||element.caption:element.caption)||''});
  }
  return {calibrated:true,regions,missed};

  async function check(element,index,part,whole,got,drawn){
    // 다른 블록의 기준점 글줄은 영역과 겹치지 않고, 이 요소의 기준점은 영역 안에 있어야 한다.
    const pad=2*viewport.scale;
    if(fits.some(m=>m.anchor.o!==index&&m.y>part.y+pad&&m.y<part.bottom-pad&&m.right>part.x+pad&&m.left<part.right-pad))return false;
    if(fits.some(m=>m.anchor.o===index&&!(m.x>=part.x-pad&&m.x<=part.right+pad&&m.y>=part.y-pad&&m.y<=part.bottom+pad)))return false;
    if(element.kind==='figure'){
      const media=(element.media||[]).map(m=>({...clip(place(m),part),raster:m.raster})).filter(m=>m.right>m.x&&m.bottom-m.y>=4*scale);
      // 캡션만 걸친 페이지 부분은 영역으로 만들지 않는다.
      if(!media.length)return 'absent';
      return media.every(m=>m.raster?drawn.some(s=>s.image&&iou(s,m)>=.5):drawn.some(s=>!s.image&&overlaps(s,m))||centers.some(c=>inside(c,m)));
    }
    const want=clean(element.text);
    if(!want)return Boolean(got.length||drawn.length);
    if(!got.length)return false;
    const {total,hit}=found(got,want);
    return hit/total>=.8&&(!whole||element.cut||hit/want.length>=.6);
  }
}
