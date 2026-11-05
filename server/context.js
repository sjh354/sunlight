const STOP=new Set(['the','and','for','with','that','this','from','are','was','were','what','how','why','does','have','using','this','their','into','which','paper','논문','무엇','어떻게']);
function words(text){return [...new Set((String(text||'').toLowerCase().match(/[a-z]{3,}|[가-힣]{2,}/g)||[]).filter(word=>!STOP.has(word)))].slice(0,30)}

export function relevantContext(document,query,limit=6500){
  const source=String(document||'').trim();if(source.length<=limit)return source;
  const chunks=[];for(let i=0;i<source.length;i+=1400)chunks.push({index:i,text:source.slice(i,i+1400)});
  const terms=words(query);const q=String(query||'');
  if(/한계|제약|약점/.test(q))terms.push('limitation','limitations','weakness','future');
  if(/방법|어떻게|원리/.test(q))terms.push('method','approach','algorithm');
  if(/결과|성능|실험/.test(q))terms.push('result','evaluation','experiment');
  if(/기존|차이|기여/.test(q))terms.push('contribution','previous','comparison');
  if(/핵심|요약|결론/.test(q))terms.push('abstract','conclusion','contributions');
  const scored=chunks.map(chunk=>({...chunk,score:terms.reduce((score,term)=>score+(chunk.text.toLowerCase().includes(term)?1:0),0)}));
  const chosen=[scored[0],...scored.slice(1).filter(chunk=>chunk.score>0).sort((a,b)=>b.score-a.score||a.index-b.index)];
  let out='',used=new Set();for(const chunk of chosen){if(used.has(chunk.index))continue;used.add(chunk.index);const available=limit-out.length;if(available<=0)break;out+=(out?'\n…\n':'')+chunk.text.slice(0,available)}return out.slice(0,limit);
}
export function summaryContext(document,limit=20000){
  let source=String(document||'');const begin=source.indexOf('\\begin{document}');if(begin>=0)source=source.slice(begin+16);
  const refs=source.search(/(?:\n\s*(?:references|bibliography)\s*\n|\\bibliography\{|\\begin\{thebibliography\})/i);if(refs>2000)source=source.slice(0,refs);
  if(source.length<=limit)return source;const tail=Math.floor(limit*.3);return source.slice(0,limit-tail)+'\n…\n'+source.slice(-tail);
}

export function latexSourceContext(source,segments,limit=1200){
  const text=String(source||'');if(!text)return '';
  const query=segments.map(item=>item.text).join(' ');const terms=words(query).slice(0,20);if(terms.length<2)return '';
  let best='',bestScore=1;
  for(let i=0;i<text.length;i+=1000){const chunk=text.slice(i,i+1400);const lower=chunk.toLowerCase();const score=terms.reduce((n,term)=>n+(lower.includes(term)?1:0),0);if(score>bestScore){bestScore=score;best=chunk}}
  return best.slice(0,limit);
}
