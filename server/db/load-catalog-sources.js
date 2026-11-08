import 'dotenv/config';
import pg from 'pg';
import {setTimeout as delay} from 'node:timers/promises';
import {pathToFileURL} from 'node:url';
import {latexSource} from '../metadata.js';
export async function collectSources(pool,{fetchSource=latexSource,pause=delay,retryUnavailable=false,limit=null,allowedIds=null,maxRetryWaitMs=3600000}={}) {
  if(limit!==null&&(!Number.isSafeInteger(limit)||limit<1))throw Error('Invalid source collection limit');
  const rows=(await pool.query("SELECT openalex_id,arxiv_id FROM catalog_entries WHERE (source_status='pending' OR ($1 AND source_status='unavailable')) AND ($3::text[] IS NULL OR openalex_id=ANY($3)) ORDER BY openalex_id LIMIT $2",[retryUnavailable,limit,allowedIds])).rows;
  let done=0,errors=0,failed=0,attempted=0,rateLimited=false;
  for(let i=0;i<rows.length;i++){
    const batch=rows.slice(i,i+1);
    const results=await Promise.all(batch.map(async row=>{
      let stage='fetch';
      try {
        let source;
        try {source=await fetchSource(row.arxiv_id,{bulk:true})}
        catch(error){
          if((error.code==='HTTP_429'||/^HTTP_5\d\d$/.test(error.code||''))&&Number.isFinite(error.retryAfterMs)&&error.retryAfterMs<=maxRetryWaitMs){
            const wait=Math.max(3000,error.retryAfterMs);console.error('Retry-After wait (ms):',wait);await pause(wait);
            source=await fetchSource(row.arxiv_id,{bulk:true});
          }else throw error;
        }
        source=source.replaceAll('\0','');
        stage='store';
        await pool.query("UPDATE catalog_entries SET source_text=$2,source_status=$3 WHERE openalex_id=$1 AND (source_status='pending' OR ($4 AND source_status='unavailable'))",[row.openalex_id,source,source?'available':'unavailable',retryUnavailable]);
        if(!source)console.error('Source unavailable or not extractable:',row.arxiv_id);
        return true;
      }catch(error){
        if(stage==='fetch'&&(error.code==='HTTP_429'||(/^HTTP_5\d\d$/.test(error.code||'')&&Number.isFinite(error.retryAfterMs)))){rateLimited=true;if(Number.isFinite(error.retryAfterMs))console.error('Retry-After (ms):',error.retryAfterMs)}
        if(stage==='fetch'&&error.code==='ERR_BUFFER_TOO_LARGE'){
          await pool.query("UPDATE catalog_entries SET source_status='too_large' WHERE openalex_id=$1 AND (source_status='pending' OR ($2 AND source_status='unavailable'))",[row.openalex_id,retryUnavailable]);
          console.error('Source exceeds limit:',row.arxiv_id);return true;
        }
        const code=[error.code,error.cause?.code].find(value=>typeof value==='string'&&/^[A-Z0-9_]{1,40}$/.test(value));
        console.error(`Source ${stage} failed:`,row.arxiv_id,error.name,code||'');return false;
      }
    }));
    done+=results.filter(Boolean).length;failed+=results.filter(ok=>!ok).length;
    attempted+=batch.length;
    errors=results.some(Boolean)?0:errors+1;
    if(errors>=5)throw Error('Too many consecutive fetch failures');
    if(rateLimited){console.error('arXiv requested a pause; stopping collection');break}
    if(attempted%100===0)console.log(`Attempted ${attempted}/${rows.length}, processed ${done}, failed ${failed}`);
    if(i+1<rows.length)await pause(3000);
  }
  console.log(`Attempted ${attempted}/${rows.length}, processed ${done}, failed ${failed}`);
  return {done,failed};
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
  if(!process.env.DATABASE_URL)throw Error('DATABASE_URL is required');
  const pool=new pg.Pool({connectionString:process.env.DATABASE_URL,max:4});
  try {const limitArg=process.argv.find(arg=>arg.startsWith('--limit='));const limit=limitArg?Number(limitArg.slice(8)):null;const result=await collectSources(pool,{retryUnavailable:process.argv.includes('--retry-unavailable'),limit});if(result.failed)process.exitCode=1;}
  finally {await pool.end();}
}
