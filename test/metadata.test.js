import test from 'node:test';
import assert from 'node:assert/strict';
import {arxivMetadata,identifyArxiv,pdfTitle} from '../server/metadata.js';
import {arxivPace} from '../server/arxiv.js';
arxivPace.gapMs=0;

const title='Muir: Linear Attention with Sensitivity-Allocated Gating and Matched-Filter Readout';
const feed=`<feed><entry><id>http://arxiv.org/abs/2611.08376v1</id><title>${title}</title></entry></feed>`;
async function withFetch(responses,run){
  const previous=globalThis.fetch,calls=[];globalThis.fetch=async url=>{calls.push(url);return responses.shift()()};
  try{await run(calls)}finally{globalThis.fetch=previous}
}
test('arXiv metadata retries one rate-limited response',async()=>{
  await withFetch([()=>new Response('',{status:429,headers:{'Retry-After':'0'}}),()=>new Response(feed)],async calls=>{
    assert.equal((await arxivMetadata('2611.08376v1')).title,title);assert.equal(calls.length,2);
  });
});
test('arXiv metadata retries one failed request',async()=>{
  await withFetch([()=>{throw Error('network')},()=>new Response(feed)],async calls=>{
    assert.equal((await arxivMetadata('2611.08376v1')).title,title);assert.equal(calls.length,2);
  });
  await withFetch([()=>{throw Error('network')},()=>{throw Error('network')}],async calls=>{await assert.rejects(arxivMetadata('2611.08376v1'),/network/);assert.equal(calls.length,2)});
});
test('a persistent arXiv rate limit is reported instead of looking like a missing paper',async()=>{
  const limited=()=>new Response('',{status:429,headers:{'Retry-After':'0'}});
  await withFetch([limited,limited],async()=>{await assert.rejects(arxivMetadata('2611.08376v1'),{code:'HTTP_429'})});
  await withFetch([limited,limited],async()=>{assert.deepEqual(await identifyArxiv(`arXiv:2611.08376v1 [cs.LG]\n${title}`),{})});
  await withFetch([()=>new Response('',{status:429,headers:{'Retry-After':'60'}})],async calls=>{await assert.rejects(arxivMetadata('2611.08376v1'),{code:'HTTP_429'});assert.equal(calls.length,1)});
});
test('the PDF document title is used only when the first page shows it',()=>{
  const text=`${title}\nTushaar Gangavarapu\nAbstract\nWe study attention.`;
  assert.equal(pdfTitle(`Title:          ${title}\nAuthor: x`,text),title);
  assert.equal(pdfTitle('Title:          Microsoft Word - draft.docx',text),'');
  assert.equal(pdfTitle('Title:          Muir',text),'');
  assert.equal(pdfTitle('',text),'');
});
