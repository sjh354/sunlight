import {OPS,Util} from 'pdfjs-dist';

// OCR 없이 PDF 그리기 연산과 텍스트 좌표로 그림·표·수식 영역을 추정한다.
// 1) 텍스트를 줄·조각으로 묶고 본문 글자 크기와 단(1단·2단)을 찾는다.
// 2) 캡션이 속한 단 안에서 캡션 위(그림)·아래(표)로 넓혀 가다 본문 줄·다른 캡션·큰 빈칸을 만나면 멈춘다.
// 3) 단 안쪽으로 들여 쓴 수식 줄(수식 글꼴·기호, 오른쪽 끝 번호)을 묶어 수식 영역을 만든다.
const NUMBER=String.raw`([A-Z]?\.?\d+(?:\.\d+)*|[IVX]+)`,LABEL=String.raw`(fig(?:ure)?\.?|table|tab\.|algorithm)\s*`+NUMBER;
// 문장 속 "Table 2 shows" 같은 언급을 피하려고 번호 뒤 구두점을 요구한다. 굵게 쓴 "Algorithm 1"처럼 번호만 따로 쓴 글자 조각도 캡션으로 본다.
const CAPTION=new RegExp('^'+LABEL+String.raw`(?:\s*[.:|]|\s*$)`,'i'),CAPTION_LABEL=new RegExp('^'+LABEL+'[.:]?$','i');
// "Figure 6 Overview of …"처럼 번호 뒤 구두점 없이 굵은 제목이 이어지는 캡션. 글꼴 조건과 함께 쓴다(captionBlocks).
const CAPTION_LEAD=new RegExp('^'+LABEL+String.raw`\s+\S`,'i'),CAPTION_HEAD=new RegExp('^'+LABEL+String.raw`\s*[.:|]?`,'i');
const kindOf=label=>/^tab/i.test(label)?'table':/^alg/i.test(label)?'algorithm':'figure';
// 원문 캡션과 PDF 글줄을 대조할 때는 영문자·숫자만 남긴다(따옴표·합자·하이픈 차이를 없앤다).
const letters=text=>String(text).normalize('NFKC').toLowerCase().replace(/[^a-z0-9]/g,'');
const EQUATION_NUMBER=/^\(\s*[A-Z]?\d+(?:\.\d+)*[a-z]?\s*\)$/;
const MATH_FONT=/(?:^|\+)(?:CM(?:MI|SY|EX|BSY|MIB)|MSAM|MSBM|EU(?:FM|SM|EX)|RSFS|STIX|LMMath|txsy|txmi|txex|pxsy|pxmi|ntxmi|ntxsy|rtxmi|MTMI|MTSY|ESSTIX)|Math|Symbol/i;
const MATH_CHAR=/[=<>≤≥≈≠∼≃≡∝±∓×÷∑∏∫∮√∂∇∞∈∉∋⊂⊃⊆⊇∪∩∧∨¬∀∃→←↔⇒⇔↦αβγδεϵζηθϑικλμνξπϖρϱσςτυφϕχψωΓΔΘΛΞΠΣΥΦΨΩℓ‖⟨⟩⊤⊙⊗⊕]/u;

const union=(a,b)=>a?{x:Math.min(a.x,b.x),y:Math.min(a.y,b.y),right:Math.max(a.right,b.right),bottom:Math.max(a.bottom,b.bottom)}:{x:b.x,y:b.y,right:b.right,bottom:b.bottom};
const overlapX=(a,x0,x1)=>Math.min(a.right,x1)-Math.max(a.x,x0);
function box(matrix,rect){const points=[[rect[0],rect[1]],[rect[2],rect[1]],[rect[2],rect[3]],[rect[0],rect[3]]].map(p=>{Util.applyTransform(p,matrix);return p});return {x:Math.min(...points.map(p=>p[0])),y:Math.min(...points.map(p=>p[1])),right:Math.max(...points.map(p=>p[0])),bottom:Math.max(...points.map(p=>p[1]))}}

// 그리기 요소의 범위. 막대그래프처럼 잘라내기(clip)로 일부만 보이는 경로가 있어 보이는 범위로 자른다.
export async function drawings(page,viewport){
  const ops=await page.getOperatorList(),stack=[],shapes=[];let transform=viewport.transform,clip=null,pendingClip=false;
  const cut=b=>clip?{...b,x:Math.max(b.x,clip.x),y:Math.max(b.y,clip.y),right:Math.min(b.right,clip.right),bottom:Math.min(b.bottom,clip.bottom)}:b;
  for(let i=0;i<ops.fnArray.length;i++){
    const fn=ops.fnArray[i],args=ops.argsArray[i]||[];
    if(fn===OPS.save)stack.push({transform,clip});
    else if(fn===OPS.restore||fn===OPS.paintFormXObjectEnd)({transform,clip}=stack.pop()||{transform:viewport.transform,clip:null});
    // 그림 파일을 통째로 넣은 묶음(Form XObject)은 그 범위가 곧 그림 범위이므로 그리기 요소로도 남긴다.
    else if(fn===OPS.paintFormXObjectBegin){stack.push({transform,clip});if(args[0])transform=Util.transform(transform,args[0]);if(args[1]?.length===4){clip=cut(box(transform,args[1]));shapes.push({...clip,form:true})}}
    else if(fn===OPS.transform)transform=Util.transform(transform,args);
    else if(fn===OPS.clip||fn===OPS.eoClip)pendingClip=true;
    else if(fn===OPS.paintImageXObject||fn===OPS.paintInlineImageXObject||fn===OPS.paintImageMaskXObject)shapes.push({...cut(box(transform,[0,0,1,1])),image:true});
    else if(fn===OPS.constructPath&&args[2]?.length===4){const v=args[2],b=box(transform,[v[0],v[1],v[2],v[3]]);
      // 클리핑만 하는 경로(endPath)는 그려지지 않는다.
      if(args[0]===OPS.endPath){if(pendingClip)clip=cut(b)}else shapes.push(cut(b));pendingClip=false}
  }
  return shapes.filter(s=>s.right-s.x<viewport.width*.95&&s.bottom-s.y<viewport.height*.9&&s.right>=s.x&&s.bottom>=s.y&&(s.right-s.x>=.5||s.bottom-s.y>=.5));
}

// mathFonts: 이 문서에서 수식 글꼴로 배운 글꼴(learnMathFonts). 이름이 숨겨진 수식 글꼴도 수식 글자로 센다.
export function textItems(page,viewport,content,mathFonts=null){
  const fonts={};
  const fontName=id=>{if(!(id in fonts)){try{fonts[id]=page.commonObjs.get(id)?.name||''}catch{fonts[id]=''}}return fonts[id]};
  return content.items.filter(x=>typeof x.str==='string'&&x.str.trim()).map(item=>{
    const m=Util.transform(viewport.transform,item.transform),size=Math.hypot(m[2],m[3]),text=item.str;
    const mathFont=MATH_FONT.test(fontName(item.fontName))||Boolean(mathFonts?.has(item.fontName)),chars=text.replace(/\s/g,'').length;
    return {text,font:item.fontName,x:m[4],y:m[5]-size,right:m[4]+item.width*viewport.scale,bottom:m[5]+size*.2,base:m[5],size,chars,math:mathFont?chars:[...text].filter(c=>MATH_CHAR.test(c)).length};
  }).filter(i=>i.size>0);
}

// 기준선이 같은 글자를 한 줄로 묶는다. 위·아래 첨자처럼 작은 글자는 가까운 줄에 붙인다.
export function buildRows(items){
  const rows=[];
  for(const item of [...items].sort((a,b)=>a.base-b.base)){const row=rows.at(-1);if(row&&Math.abs(row.base-item.base)<Math.min(row.size,item.size)*.45)row.items.push(item);else rows.push({base:item.base,size:item.size,items:[item]})}
  for(let i=rows.length-1;i>0;i--){const a=rows[i-1],b=rows[i],big=Math.max(a.size,b.size),small=Math.min(a.size,b.size);
    if(small<=big*.85&&b.base-a.base<big*.6){const main=a.size>=b.size?a:b;rows.splice(i-1,2,{base:main.base,size:big,items:[...a.items,...b.items]})}}
  return rows;
}
// 줄을 빈칸에서 조각으로 나눈다(단 사이·표 칸 사이). 단 경계를 알면 그 경계에서는 항상 나눈다.
function buildPieces(rows,gap,gutter){
  const pieces=[];
  rows.forEach((row,r)=>{let piece=null;for(const item of [...row.items].sort((a,b)=>a.x-b.x)){
    const split=!piece||item.x-piece.right>=Math.max(piece.size,item.size)*gap||gutter!=null&&piece.right<=gutter+1&&item.x>=gutter-1;
    if(!split){piece.text+=(item.x-piece.right>item.size*.15?' ':'')+item.text;Object.assign(piece,union(piece,item));piece.size=Math.max(piece.size,item.size);piece.chars+=item.chars;piece.math+=item.math;piece.items.push(item)}
    else{piece={...item,row:r,items:[item]};pieces.push(piece)}
  }});
  return pieces;
}

// 큰 연산자(∏·∫)의 위아래 첨자나 큰 괄호는 글자 좌표보다 넓게 그려지므로, 렌더링된 지면에서 잉크가 이어지는 데까지 위아래로 넓힌다.
// ink(x0,y0,x1,y1)는 그 범위의 픽셀을 읽어 y 줄에 잉크가 있는지 알려 주는 함수를 돌려준다(없으면 글자 좌표만 쓴다).
function fitInk(r,band,body,ink,limit){
  const reach=body*1.4,read=ink?.(band.x,r.y-reach,band.right,r.bottom+reach);if(!read)return r;
  const step=.5,stop=body*.3;let first=null,last=null;
  for(let y=r.y;y<=r.bottom;y+=step)if(read(y)){first??=y;last=y}
  if(first==null)return r;
  let top=first,bottom=last;
  for(let y=first,blank=0;y>Math.max(r.y-reach,limit.top);y-=step){if(read(y)){blank=0;top=y}else if((blank+=step)>=stop)break}
  for(let y=last,blank=0;y<Math.min(r.bottom+reach,limit.bottom);y+=step){if(read(y)){blank=0;bottom=y}else if((blank+=step)>=stop)break}
  return {...r,y:Math.min(r.y,top),bottom:Math.max(r.bottom,bottom+step)};
}

// 본문 글자 크기와 넓은 줄의 분포로 1단·2단을 판단한다.
function columns(pieces,viewport){
  // 본문 크기는 넓은 줄의 글자 수로 정한다(표·캡션이 많은 쪽에서 작은 글자가 더 많아도 본문을 고르도록).
  const wide=pieces.filter(p=>p.right-p.x>=viewport.width*.25),sizes={};for(const p of wide.length?wide:pieces){const k=Math.round(p.size*2)/2;sizes[k]=(sizes[k]||0)+p.chars}
  const body=Number(Object.entries(sizes).sort((a,b)=>b[1]-a[1])[0]?.[0]||10);
  // 단 판단에는 본문 크기 줄만 쓴다(크기가 조금 작은 전체 폭 캡션이 단 사이를 가로지르므로).
  const lines=pieces.filter(p=>Math.abs(p.size-body)<=body*.06&&p.right-p.x>=viewport.width*.2);
  if(!lines.length)return {body,text:{x:0,right:viewport.width},bands:[{x:0,right:viewport.width}],gutter:null};
  const text={x:Math.min(...lines.map(p=>p.x)),right:Math.max(...lines.map(p=>p.right))};
  let best=null;
  for(let x=viewport.width*.35;x<=viewport.width*.65;x+=1){const crossing=lines.filter(p=>p.x<x&&p.right>x).length;if(!best||crossing<best.crossing)best={x,crossing,start:x,end:x};else if(crossing===best.crossing&&x-best.end<=1.5)best.end=x}
  const gutter=(best.start+best.end)/2,leftLines=lines.filter(p=>p.right<=gutter).length,rightLines=lines.filter(p=>p.x>=gutter).length;
  if(best.crossing>lines.length*.1)return {body,text,bands:[text],gutter:null};
  if(leftLines<4||rightLines<4){
    // 한 단이 그림·표로만 채워져 본문 줄이 한쪽에만 있으면, 본문 단의 여백을 좌우로 뒤집어 다른 단을 정한다.
    if(text.right-text.x>viewport.width*.55)return {body,text,bands:[text],gutter:null};
    const other={x:viewport.width-text.right,right:viewport.width-text.x},left=other.x<text.x,[a,b]=left?[other,text]:[text,other],middle=(a.right+b.x)/2;
    // 좌우 여백이 다른 판형도 있으므로 그 단에 놓인 글자까지 넓힌다.
    const side=pieces.filter(p=>left?p.right<=middle:p.x>=middle);if(side.length){if(left)a.x=Math.min(a.x,...side.map(p=>p.x));else b.right=Math.max(b.right,...side.map(p=>p.right))}
    return {body,text:{x:a.x,right:b.right},gutter:middle,bands:[{x:a.x,right:middle},{x:middle,right:b.right}]};
  }
  return {body,text,gutter,bands:[{x:text.x,right:gutter},{x:gutter,right:text.right}]};
}

const isRule=(s,band)=>s.bottom-s.y<2.5&&s.right-s.x>=(band.right-band.x)*.3;

// 캡션 쪽 끝에서 바깥으로 요소를 하나씩 더하다가 본문 줄·다른 캡션·큰 빈칸에서 멈춘다.
function grow({start,dir,band,elements,body,table}){
  const inBand=e=>overlapX(e,band.x-2,band.right+2)>=(e.right-e.x)*.6;
  // 단을 가로지르는 글줄(전체 폭 캡션·본문)은 단 밖이어도 경계로 쓴다.
  const crossing=e=>!e.shape&&!inBand(e)&&overlapX(e,band.x,band.right)>=(band.right-band.x)*.5;
  const candidates=elements.filter(e=>(inBand(e)||crossing(e))&&(dir<0?e.bottom<=start+2:e.y>=start-2)).sort((a,b)=>dir<0?b.bottom-a.bottom:a.y-b.y);
  // 큰 상자 안의 본문 같은 줄은 그림 속 글로 본다. 다만 그림의 도형을 이미 담은 뒤 그 너머에서 만난 글 상자(본문 줄이 상자 높이 절반 이상을 채운 초록 등)는 그림이 아니다.
  const within=(e,s)=>e.x>=s.x-1&&e.right<=s.right+1&&e.y>=s.y-1&&e.bottom<=s.bottom+1;
  const textBox=s=>{const lines=candidates.filter(e=>e.body&&within(e,s));return lines.length>=5&&Math.max(...lines.map(e=>e.bottom))-Math.min(...lines.map(e=>e.y))>=(s.bottom-s.y)*.5};
  const taken=[];let edge=start;
  for(const e of candidates){
    if((dir<0?edge-e.bottom:e.y-edge)>body*4)break;
    if(e.caption)return finish(taken,e);
    if(crossing(e))break;
    const boxes=e.body?candidates.filter(s=>s.shape&&s.right-s.x>body*3&&s.bottom-s.y>body*3&&within(e,s)):[];
    const separate=boxes.length&&boxes.every(textBox)&&taken.some(t=>t.shape&&!boxes.some(b=>t===b||within(t,b)));
    if(e.body&&(!boxes.length||separate)){
      // 칸이 긴 표의 행은 본문처럼 보여도 바로 뒤에 표 가로줄이 이어지면 표에 포함한다.
      if(!table||!candidates.some(s=>s.shape&&isRule(s,band)&&(dir<0?s.bottom<=e.y+1&&e.y-s.bottom<body*3:s.y>=e.bottom-1&&s.y-e.bottom<body*3))){
        // 글 상자에서 멈추면 이미 담은 상자 테두리와 그 안의 글도 뺀다.
        for(let i=taken.length-1;i>=0;i--)if(boxes.some(b=>taken[i]===b||within(taken[i],b)))taken.splice(i,1);
        // 본문 단락의 짧은 마지막 줄·제목 줄은 단락에 붙어 있으므로 함께 뺀다.
        let near=e;while(taken.length){const t=taken.at(-1);if(t.shape||Math.abs(t.size-body)>body*.12||(dir<0?t.y-near.bottom:near.y-t.bottom)>body*.8)break;near=taken.pop()}
        break;
      }
    }
    taken.push(e);edge=dir<0?Math.min(edge,e.y):Math.max(edge,e.bottom);
  }
  return finish(taken,null);
 function finish(taken,stoppedBy){
  const shapes=taken.filter(e=>e.shape);
  let kept=taken;
  if(table&&shapes.some(s=>isRule(s,band))){
    // 표는 가장 바깥 가로줄에서 끝낸다(표 아래 이어지는 제목·문단 제외).
    const rules=shapes.filter(s=>isRule(s,band)),limit=dir<0?Math.min(...rules.map(s=>s.y)):Math.max(...rules.map(s=>s.bottom));
    kept=taken.filter(e=>dir<0?e.bottom>=limit-1:e.y<=limit+1);
    // 표 아래 각주(작은 글씨 줄)는 표 설명에 필요하므로 함께 잡는다. 캡션이 표 아래에 있으면 캡션을 합칠 때 들어간다.
    if(dir>0){let edge=limit;for(const e of candidates){if(e.y<limit-1||kept.includes(e))continue;if(e.shape||e.caption||e.body||e.size>=body*.95||e.y-edge>e.size*1.2)break;kept.push(e);edge=Math.max(edge,e.bottom)}}
  }else if(!table&&shapes.length){
    // 그림은 그리기 요소 범위와 그 가장자리의 글자(축 이름·범례)까지만 포함한다.
    const top=Math.min(...shapes.map(s=>s.y)),bottom=Math.max(...shapes.map(s=>s.bottom));
    kept=taken.filter(e=>e.shape||e.bottom>=top-body*1.6&&e.y<=bottom+body*1.6);
  }else if(!table)return null;
  if(table&&!shapes.length){
    // 가로줄 없는 표: 칸이 둘 이상인 행이 두 줄 이상이어야 표로 본다.
    const rows=new Set(kept.map(e=>e.row)).size,multi=[...new Set(kept.map(e=>e.row))].filter(r=>kept.filter(e=>e.row===r).length>=2).length;
    if(rows<2||multi<2)return null;
  }
  const region=kept.reduce(union,null);
  return region&&region.right-region.x>=body*2&&region.bottom-region.y>=body*1.5?{region,stoppedBy,dir,gap:dir<0?start-region.bottom:region.y-start}:null;
 }
}

function captionBlocks(pieces,body,shapes,bodyFont,captions=[]){
  const blocks=[],keys=captions.map(c=>({kind:c.kind,key:letters(c.text)})).filter(c=>c.key.length>=12);
  for(const p of pieces){
    // 원문(LaTeX) 캡션 목록이 있으면 같은 종류의 캡션 첫머리와 글자가 맞는 줄은 형식과 상관없이 캡션이다.
    const head=keys.length&&p.text.trim().match(CAPTION_HEAD),rest=head?letters(p.text.trim().slice(head[0].length)):'',size=Math.min(rest.length,40);
    const known=head&&size>=12&&keys.some(c=>c.kind===kindOf(head[1])&&c.key.slice(0,size)===rest.slice(0,size));
    // 번호 뒤 구두점이 없으면, 번호로 시작하는 첫 글자 조각이 본문과 다른 글꼴이고 같은 줄의 다음 조각과도 글꼴이 다를 때(굵은 제목 + 설명)만 캡션으로 본다.
    // 문장 속 "Table 2 shows"는 본문 글꼴이라 빠진다.
    const [lead,next]=p.items,m=known?head:p.text.trim().match(CAPTION)||lead.text.trim().match(CAPTION_LABEL)||(next&&lead.font!==bodyFont&&next.font!==lead.font?lead.text.trim().match(CAPTION_LEAD):null);if(!m)continue;
    // 바로 위에 같은 크기의 글줄이 붙어 있으면 문단 중간에서 줄이 "Fig. 4."로 시작한 것이다.
    if(!known&&pieces.some(q=>q!==p&&Math.abs(q.size-p.size)<p.size*.05&&q.y<p.y&&p.y-q.bottom<p.size*.3&&overlapX(q,p.x,p.right)>(p.right-p.x)*.5&&q.text.split(/\s+/).length>=5))continue;
    // 문장 중간의 "Table 2 shows" 같은 언급을 피하려고 번호 뒤 구두점이나 조각의 끝을 요구한다.
    const lines=[p];let last=p;
    for(;;){const next=pieces.filter(q=>q!==last&&q.y>last.y&&q.y-last.bottom<p.size*.4&&Math.abs(q.size-p.size)<p.size*.15&&q.x>=p.x-p.size*1.5&&q.x<p.right&&q.right<=p.right+p.size*1.5).sort((a,b)=>a.y-b.y)[0];// 캡션 아래 가로줄(알고리즘 상자의 구분선 등)을 넘어서는 이어 붙이지 않는다.
      if(!next||lines.length>=12||shapes.some(r=>r.bottom-r.y<2.5&&r.y>=last.bottom-1&&r.bottom<=next.y+1&&overlapX(r,p.x,p.right)>0))break;lines.push(next);last=next}
    const kind=kindOf(m[1]);
    // 알고리즘 상자는 표처럼 캡션 아래로 가로줄 사이에 놓인다.
    blocks.push({piece:p,lines,kind,table:kind!=='figure',text:lines.map(l=>l.text).join(' ').replace(/\s+/g,' ').trim().slice(0,500),...lines.reduce(union,null)});
  }
  return blocks;
}

function bandFor(block,layout,blocks){
  let band=layout.bands.find(b=>block.x>=b.x-block.piece.size&&block.right<=b.right+block.piece.size)||layout.text;
  if(layout.gutter&&block.x<layout.gutter&&block.right>layout.gutter)band=layout.text;
  // 같은 높이에 캡션이 나란히 있으면(가로로 놓인 그림 두 개) 캡션 사이 중간에서 나눈다.
  const siblings=blocks.filter(b=>b!==block&&b.y<block.bottom&&b.bottom>block.y&&overlapX(b,band.x,band.right)>0).map(b=>(b.right+b.x)/2);
  if(siblings.length){const center=(block.x+block.right)/2;const lefts=siblings.filter(c=>c<center),rights=siblings.filter(c=>c>center);
    band={x:lefts.length?(Math.max(...lefts)+center)/2:band.x,right:rights.length?(Math.min(...rights)+center)/2:band.right}}
  return band;
}

// 식 번호는 오른쪽 끝의 "(3)" 글자 조각들이다. 앞의 식과 가까우면 같은 조각에 붙어 있을 수 있어 글자 단위로 본다.
function equationNumber(items,band){
  let tail='',cut=items.length;
  while(cut>0&&tail.length<12){tail=items[cut-1].text.trim()+tail;cut--;if(EQUATION_NUMBER.test(tail))break}
  return EQUATION_NUMBER.test(tail)&&cut>0&&band.right-items.at(-1).right<(band.right-band.x)*.04?{cut,number:tail.replace(/\s/g,'')}:null;
}
// 단 안의 조각을 줄로 모아 위에서 아래 순서로 돌려준다.
function bandRows(pieces,band,taken=[]){
  const inside=pieces.filter(p=>overlapX(p,band.x,band.right)>=(p.right-p.x)*.6&&!taken.some(r=>p.x<r.right&&p.right>r.x&&p.y<r.bottom&&p.bottom>r.y));
  return [...new Set(inside.map(p=>p.row))].map(r=>{const ps=inside.filter(p=>p.row===r).sort((a,b)=>a.x-b.x);return {pieces:ps,items:ps.flatMap(p=>p.items).sort((a,b)=>a.x-b.x),...ps.reduce(union,null),size:Math.max(...ps.map(p=>p.size)),chars:ps.reduce((n,p)=>n+p.chars,0),math:ps.reduce((n,p)=>n+p.math,0)}}).sort((a,b)=>a.y-b.y);
}
const words=text=>text.split(/\s+/).filter(w=>/[A-Za-z]{2}/.test(w)).length;
const longWords=text=>text.split(/\s+/).filter(w=>/^[A-Za-z]{3,}[.,;:)]?$/.test(w)).length;
// 수식 속 연산자 이름과 최적화 문제의 머리말(minimize, subject to)은 낱말로 세지 않는다.
const OPERATOR=/^(?:exp|log|lg|max|min|sup|inf|lim|det|arg|argmin|argmax|sin|cos|tan|sinh|cosh|tanh|diag|var|cov|mod|deg|dim|ker|minimize|maximize|minimise|maximise|subject)$/;
const lineText=l=>l.pieces.map(p=>p.text).join(' ');
const bare=w=>w.replace(/[,.;:]$/,''),english=w=>/^(?:[a-z]{3,}|[A-Z][a-z]{2,})[,.;:]?$/.test(w)&&!OPERATOR.test(bare(w).toLowerCase());
// 단 폭 대부분을 채운 문장 줄. 수식 글꼴을 모르면 변수 이름(tk, Fn)도 낱말로 세므로 영어 낱말이 3개 이상이어야 한다.
const wideProse=(l,band,prose)=>l.right-l.x>=(band.right-band.x)*.7&&l.pieces.some(prose)&&lineText(l).split(/\s+/).filter(english).length>=3;
// 글줄이 문장인지 본다(식 번호가 있는 줄은 수식이다). 디스플레이 수식은 가운데 놓이거나 들여 쓰므로, 문장 줄은
// 단 왼쪽 끝(문단 들여쓰기 포함)이나 이 단의 다른 문장 줄과 같은 위치(목록 들여쓰기 등)에서 시작한다. 그 가운데
// 영어 낱말로 시작하는 줄("Hence,", "where g := …"), 영어 낱말이 3개 이상인 줄(인라인 수식이 대부분이어도), 영어 낱말이 있고
// 수식 글자가 적은 줄(문단의 짧은 끝줄, 큰 기호가 따로 떨어져 첫 조각이 짧아진 줄)을 문장으로 본다.
// 영어 낱말은 기호가 붙지 않은 세 글자 이상(소문자 또는 첫 글자만 대문자)이라 Residue(·Var[ 같은 수식 토큰은 세지 않는다. margins: 넓은 문장 줄의 시작 위치.
function textLine(l,band,body,prose,margins){
  if(l.numbered)return false;
  const text=lineText(l),tokens=text.split(/\s+/);
  if(wideProse(l,band,prose))return true;
  // 번호 붙은 절 제목("3.3 Continuous Actions", 가운데 놓인 "III. ENERGY EFFICIENCY …")은 위치와 상관없이 문장이다.
  if(/^(?:\d+(?:\.\d+)*\.?|[A-Z]\.|[IVXL]+\.)\s+[A-Z][A-Za-z]{2,}/.test(text.trim())&&longWords(text)>=2)return true;
  if(!(l.x-band.x<body*2||margins.some(m=>Math.abs(l.x-m)<body*.3)))return false;
  return english(tokens[0])||longWords(text)>=4&&l.math<l.chars*.6||tokens.filter(english).length>=3||l.math<l.chars*.6&&tokens.some(english);
}
const mid=r=>(r.y+r.bottom)/2,sameRow=(l,anchor)=>mid(l)>anchor.y&&mid(l)<anchor.bottom;

// 원문(LaTeX) 수식은 앞 문장 끝과 뒤 문장 첫머리를 이 단의 글줄에서 찾아 그 사이 줄로 잡는다.
// 앞뒤 문장은 줄 끝·줄 첫머리에서 맞아야 하고, 한쪽만 있으면 문장 줄(textLine)을 만날 때까지 최대 8줄을 수식으로 본다.
// 뒤 문장이 "where $x$ is …"처럼 인라인 수식으로 시작하면 그 뒤 평문(afterNext)이 있는 줄, 또는 그 앞에서 afterLead로 시작하는 줄 앞에서 끝낸다.
// 앞뒤 문장과 같은 높이의 조각 줄(문장 속 큰 기호가 따로 떨어진 줄)은 그 문장의 일부로 보고 수식에 넣지 않는다.
function anchoredGroups(lines,known,prose,isText){
  let text='';const line=[],starts=[];for(const [i,l] of lines.entries()){const t=letters(l.pieces.map(p=>p.text).join(''));starts.push(t);text+=t;for(let k=0;k<t.length;k++)line.push(i)}
  const once=key=>{const i=text.indexOf(key);return i>=0&&text.indexOf(key,i+1)<0?i:-1},groups=[];
  for(const e of known){
    const before=letters(e.before||'').slice(-40),after=letters(e.after||'').slice(0,40),next=letters(e.afterNext||'').slice(0,40),lead=letters(e.afterLead||'');
    const b=before.length>=12?once(before):-1,end=b+before.length-1;
    // 건너뛴 평문(afterNext)은 앞 문장으로 찾은 수식의 끝을 정할 때만 쓴다(혼자서는 엉뚱한 줄에 맞기 쉽다).
    let a=after.length>=12?(b>=0?text.indexOf(after,end+1):once(after)):-1;const skipped=a<0&&b>=0&&next.length>=12;
    if(skipped)a=text.indexOf(next,end+1);
    if(b>=0&&line.slice(end+1,end+5).filter(i=>i===line[end]).length>3||!skipped&&a>=0&&line.slice(Math.max(0,a-4),a).filter(i=>i===line[a]).length>3)continue;
    // 건너뛴 인라인 수식이 줄을 넘겼으면 afterLead로 시작하는 줄이 뒤 문장의 첫 줄이다. 그런 줄이 없으면 다른 곳에 맞은 것으로 보고 버린다.
    let after0=a>=0?line[a]:-1;
    if(skipped&&a>=0&&lead.length>=2){let k=after0;while(k>Math.max(line[end],after0-3)&&!starts[k].startsWith(lead))k--;if(!starts[k]?.startsWith(lead))continue;after0=k}
    const start=()=>{let i=line[end]+1;while(lines[i]&&sameRow(lines[i],lines[line[end]]))i++;return i},stop=()=>{let i=after0-1;while(i>=0&&sameRow(lines[i],lines[after0]))i--;return i};
    let first,last;
    if(b>=0&&a>=0){first=start();last=stop();while(last>=first&&isText(lines[last]))last--;
      // 건너뛴 평문이 뒤 문장 중간에 맞았으면 범위 안의 첫 문장 줄 앞에서 끝낸다.
      if(skipped){const t=lines.slice(first,last+1).findIndex(isText);if(t>=0)last=first+t-1}}
    else if(b>=0){first=last=start();if(!lines[first]||isText(lines[first]))continue;while(last+1<lines.length&&last-first<7&&!isText(lines[last+1])&&lines[last+1].y-lines[last].bottom<lines[last].size*1.5)last++}
    else if(a>=0){first=last=stop();if(first<0||isText(lines[first]))continue;while(first>0&&last-first<7&&!isText(lines[first-1])&&lines[first].y-lines[first-1].bottom<lines[first].size*1.5)first--}
    else continue;
    if(first<0||last<first||last-first>7)continue;
    const g={...lines.slice(first,last+1).reduce(union,null),lines:lines.slice(first,last+1),tex:e.tex,anchored:true};
    // 문장 줄로만 된 묶음(앞 페이지 수식의 뒤 문장이 첫 줄에 맞았을 때의 머리말 등)은 수식이 아니다.
    if(g.lines.every(l=>l.pieces.every(prose)&&longWords(lineText(l))>=4))continue;
    if(!groups.some(o=>g.y<o.bottom&&g.bottom>o.y))groups.push(g);
  }
  return groups;
}

function equations(pieces,shapes,layout,taken,ink,known=[]){
  const found=[],prose=p=>p.math<p.chars*.3&&words(p.text)>=5;
  for(const band of layout.bands){
    const width=band.right-band.x,rows=bandRows(pieces,band,taken);
    const lines=rows.map(row=>{
      const n=equationNumber(row.items,band),numbered=Boolean(n);
      const content=numbered?row.items.slice(0,n.cut).reduce(union,null):row,ratio=row.math/Math.max(1,row.chars);
      const indented=content.x-band.x>=Math.max(layout.body*2.5,width*.08),narrow=content.right-content.x<=width*.92;
      const centered=Math.abs((content.x+content.right)/2-(band.x+band.right)/2)<width*.15;
      const display=numbered&&(indented||ratio>=.3)||ratio>=.4&&indented&&narrow&&centered&&band.right-content.right>=layout.body;
      return {...row,numbered,number:n?.number||'',display};
    });
    const margins=lines.filter(l=>wideProse(l,band,prose)).map(l=>l.x),isText=l=>textLine(l,band,layout.body,prose,margins);
    // 문장 줄과 같은 높이에 걸친 줄(본문 속 분수의 분자·분모 등)은 문장 속 수식이므로 뺀다.
    // 문장 줄로는 판정이 바뀐 textLine을 쓴다(경우를 나누는 수식의 "if … is in the top …" 줄은 들여 쓴 수식 줄이다).
    const shown=lines.filter(l=>l.display&&!lines.some(t=>t!==l&&isText(t)&&Math.min(t.bottom,l.bottom)-Math.max(t.y,l.y)>(l.bottom-l.y)*.4));
    // 분수·여러 줄 수식은 기준선이 여러 개이므로 간격이 좁은 수식 줄을 하나로 묶는다.
    const ruled=[];for(const line of shown){const g=ruled.at(-1);if(g&&line.y-g.bottom<line.size*.9)Object.assign(g,union(g,line),{lines:[...g.lines,line]});else ruled.push({...union(null,line),lines:[line]})}
    // 원문으로 찾은 수식을 우선하고, 겹치지 않는 규칙 기반 수식을 더한다.
    // 문장 줄과 같은 높이·가로 범위에 있는 조각 줄(인라인 수식의 큰 기호·첨자가 따로 떨어진 줄)도 문장의 일부다.
    const edge=l=>isText(l)||lines.some(t=>t!==l&&isText(t)&&sameRow(l,t)&&(l.x+l.right)/2>t.x&&(l.x+l.right)/2<t.right);
    const anchored=anchoredGroups(lines,known,prose,edge),found0=[...anchored,...ruled.filter(g=>!anchored.some(a=>g.y<a.bottom&&g.bottom>a.y))];
    // 묶음 위아래에 붙은 줄이 문장 줄이나 그 조각이 아니면 같은 수식이다(왼쪽 가까이에서 시작하는 align의 번호 없는 줄 등). 다른 묶음의 줄은 넘지 않는다.
    const at=new Map(lines.map((l,i)=>[l,i])),claimed=new Set(found0.flatMap(g=>g.lines)),groups=[];
    for(const g of found0){
      let i=at.get(g.lines[0]),j=at.get(g.lines.at(-1));const free=l=>!edge(l)&&!(claimed.has(l)&&!g.lines.includes(l));
      while(i>0&&j-i<12&&free(lines[i-1])&&lines[i].y-lines[i-1].bottom<lines[i].size*1.5)i--;
      while(j+1<lines.length&&j-i<12&&free(lines[j+1])&&lines[j+1].y-lines[j].bottom<lines[j].size*1.5)j++;
      const own=lines.slice(i,j+1);for(const l of own)claimed.add(l);groups.push({...g,...own.reduce(union,null),lines:own});
    }
    for(const g of groups){
      if(!g.anchored){
        if(!g.lines.some(l=>l.numbered)&&g.lines.reduce((n,l)=>n+l.math,0)<3)continue;
        // 본문 줄 끝의 분수처럼 본문과 같은 높이에 걸친 수식은 문장 속 수식이다.
        if(lines.some(t=>!g.lines.includes(t)&&isText(t)&&Math.min(t.bottom,g.bottom)-Math.max(t.y,g.y)>(t.bottom-t.y)*.6))continue;
      }
      // 잉크를 따라 넓히되 위아래 가장 가까운 문장 줄(textLine)은 넘지 않는다.
      // 큰 괄호·첨자로 수식 줄 상자가 이웃 글줄 상자와 겹치므로, 위아래는 상자 끝이 아니라 가운데 높이로 가른다.
      const others=lines.filter(l=>!g.lines.includes(l)&&isText(l)),topMid=mid(g.lines[0]),bottomMid=mid(g.lines.at(-1));
      // 수식 글줄이 옆(가로로 겹치지 않는 곳)의 문장 줄과 나란히 놓이면(글줄 가운데가 그 줄 높이 안: 큰 중괄호가 짧은 줄 옆에 놓인 경우)
      // 그 줄의 가운데 높이(바깥 여백 몫만큼 안쪽)까지만 넘지 않는다.
      const beside=l=>Math.min(l.right,g.right)-Math.max(l.x,g.x)<=0&&g.lines.some(k=>mid(k)>l.y&&mid(k)<l.bottom),slack=layout.body*.15;
      const limit={top:Math.max(-Infinity,...others.filter(l=>mid(l)<topMid).map(l=>beside(l)?mid(l)+slack:l.bottom)),bottom:Math.min(Infinity,...others.filter(l=>mid(l)>bottomMid).map(l=>beside(l)?mid(l)-slack:l.y+l.size*.25))};
      const grown=fitInk(shapes.filter(s=>s.y>=g.y-2&&s.bottom<=g.bottom+2&&overlapX(s,g.x,g.right)>0&&s.right-s.x<width).reduce(union,g),band,layout.body,ink,limit);
      // 수식 줄 상자가 이웃 글줄로 넘친 부분은 잘라낸다(수식 첫 줄·끝 줄의 가운데는 넘지 않는다).
      const r={y:Math.max(grown.y,Math.min(limit.top,topMid)),bottom:Math.min(grown.bottom,Math.max(limit.bottom,bottomMid))};
      // 같은 폭의 긴 가로줄이 둘 이상 있으면 캡션 없이 본문에 놓인 표다(분수 막대는 대개 폭이 서로 다르다).
      const rules=shapes.filter(s=>!s.image&&s.bottom-s.y<2.5&&s.right-s.x>=width*.3&&s.y>=r.y-layout.body&&s.bottom<=r.bottom+layout.body&&overlapX(s,band.x,band.right)>0);
      if(rules.some(a=>rules.some(b=>a!==b&&Math.abs(a.x-b.x)<2&&Math.abs(a.right-b.right)<2)))continue;
      // 영역(단 폭 전체, 잉크를 따라 넓힌 높이)이 이미지와 겹치면 그림 속 글자(라벨)다.
      if(shapes.some(s=>s.image&&Math.min(s.right,band.right)-Math.max(s.x,band.x)>1&&Math.min(s.bottom,r.bottom)-Math.max(s.y,r.y)>1))continue;
      const number=g.lines.find(l=>l.numbered)?.number;
      // 설명 요청에 쓰도록 원문 TeX를 캡션에 붙인다. 앞뒤 문장으로 찾지 못한 수식은 식 번호로 원문을 찾는다.
      const tex=g.tex??(number&&known.find(e=>e.numbers?.includes(number.slice(1,-1)))?.tex);
      // 수식은 단 폭 전체로 잡는다(식 번호가 단 오른쪽 끝에 붙으므로 왼쪽도 단 끝에 맞춘다).
      found.push({x:band.x,y:r.y,right:band.right,bottom:r.bottom,kind:'equation',caption:number?`Equation ${number}${tex?`: ${tex}`:''}`:tex||''});
    }
  }
  return found;
}

// 글꼴 이름이 숨겨진 PDF를 위해, 앞쪽 페이지들의 번호 붙은 수식 줄에 주로 쓰인 글꼴을 이 문서의 수식 글꼴로 배운다.
// 본문 문장에 더 많이 쓰인 글꼴(본문·기울임 글꼴)은 뺀다. 결과는 detectFigures의 mathFonts로 넘긴다.
export async function learnMathFonts(pdf,limit=40){
  const equation={},prose={};
  for(let n=1;n<=Math.min(pdf.numPages,limit);n++){
    const page=await pdf.getPage(n),viewport=page.getViewport({scale:1}),rows=buildRows(textItems(page,viewport,await page.getTextContent()));
    const layout=columns(buildPieces(rows,.9,null),viewport),pieces=buildPieces(rows,1.6,layout.gutter);
    for(const band of layout.bands)for(const row of bandRows(pieces,band)){
      const number=equationNumber(row.items,band),into=number?equation:words(row.pieces.map(p=>p.text).join(' '))>=5&&row.right-row.x>=(band.right-band.x)*.6?prose:null;
      if(into)for(const item of number?row.items.slice(0,number.cut):row.items)into[item.font]=(into[item.font]||0)+item.chars;
    }
  }
  return new Set(Object.keys(equation).filter(font=>equation[font]>=3&&equation[font]>(prose[font]||0)));
}

// known: 원문(LaTeX)에서 뽑은 캡션·수식 목록(captions, equations)과 이 문서에서 배운 수식 글꼴(mathFonts). 없으면 PDF만으로 추정한다.
export async function detectFigures(page,viewport,content,ink=null,{captions=[],equations:knownEquations=[],mathFonts=null}={}){
  const shapes=await drawings(page,viewport),rows=buildRows(textItems(page,viewport,content,mathFonts)),layout=columns(buildPieces(rows,.9,null),viewport),body=layout.body;
  // 단 판단에는 좁은 빈칸에서도 나눈 조각을 쓰고, 이후에는 양쪽 정렬로 벌어진 낱말 사이는 잇고 단 경계에서만 나눈다.
  const pieces=buildPieces(rows,1.6,layout.gutter);
  // 머리말·꼬리말(쪽 번호, 머리글 가로줄) 영역은 그림 범위에 넣지 않는다.
  // 위·아래 가장자리에서 한 줄에 홀로 있는 글자(머리글·쪽 번호)와 본문 폭 전체의 가로줄만 뺀다. 쪽 맨 위에 붙은 표의 머리 행은 칸이 여럿이라 남는다.
  const zone=e=>e.bottom<viewport.height*.085||e.y>viewport.height*.93,rowSize={};for(const p of pieces)rowSize[p.row]=(rowSize[p.row]||0)+1;
  const margin=e=>zone(e)&&(e.shape?e.right-e.x>=(layout.text.right-layout.text.x)*.8:rowSize[e.row]===1);
  const fontChars={};for(const p of pieces)if(Math.abs(p.size-body)<=body*.06)for(const i of p.items)fontChars[i.font]=(fontChars[i.font]||0)+i.chars;
  const bodyFont=Object.entries(fontChars).sort((a,b)=>b[1]-a[1])[0]?.[0];
  const blocks=captionBlocks(pieces,body,shapes,bodyFont,captions),captionKind=new Map(blocks.flatMap(b=>b.lines.map(l=>[l,b.kind])));
  // 본문 줄: 본문 크기 글자로 낱말이 여럿 이어진 넓은 조각. 표의 칸·그림 속 글자는 대개 짧거나 숫자 위주다.
  const subcaption=new Set();for(const p of pieces)if(/^\(([a-z]|[ivx]+)\)\s/.test(p.text)){let last=p;subcaption.add(p);for(;;){const next=pieces.find(q=>!subcaption.has(q)&&q.y>last.y&&q.y-last.bottom<q.size*.4&&q.x>=p.x-p.size*1.5&&q.x<p.right&&q.right<=p.right+p.size*1.5);if(!next)break;subcaption.add(next);last=next}}
  const bodyLike=p=>!subcaption.has(p)&&Math.abs(p.size-body)<=body*.08&&p.text.split(/\s+/).filter(w=>/[A-Za-z]{2}/.test(w)).length>=5&&p.right-p.x>=(layout.gutter?layout.gutter-layout.text.x:layout.text.right-layout.text.x)*.4;
  // 캡션까지 감싼 묶음은 쪽 전체나 단 전체를 감싼 것이므로 그림 범위로 쓰지 않는다.
  const figureShapes=shapes.filter(s=>!s.form||!blocks.some(b=>b.x>=s.x-1&&b.right<=s.right+1&&b.y>=s.y-1&&b.bottom<=s.bottom+1));
  const elements=[...figureShapes.map(s=>({...s,shape:true})),...pieces.map(p=>({...p,caption:captionKind.has(p),kind:captionKind.get(p),body:bodyLike(p)}))].filter(e=>!margin(e));
  const found=[],options=blocks.map(block=>{
    let band=bandFor(block,layout,blocks);const preferred=block.table?1:-1;
    if(block.kind==='algorithm'){
      // 알고리즘은 본문 같은 의사 코드 줄이 이어지므로 캡션 아래 첫 줄 다음에 오는 넓은 가로줄에서 끝낸다.
      // 캡션 바로 아래 구분선이 있으면 그 폭을 상자 폭으로 쓴다(알고리즘 두 개가 나란히 놓인 경우).
      const head=elements.find(e=>e.shape&&e.bottom-e.y<2.5&&Math.abs(e.x-block.x)<body&&e.y>=block.bottom-1&&e.y-block.bottom<body);if(head)band={x:head.x-1,right:head.right+1};
      const inside=e=>overlapX(e,band.x-2,band.right+2)>=(e.right-e.x)*.6,end=elements.filter(e=>e.shape&&inside(e)&&isRule(e,band)&&e.right-e.x>=(band.right-band.x)*.6&&e.y>block.bottom+body*.8).sort((a,b)=>a.y-b.y)[0];
      // 캡션(알고리즘 이름)과 그 위 가로줄까지 함께 잡는다.
      const top=elements.find(e=>e.shape&&inside(e)&&e.bottom-e.y<2.5&&e.bottom<=block.y+1&&block.y-e.bottom<body*.8)?.y??block.y;
      const region=end&&elements.filter(e=>inside(e)&&e.y>=top-1&&e.bottom<=end.bottom+1).reduce(union,null);
      return {block,pick:region&&{region}};
    }
    const [a,b]=[preferred,-preferred].map(dir=>grow({start:dir<0?block.y:block.bottom,dir,band,elements,body,table:block.table}));
    // 그림 캡션은 거의 항상 그림 아래에 있으므로 위쪽을 먼저 쓴다.
    if(!block.table)return {block,pick:a||b};
    // 표 캡션은 위·아래가 논문마다 다르다. 아래로 가다 그림 캡션에 막힌 내용은 그 그림의 것이다.
    const down=a&&!(a.stoppedBy&&a.stoppedBy.kind==='figure')?a:null;
    if(!down||!b)return {block,pick:down||b};
    // 한쪽만 다른 캡션에 막혔으면 막히지 않은 쪽을 고른다. 둘 다 같으면 이 쪽의 다른 표들이 쓰는 방향을 따른다.
    if(Boolean(down.stoppedBy)!==Boolean(b.stoppedBy))return {block,pick:down.stoppedBy?b:down};
    return {block,down,up:b};
  });
  const votes=options.filter(o=>o.pick&&o.block.kind==='table').map(o=>o.pick.dir),vote=votes.reduce((n,d)=>n+d,0);
  for(const o of options){
    const pick=o.pick||(o.down&&(vote>0?o.down:vote<0?o.up:o.down.gap<=o.up.gap?o.down:o.up));
    // 캡션도 영역에 넣는다(설명 요청 때 캡션까지 이미지로 보낸다).
    if(!pick)continue;const block=o.block,region=union(pick.region,block),pad=block.kind==='algorithm'?1:Math.max(2,body*.25);
    found.push({x:Math.max(0,region.x-pad),y:Math.max(0,region.y-pad),right:Math.min(viewport.width,region.right+pad),bottom:Math.min(viewport.height,region.bottom+pad),kind:block.kind,caption:block.text});
  }
  // 캡션 없이 놓인 큰 이미지도 그림 후보로 둔다. 본문 줄이 두 줄 이상 겹친 이미지는 워터마크이므로 뺀다.
  const underBody=image=>pieces.filter(p=>bodyLike(p)&&(p.y+p.bottom)/2>image.y&&(p.y+p.bottom)/2<image.bottom&&overlapX(p,image.x,image.right)>0).length>=2;
  for(const image of shapes.filter(s=>s.image)){const w=image.right-image.x,h=image.bottom-image.y;if(w<50*viewport.scale||h<50*viewport.scale||w>viewport.width*.95||h>viewport.height*.8||underBody(image))continue;if(found.some(f=>image.x<f.right&&image.right>f.x&&image.y<f.bottom&&image.bottom>f.y))continue;found.push({x:image.x,y:image.y,right:image.right,bottom:image.bottom,kind:'figure',caption:''})}
  return [...found,...equations(pieces,shapes.filter(s=>!s.form),layout,found,ink,knownEquations).map(r=>{const pad=Math.max(1,body*.12);return {...r,x:Math.max(0,r.x-pad),y:r.y-pad,right:Math.min(viewport.width,r.right+pad),bottom:r.bottom+pad}})];
}
