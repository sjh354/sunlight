import test from 'node:test';
import assert from 'node:assert/strict';
import {collectSources} from '../server/db/load-catalog-sources.js';

test('source collection limits bursts and preserves failed rows for retry',async()=>{
  const rows=Array.from({length:9},(_,i)=>({openalex_id:`W${i}`,arxiv_id:String(i)}));
  const updates=[];let active=0,max=0,waits=0;
  const pool={async query(sql,args){if(sql.startsWith('SELECT'))return {rows};updates.push(args);return {rows:[]}}};
  const fetchSource=async id=>{active++;max=Math.max(max,active);await Promise.resolve();active--;if(id==='4')throw Error('temporary');return id==='3'?'':'source'};
  const result=await collectSources(pool,{fetchSource,pause:async ms=>{assert.equal(ms,3000);waits++}});
  assert.deepEqual(result,{done:8,failed:1});assert.equal(max,1);assert.equal(waits,8);
  assert.equal(updates.length,8);assert.equal(updates.find(x=>x[0]==='W3')[2],'unavailable');
  assert.equal(updates.some(x=>x[0]==='W4'),false);
});

test('retry includes unextracted sources without clearing them first',async()=>{
  const calls=[];
  const pool={async query(sql,args){calls.push({sql,args});return sql.startsWith('SELECT')?{rows:[{openalex_id:'W1',arxiv_id:'1'}]}:{rows:[]}}};
  assert.deepEqual(await collectSources(pool,{retryUnavailable:true,fetchSource:async()=> 'source',pause:async()=>{}}),{done:1,failed:0});
  assert.deepEqual(calls[0].args,[true,null,null]);assert.equal(calls[1].args[3],true);
});

test('source collection applies a bounded pilot limit',async()=>{
  const calls=[];
  const pool={async query(sql,args){calls.push({sql,args});return {rows:[]}}};
  await collectSources(pool,{limit:20,pause:async()=>{}});
  assert.match(calls[0].sql,/LIMIT \$2/);assert.deepEqual(calls[0].args,[false,20,null]);
  await assert.rejects(collectSources(pool,{limit:0}),/Invalid source collection limit/);
});

test('oversized source is marked for separate handling',async()=>{
  const calls=[];
  const pool={async query(sql,args){calls.push({sql,args});return sql.startsWith('SELECT')?{rows:[{openalex_id:'W1',arxiv_id:'1'}]}:{rows:[]}}};
  const error=Object.assign(new RangeError('limit'),{code:'ERR_BUFFER_TOO_LARGE'});
  assert.deepEqual(await collectSources(pool,{fetchSource:async()=>{throw error},pause:async()=>{}}),{done:1,failed:0});
  assert.match(calls[1].sql,/source_status='too_large'/);
});

test('unextractable sources do not prevent later entries from being processed',async()=>{
  const rows=Array.from({length:21},(_,i)=>({openalex_id:`W${i}`,arxiv_id:String(i)}));
  const updates=[];
  const pool={async query(sql,args){if(sql.startsWith('SELECT'))return {rows};updates.push(args);return {rows:[]}}};
  const result=await collectSources(pool,{fetchSource:async id=>id==='20'?'source':'',pause:async()=>{}});
  assert.deepEqual(result,{done:21,failed:0});
  assert.equal(updates.filter(args=>args[2]==='unavailable').length,20);
  assert.equal(updates.at(-1)[2],'available');
});

test('source collection removes NUL bytes rejected by PostgreSQL',async()=>{
  const calls=[];
  const pool={async query(sql,args){calls.push({sql,args});return sql.startsWith('SELECT')?{rows:[{openalex_id:'W1',arxiv_id:'1'}]}:{rows:[]}}};
  assert.deepEqual(await collectSources(pool,{fetchSource:async()=> 'before\0after',pause:async()=>{}}),{done:1,failed:0});
  assert.equal(calls[1].args[1],'beforeafter');
});

test('rate limiting without a retry time stops and leaves the rest for retry',async()=>{
  const rows=Array.from({length:8},(_,i)=>({openalex_id:`W${i}`,arxiv_id:String(i)}));
  const updates=[];let calls=0;
  const pool={async query(sql,args){if(sql.startsWith('SELECT'))return {rows};updates.push(args);return {rows:[]}}};
  const fetchSource=async id=>{calls++;if(id==='1')throw Object.assign(Error('rate limited'),{code:'HTTP_429'});return 'source'};
  assert.deepEqual(await collectSources(pool,{fetchSource,pause:async()=>{}}),{done:1,failed:1});
  assert.equal(calls,2);assert.equal(updates.length,1);
});

test('retry-after waits before retrying the same source once',async()=>{
  const rows=[{openalex_id:'W1',arxiv_id:'1'}],waits=[];let calls=0;
  const pool={async query(sql){return sql.startsWith('SELECT')?{rows}:{rows:[]}}};
  const fetchSource=async()=>{if(++calls===1)throw Object.assign(Error('rate limited'),{code:'HTTP_429',retryAfterMs:12000});return 'source'};
  assert.deepEqual(await collectSources(pool,{fetchSource,pause:async ms=>waits.push(ms)}),{done:1,failed:0});
  assert.equal(calls,2);assert.deepEqual(waits,[12000]);
});

test('repeated Retry-After stops rather than contacting another source early',async()=>{
  const rows=[{openalex_id:'W1',arxiv_id:'1'},{openalex_id:'W2',arxiv_id:'2'}];let calls=0;const waits=[];
  const pool={async query(sql){return sql.startsWith('SELECT')?{rows}:{rows:[]}}};
  const fetchSource=async()=>{calls++;throw Object.assign(Error('unavailable'),{code:'HTTP_503',retryAfterMs:5000})};
  assert.deepEqual(await collectSources(pool,{fetchSource,pause:async ms=>waits.push(ms)}),{done:0,failed:1});
  assert.equal(calls,2);assert.deepEqual(waits,[5000]);
});

test('a Retry-After above the bounded wait stops without an early retry',async()=>{
  const rows=[{openalex_id:'W1',arxiv_id:'1'}];let calls=0,waits=0;
  const pool={async query(sql){return sql.startsWith('SELECT')?{rows}:{rows:[]}}};
  const fetchSource=async()=>{calls++;throw Object.assign(Error('limited'),{code:'HTTP_429',retryAfterMs:7200000})};
  assert.deepEqual(await collectSources(pool,{fetchSource,pause:async()=>{waits++}}),{done:0,failed:1});
  assert.equal(calls,1);assert.equal(waits,0);
});
