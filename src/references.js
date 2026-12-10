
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

function rowText(items){
  let text='',last=null;
  for(const item of items){if(last&&item.x-last.right>item.size*.15&&!/\s$/.test(text)&&!/^\s/.test(item.text))text+=' ';text+=item.text;last=item}
  return text.trim();
}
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

export function entryFromRows(rows,start,{starts=[],width=Infinity}={}){
  const right=Math.min(width,...starts.filter(s=>s.x!=null&&start.x!=null&&s.x>start.x+60).map(s=>s.x-2));
  const left=start.x==null?-Infinity:Math.max(-Infinity,...starts.filter(s=>s.x!=null&&s.x<start.x-60).map(s=>s.x),start.x-4);
  const column=rows.map(row=>({...row,items:row.items.filter(i=>i.x>=left&&i.x<right)})).filter(row=>row.items.length);
  const first=column.findIndex(row=>row.y<start.y+1&&start.y-row.y<=row.size*3);
  if(first<0)return null;
  const head=column[first],entryX=head.items[0].x;
  const below=starts.filter(s=>s.y<start.y-1&&(s.x==null||start.x==null||Math.abs(s.x-start.x)<60)).map(s=>s.y);
  const stop=below.length?Math.max(...below):-Infinity;
  const taken=[head];let hanging=null,spacing=null,ended=false;
  for(let i=first+1;i<column.length;i++){
    const row=column[i],prev=taken.at(-1),gap=prev.y-row.y,x=row.items[0].x;
    if(row.y<stop-1||taken.length>=14){ended=true;break}
    spacing??=gap;
    if(gap>Math.max(spacing*1.4,row.size*1.9)){ended=x<=entryX+30;break}
    hanging??=x>entryX+2;
    if(hanging&&x<=entryX+1.5){ended=true;break}
    taken.push(row);
  }
  if(below.length)ended=true;
  return {text:joinLines(taken.map(row=>rowText(row.items))),top:head.y+head.size,bottom:taken.at(-1).y-taken.at(-1).size*.3,left:Math.max(left,entryX-2),right,ended};
}

const ARXIV=/arXiv\s*:\s*(\d{4}\.\d{4,5})|arxiv\.org\/(?:abs|pdf)\/(\d{4}\.\d{4,5})/i;
const DOI=/\b(10\.\d{4,9}\/[^\s"<>]+)/;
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
  title=title.replace(/^[“"]|[,.]?[”"]$|[.,]$/g,'').replace(/,\s*(?:19|20)\d{2}[a-z]?$/,'').trim();
  const url=arxiv?`https://arxiv.org/abs/${arxiv}`:doi?`https://doi.org/${doi}`:(text.match(/https?:\/\/[^\s<>]+/)?.[0]||'').replace(/[.,;)]+$/,'');
  return {title,...splitAuthors(authors.replace(/[,.]\s*$/,'')),year,arxiv,doi,url};
}

export function destPoint(dest){
  const kind=dest?.[1]?.name;
  if(kind==='XYZ'&&Number.isFinite(dest[3]))return {x:Number.isFinite(dest[2])?dest[2]:null,y:dest[3]};
  if((kind==='FitH'||kind==='FitBH')&&Number.isFinite(dest[2]))return {x:null,y:dest[2]};
  return null;
}

// 참고 문헌 항목을 가리키는 링크인지. LaTeX(hyperref)의 이름은 cite.로 시작한다.
export const isCitationName=name=>typeof name==='string'&&/^cite\./.test(name);
const OTHER_NAME=/^(?:section|subsection|subsubsection|paragraph|appendix|chapter|figure|table|equation|algorithm|lstlisting|theorem|lemma|definition|footnote|Hfootnote|page|Item|AMS|Doc-Start|subfigure)\b/i;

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

export async function referenceEntry(pdf,target,targets=[],cache=new Map()){
  const rowsOf=n=>{if(!cache.has(n))cache.set(n,(async()=>{const page=await pdf.getPage(n);return {rows:textRows((await page.getTextContent()).items),width:page.view[2],links:(await page.getAnnotations()).filter(a=>a.subtype==='Link'&&a.url)}})());return cache.get(n)};
  const here=await rowsOf(target.page);
  const starts=targets.filter(t=>t.page===target.page&&t.key!==target.key);
  const entry=entryFromRows(here.rows,target,{starts,width:here.width});
  if(!entry)return null;
  const linksIn=(links,box)=>links.filter(a=>{const x=(a.rect[0]+a.rect[2])/2,y=(a.rect[1]+a.rect[3])/2;return x>=box.left&&x<=box.right&&y<=box.top&&y>=box.bottom}).map(a=>a.url);
  let text=entry.text,links=linksIn(here.links,entry);
  if(!entry.ended){
    const nextColumn=entry.right<here.width?{page:target.page,left:entry.right}:target.page<pdf.numPages?{page:target.page+1,left:-Infinity}:null;
    if(nextColumn){
      const there=nextColumn.page===target.page?here:await rowsOf(nextColumn.page);
      const rows=there.rows.map(row=>({...row,items:row.items.filter(i=>i.x>=nextColumn.left)})).filter(row=>row.items.length);
      const lineX=Math.min(...rows.map(row=>row.items[0].x));
      const more=[];for(const row of rows){const x=row.items[0].x;if(x<=lineX+1.5||x>lineX+30)break;more.push(row)}
      if(more.length){text=joinLines([text,...more.map(row=>rowText(row.items))]);links=[...links,...linksIn(there.links,{left:nextColumn.left,right:Infinity,top:more[0].y+more[0].size,bottom:more.at(-1).y-more.at(-1).size})]}
    }
  }
  return {text,links:[...new Set(links)]};
}
