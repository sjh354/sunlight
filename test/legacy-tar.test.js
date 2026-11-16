import test from 'node:test';
import assert from 'node:assert/strict';
import tar from 'tar-stream';
import {latexSource,legacyTarLatex,retryAfterMs} from '../server/metadata.js';
import {arxivPace} from '../server/arxiv.js';
// 이 파일은 가짜 fetch로 arXiv 응답을 흉내 내므로 요청 간격을 기다리지 않는다.
arxivPace.gapMs=0;

async function archive(entries){
  const pack=tar.pack(),chunks=[];
  pack.on('data',chunk=>chunks.push(chunk));
  for(const [name,text] of Object.entries(entries)) await new Promise((resolve,reject)=>pack.entry({name},text,error=>error?reject(error):resolve()));
  pack.finalize();
  await new Promise((resolve,reject)=>{pack.on('end',resolve);pack.on('error',reject)});
  return Buffer.concat(chunks);
}
test('Retry-After accepts seconds and HTTP dates',()=>{
  assert.equal(retryAfterMs('12',0),12000);
  assert.equal(retryAfterMs('Wed, 21 Oct 2015 07:28:00 GMT',Date.parse('Wed, 21 Oct 2015 07:27:50 GMT')),10000);
  assert.equal(retryAfterMs('invalid',0),null);
});
test('arXiv errors preserve a Retry-After response header',async()=>{
  const previous=globalThis.fetch;globalThis.fetch=async()=>new Response('',{status:429,headers:{'Retry-After':'12'}});
  try{await assert.rejects(latexSource('test',{bulk:true}),{code:'HTTP_429',retryAfterMs:12000})}finally{globalThis.fetch=previous}
});
test('legacy archive picks a single titled root without executing source',async()=>{
  const data=await archive({'paper.tex':'\\begin{document}\\title{Paper}Main text\\end{document}','table.tex':'\\begin{document}Table\\end{document}'});
  assert.match(legacyTarLatex(data),/Main text/);
});
test('legacy archive leaves ambiguous titled roots unresolved',async()=>{
  const data=await archive({'one.tex':'\\begin{document}\\title{One}\\end{document}','two.tex':'\\begin{document}\\title{Two}\\end{document}'});
  assert.equal(legacyTarLatex(data),'');
});
test('legacy archive without an extractable LaTeX document is unavailable',async()=>{
  const data=await archive({'paper.tex':'Plain TeX source\\bye'});
  assert.equal(legacyTarLatex(data),'');
});
test('unreadable legacy archive remains a retryable error',()=>{
  assert.throws(()=>legacyTarLatex(Buffer.from('not a tar archive')),{code:'SOURCE_ARCHIVE_READ'});
});
test('old signed-checksum archive without a LaTeX root does not fail collection',async()=>{
  const data=await archive({'paper.tex':'Plain TeX source\\bye'});
  data[500]=255;
  data.fill(32,148,156);
  const sum=[...data.subarray(0,512)].reduce((total,byte)=>total+(byte>127?byte-256:byte),0);
  data.write(sum.toString(8).padStart(6,'0')+'\0 ',148,'ascii');
  const previous=globalThis.fetch;
  globalThis.fetch=async()=>new Response(data);
  try{assert.equal(await latexSource('test',{bulk:true}),'')}finally{globalThis.fetch=previous}
});

test('normal tar chooses the only titled document',async()=>{
 const data=await archive({'main.tex':'\\begin{document}\\title{Paper}Main text\\end{document}','figure.tex':'\\begin{document}Figure\\end{document}'});
 const previous=globalThis.fetch;globalThis.fetch=async()=>new Response(data);
 try{const result=await latexSource('test');assert.match(result,/Main text/);assert.doesNotMatch(result,/Figure/)}finally{globalThis.fetch=previous}
});
