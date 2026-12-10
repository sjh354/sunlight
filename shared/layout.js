const PLACEHOLDER=String.raw`⟦P\d+⟧`;
const TEX_COMMAND=String.raw`\\[A-Za-z]+(?:\{[^{}]*\})?`;
const SUBSCRIPT=String.raw`\b[A-Za-z][A-Za-z0-9]*_(?:\{[^{}]*\}|[A-Za-z0-9]+)`;
const SUPERSCRIPT=String.raw`\b[A-Za-z]\^(?:\{[^{}]*\}|[A-Za-z0-9]+)`;
const TEX_MATH=String.raw`\$\$[\s\S]+?\$\$|\$[^$\n]+\$|\\\([\s\S]+?\\\)|\\\[[\s\S]+?\\\]`;
const URL_TEXT=String.raw`https?:\/\/[^\s]+`;
const EMAIL=String.raw`[\w.+-]+@[\w.-]+\.[A-Za-z]{2,}`;
const BRACKET_CITATION=String.raw`\[\d+(?:[\s,;–-]+\d+)*[\s,;–-]*\]`;
const NUMBER=String.raw`(?<![\p{L}\p{N}])\d+(?:[.,]\d+)*(?:%|×\d+)?(?![\p{L}\p{N}])`;
const PROTECTED=new RegExp([PLACEHOLDER,TEX_COMMAND,SUBSCRIPT,SUPERSCRIPT,TEX_MATH,URL_TEXT,EMAIL,BRACKET_CITATION,NUMBER].join('|'),'gu');

export function shouldTranslate(text) {
  return /[A-Za-z]{3}/.test(text) && !/[=≈≠≤≥∑∏∫√∂∇∞±×÷]/u.test(text) && !/^\s*(?:https?:\/\/|\S+@\S+)/i.test(text);
}
export function protectText(text) {
  const values=[];
  const protectedText=text.replace(PROTECTED, value=>{const token=`⟦P${values.length}⟧`;values.push(value);return token});
  return {text:protectedText,values};
}
export function restoreText(text,values) {
  const found=text.match(/⟦P\d+⟧/g)||[];
  if(found.length!==values.length || values.some((_,i)=>found.filter(token=>token===`⟦P${i}⟧`).length!==1)) throw new Error('보호된 수식 또는 인용을 복원할 수 없습니다.');
  return text.replace(/⟦P(\d+)⟧/g,(_,i)=>values[Number(i)]);
}
