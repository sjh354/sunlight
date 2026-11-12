import {setTimeout as delay} from 'node:timers/promises';
import {attachIdentifiers,lockCatalog,saveOpenAlexWork} from './catalog.js';
import {openalexUrl} from '../openalex.js';
import {arxivCandidate,normalizeTitle,paperHeader,retryAfterMs,verifyArxiv} from '../metadata.js';

const doiPattern=/^10\.\d{4,9}\/[-._;()/:a-z0-9]+$/i;
const openalexId=/^https:\/\/openalex\.org\/W\d+$/;
const valid=work=>openalexId.test(work?.id||'')&&Number.isSafeInteger(work.cited_by_count)&&work.cited_by_count>=0&&
  Array.isArray(work.referenced_works)&&work.referenced_works.every(id=>openalexId.test(id));

async function lookup(fetcher,doi) {
  const response=await fetcher(openalexUrl(`https://api.openalex.org/works/doi:${encodeURIComponent(doi)}?select=id,title,doi,cited_by_count,referenced_works`),{signal:AbortSignal.timeout(30000),redirect:'error'});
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

const words=value=>new Set(String(value||'').normalize('NFKD').toLowerCase().match(/[a-z]+/g)||[]);
// Sends only the title. A result is accepted when exactly one OpenAlex work has the same
// normalized title and an author surname printed in the first-page header.
async function searchTitle(fetcher,title,text) {
  const query=title.normalize('NFKD').replace(/[^\p{L}\p{N}]+/gu,' ').trim();
  const response=await fetcher(openalexUrl(`https://api.openalex.org/works?filter=title.search:${encodeURIComponent(query)}&select=id,title,doi,cited_by_count,referenced_works,authorships&per-page=10`),{signal:AbortSignal.timeout(30000),redirect:'error'});
  if(!response.ok)throw Object.assign(Error(`OpenAlex HTTP ${response.status}`),{retryAfterMs:retryAfterMs(response.headers.get('retry-after'))});
  const wanted=normalizeTitle(title),header=words(paperHeader(text));
  const matches=((await response.json()).results||[]).filter(work=>valid(work)&&normalizeTitle(work.title)===wanted&&
    (work.authorships||[]).some(a=>{const surname=[...words(a.author?.display_name)].at(-1);return surname?.length>=2&&header.has(surname)}));
  return new Set(matches.map(work=>work.id)).size===1?matches[0]:null;
}

// Confirms the arXiv ID printed in an upload, or else searches its PDF title in OpenAlex.
// Network calls run outside any transaction. A title not found yet is retried for a few days
// because new papers reach OpenAlex late.
export async function runIdentityOnce(pool,{fetcher=fetch}={}) {
  const job=(await pool.query(`UPDATE identity_jobs SET status='running',attempts=attempts+1,updated_at=now()
    WHERE work_id=(SELECT work_id FROM identity_jobs WHERE (status='pending' AND next_run_at<=now()) OR (status='running' AND updated_at<now()-interval '10 minutes')
      ORDER BY next_run_at LIMIT 1 FOR UPDATE SKIP LOCKED) RETURNING work_id,title,attempts`)).rows[0];
  if(!job)return false;
  const text=(await pool.query('SELECT extracted_text FROM versions WHERE work_id=$1 ORDER BY id LIMIT 1',[job.work_id])).rows[0]?.extracted_text||'';
  const candidate=arxivCandidate(text);
  let arxiv=null,work=null,failure=null;
  try {
    if(candidate)arxiv=await verifyArxiv(candidate,text,{fetcher});
    if(!arxiv&&job.title.length>=20)work=await searchTitle(fetcher,job.title,text);
  } catch(error) {failure=error;console.error('identity check failed:',job.work_id,error.code||error.message);}
  const client=await pool.connect();
  try {
    await client.query('BEGIN');await lockCatalog(client);
    // An upload may have merged this work away while the check was running.
    if((await client.query("SELECT 1 FROM identity_jobs WHERE work_id=$1 AND status='running'",[job.work_id])).rowCount) {
      if(arxiv)await attachIdentifiers(client,job.work_id,arxiv);
      else if(work) {
        const target=await saveOpenAlexWork(client,work,{workId:job.work_id});
        await client.query('DELETE FROM enrichment_jobs WHERE work_id=$1',[target]);
        await client.query('DELETE FROM identity_jobs WHERE work_id=$1',[job.work_id]);
      } else {
        const retry=failure||job.title.length>=20,wait=failure?Math.max(2**job.attempts*60000,failure.retryAfterMs||0):4**(job.attempts-1)*3600000;
        const status=!retry?'not_found':job.attempts<5?'pending':failure?'failed':'not_found';
        await client.query(`UPDATE identity_jobs SET status=$2,next_run_at=now()+$3*interval '1 millisecond',last_error=$4,updated_at=now() WHERE work_id=$1`,
          [job.work_id,status,wait,failure?String(failure.code||failure.message).slice(0,200):null]);
      }
    }
    await client.query('COMMIT');
  } catch(error) {await client.query('ROLLBACK');throw error;} finally {client.release();}
  return true;
}

// arXiv asks for at least three seconds between requests, so checks run one at a time.
export function startIdentityChecks(pool,{fetcher=fetch,pause=delay}={}) {
  let stopped=false;
  (async()=>{
    while(!stopped) {
      let worked=false;
      try {worked=await runIdentityOnce(pool,{fetcher});} catch(error) {console.error('identity worker failed:',error.code||error.name);}
      await pause(worked?3000:30000);
    }
  })();
  return ()=>{stopped=true;};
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
