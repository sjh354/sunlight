import '../server/env.js';
import {openalexUrl} from '../server/openalex.js';
import {createReadStream} from 'node:fs';
import {mkdir,readFile,writeFile,rename} from 'node:fs/promises';
import {createInterface} from 'node:readline';
import {join} from 'node:path';
import {createHash,randomUUID} from 'node:crypto';
import {pathToFileURL} from 'node:url';
import {setTimeout as delay} from 'node:timers/promises';
import pg from 'pg';
import {lockCatalog,saveOpenAlexWork} from '../server/db/catalog.js';

const validId=/^https:\/\/openalex\.org\/W\d+$/;
export async function commonCitations(input){
  const seeds=new Set(),counts=new Map();
  for await(const line of createInterface({input:createReadStream(input),crlfDelay:Infinity})){
    if(!line.trim())continue;
    const work=JSON.parse(line);
    if(!validId.test(work.id||'')||seeds.has(work.id)||!Array.isArray(work.referenced_works))throw Error('Invalid or duplicate seed work');
    seeds.add(work.id);
    for(const id of new Set(work.referenced_works)){
      if(!validId.test(id))throw Error('Invalid cited work identifier');
      counts.set(id,(counts.get(id)||0)+1);
    }
  }
  return [...counts].filter(([id,count])=>count>=5&&!seeds.has(id)).sort(([a],[b])=>a.localeCompare(b));
}

export async function collectCommon({input,directory,pool,fetcher=fetch,pause=delay}){
  const candidates=await commonCitations(input);
  await mkdir(directory,{recursive:true,mode:0o700});
  const fingerprint=createHash('sha256').update(JSON.stringify(candidates)).digest('hex');
  const manifest=join(directory,'common-plan.json');
  try{if(JSON.parse(await readFile(manifest,'utf8')).fingerprint!==fingerprint)throw Error('Common citation set changed; use a new directory')}
  catch(error){if(error.code==='ENOENT')await writeFile(manifest,JSON.stringify({fingerprint,count:candidates.length}),{flag:'wx',mode:0o600});else throw error}
  let stored=0,missing=0;
  for(let start=0;start<candidates.length;start+=100){
    const group=candidates.slice(start,start+100),path=join(directory,`common-${String(start/100).padStart(6,'0')}.json`);
    let works;
    try{works=JSON.parse(await readFile(path,'utf8'))}
    catch(error){
      if(error.code!=='ENOENT')throw error;
      const url=new URL('https://api.openalex.org/works');
      url.searchParams.set('filter',`ids.openalex:${group.map(([id])=>id.split('/').at(-1)).join('|')}`);
      url.searchParams.set('per_page','100');
      url.searchParams.set('select','id,title,doi,cited_by_count,locations,referenced_works,publication_year');
      const response=await fetcher(openalexUrl(url),{signal:AbortSignal.timeout(30000)});
      if(!response.ok)throw Error(`OpenAlex HTTP ${response.status}; Retry-After: ${response.headers.get('retry-after')||'not supplied'}`);
      const body=await response.json();if(!Array.isArray(body.results))throw Error('Invalid OpenAlex response');
      works=body.results;
      const allowed=new Set(group.map(([id])=>id));
      if(works.some(w=>!allowed.has(w.id))||new Set(works.map(w=>w.id)).size!==works.length)throw Error('Unexpected OpenAlex results');
      const temp=path+'.'+randomUUID()+'.tmp';await writeFile(temp,JSON.stringify(works),{flag:'wx',mode:0o600});await rename(temp,path);
      await pause(250);
    }
    if(!Array.isArray(works)||works.some(w=>!group.some(([id])=>id===w.id))||new Set(works.map(w=>w.id)).size!==works.length)throw Error('Invalid saved common-citation batch');
    const byId=new Map(works.map(w=>[w.id,w]));
    const client=await pool.connect();
    try{
      await client.query('BEGIN');await lockCatalog(client);
      // Common targets keep metadata only; their own references are not collected.
      for(const [id] of group){
        const work=byId.get(id);
        if(!Number.isSafeInteger(work?.cited_by_count)||work.cited_by_count<0){missing++;continue}
        await saveOpenAlexWork(client,{id,title:work.title||'',cited_by_count:work.cited_by_count,doi:work.doi});stored++;
      }
      await client.query('COMMIT');
    }catch(error){await client.query('ROLLBACK');throw error}finally{client.release()}
    console.log(`Common works processed ${Math.min(start+group.length,candidates.length)}/${candidates.length}`);
  }
  return {candidates:candidates.length,stored,missing};
}

if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
  const [input,directory]=process.argv.slice(2);
  if(!input||!directory||!process.env.DATABASE_URL)throw Error('Usage: DATABASE_URL=... node scripts/collect-common-citations.mjs seeds.jsonl DIRECTORY');
  const pool=new pg.Pool({connectionString:process.env.DATABASE_URL,max:1});
  try{console.log(JSON.stringify(await collectCommon({input,directory,pool})))}finally{await pool.end()}
}
