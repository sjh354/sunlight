const keep=/[\p{L}\p{N}]/u;
const norm=text=>{let out='';for(const c of String(text||'').normalize('NFKC').toLowerCase())if(keep.test(c))out+=c;return out};
const indexes=new WeakMap();

function buildIndex(pdf){
  if(!indexes.has(pdf))indexes.set(pdf,(async()=>{
    let text='';const owner=[],at=[],starts=[],pieces=[];
    for(let n=1;n<=pdf.numPages;n++){
      const page=await pdf.getPage(n),viewport=page.getViewport({scale:1}),{items,styles={}}=await page.getTextContent();
      const lines=new Map();for(const item of items)if(item.str){const y=Math.round(item.transform[5]);lines.set(y,(lines.get(y)||'')+item.str)}
      const tocLines=new Set([...lines].filter(([,line])=>/(?:\.\s*){5,}/.test(line)).map(([y])=>y));
      let gap=true;
      for(const item of items){
        if(!item.str){gap=true;continue}
        const chars=[...item.str.normalize('NFKC').toLowerCase()];
        const piece={page:n,item,viewport,length:chars.length,first:text.length,toc:tocLines.has(Math.round(item.transform[5])),font:styles[item.fontName]?.fontFamily||'sans-serif'};pieces.push(piece);
        chars.forEach((c,i)=>{
          if(!keep.test(c)){gap=true;return}
          text+=c;owner.push(pieces.length-1);at.push(i);starts.push(gap);gap=false;
        });
        if(item.hasEOL)gap=true;
      }
    }
    return {text,owner,at,starts,pieces};
  })());
  return indexes.get(pdf);
}

function findTerm(index,term,from=0,until=Infinity){
  for(let i=index.text.indexOf(term,from);i>=0&&i<=until;i=index.text.indexOf(term,i+1)){
    if(!index.starts[i]||index.pieces[index.owner[i]].toc)continue;
    const end=i+term.length;
    if(term.length<=4&&end<index.text.length&&!index.starts[end]&&!(index.text[end]==='s'&&(end+1>=index.text.length||index.starts[end+1])))continue;
    return i;
  }
  return -1;
}

function findAnchor(index,anchor){
  if(anchor.length<12)return -1;
  for(const ratio of [1,.7,.5]){
    const size=Math.max(12,Math.floor(anchor.length*ratio));
    const head=index.text.indexOf(anchor.slice(0,size));if(head>=0)return head;
    const tail=index.text.indexOf(anchor.slice(-size));if(tail>=0)return Math.max(0,tail-(anchor.length-size));
  }
  return -1;
}

// PDF에 들어 있는 글꼴을 pdf.js가 document.fonts에 올려 두었으면(페이지 연산 목록을 받을 때 올림) 그 글꼴로 재고, 조각 폭과의 차이는 띄어쓰기에 나눠 준다.
let canvas;
const loaded=name=>{try{for(const f of document.fonts)if(f.family.replace(/["']/g,'')===name&&f.status==='loaded')return true}catch{}return false};
function spanRatio(piece,from,to){
  const text=[...piece.item.str.normalize('NFKC')];
  try{canvas??=document.createElement('canvas').getContext('2d')}catch{canvas=null}
  if(!canvas||text.length!==piece.length)return {left:from/piece.length,width:(to-from)/piece.length,ascent:null,descent:null};
  const {item}=piece,real=loaded(item.fontName);
  canvas.font=real?`100px "${item.fontName}"`:`100px ${piece.font}`;
  const width=part=>canvas.measureText(part.join('')).width,total=width(text)||1,spaces=part=>part.filter(c=>/\s/.test(c)).length;
  const scale=Math.hypot(item.transform[0],item.transform[1])/100,gaps=spaces(text),extra=real&&gaps?(item.width-total*scale)/gaps:0;
  const at=i=>real&&gaps?(width(text.slice(0,i))*scale+spaces(text.slice(0,i))*extra)/(item.width||1):width(text.slice(0,i))/total;
  const ink=canvas.measureText(text.slice(from,to).join(''));
  return {left:at(from),width:at(to)-at(from),ascent:ink.actualBoundingBoxAscent/100,descent:ink.actualBoundingBoxDescent/100};
}

function rectOf(piece,from,to){
  const {item,viewport}=piece,[,,c,d,e,f]=item.transform;
  const {left,width,ascent,descent}=spanRatio(piece,from,to),height=Math.hypot(c,d)||10,measured=ascent!=null&&ascent+descent>0;
  const [x,y]=viewport.convertToViewportPoint(e+item.width*left,f);
  return measured?{page:piece.page,x,y:y-ascent*height,w:item.width*width,h:(ascent+descent)*height}:{page:piece.page,x,y:y-height,w:item.width*width,h:height*1.2};
}
function spotAt(index,start,length){
  const last=Math.min(start+length,index.text.length)-1,lines=[];
  for(let i=start;i<=last;){
    const owner=index.owner[i];let j=i;while(j<last&&index.owner[j+1]===owner)j++;
    const r=rectOf(index.pieces[owner],index.at[i],index.at[j]+1),prev=lines.at(-1);
    if(prev&&prev.page===r.page&&Math.abs(prev.y-r.y)<r.h/2&&r.x>=prev.x&&r.x-(prev.x+prev.w)<r.h*2){
      const top=Math.min(prev.y,r.y);prev.w=Math.max(prev.x+prev.w,r.x+r.w)-prev.x;prev.h=Math.max(prev.y+prev.h,r.y+r.h)-top;prev.y=top;
    }else lines.push(r);
    i=j+1;
  }
  const page=lines[0].page,boxes=lines.filter(r=>r.page===page).map(({x,y,w,h})=>({x,y,w:Math.max(8,w),h}));
  return {page,...boxes[0],lines:boxes};
}
function sectionStart(index,section){
  if(!/^[A-Z]?\d+(?:\.\d+)*$/i.test(section||''))return -1;
  const heading=new RegExp(`^${section.replace(/\./g,'\\.')}\\.?(?:\\s+\\p{L}|$)`,'u');
  for(const [i,piece] of index.pieces.entries()){
    const str=piece.item.str.trim();
    if(piece.toc||!heading.test(str))continue;
    const next=index.pieces.slice(i+1,i+4).map(p=>p.item.str.trim()).find(Boolean)||'';
    if(str.replace(/\.$/,'')===section&&!/^\p{L}/u.test(next))continue;
    return piece.first;
  }
  return -1;
}
function introStart(index){
  for(let i=index.text.indexOf('introduction');i>=0;i=index.text.indexOf('introduction',i+1))if(!index.pieces[index.owner[i]].toc)return i;
  return -1;
}

export async function locateKeywords(pdf,keywords){
  const index=await buildIndex(pdf),intro=introStart(index);
  const found=keywords.map(({term,anchor,section})=>{
    const t=norm(term);if(!t)return null;
    let start=-1;
    const a=norm(anchor),place=a?findAnchor(index,a):-1;
    if(place>=0){const inside=findTerm(index,t,place,place+a.length+40);start=inside>=0?inside:place}
    const heading=start<0?sectionStart(index,section):-1;
    if(start<0&&heading>=0)start=findTerm(index,t,heading);
    if(start<0&&intro>=0)start=findTerm(index,t,intro);
    if(start<0)start=findTerm(index,t);
    return start<0?null:[start,start===place&&findTerm(index,t,place,place)<0?Math.min(a.length,40):t.length];
  });
  // 상자 폭을 실제 글꼴로 재도록, 용어가 있는 페이지의 연산 목록을 받아 pdf.js가 그 페이지 글꼴을 올리게 한다(그리기와 같은 연산 목록이라 다시 계산하지 않는다).
  const pages=[...new Set(found.filter(Boolean).map(([start])=>index.pieces[index.owner[start]].page))];
  try{await Promise.all(pages.map(async n=>(await pdf.getPage(n)).getOperatorList?.()));await document.fonts?.ready}catch{}
  return found.map(f=>f&&spotAt(index,...f));
}
