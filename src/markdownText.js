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
