import 'dotenv/config';
import pg from 'pg';
import {createReadStream} from 'node:fs';
import {createInterface} from 'node:readline';
import {join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {collectCommon} from './collect-common-citations.mjs';

const validId=/^https:\/\/openalex\.org\/W\d+$/;
export async function ingestGraph(pool,works){
  const client=await pool.connect();
  try{
    await client.query('BEGIN');
    for(const work of works){
      if(!validId.test(work.id||'')||typeof work.title!=='string'||!Number.isSafeInteger(work.cited_by_count)||work.cited_by_count<0||!Array.isArray(work.referenced_works)||work.referenced_works.some(id=>!validId.test(id)))throw Error('Invalid OpenAlex work');
      await client.query(`INSERT INTO catalog_graph_works(openalex_id,title,citation_count) VALUES($1,$2,$3)
        ON CONFLICT(openalex_id) DO UPDATE SET title=excluded.title,citation_count=excluded.citation_count,observed_at=now()`,[work.id,work.title,work.cited_by_count]);
      await client.query(`INSERT INTO catalog_graph_references(citing_id,cited_id) SELECT $1,x FROM unnest($2::text[]) x ON CONFLICT DO NOTHING`,[work.id,[...new Set(work.referenced_works)]]);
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
    await pool.query(`INSERT INTO catalog_graph_works(openalex_id,title,citation_count)
      SELECT openalex_id,COALESCE(payload->>'title',''),(payload->>'cited_by_count')::integer FROM catalog_related_works
      WHERE jsonb_typeof(payload->'cited_by_count')='number' AND (payload->>'cited_by_count')::numeric BETWEEN 0 AND 2147483647
      ON CONFLICT(openalex_id) DO NOTHING`);
    console.log(`Graph complete: ${count} seeds, ${related.stored} common metadata, ${related.missing} missing`);
  }finally{await lock.query("SELECT pg_advisory_unlock(hashtext('sunlight-keyless-catalog'))").catch(()=>{});lock.release()}
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
  if(!process.env.DATABASE_URL||!process.env.DATA_ROOT)throw Error('DATABASE_URL and DATA_ROOT are required');
  const root=join(process.env.DATA_ROOT,'catalog-keyless-full'),pool=new pg.Pool({connectionString:process.env.DATABASE_URL,max:5});
  try{await loadGraph({pool,input:join(root,'seeds.jsonl'),directory:join(root,'common')})}finally{await pool.end()}
}
