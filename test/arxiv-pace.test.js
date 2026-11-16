import {test} from 'node:test';
import assert from 'node:assert/strict';
import {arxivFetch,arxivPace} from '../server/arxiv.js';
import {arxivMetadata,latexSource} from '../server/metadata.js';

test('arXiv requests from different features start at least the gap apart',async()=>{
 const previous=globalThis.fetch,starts=[];arxivPace.gapMs=60;
 globalThis.fetch=async url=>{starts.push(Date.now());return new Response(String(url).includes('/api/query')?'<feed></feed>':'',{status:String(url).includes('/src/')?404:200})};
 try{
  // 가져오기(PDF), 원문 수집, 제목 확인이 동시에 arXiv를 부르는 경우
  await Promise.all([arxivFetch('https://arxiv.org/pdf/2101.00001'),latexSource('2101.00001',{bulk:true}),arxivMetadata('2101.00001')]);
  assert.equal(starts.length,3);
  for(let i=1;i<starts.length;i++)assert.ok(starts[i]-starts[i-1]>=55,`gap ${starts[i]-starts[i-1]}ms`);
 }finally{globalThis.fetch=previous;arxivPace.gapMs=3000}
});
