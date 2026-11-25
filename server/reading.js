import {createHash} from 'node:crypto';

export const readingHash=value=>createHash('sha256').update(JSON.stringify(value)).digest('hex');
const decode=text=>text.replace(/&#(x[0-9a-f]+|\d+);|&(amp|lt|gt|quot|apos);/gi,(_,n,name)=>n?String.fromCodePoint(parseInt(n.replace(/^x/i,''),/^x/i.test(n)?16:10)):({amp:'&',lt:'<',gt:'>',quot:'"',apos:"'"})[name.toLowerCase()]);
const attrs=text=>Object.fromEntries([...text.matchAll(/(\w+)="([\d.-]+)"/g)].map(([,key,n])=>[key,Number(n)]));
const clean=text=>text.normalize('NFKC').replace(/\s+/g,' ').trim();
const heading=text=>{
  if(/^(abstract|summary|introduction|background|related work|methods?|results?|discussion|conclusions?|references|bibliography|acknowledg(?:e)?ments?)\s*$/i.test(text))return {level:1,stop:/^(references|bibliography|acknowledg)/i.test(text)};
  const m=/^((?:\d{1,2}(?:\.\d{1,2})*[.)]?|[A-Z][.)]|[IVX]+[.)]))\s+([A-Za-z][\s\S]{1,78})$/.exec(text);
  return m&&!/[.!?;:]$/.test(m[2])?{level:m[1].replace(/[.)]$/,'').split('.').length}:null;
};

export function parseReadingLayout(xml,source=''){
  const sourceHeadings=new Map([...source.matchAll(/\\((?:sub){0,2})section\*?(?:\[[^\]]*\])?\s*\{([^{}\\]{2,100})\}/g)].map(m=>[clean(m[2]).toLowerCase(),m[1].length/3+1]));
  const pages=[];
  for(const match of xml.matchAll(/<page\b([^>]*)>([\s\S]*?)<\/page>/g)){
    const {width,height}=attrs(match[1]),page=pages.length+1,blocks=[];
    if(!width||!height)throw new Error('invalid PDF dimensions');
    for(const b of match[2].matchAll(/<block\b[^>]*>([\s\S]*?)<\/block>/g)){
      const lines=[];
      for(const l of b[1].matchAll(/<line\b([^>]*)>([\s\S]*?)<\/line>/g)){
        const words=[...l[2].matchAll(/<word\b[^>]*>([\s\S]*?)<\/word>/g)].map(w=>decode(w[1]));
        const a=attrs(l[1]),make=(text,b)=>({text:clean(text),x:b.xMin/width,y:b.yMin/height,w:(b.xMax-b.xMin)/width,h:(b.yMax-b.yMin)/height,page});
        const wordNodes=[...l[2].matchAll(/<word\b([^>]*)>[\s\S]*?<\/word>/g)];
        if(words.length>1&&/^abstract[:.—–-]$/i.test(words[0])){
          lines.push(make('Abstract',attrs(wordNodes[0][1])),make(words.slice(1).join(' '),{...a,xMin:attrs(wordNodes[1][1]).xMin}));
        }else if(words.length)lines.push(make(words.join(' '),a));
      }
      if(lines.length)blocks.push({lines});
    }
    pages.push({blocks,width,height});
  }
  for(const p of pages){
    const bounds=b=>({x:Math.min(...b.lines.map(l=>l.x)),right:Math.max(...b.lines.map(l=>l.x+l.w)),y:Math.min(...b.lines.map(l=>l.y))});
    const bodyLines=p.blocks.flatMap(b=>b.lines).filter(l=>l.w>.2&&l.h<.04);
    const columns=bodyLines.filter(l=>l.x+l.w<.51).length>=4&&bodyLines.filter(l=>l.x>.47).length>=4&&bodyLines.filter(l=>l.x<.4&&l.x+l.w>.6).length<bodyLines.length*.12;
    if(columns){
      const spans=p.blocks.filter(b=>{const r=bounds(b);return r.x<.4&&r.right>.6}),cuts=spans.map(b=>bounds(b).y).sort((a,b)=>a-b);
      p.blocks.sort((a,b)=>{const x=bounds(a),y=bounds(b),band=r=>cuts.filter(c=>c<r.y-.002).length,span=r=>r.x<.4&&r.right>.6;
        return band(x)-band(y)||(span(x)||span(y)?x.y-y.y:(x.x>=.47)-(y.x>=.47)||x.y-y.y)||x.x-y.x});
    }else p.blocks.sort((a,b)=>bounds(a).y-bounds(b).y||bounds(a).x-bounds(b).x);
  }
  for(const {blocks} of pages)for(let i=0;i<blocks.length-1;i++){
    const a=blocks[i].lines,b=blocks[i+1].lines;
    if(a.length===1&&/^(?:\d+(?:\.\d+)*|[A-Z][.)])$/.test(a[0].text)&&Math.abs(a[0].y-b[0].y)<.004&&b[0].x>=a[0].x+a[0].w&&b[0].x-a[0].x-a[0].w<.05&&Math.abs(a[0].h-b[0].h)<b[0].h*.2){
      b[0]={...b[0],text:a[0].text+' '+b[0].text,x:a[0].x,w:b[0].x+b[0].w-a[0].x};blocks.splice(i,1);i--;
    }
  }
  const sizes=new Map();for(const p of pages)for(const b of p.blocks)for(const l of b.lines){const h=Math.round(l.h*p.height*2)/2;sizes.set(h,(sizes.get(h)||0)+l.text.length)}
  const body=[...sizes].sort((a,b)=>b[1]-a[1])[0]?.[0]||10;
  const repeated=new Map();
  for(const {blocks} of pages){const seen=new Set();for(const {lines} of blocks)for(const l of lines)if(l.y<.08||l.y>.92)seen.add(l.text.replace(/\d+/g,'#'));for(const text of seen)repeated.set(text,(repeated.get(text)||0)+1)}
  const paragraphs=[],sections=[];let current=null,started=false,stopped=false,last=null;
  for(const {blocks,height} of pages){
    for(const {lines:raw} of blocks){
      if(raw[0].y>.72&&raw.reduce((n,l)=>n+l.h*height,0)/raw.length<body*.92)continue;
      const lines=raw.filter(l=>!(l.y>.78&&l.h*height<body*.9)&&!/^\d+$/.test(l.text)&&!((l.y<.08||l.y>.92)&&(repeated.get(l.text.replace(/\d+/g,'#'))||0)>=Math.max(2,pages.length*.5)));
      if(!lines.length)continue;
      const groups=[];
      for(const line of lines){const prev=groups.at(-1)?.at(-1),first=groups.at(-1)?.[0];
        if(!prev||heading(prev.text)||(heading(line.text)||sourceHeadings.has(line.text.toLowerCase()))||line.y-(prev.y+prev.h)>prev.h*.65||line.x>Math.min(...groups.at(-1).map(l=>l.x))+.012&&/[.!?][)”\'\]]?$/.test(prev.text))groups.push([line]);else groups.at(-1).push(line);
      }
      for(const group of groups){
        const text=clean(group.map(l=>l.text).join('\n').replace(/([a-z])-\n(?=[a-z])/g,'$1'));
        const head=(/^abstract$/i.test(text)||group[0].h*height>=body*.96)?(heading(text)||(sourceHeadings.has(text.toLowerCase())?{level:sourceHeadings.get(text.toLowerCase())}:null)):null;
        if(head&&group.length<=3){
          started=true;stopped=Boolean(head.stop);last=null;
          current={id:`s${sections.length}`,title:text,level:head.level,stop:stopped,start:paragraphs.length,end:paragraphs.length,rects:group};sections.push(current);continue;
        }
        if(!started||stopped||!current)continue;
        if(/^[∗*†‡]\s*(?:Equal contribution|Corresponding)/i.test(text)||/(?:Conference on|Proceedings of|©|copyright)/i.test(text)||/^(?:fig(?:ure)?\.?|table|algorithm)\s*\d+[.:\s]/i.test(text)||group.some(l=>l.y>.94)||text.match(/[A-Za-z]{2,}/g)?.length<8||!/[a-z]{3}/.test(text)){continue;}
        const prevLine=last?.rects.at(-1),first=group[0];
        const continuation=last&&prevLine&&first.page>=prevLine.page&&first.page<=prevLine.page+1&&!/[.!?:;][)”"']?$/.test(last.text)&&/^[A-Za-z0-9(]/.test(text)&&(first.page>prevLine.page||first.x>prevLine.x+.2);
        if(continuation){last.text=last.text.replace(/([a-z])-$/,'$1')+(last.text.endsWith('-')?'':' ')+text;last.rects.push(...group)}
        else {last={id:`p${paragraphs.length}`,text,section:current.id,rects:group};paragraphs.push(last)}
      }
    }
  }
  for(let i=0;i<sections.length;i++){const s=sections[i],next=sections.slice(i+1).find(n=>n.stop||n.level<=s.level);s.end=next?.start??paragraphs.length}
  const usable=sections.filter(s=>!s.stop&&s.end>s.start);
  return {version:readingHash(['reading-layout-v1',paragraphs,usable]),paragraphs,sections:usable,pageCount:pages.length};
}

export function splitReadingText(text,limit=3500){
  const chunks=[];let rest=text.trim();
  while(rest.length>limit){let at=-1;for(const m of rest.slice(0,limit).matchAll(/[.!?]\s+/g))if(m.index>limit/3)at=m.index+1;
    if(at<0)at=rest.lastIndexOf(' ',limit);if(at<limit/3)at=limit;
    chunks.push(rest.slice(0,at));rest=rest.slice(at).trimStart();
  }
  if(rest)chunks.push(rest);return chunks;
}

export function readingPlan(structure,target,action){
  if(!['translate','explain'].includes(action))return null;
  const paragraph=structure.paragraphs.find(p=>p.id===target),section=structure.sections.find(s=>s.id===target);
  if(!paragraph&&!section)return null;
  const paragraphs=paragraph?[paragraph]:structure.paragraphs.slice(section.start,section.end),tasks=[],outputs=[];
  for(const p of paragraphs){const leaves=splitReadingText(p.text).map((text,i)=>{const id=`${action}:${p.id}:${i}`;tasks.push({id,action,text,paragraph:p.id,deps:[]});return id});outputs.push({paragraph:p.id,deps:leaves})}
  let final=null;
  if(action==='explain'){
    let deps=tasks.map(t=>t.id),level=0;
    while(deps.length>1){const next=[];for(let i=0;i<deps.length;i+=5){const id=`explain:${target}:group:${level}:${i}`;tasks.push({id,action,deps:deps.slice(i,i+5)});next.push(id)}deps=next;level++}final=deps[0];
  }
  return {target,action,title:paragraph?'문단':section.title,paragraphs:outputs,tasks,final};
}
