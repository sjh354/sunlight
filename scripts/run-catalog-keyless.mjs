import '../server/env.js';
import pg from 'pg';
import {spawn} from 'node:child_process';
import {createReadStream} from 'node:fs';
import {mkdir,readFile,writeFile,rename,unlink,readdir,access} from 'node:fs/promises';
import {createInterface} from 'node:readline';
import {join} from 'node:path';
import {randomUUID,createHash} from 'node:crypto';
import {setTimeout as delay} from 'node:timers/promises';
import {pathToFileURL} from 'node:url';
import {collectOpenAlex,exportOpenAlex} from './collect-openalex-keyless.mjs';
import {collectCommon} from './collect-common-citations.mjs';
import {prepareWork} from './prepare-openalex.mjs';
import {collectSources} from '../server/db/load-catalog-sources.js';
import {lockCatalog,mergeWork,saveOpenAlexWork} from '../server/db/catalog.js';

async function exists(path){try{await access(path);return true}catch(error){if(error.code==='ENOENT')return false;throw error}}
async function fileHash(path){const hash=createHash('sha256');for await(const chunk of createReadStream(path))hash.update(chunk);return hash.digest('hex')}
async function run(command,args){
  await new Promise((resolve,reject)=>{
    const child=spawn(command,args,{stdio:'inherit',env:process.env});
    child.on('error',reject);child.on('exit',(code,signal)=>code===0?resolve():reject(Error(`${command} failed (${signal||code})`)));
  });
}
async function resolveBatch(rows,directory,index){
  await mkdir(directory,{recursive:true,mode:0o700});
  const name=String(index).padStart(6,'0'),prepared=join(directory,`${name}.prepared.jsonl`),verified=join(directory,`${name}.verified.jsonl`);
  const body=rows.map(row=>JSON.stringify(row)).join('\n')+'\n';
  try{if(await readFile(prepared,'utf8')!==body)throw Error('Identity batch changed; use a new directory')}
  catch(error){if(error.code==='ENOENT')await writeFile(prepared,body,{flag:'wx',mode:0o600});else throw error}
  if(!await exists(verified)){
    const base=join(directory,`${name}.${randomUUID()}`),titled=base+'.titled',result=base+'.result';
    try{
      await delay(3000);await run('python3',['scripts/resolve-arxiv-identities.py',prepared,titled]);
      await delay(3000);await run('python3',['scripts/resolve-arxiv-doi.py',titled,result]);
      const output=(await readFile(result,'utf8')).trim().split('\n').map(JSON.parse);
      if(output.length!==rows.length||output.some((r,i)=>r.openalex_id!==rows[i].openalex_id))throw Error('Invalid identity verification output');
      await rename(result,verified);
    }finally{await unlink(titled).catch(()=>{});await unlink(result).catch(()=>{})}
  }
  const output=(await readFile(verified,'utf8')).trim().split('\n').map(JSON.parse);
  if(output.length!==rows.length||output.some((r,i)=>r.openalex_id!==rows[i].openalex_id))throw Error('Invalid saved identity batch');
  return output;
}
function prepareSeed(work){
  try{return prepareWork(work)}catch(error){
    if(!/^No arXiv ID/.test(error.message))throw error;
    if(!/^https:\/\/openalex\.org\/W\d+$/.test(work.id||'')||!Number.isInteger(work.cited_by_count)||!Array.isArray(work.referenced_works))throw Error('Invalid unverified work');
    return {openalex_id:work.id,arxiv_ids:[],identity_ambiguous:false,doi:work.doi||null,title:work.title||'',citation_count:work.cited_by_count,references:[...new Set(work.referenced_works)]};
  }
}
export async function ingestVerified(pool,rows){
  let saved=0;
  for(const original of rows){
    const row={...original};
    if(!/^https:\/\/openalex\.org\/W\d+$/.test(row.openalex_id||'')||typeof row.title!=='string'||!Number.isSafeInteger(row.citation_count)||row.citation_count<0||!Array.isArray(row.references)||row.references.some(id=>!/^https:\/\/openalex\.org\/W\d+$/.test(id))||(row.verified_arxiv_id&&!/^(?:\d{4}\.\d{4,5}|[a-z-]+(?:\.[a-z]{2})?\/\d{7})$/i.test(row.verified_arxiv_id)))throw Error('Invalid verified work');
    const client=await pool.connect();
    try{
      await client.query('BEGIN');await lockCatalog(client);
      // The citation graph does not depend on arXiv verification.
      const workId=await saveOpenAlexWork(client,{id:row.openalex_id,title:row.title,cited_by_count:row.citation_count,doi:row.doi,referenced_works:row.references});
      let verified=['verified_title','verified_doi'].includes(row.identity_status)&&Boolean(row.verified_arxiv_id);
      if(verified){
        const arxiv=row.verified_arxiv_id.toLowerCase();
        const holder=(await client.query("SELECT work_id FROM work_identifiers WHERE kind='arxiv' AND value=$1",[arxiv])).rows[0]?.work_id;
        if(!holder)await client.query("INSERT INTO work_identifiers(kind,value,work_id) VALUES('arxiv',$1,$2)",[arxiv,workId]);
        // An upload identified only by this arXiv ID joins the OpenAlex work; another OpenAlex work keeps it.
        else if(holder!==workId){
          if((await client.query("SELECT 1 FROM work_identifiers WHERE work_id=$1 AND kind='openalex'",[holder])).rowCount){row.verified_arxiv_id=null;row.identity_status='duplicate_arxiv_id';verified=false}
          else await mergeWork(client,holder,workId);
        }
      }
      if(verified){
        await client.query('INSERT INTO work_sources(work_id,arxiv_id) VALUES($1,$2) ON CONFLICT DO NOTHING',[workId,row.verified_arxiv_id.toLowerCase()]);
        await client.query('DELETE FROM identity_candidates WHERE openalex_id=$1',[row.openalex_id]);
        saved++;
      }else if(!(await client.query("SELECT 1 FROM work_identifiers WHERE work_id=$1 AND kind='arxiv'",[workId])).rowCount){
        await client.query('INSERT INTO identity_candidates(openalex_id,payload) VALUES($1,$2) ON CONFLICT(openalex_id) DO UPDATE SET payload=excluded.payload,observed_at=now()',[row.openalex_id,JSON.stringify(row)]);
      }
      await client.query('COMMIT');
    }catch(error){await client.query('ROLLBACK');throw error}finally{client.release()}
  }
  return saved;
}
async function processBatches(works,directory,pool,{onlyArxiv=false,resolver=resolveBatch}={}){
  let batch=[],count=0,index=0;
  async function flush(){if(!batch.length)return;const verified=await resolver(batch,directory,index++);await ingestVerified(pool,verified);count+=batch.length;console.log(`Identity works processed: ${count}`);batch=[]}
  for await(const work of works){
    let prepared;
    if(onlyArxiv){try{prepared=prepareWork(work)}catch(error){if(/^No arXiv ID/.test(error.message))continue;throw error}}
    else prepared=prepareSeed(work);
    batch.push(prepared);if(batch.length===100)await flush();
  }
  await flush();return count;
}
async function* jsonLines(path){for await(const line of createInterface({input:createReadStream(path),crlfDelay:Infinity}))if(line.trim())yield JSON.parse(line)}
async function* pilotWorks(directory,limit){
  let count=0;
  for(const name of (await readdir(directory)).filter(x=>/^\d{4}-\d{3}\.json$/.test(x)).sort()){
    const page=JSON.parse(await readFile(join(directory,name),'utf8'));
    for(const work of page.results){if(count++>=limit)return;yield work}
  }
}
async function* commonWorks(directory){
  for(const name of (await readdir(directory)).filter(x=>/^common-\d{6}\.json$/.test(x)).sort()){
    const works=JSON.parse(await readFile(join(directory,name),'utf8'));for(const work of works)yield work;
  }
}
export async function runHarvest({directory,pool,pilot=null,fetcher=fetch,pause=delay,resolver=resolveBatch,sourceFetcher,skipSources=false}={}){
  await mkdir(directory,{recursive:true,mode:0o700});
  const lock=await pool.connect();
  try{
    const acquired=(await lock.query("SELECT pg_try_advisory_lock(hashtext('sunlight-keyless-catalog')) AS ok")).rows[0].ok;
    if(!acquired)throw Error('Another catalog collection holds the lock');
    const pages=join(directory,'pages');
    const collected=await collectOpenAlex({directory:pages,maxWorks:pilot,fetcher,pause});
    console.log(`OpenAlex works read: ${collected.collected}/${collected.total}`);
    if(pilot!==null){
      const works=[];for await(const work of pilotWorks(pages,pilot))works.push(work);
      if(works.length!==Math.min(pilot,collected.total))throw Error('Incomplete pilot seed set');
      await processBatches(works,join(directory,'seed-identities'),pool,{resolver});
      if(skipSources)return;
      const result=await collectSources(pool,{limit:pilot,allowedIds:works.map(work=>work.id),fetchSource:sourceFetcher,pause,maxRetryWaitMs:60000});if(result.failed)throw Error('Source pilot incomplete');
      return;
    }
    if(!collected.complete)throw Error('Seed collection incomplete');
    const seeds=join(directory,'seeds.jsonl');
    if(!await exists(seeds))await exportOpenAlex(pages,seeds);
    else{
      const check=join(directory,`seeds.${randomUUID()}.check`);
      try{await exportOpenAlex(pages,check);if(await fileHash(seeds)!==await fileHash(check))throw Error('Saved seed file differs from verified pages')}
      finally{await unlink(check).catch(()=>{})}
    }
    await processBatches(jsonLines(seeds),join(directory,'seed-identities'),pool,{resolver});
    const commonDir=join(directory,'common'),related=await collectCommon({input:seeds,directory:commonDir,pool,fetcher,pause});
    console.log(`Common targets: ${related.candidates}; metadata found: ${related.stored}; missing: ${related.missing}`);
    await processBatches(commonWorks(commonDir),join(directory,'common-identities'),pool,{onlyArxiv:true,resolver});
    if(skipSources){console.log('Source collection skipped');return}
    const result=await collectSources(pool,{fetchSource:sourceFetcher,pause});if(result.failed)throw Error('Source collection incomplete');
    console.log(`Harvest complete; common targets without metadata: ${related.missing}`);
  }finally{await lock.query("SELECT pg_advisory_unlock(hashtext('sunlight-keyless-catalog'))").catch(()=>{});lock.release()}
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
  const pilotArg=process.argv.find(x=>x.startsWith('--pilot='));const pilot=pilotArg?Number(pilotArg.slice(8)):null;
  if(pilot!==null&&(!Number.isSafeInteger(pilot)||pilot<1||pilot>100))throw Error('Pilot must contain 1–100 works');
  if(!process.env.DATABASE_URL||!process.env.DATA_ROOT)throw Error('DATABASE_URL and DATA_ROOT are required');
  const pool=new pg.Pool({connectionString:process.env.DATABASE_URL,max:5});
  try{await runHarvest({directory:join(process.env.DATA_ROOT,pilot===null?'catalog-keyless-full':'catalog-keyless-pilot'),pool,pilot,skipSources:process.argv.includes('--skip-sources')})}finally{await pool.end()}
}
