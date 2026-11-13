// 인용 링크의 목적지(참고 문헌 항목 첫 줄 바로 위)에서 그 항목 하나의 글만 읽고, 제목·저자·식별자를 추정한다.
// 좌표는 PDF 사용자 공간(pt, 아래가 0)이다.

// 기준선이 같은 글자 조각을 한 줄로 묶어 위에서 아래 순서로 돌려준다.
export function textRows(items){
  const pieces=items.filter(i=>typeof i.str==='string'&&i.str.trim()&&i.transform).map(i=>{
    const size=Math.hypot(i.transform[2],i.transform[3])||10;
    return {text:i.str,x:i.transform[4],y:i.transform[5],right:i.transform[4]+(i.width||0),size};
  }).sort((a,b)=>b.y-a.y||a.x-b.x);
  const rows=[];
  for(const piece of pieces){const row=rows.at(-1);if(row&&Math.abs(row.y-piece.y)<Math.min(row.size,piece.size)*.45)row.items.push(piece);else rows.push({y:piece.y,size:piece.size,items:[piece]})}
  for(const row of rows)row.items.sort((a,b)=>a.x-b.x);
  return rows;
}

// 한 줄 안의 조각을 잇는다. 조각 사이가 벌어져 있으면 띄어 쓴다.
function rowText(items){
  let text='',last=null;
  for(const item of items){if(last&&item.x-last.right>item.size*.15&&!/\s$/.test(text)&&!/^\s/.test(item.text))text+=' ';text+=item.text;last=item}
  return text.trim();
}
// 줄을 잇는다. 줄 끝 하이픈 뒤 소문자는 낱말이 나뉜 것이므로 붙이고, 주소가 줄에서 끊긴 경우도 붙인다.
function joinLines(lines){
  let text='';
  for(const line of lines){
    if(!text){text=line;continue}
    if(/[a-z]-$/.test(text)&&/^[a-z]/.test(line))text=text.slice(0,-1)+line;
    else if(/https?:\/\/\S*[/.\-_]$/.test(text))text+=line;
    else text+=' '+line;
  }
  return text.replace(/\s+([.,;:])/g,'$1').replace(/\s+/g,' ').trim();
}

// start: {x,y} 목적지(왼쪽·위). starts: 같은 페이지의 다른 항목 목적지. 항목이 이어지면 next(다음 단·페이지의 줄)로 계속 읽는다.
export function entryFromRows(rows,start,{starts=[],width=Infinity}={}){
  // 다른 항목 목적지가 오른쪽 멀리 있으면 두 단이다. 이 항목의 단 안 글자만 쓴다.
  const right=Math.min(width,...starts.filter(s=>s.x!=null&&start.x!=null&&s.x>start.x+60).map(s=>s.x-2));
  const left=start.x==null?-Infinity:Math.max(-Infinity,...starts.filter(s=>s.x!=null&&s.x<start.x-60).map(s=>s.x),start.x-4);
  const column=rows.map(row=>({...row,items:row.items.filter(i=>i.x>=left&&i.x<right)})).filter(row=>row.items.length);
  const first=column.findIndex(row=>row.y<start.y+1&&start.y-row.y<=row.size*3);
  if(first<0)return null;
  const head=column[first],entryX=head.items[0].x;
  // 바로 아래 다른 항목 목적지가 있으면 거기서 끝난다.
  const below=starts.filter(s=>s.y<start.y-1&&(s.x==null||start.x==null||Math.abs(s.x-start.x)<60)).map(s=>s.y);
  const stop=below.length?Math.max(...below):-Infinity;
  // ended: 다음 항목이나 다른 글이 시작돼 끝난 것. 단 끝(쪽 번호 등 멀리 떨어진 줄만 남음)이면 다음 단에서 이어질 수 있다.
  const taken=[head];let hanging=null,spacing=null,ended=false;
  for(let i=first+1;i<column.length;i++){
    const row=column[i],prev=taken.at(-1),gap=prev.y-row.y,x=row.items[0].x;
    // 다음 항목 목적지(그 항목 첫 줄의 위)보다 아래 기준선이면 다음 항목이다.
    if(row.y<stop-1||taken.length>=14){ended=true;break}
    spacing??=gap;
    // 줄 간격이 항목 안의 간격보다 크게 벌어지면 다음 항목이다. 멀리 들여 쓴 줄(가운데 쪽 번호)은 단 끝이다.
    if(gap>Math.max(spacing*1.4,row.size*1.9)){ended=x<=entryX+30;break}
    // 이어지는 줄을 들여 쓰는 양식(내어쓰기)은 들여 쓰지 않은 줄에서 다음 항목이 시작된다.
    hanging??=x>entryX+2;
    if(hanging&&x<=entryX+1.5){ended=true;break}
    taken.push(row);
  }
  if(below.length)ended=true;
  return {text:joinLines(taken.map(row=>rowText(row.items))),top:head.y+head.size,bottom:taken.at(-1).y-taken.at(-1).size*.3,left:Math.max(left,entryX-2),right,ended};
}

const ARXIV=/arXiv\s*:\s*(\d{4}\.\d{4,5})|arxiv\.org\/(?:abs|pdf)\/(\d{4}\.\d{4,5})/i;
const DOI=/\b(10\.\d{4,9}\/[^\s"<>]+)/;
// 문장 경계(". " 다음 대문자·숫자·arXiv·In·주소). 이름 머리글자("J. Smith")는 경계가 아니다.
function boundaries(text){
  const found=[];
  for(const m of text.matchAll(/([.?!])\s+(?=[A-Z0-9“"(\[]|arXiv|[Ii]n\s|https?:)/g)){
    const word=text.slice(0,m.index).match(/(\S+)$/)?.[1]||'';
    if(m[1]==='.'&&/^(?:[A-Z]|[A-Z]\.[A-Z]|[A-Z][a-z]?-[A-Z]|St|Jr|Dr|vs|e\.g|i\.e|Proc|Vol|No|pp)$/.test(word))continue;
    found.push({end:m.index+(m[1]==='.'?0:1),next:m.index+m[0].length});
  }
  return found;
}
function splitAuthors(text){
  const etAl=/\bet\s+al\.?$/i.test(text.trim());
  const names=text.replace(/\bet\s+al\.?$/i,'').split(/\s*,\s*(?:and\s+)?|\s+and\s+|\s*&\s*/).map(s=>s.trim()).filter(s=>s&&s.length<=80);
  return {authors:names,etAl};
}

export function parseReference(raw){
  const text=String(raw||'').replace(/^\s*\[\d+\]\s*/,'').replace(/\s+/g,' ').trim();
  const arxivMatch=text.match(ARXIV),arxiv=arxivMatch?arxivMatch[1]||arxivMatch[2]:'';
  const doi=(text.match(DOI)?.[1]||'').replace(/[.,;)\]]+$/,'');
  const year=[...text.matchAll(/\b((?:19|20)\d{2})[a-z]?\b/g)].at(-1)?.[1]||'';
  let authors='',title='';
  const quoted=text.match(/[“"]([^”"]{8,})[”"]/);
  if(quoted){authors=text.slice(0,quoted.index);title=quoted[1]}
  else{const cut=boundaries(text);if(cut.length){authors=text.slice(0,cut[0].end);title=text.slice(cut[0].next,cut[1]?.end??Math.min(text.length,cut[0].next+250))}}
  // 웹 자료처럼 제목 뒤에 연도만 붙은 항목은 연도를 뗀다.
  title=title.replace(/^[“"]|[,.]?[”"]$|[.,]$/g,'').replace(/,\s*(?:19|20)\d{2}[a-z]?$/,'').trim();
  const url=arxiv?`https://arxiv.org/abs/${arxiv}`:doi?`https://doi.org/${doi}`:(text.match(/https?:\/\/[^\s<>]+/)?.[0]||'').replace(/[.,;)]+$/,'');
  return {title,...splitAuthors(authors.replace(/[,.]\s*$/,'')),year,arxiv,doi,url};
}

// 목적지 배열([페이지, {name}, ...])에서 위치를 읽는다. 위치가 없는 목적지(Fit)는 null.
export function destPoint(dest){
  const kind=dest?.[1]?.name;
  if(kind==='XYZ'&&Number.isFinite(dest[3]))return {x:Number.isFinite(dest[2])?dest[2]:null,y:dest[3]};
  if((kind==='FitH'||kind==='FitBH')&&Number.isFinite(dest[2]))return {x:null,y:dest[2]};
  return null;
}

// 참고 문헌 항목을 가리키는 링크인지. LaTeX(hyperref)의 이름은 cite.로 시작한다.
// 이름이 없거나 다른 이름이면 "References" 제목이 있는 페이지 이후를 가리킬 때만 참고 문헌으로 본다.
export const isCitationName=name=>typeof name==='string'&&/^cite\./.test(name);
const OTHER_NAME=/^(?:section|subsection|subsubsection|paragraph|appendix|chapter|figure|table|equation|algorithm|lstlisting|theorem|lemma|definition|footnote|Hfootnote|page|Item|AMS|Doc-Start|subfigure)\b/i;

// PDF 안 모든 내부 링크를 훑어 참고 문헌 목적지를 모은다. 항목마다 처음 인용한 위치를 함께 둔다.
export async function referenceTargets(pdf){
  const targets=new Map();
  for(let n=1;n<=pdf.numPages;n++){
    const page=await pdf.getPage(n);
    for(const a of await page.getAnnotations()){
      if(a.subtype!=='Link'||!a.dest)continue;
      const name=typeof a.dest==='string'?a.dest:null,key=name||JSON.stringify(a.dest);
      if(targets.has(key)||name&&OTHER_NAME.test(name))continue;
      targets.set(key,{key,name,dest:a.dest,citedAt:{page:n,top:Math.max(a.rect[1],a.rect[3])}});
    }
  }
  let headingPage=null;
  const resolved=[];
  for(const target of targets.values()){
    const dest=typeof target.dest==='string'?await pdf.getDestination(target.dest):target.dest;
    if(!Array.isArray(dest))continue;
    let pageNumber;try{pageNumber=(await pdf.getPageIndex(dest[0]))+1}catch{continue}
    const point=destPoint(dest);if(!point)continue;
    if(!isCitationName(target.name)){
      headingPage??=await referencesHeading(pdf);
      if(!headingPage||pageNumber<headingPage)continue;
    }
    resolved.push({...target,page:pageNumber,...point});
  }
  return resolved.sort((a,b)=>a.page-b.page||(a.x??0)-(b.x??0)||b.y-a.y);
}
async function referencesHeading(pdf){
  for(let n=pdf.numPages;n>=1;n--){
    const content=await (await pdf.getPage(n)).getTextContent();
    if(content.items.some(i=>/^\s*(?:\d+\.?\s*)?(?:references|bibliography|참고\s*문헌)\s*$/i.test(i.str||'')))return n;
  }
  return 0;
}

// 목적지 하나의 참고 문헌 글. 단·페이지 끝에서 끊긴 항목은 다음 단(또는 다음 페이지 첫 단) 위쪽의 들여 쓴 줄을 이어 붙인다.
// cache(Map)를 넘기면 페이지별 글줄을 재사용한다(참고 문헌 목록을 한 번에 만들 때).
export async function referenceEntry(pdf,target,targets=[],cache=new Map()){
  const rowsOf=n=>{if(!cache.has(n))cache.set(n,(async()=>{const page=await pdf.getPage(n);return {rows:textRows((await page.getTextContent()).items),width:page.view[2],links:(await page.getAnnotations()).filter(a=>a.subtype==='Link'&&a.url)}})());return cache.get(n)};
  const here=await rowsOf(target.page);
  const starts=targets.filter(t=>t.page===target.page&&t.key!==target.key);
  const entry=entryFromRows(here.rows,target,{starts,width:here.width});
  if(!entry)return null;
  const linksIn=(links,box)=>links.filter(a=>{const x=(a.rect[0]+a.rect[2])/2,y=(a.rect[1]+a.rect[3])/2;return x>=box.left&&x<=box.right&&y<=box.top&&y>=box.bottom}).map(a=>a.url);
  let text=entry.text,links=linksIn(here.links,entry);
  if(!entry.ended){
    // 다음 단이 같은 페이지 오른쪽에 있으면 그 단, 아니면 다음 페이지에서 이어진다.
    const nextColumn=entry.right<here.width?{page:target.page,left:entry.right}:target.page<pdf.numPages?{page:target.page+1,left:-Infinity}:null;
    if(nextColumn){
      const there=nextColumn.page===target.page?here:await rowsOf(nextColumn.page);
      const rows=there.rows.map(row=>({...row,items:row.items.filter(i=>i.x>=nextColumn.left)})).filter(row=>row.items.length);
      const lineX=Math.min(...rows.map(row=>row.items[0].x));
      // 이어지는 줄은 조금 들여 쓴 줄이다. 가운데 놓인 머리말처럼 멀리 들여 쓴 줄은 이어 붙이지 않는다.
      const more=[];for(const row of rows){const x=row.items[0].x;if(x<=lineX+1.5||x>lineX+30)break;more.push(row)}
      if(more.length){text=joinLines([text,...more.map(row=>rowText(row.items))]);links=[...links,...linksIn(there.links,{left:nextColumn.left,right:Infinity,top:more[0].y+more[0].size,bottom:more.at(-1).y-more.at(-1).size})]}
    }
  }
  return {text,links:[...new Set(links)]};
}
