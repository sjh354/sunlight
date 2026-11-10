import {setTimeout as delay} from 'node:timers/promises';
import {lockCatalog,saveOpenAlexWork} from './catalog.js';

const doiPattern=/^10\.\d{4,9}\/[-._;()/:a-z0-9]+$/i;
const openalexId=/^https:\/\/openalex\.org\/W\d+$/;
const valid=work=>openalexId.test(work?.id||'')&&Number.isSafeInteger(work.cited_by_count)&&work.cited_by_count>=0&&
  Array.isArray(work.referenced_works)&&work.referenced_works.every(id=>openalexId.test(id));

async function lookup(fetcher,doi) {
  const response=await fetcher(`https://api.openalex.org/works/doi:${encodeURIComponent(doi)}?select=id,title,doi,cited_by_count,referenced_works`,{signal:AbortSignal.timeout(30000),redirect:'error'});
  if(response.status===404)return null;
  if(!response.ok)throw Error(`OpenAlex HTTP ${response.status}`);
  const work=await response.json();
  if(!valid(work))throw Error('Invalid OpenAlex response');
  return work;
}

// Links one uploaded work to OpenAlex by an exact DOI or arXiv DOI lookup.
// Returns false when no job is due. Network calls run outside any transaction.
export async function runEnrichmentOnce(pool,{fetcher=fetch}={}) {
  const job=(await pool.query(`UPDATE enrichment_jobs SET status='running',attempts=attempts+1,updated_at=now()
    WHERE work_id=(SELECT work_id FROM enrichment_jobs WHERE (status='pending' AND next_run_at<=now()) OR (status='running' AND updated_at<now()-interval '10 minutes')
      ORDER BY next_run_at LIMIT 1 FOR UPDATE SKIP LOCKED) RETURNING work_id`)).rows[0];
  if(!job)return false;
  const ids=(await pool.query('SELECT kind,value FROM work_identifiers WHERE work_id=$1 ORDER BY kind,value',[job.work_id])).rows;
  const dois=[...ids.filter(x=>x.kind==='doi').map(x=>x.value),...ids.filter(x=>x.kind==='arxiv').map(x=>`10.48550/arxiv.${x.value}`)].filter(x=>doiPattern.test(x));
  let found=null,failure=null;
  const status=ids.some(x=>x.kind==='openalex')?'done':dois.length?'not_found':'no_identifier';
  if(status==='not_found')try{for(const doi of dois)if((found=await lookup(fetcher,doi)))break}catch(error){failure=error}
  const client=await pool.connect();
  try {
    await client.query('BEGIN');await lockCatalog(client);
    // An upload may have merged this work away while OpenAlex was being asked.
    if((await client.query("SELECT 1 FROM enrichment_jobs WHERE work_id=$1 AND status='running'",[job.work_id])).rowCount) {
      if(found)await saveOpenAlexWork(client,found,{workId:job.work_id});
      if(found||status==='done')await client.query('DELETE FROM enrichment_jobs WHERE work_id=$1',[job.work_id]);
      else if(failure)await client.query(`UPDATE enrichment_jobs SET status=CASE WHEN attempts>=5 THEN 'failed' ELSE 'pending' END,
        next_run_at=now()+make_interval(mins=>power(2,attempts)::int),last_error=$2,updated_at=now() WHERE work_id=$1`,[job.work_id,String(failure.message).slice(0,200)]);
      else await client.query('UPDATE enrichment_jobs SET status=$2,updated_at=now() WHERE work_id=$1',[job.work_id,status]);
    }
    await client.query('COMMIT');
  } catch(error) {await client.query('ROLLBACK');throw error;} finally {client.release();}
  return true;
}

// Processes jobs one at a time, at most about one per second.
export function startEnrichment(pool,{fetcher=fetch,pause=delay}={}) {
  let stopped=false;
  (async()=>{
    while(!stopped) {
      let worked=false;
      try {worked=await runEnrichmentOnce(pool,{fetcher});} catch(error) {console.error('enrichment failed:',error.code||error.name);}
      await pause(worked?1000:30000);
    }
  })();
  return ()=>{stopped=true;};
}
