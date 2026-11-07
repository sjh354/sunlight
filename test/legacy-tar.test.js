import test from 'node:test';
import assert from 'node:assert/strict';
import tar from 'tar-stream';
import {latexSource,legacyTarLatex} from '../server/metadata.js';

async function archive(entries){
  const pack=tar.pack(),chunks=[];
  pack.on('data',chunk=>chunks.push(chunk));
  for(const [name,text] of Object.entries(entries)) await new Promise((resolve,reject)=>pack.entry({name},text,error=>error?reject(error):resolve()));
  pack.finalize();
  await new Promise((resolve,reject)=>{pack.on('end',resolve);pack.on('error',reject)});
  return Buffer.concat(chunks);
}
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
