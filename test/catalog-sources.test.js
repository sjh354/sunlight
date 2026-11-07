import test from 'node:test';
import assert from 'node:assert/strict';
import {collectSources} from '../server/db/load-catalog-sources.js';

test('source collection limits bursts and preserves failed rows for retry',async()=>{
  const rows=Array.from({length:9},(_,i)=>({openalex_id:`W${i}`,arxiv_id:String(i)}));
  const updates=[];let active=0,max=0,waits=0;
  const pool={async query(sql,args){if(!args)return {rows};updates.push(args);return {rows:[]}}};
  const fetchSource=async id=>{active++;max=Math.max(max,active);await Promise.resolve();active--;if(id==='4')throw Error('temporary');return id==='3'?'':'source'};
  const result=await collectSources(pool,{fetchSource,pause:async ms=>{assert.equal(ms,1000);waits++}});
  assert.deepEqual(result,{done:8,failed:1});assert.equal(max,4);assert.equal(waits,3);
  assert.equal(updates.length,8);assert.equal(updates.find(x=>x[0]==='W3')[2],'unavailable');
  assert.equal(updates.some(x=>x[0]==='W4'),false);
});
