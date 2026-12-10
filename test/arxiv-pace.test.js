import {test} from 'node:test';
import assert from 'node:assert/strict';
import {arxivPace} from '../server/arxiv.js';
import {arxivMetadata,collectLatexSourcePaced,fetchLatexSourceNow} from '../server/metadata.js';

test('automated export.arxiv.org requests are spaced while user downloads from arxiv.org are not',async()=>{
 const previous=globalThis.fetch,starts=[];arxivPace.gapMs=60;
 globalThis.fetch=async url=>{starts.push([new URL(url).host,Date.now()]);return new Response(String(url).includes('/api/query')?'<feed></feed>':'',{status:String(url).includes('/src/')?404:200})};
 try{
  await Promise.all([collectLatexSourcePaced('2101.00001'),arxivMetadata('2101.00001'),fetchLatexSourceNow('2101.00002')]);
  const exported=starts.filter(([host])=>host==='export.arxiv.org').map(([,at])=>at),direct=starts.find(([host])=>host==='arxiv.org')[1];
  assert.equal(exported.length,2);assert.ok(exported[1]-exported[0]>=55,`gap ${exported[1]-exported[0]}ms`);
  assert.ok(direct-exported[0]<55,'user download waited for the queue');
 }finally{globalThis.fetch=previous;arxivPace.gapMs=3000}
});
