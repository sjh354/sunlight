import '../server/env.js';
import pg from 'pg';
import {createReadStream} from 'node:fs';
import {createInterface} from 'node:readline';
import {join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {collectCommon} from './collect-common-citations.mjs';
import {lockCatalog,saveOpenAlexWork} from '../server/db/catalog.js';

// Seeds and their references go into the shared registry, independent of arXiv verification.
export async function ingestGraph(pool,works){
  const client=await pool.connect();
  try{
    await client.query('BEGIN');await lockCatalog(client);
    for(const work of works){
      if(!Array.isArray(work.referenced_works))throw Error('Invalid OpenAlex work');
      await saveOpenAlexWork(client,{id:work.id,title:work.title,cited_by_count:work.cited_by_count,doi:work.doi,referenced_works:work.referenced_works});
    }
    await client.query('COMMIT');
  }catch(error){await client.query('ROLLBACK');throw error}finally{client.release()}
}
export async function loadGraph({pool,input,directory,fetcher=fetch,pause}={}){
  const lock=await pool.connect();
  try{
    if(!(await lock.query("SELECT pg_try_advisory_lock(hashtext('sunlight-keyless-catalog')) AS ok")).rows[0].ok)throw Error('Another catalog collection holds the lock');
    let batch=[],count=0;
    for await(const line of createInterface({input:createReadStream(input),crlfDelay:Infinity})){
      if(!line.trim())continue;
      batch.push(JSON.parse(line));
      if(batch.length===20){await ingestGraph(pool,batch);count+=batch.length;console.log(`Graph works processed: ${count}`);batch=[]}
    }
    if(batch.length){await ingestGraph(pool,batch);count+=batch.length;console.log(`Graph works processed: ${count}`)}
    const related=await collectCommon({input,directory,pool,fetcher,...(pause?{pause}:{})});
    console.log(`Graph complete: ${count} seeds, ${related.stored} common metadata, ${related.missing} missing`);
  }finally{await lock.query("SELECT pg_advisory_unlock(hashtext('sunlight-keyless-catalog'))").catch(()=>{});lock.release()}
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
  if(!process.env.DATABASE_URL||!process.env.DATA_ROOT)throw Error('DATABASE_URL and DATA_ROOT are required');
  const root=join(process.env.DATA_ROOT,'catalog-keyless-full'),pool=new pg.Pool({connectionString:process.env.DATABASE_URL,max:5});
  try{await loadGraph({pool,input:join(root,'seeds.jsonl'),directory:join(root,'common')})}finally{await pool.end()}
}
