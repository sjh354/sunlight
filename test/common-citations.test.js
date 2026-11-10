import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm,writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {commonCitations,collectCommon} from '../scripts/collect-common-citations.mjs';
const id=n=>`https://openalex.org/W${n}`;
test('common targets count distinct seed papers and exclude seeds',async()=>{
 const dir=await mkdtemp(join(tmpdir(),'common-'));try{
  const path=join(dir,'seed.jsonl');const rows=Array.from({length:5},(_,i)=>({id:id(i+1),referenced_works:[id(100),id(100),id(1)]}));
  await writeFile(path,rows.map(JSON.stringify).join('\n'));
  assert.deepEqual(await commonCitations(path),[[id(100),5]]);
  const queries=[];let requests=0;const pool={async connect(){return {query:async(...args)=>{queries.push(args);return {rows:[],rowCount:0}},release(){}}}};
  const fetcher=async()=>{requests++;return Response.json({results:[{id:id(100),title:'target',cited_by_count:7}]})};
  assert.deepEqual(await collectCommon({input:path,directory:join(dir,'checkpoint'),pool,fetcher,pause:async()=>{}}),{candidates:1,stored:1,missing:0});
  assert.equal(queries.filter(x=>x[0].startsWith('INSERT INTO works')).length,1);
  await collectCommon({input:path,directory:join(dir,'checkpoint'),pool,fetcher,pause:async()=>{}});assert.equal(requests,1);
 }finally{await rm(dir,{recursive:true,force:true})}
});
