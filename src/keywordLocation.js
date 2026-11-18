// 요약 키워드의 정의 위치 찾기(planning/summary-format.md).
// pdf.js 글 조각을 페이지 순서로 이어 붙이고 글자·숫자만 소문자로 남겨 비교한다. 줄 끝 하이픈, 띄어쓰기, 합자(ﬁ) 차이를 무시하기 위해서다.
// 1) 모델이 옮겨 온 정의 문장(anchor)을 찾고 그 안의 용어 위치로, 2) 못 찾으면 모델이 알려 준 절(section, 예: 5.2) 제목 뒤 처음 나오는 곳,
// 3) 서론(introduction) 뒤 처음 나오는 곳, 4) 그래도 없으면 처음 나오는 곳으로 간다.
// 목차 줄(점선 `. . . .`이 있는 줄)은 서론 제목과 용어 위치로 고르지 않는다. 목차의 `1 Introduction`·항목 제목에 걸리지 않게 하기 위해서다.
const keep=/[\p{L}\p{N}]/u;
const norm=text=>{let out='';for(const c of String(text||'').normalize('NFKC').toLowerCase())if(keep.test(c))out+=c;return out};
const indexes=new WeakMap();

// 문서 전체의 비교용 글자열. 글자마다 어느 글 조각의 몇 번째 글자(원래 글자 기준)인지와, 단어의 첫 글자인지를 함께 둔다.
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

// 용어는 단어 첫머리에서 시작해야 한다. 짧은 용어(4자 이하)는 뒤도 단어 끝이어야 한다(복수형 s는 허용). 'vit'가 'activity'에 걸리지 않게 하기 위해서다.
function findTerm(index,term,from=0,until=Infinity){
  for(let i=index.text.indexOf(term,from);i>=0&&i<=until;i=index.text.indexOf(term,i+1)){
    if(!index.starts[i]||index.pieces[index.owner[i]].toc)continue;
    const end=i+term.length;
    if(term.length<=4&&end<index.text.length&&!index.starts[end]&&!(index.text[end]==='s'&&(end+1>=index.text.length||index.starts[end+1])))continue;
    return i;
  }
  return -1;
}

// 정의 문장이 PDF 글자와 조금 다르면(인용 번호, 수식) 앞부분·뒷부분만으로 다시 찾는다.
function findAnchor(index,anchor){
  if(anchor.length<12)return -1;
  for(const ratio of [1,.7,.5]){
    const size=Math.max(12,Math.floor(anchor.length*ratio));
    const head=index.text.indexOf(anchor.slice(0,size));if(head>=0)return head;
    const tail=index.text.indexOf(anchor.slice(-size));if(tail>=0)return Math.max(0,tail-(anchor.length-size));
  }
  return -1;
}

// 글 조각 안에서 from~to 글자가 차지하는 폭의 비율. 잴 수 없으면(브라우저 밖) 글자 수 비율로 어림한다.
// PDF에 들어 있는 글꼴을 pdf.js가 document.fonts에 올려 두었으면(페이지 연산 목록을 받을 때 올림) 그 글꼴로 재고, 조각 폭과의 차이는 띄어쓰기에 나눠 준다.
// 양쪽 정렬로 늘어난 띄어쓰기를 글자에 고루 나누면 줄 뒤쪽 용어의 상자가 글자보다 짧아지기 때문이다. 글꼴이 없으면 pdf.js 선택용 글자 층처럼 대체 글꼴 폭에 비례해 나눈다.
// 함께 그 글자들이 기준선 위아래로 실제 차지하는 높이(글자 크기 대비)를 돌려준다. 상자 위아래 여백을 글자 모양에 맞추기 위해서다.
let canvas;
const loaded=name=>{try{for(const f of document.fonts)if(f.family.replace(/["']/g,'')===name&&f.status==='loaded')return true}catch{}return false};
function spanRatio(piece,from,to){
  const text=[...piece.item.str.normalize('NFKC')];
  try{canvas??=document.createElement('canvas').getContext('2d')}catch{canvas=null}
  if(!canvas||text.length!==piece.length)return [from/piece.length,(to-from)/piece.length];
  const {item}=piece,real=loaded(item.fontName);
  canvas.font=real?`100px "${item.fontName}"`:`100px ${piece.font}`;
  const width=part=>canvas.measureText(part.join('')).width,total=width(text)||1,spaces=part=>part.filter(c=>/\s/.test(c)).length;
  const scale=Math.hypot(item.transform[0],item.transform[1])/100,gaps=spaces(text),extra=real&&gaps?(item.width-total*scale)/gaps:0;
  const at=i=>real&&gaps?(width(text.slice(0,i))*scale+spaces(text.slice(0,i))*extra)/(item.width||1):width(text.slice(0,i))/total;
  const ink=canvas.measureText(text.slice(from,to).join(''));
  return [at(from),at(to)-at(from),ink.actualBoundingBoxAscent/100,ink.actualBoundingBoxDescent/100];
}

// 글 조각 안 from~to 글자의 상자(배율 1 화면 좌표).
function rectOf(piece,from,to){
  const {item,viewport}=piece,[,,c,d,e,f]=item.transform;
  const [left,width,up,down]=spanRatio(piece,from,to),height=Math.hypot(c,d)||10;
  const [x,y]=viewport.convertToViewportPoint(e+item.width*left,f);
  // 글자 높이를 잴 수 없으면(브라우저 밖) 기준선 위로 글자 크기만큼, 아래로 0.2만큼 잡는다.
  return up+down>0?{page:piece.page,x,y:y-up*height,w:item.width*width,h:(up+down)*height}:{page:piece.page,x,y:y-height,w:item.width*width,h:height*1.2};
}
// start부터 비교용 글자 length개의 위치. 글꼴이 바뀌어(기울임 등) 나뉜 글 조각은 같은 줄 상자 하나로 합치고, 줄이 바뀌면 줄마다 상자를 둔다.
// 첫 줄 상자를 {x,y,w,h}로, 같은 페이지의 줄 상자 전부를 lines로 돌려준다. 다음 페이지로 넘어간 부분은 표시하지 않는다.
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
// 목차 밖 본문에서 절 번호(예: 5.2)로 시작하는 제목의 위치. 번호와 제목이 한 조각이면 번호 뒤에 글자가 이어지고, 따로 나뉘면 번호만 있는 조각 뒤에 제목 조각이 온다.
// 본문 문장 속 `Section 5.2`나 `5.2%`는 조각 첫머리가 번호가 아니거나 뒤에 글자가 없어서 걸리지 않는다.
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
// 목차 밖에서 처음 나오는 `introduction`(서론 제목) 위치.
function introStart(index){
  for(let i=index.text.indexOf('introduction');i>=0;i=index.text.indexOf('introduction',i+1))if(!index.pieces[index.owner[i]].toc)return i;
  return -1;
}

// keywords: [{term, anchor, section}] → 같은 순서의 위치 {page,x,y,w,h,lines}(배율 1 기준 화면 좌표, lines는 줄마다의 상자) 또는 null.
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
