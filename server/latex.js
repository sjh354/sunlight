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

export function prepareLatex(source,limit=20000){
  let text=String(source||'').replace(/(^|[^\\])%[^\n]*/g,'$1');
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
