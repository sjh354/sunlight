export function extractReferences(text) {
  const source=String(text||'');
  const heading=/(?:^|\n)\s*(?:references|bibliography|참고문헌)\s*\n/i.exec(source);
  if(!heading)return [];
  const section=source.slice(heading.index+heading[0].length);
  return [...section.matchAll(/(?:^|\n)\s*\[(\d+)\]\s*([\s\S]*?)(?=\n\s*\[\d+\]|$)/g)]
    .map(match=>({number:match[1],text:`[${match[1]}] ${match[2].replace(/\s+/g,' ').trim()}`}))
    .filter(item=>item.text.length>5);
}
export function findCitations(text,label) {
  const bracket=String(label||'').match(/\[([\d\s,;–-]+)\]/);
  if(!bracket)return '';
  const ids=[...new Set(bracket[1].match(/\d+/g)||[])];
  const references=extractReferences(text);
  return ids.map(id=>references.find(reference=>reference.number===id)?.text).filter(Boolean).join('\n\n');
}
