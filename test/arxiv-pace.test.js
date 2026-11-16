import {test} from 'node:test';
import assert from 'node:assert/strict';
import {arxivPace} from '../server/arxiv.js';
import {arxivMetadata,latexSource} from '../server/metadata.js';

test('automated export.arxiv.org requests are spaced while user downloads from arxiv.org are not',async()=>{
 const previous=globalThis.fetch,starts=[];arxivPace.gapMs=60;
 globalThis.fetch=async url=>{starts.push([new URL(url).host,Date.now()]);return new Response(String(url).includes('/api/query')?'<feed></feed>':'',{status:String(url).includes('/src/')?404:200})};
 try{
  // 백그라운드 원문 수집, 제목 확인, 사용자 가져오기의 원문 받기가 동시에 arXiv를 부르는 경우
  await Promise.all([latexSource('2101.00001',{bulk:true}),arxivMetadata('2101.00001'),latexSource('2101.00002')]);
  const exported=starts.filter(([host])=>host==='export.arxiv.org').map(([,at])=>at),direct=starts.find(([host])=>host==='arxiv.org')[1];
  assert.equal(exported.length,2);assert.ok(exported[1]-exported[0]>=55,`gap ${exported[1]-exported[0]}ms`);
  assert.ok(direct-exported[0]<55,'user download waited for the queue');
 }finally{globalThis.fetch=previous;arxivPace.gapMs=3000}
});
