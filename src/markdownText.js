// 마크다운 규칙(CommonMark)에서는 `**` 바로 안쪽이 문장부호이면 바깥쪽에 공백이나 문장부호가 있어야 굵게가 된다.
// 한국어는 `**방법(DALL·E 2)**은`처럼 조사를 붙여 써서 `**`가 그대로 보이므로, 그런 자리에만 BOLD_GAP을 넣는다. 코드 안은 건드리지 않는다.
// BOLD_GAP(헤어 스페이스)은 마크다운이 공백으로 치는 가장 좁은 문자이고, 화면에 그릴 때 지운다(src/Markdown.jsx).
export const BOLD_GAP='\u200a';
const punct=/[\p{P}\p{S}]/u,open=/[^\s\p{P}\p{S}]/u;
const fixLine=text=>text.replace(/\*\*(?![\s*])(.+?)(?<![\s*])\*\*/gu,(match,inner,at,all)=>{
  const before=all[at-1],after=all[at+match.length];
  return (before&&open.test(before)&&punct.test(inner[0])?BOLD_GAP:'')+match+(after&&open.test(after)&&punct.test(inner.at(-1))?BOLD_GAP:'');
});
export const spaceBoldEdges=text=>text.split(/(```[\s\S]*?```|`[^`\n]*`)/).map((part,i)=>i%2?part:fixLine(part)).join('');

// 요약 항목(`#` 제목 줄로 나뉜 덩어리)마다 키워드가 처음 나오는 곳 하나를 [용어](#keyword-n) 링크로 바꾸고(화면에서 굵은 링크), 그 뒤에 다시 나오는 곳은 굵게 한다(planning/summary-format.md).
// links: [{term, index}]. 제목 줄·코드·이미 링크인 곳은 건드리지 않고, 이미 굵은 곳 안에서는 링크만 걸고 굵게는 더하지 않는다.
// 긴 용어를 먼저 고르고, 앞뒤가 영문·숫자로 이어지면 다른 단어로 본다(복수형 s는 허용).
const escapeRegExp=text=>text.replace(/[.*+?^${}()|[\]\\]/g,'\\$&');
const overlaps=(range,ranges)=>ranges.some(([s,e])=>range[0]<e&&s<range[1]);
export function linkKeywords(text,links){
  if(!links?.length)return text;
  const sorted=[...links].sort((a,b)=>b.term.length-a.term.length);
  return text.split(/(?=^#{1,6} )/m).map(block=>{
    const fixed=[...block.matchAll(/^#{1,6} .*$|```[\s\S]*?```|`[^`\n]*`|\[[^\]\n]*\]\([^)\n]*\)/gm)].map(m=>[m.index,m.index+m[0].length]);
    const bold=[...block.matchAll(/\*\*[^*\n]+?\*\*/g)].map(m=>[m.index,m.index+m[0].length]);
    const chosen=[];
    for(const {term,index} of sorted){
      let linked=false;
      for(const m of block.matchAll(new RegExp(`(?<![A-Za-z0-9])${escapeRegExp(term)}s?(?![A-Za-z0-9])`,'gi'))){
        const range=[m.index,m.index+m[0].length];
        if(overlaps(range,[...fixed,...chosen.map(c=>c.range)]))continue;
        if(!linked){chosen.push({range,text:`[${m[0].replace(/[[\]]/g,'\\$&')}](#keyword-${index})`});linked=true}
        else if(!overlaps(range,bold))chosen.push({range,text:`**${m[0]}**`});
      }
    }
    return chosen.sort((a,b)=>b.range[0]-a.range[0]).reduce((out,c)=>out.slice(0,c.range[0])+c.text+out.slice(c.range[1]),block);
  }).join('');
}
