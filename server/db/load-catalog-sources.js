import 'dotenv/config';
import pg from 'pg';
import {setTimeout as delay} from 'node:timers/promises';
import {pathToFileURL} from 'node:url';
import {latexSource} from '../metadata.js';
export async function collectSources(pool,{fetchSource=latexSource,pause=delay,retryUnavailable=false}={}) {
  const rows=(await pool.query("SELECT openalex_id,arxiv_id FROM catalog_entries WHERE source_status='pending' OR ($1 AND source_status='unavailable') ORDER BY openalex_id",[retryUnavailable])).rows;
  let done=0,errors=0,failed=0;
  for(let i=0;i<rows.length;i+=4){
    const batch=rows.slice(i,i+4);
    const results=await Promise.all(batch.map(async row=>{
      try {
        const source=await fetchSource(row.arxiv_id,{bulk:true});
        await pool.query("UPDATE catalog_entries SET source_text=$2,source_status=$3 WHERE openalex_id=$1 AND (source_status='pending' OR ($4 AND source_status='unavailable'))",[row.openalex_id,source,source?'available':'unavailable',retryUnavailable]);
        return true;
      }catch(error){
        if(error.code==='ERR_BUFFER_TOO_LARGE'){
          await pool.query("UPDATE catalog_entries SET source_status='too_large' WHERE openalex_id=$1 AND (source_status='pending' OR ($2 AND source_status='unavailable'))",[row.openalex_id,retryUnavailable]);
          console.error('Source exceeds limit:',row.arxiv_id);return true;
        }
        console.error('Source fetch failed:',row.arxiv_id,error.name);return false;
      }
    }));
    done+=results.filter(Boolean).length;failed+=results.filter(ok=>!ok).length;
    errors=results.some(Boolean)?0:errors+1;
    if(errors>=5)throw Error('Too many consecutive fetch failures');
    if((i+4)%100===0)console.log(`Processed ${done}/${rows.length}`);
    await pause(1000);
  }
  console.log(`Processed ${done}/${rows.length}`);
  return {done,failed};
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
  if(!process.env.DATABASE_URL)throw Error('DATABASE_URL is required');
  const pool=new pg.Pool({connectionString:process.env.DATABASE_URL,max:4});
  try {const result=await collectSources(pool,{retryUnavailable:process.argv.includes('--retry-unavailable')});if(result.failed)process.exitCode=1;}
  finally {await pool.end();}
}
