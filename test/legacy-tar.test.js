import test from 'node:test';
import assert from 'node:assert/strict';
import tar from 'tar-stream';
import {legacyTarLatex} from '../server/metadata.js';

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
