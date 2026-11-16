import { posix } from 'node:path';

// Resolve only literal, local TeX includes; never execute TeX or read the filesystem.
export function flattenLatex(files){
  const entries=new Map();
  for(const [name,content] of Object.entries(files)){
    const path=posix.normalize(name.replaceAll('\\','/').replace(/^\.\//,''));
    if(path.startsWith('../')||path.startsWith('/')||!/\.(?:tex|macro)$/i.test(path))continue;
    entries.set(path,content);
  }
  const roots=[...entries].filter(([,text])=>/\\begin\s*\{document\}/.test(text));
  if(roots.length!==1||(roots[0][1].match(/\\begin\s*\{document\}/g)||[]).length!==1)return '';
  let size=0,failed=false;
  function expand(path,ancestors){
    if(ancestors.has(path)){failed=true;return ''}
    const original=entries.get(path);if(original===undefined){failed=true;return ''}
    const source=original.replace(/(^|[^\\])%[^\n]*/g,'$1');
    size+=source.length;if(size>500000){failed=true;return ''}
    const parents=new Set([...ancestors,path]);
    return source.replace(/\\(?:input|include)\s*\{([^{}]+)\}/g,(match,ref)=>{
      if(!/^[\w.\-/]+$/.test(ref)){failed=true;return match}
      const name=/\.(?:tex|macro)$/i.test(ref)?ref:`${ref}.tex`;
      const relative=posix.normalize(posix.join(posix.dirname(path),name));
      const resolved=entries.has(relative)?relative:posix.normalize(name);
      if(resolved.startsWith('../')||resolved.startsWith('/')){failed=true;return match}
      return expand(resolved,parents);
    });
  }
  const result=expand(roots[0][0],new Set());
  return failed||!/\\end\s*\{document\}/.test(result)||/\\(?:input|include)(?![A-Za-z])/.test(result)?'':result.slice(0,500000);
}

function extractCommand(source,command,callback){
  const pattern=new RegExp('\\\\'+command+'\\s*(?:\\[[^\\]]*\\]\\s*)?\\{','g');
  let out='',last=0,match;
  while((match=pattern.exec(source))){
    let depth=1,i=pattern.lastIndex;
    for(;i<source.length&&depth;i++)if(source[i]==='{')depth++;else if(source[i]==='}')depth--;
    if(depth)break;
    out+=source.slice(last,match.index)+callback(source.slice(pattern.lastIndex,i-1));last=i;pattern.lastIndex=i;
  }
  return out+source.slice(last);
}

// 구조를 읽는 데 쓰는 명령은 다시 정의돼 있어도 펼치지 않는다.
const KEEP=new Set(['begin','end','section','subsection','subsubsection','paragraph','caption','cite','citep','citet','footnote','includegraphics','label','ref','input','include','item','bibitem','appendix','bibliography']);
function braced(source,start){
  if(source[start]!=='{')return null;
  let depth=0;for(let i=start;i<source.length;i++){if(source[i]==='\\'){i++;continue}if(source[i]==='{')depth++;else if(source[i]==='}'&&--depth===0)return {body:source.slice(start+1,i),end:i+1}}
  return null;
}
// 인자 없는 사용자 매크로(\newcommand{\ours}{Muir\xspace} 등)를 본문에서 정의된 내용으로 바꾼다.
// 정의는 보통 \begin{document} 앞에 있어 본문만 보내면 AI가 \ours 같은 이름을 용어로 오해한다.
export function expandLatexMacros(source){
  const text=String(source||''),macros=new Map();
  const definition=/\\(?:(?:re|provide)?newcommand\*?\s*(?:\{\\([A-Za-z]+)\}|\\([A-Za-z]+))|def\s*\\([A-Za-z]+))\s*/g;let match;
  while((match=definition.exec(text))){
    const name=match[1]||match[2]||match[3],found=braced(text,definition.lastIndex);
    if(!found||KEEP.has(name))continue;
    if(found.body.length<=300)macros.set(name,found.body.replace(/\\xspace\b\s*/g,'').trim());
    definition.lastIndex=found.end;
  }
  const begin=text.search(/\\begin\s*\{document\}/);
  if(!macros.size||begin<0)return {text,changed:false};
  const names=[...macros.keys()].sort((a,b)=>b.length-a.length),pattern=new RegExp(`\\\\(${names.join('|')})(?![A-Za-z])(?:\\{\\})?`,'g');
  let body=text.slice(begin),previous;
  // 매크로 안의 매크로까지 몇 번만 펼친다(자기 자신을 부르는 정의가 있어도 끝나도록).
  for(let pass=0;pass<3&&body!==previous;pass++){previous=body;let size=body.length,overflow=false;const next=body.replace(pattern,(match,name)=>{const value=macros.get(name);size+=value.length-match.length;if(size>Math.max(1000000,text.length)){overflow=true;return match}return value});if(overflow)break;body=next}
  return {text:text.slice(0,begin)+body,changed:body!==text.slice(begin)};
}

export function prepareLatex(source,limit=20000){
  let text=expandLatexMacros(String(source||'').replace(/(^|[^\\])%[^\n]*/g,'$1')).text;
  const begin=text.indexOf('\\begin{document}');if(begin>=0)text=text.slice(begin+16);
  text=text.split(/\\end\s*\{document\}/)[0];
  const appendix=text.search(/\\appendix\b/);if(appendix>=0)text=text.slice(0,appendix)+'\n[부록 생략]';
  const figureCaptions=[],tables=[],notes=[],citations=[],references=[];
  text=text.replace(/\\begin\{thebibliography\}[\s\S]*?\\end\{thebibliography\}/g,bib=>{references.push(bib);return ''});
  text=text.replace(/\\bibliography\s*\{[^{}]*\}/g,'');
  text=text.replace(/\\begin\{figure\*?\}([\s\S]*?)\\end\{figure\*?\}/g,(all,body)=>{
    let found=false;extractCommand(body,'caption',caption=>{figureCaptions.push(caption);found=true;return ''});
    return found?`\n[그림 캡션 ${figureCaptions.length}]\n`:'\n[캡션 없는 그림 생략]\n';
  });
  text=extractCommand(text,'includegraphics',()=> '[그림 생략]');
  text=text.replace(/\\begin\{table\*?\}[\s\S]*?\\end\{table\*?\}/g,table=>{tables.push(table);return `\n[표 ${tables.length}]\n`});
  text=extractCommand(text,'footnote',note=>{notes.push(note);return `[각주 ${notes.length}]`});
  text=extractCommand(text,'cite[a-zA-Z*]*',citation=>{citations.push(citation);return `[인용 ${citations.length}]`});
  const sections=text.split(/(?=\\(?:sub)*section\*?(?:\[[^\]]*\])?\{)/g).filter(Boolean);
  const budget=Math.max(1000,Math.floor(limit*.6));
  if(text.length>budget){const share=Math.max(200,Math.floor(budget/sections.length));text=sections.map(x=>x.slice(0,share)).join('\n…\n').slice(0,budget)+'\n[일부 본문 생략]'}
  const cited=new Set(citations.flatMap(item=>item.split(',').map(key=>key.trim())));
  const referencesByKey=[];
  for(const bib of references){
    const items=[...bib.matchAll(/\\bibitem(?:\[[^\]]*\])?\s*\{([^{}]+)\}([\s\S]*?)(?=\\bibitem|\\end\{thebibliography\})/g)];
    for(const item of items)if(cited.has(item[1]))referencesByKey.push({key:item[1],text:item[2].trim()});
  }
  const remaining=Math.max(0,limit-text.length-300);
  const bounded=(items,fraction)=>{const result=[];let used=0;const quota=Math.floor(remaining*fraction);for(const [index,value] of items.entries()){const item={id:index+1,value};const size=JSON.stringify(item).length+1;if(used+size>quota)continue;result.push(item);used+=size}return {items:result,omitted:items.length-result.length}};
  const extras=JSON.stringify({figure_captions:bounded(figureCaptions,.15),tables_latex:bounded(tables,.45),footnotes:bounded(notes,.1),citations:bounded(citations,.15),references:bounded(referencesByKey,.15)});
  return `LaTeX 본문:\n${text}\n별도 자료 (LaTeX 원문):\n${extras}`;
}

// 리더가 그림·표 캡션을 확실히 알아보도록 원문의 캡션 목록을 뽑는다. 좌표는 없으므로 PDF 글줄과는 글자로 대조한다.
// 수식·인용·참조는 PDF에서 다른 글자로 찍히므로 그 앞까지만 쓰고, 서식 명령은 이름만 지운다.
const FLOAT_KIND={figure:'figure',wrapfigure:'figure',SCfigure:'figure',table:'table',wraptable:'table',algorithm:'algorithm'};
function captionText(raw){
  const text=raw.split(/\$|\\[([]|\\(?:cite[A-Za-z]*|ref|eqref|autoref|[cC]ref|footnote|url|href)(?![A-Za-z])/)[0]
    .replace(/\\[A-Za-z]+\*?(?:\[[^\]]*\])?/g,'').replace(/\\(.)/g,'$1').replace(/[{}~]/g,' ').replace(/\s+/g,' ').trim();
  return text.replace(/[^A-Za-z0-9]/g,'').length>=12?text.slice(0,300):'';
}
export function latexCaptions(source){
  const text=expandLatexMacros(String(source||'').replace(/(^|[^\\])%[^\n]*/g,'$1')).text,found=[];
  for(const float of text.matchAll(/\\begin\s*\{(figure|wrapfigure|SCfigure|table|wraptable|algorithm)\*?\}([\s\S]*?)\\end\s*\{\1\*?\}/g)){
    // 하위 그림의 캡션은 "(a) …"로 찍혀 그림 캡션이 아니다.
    const body=float[2].replace(/\\begin\s*\{subfigure\}[\s\S]*?\\end\s*\{subfigure\}/g,'');
    extractCommand(body,'caption',caption=>{found.push({at:float.index,kind:FLOAT_KIND[float[1]],text:captionText(caption)});return ''});
  }
  for(const m of text.matchAll(/\\captionof\s*\{(figure|table|algorithm)\}\s*(?:\[[^\]]*\]\s*)?\{/g)){
    const arg=braced(text,m.index+m[0].length-1);if(arg)found.push({at:m.index,kind:m[1],text:captionText(arg.body)});
  }
  return found.filter(c=>c.text).sort((a,b)=>a.at-b.at).map(({kind,text})=>({kind,text}));
}

// 리더가 디스플레이 수식을 확실히 찾도록 원문의 수식 목록을 뽑는다(번호, TeX, 앞뒤 문장).
// 위치는 PDF에서 앞뒤 문장 사이로 찾으므로, 인라인 수식·인용 등 PDF 글자와 다른 부분을 빼고 바로 붙은 평문만 남긴다.
const DISPLAY=/\\begin\s*\{(equation|align|gather|multline|eqnarray|flalign|alignat)(\*?)\}([\s\S]*?)\\end\s*\{\1\2\}|(?<!\\)\\\[([\s\S]*?)\\\]|\$\$([\s\S]*?)\$\$/g;
const plain=(text,edge)=>{const m=text.match(edge==='end'?/[A-Za-z0-9 ,.;:'’()\-\n]*$/:/^[A-Za-z0-9 ,.;:'’()\-\n]*/)[0].replace(/\s+/g,' ').trim().replace(/^[^A-Za-z0-9]+/,'');return m.replace(/[^A-Za-z0-9]/g,'').length>=12?m.slice(edge==='end'?-120:0,edge==='end'?undefined:120):''};
// 수식 바로 뒤가 "where $x$ is …"처럼 인라인 수식으로 시작해 붙은 평문이 짧으면, 같은 문단에서 인라인 수식·참조를 건너뛴 첫 평문(afterNext)과
// 건너뛰기 전 짧은 평문(afterLead, "where")을 함께 둔다. 리더는 afterNext가 있는 줄 또는 afterLead로 시작하는 줄 앞에서 수식을 끝낸다.
const INLINE=/\$[^$]*\$|\\\([\s\S]*?\\\)|\\(?:cite[A-Za-z]*|ref|eqref|autoref|[cC]ref)\*?(?:\[[^\]]*\])?\s*\{[^{}]*\}/;
function following(text){
  const after=plain(text,'start');if(after)return {after};
  const [lead,...parts]=text.split(/\n\s*\n/)[0].slice(0,400).split(INLINE);
  const next=parts.map(p=>plain(p,'start')).find(Boolean);
  return next?{after:'',afterNext:next,afterLead:/^[A-Za-z ,.;:'’()\-\n]*$/.test(lead)?lead.replace(/[^A-Za-z]/g,''):''}:{after:''};
}
export function latexEquations(source){
  let text=expandLatexMacros(String(source||'').replace(/(^|[^\\])%[^\n]*/g,'$1')).text;
  // 번호 규칙을 바꾸는 문서(절별 번호, 하위 번호)는 번호를 세지 않는다.
  const counted=!/\\(?:numberwithin|counterwithin)\s*\{equation\}|\\renewcommand\s*\{?\\theequation|\\begin\s*\{subequations\}/.test(text);
  const begin=text.search(/\\begin\s*\{document\}/);if(begin>=0)text=text.slice(begin);
  // 그림·표·알고리즘 안의 수식은 그림 영역으로 다룬다.
  text=text.replace(/\\begin\s*\{(figure|table|algorithm|wrapfigure|wraptable)(\*?)\}[\s\S]*?\\end\s*\{\1\2\}/g,'\n\n');
  const found=[];let counter=0,last=0;
  for(const m of text.matchAll(DISPLAY)){
    const env=m[1],starred=!env||m[2]==='*',body=m[3]??m[4]??m[5]??'';
    const rows=/^(?:align|gather|eqnarray|flalign|alignat)$/.test(env)?body.split(/\\\\/):[body];
    const numbers=rows.filter(r=>r.trim()).flatMap(r=>{const tag=r.match(/\\tag\*?\s*\{([^{}]*)\}/);if(tag)return [tag[1]];if(starred||/\\(?:nonumber|notag)\b/.test(r))return [];counter++;return [counted?String(counter):null]});
    const tex=body.replace(/\\(?:label|tag\*?)\s*\{[^{}]*\}|\\(?:nonumber|notag)\b/g,'').replace(/\s+/g,' ').trim().slice(0,400);
    if(found.length)Object.assign(found.at(-1),following(text.slice(last,m.index)));
    found.push({numbers,tex,before:plain(text.slice(last,m.index),'end'),after:''});last=m.index+m[0].length;
  }
  if(found.length)Object.assign(found.at(-1),following(text.slice(last).split(/\\end\s*\{document\}/)[0]));
  return found.slice(0,300);
}
