import {inTransaction} from './transaction.js';
import {setTimeout as delay} from 'node:timers/promises';
import {lockCatalogAndPdfFiles} from './catalog.js';
import {collectLatexSourcePaced} from '../metadata.js';

async function nextWork(pool){
  return (await pool.query(`SELECT l.work_id,(SELECT value FROM work_identifiers WHERE work_id=l.work_id AND kind='arxiv' ORDER BY value LIMIT 1) AS arxiv_id
    FROM (SELECT DISTINCT COALESCE(v.work_id,i.work_id) AS work_id FROM library_items i LEFT JOIN versions v ON v.id=i.version_id WHERE i.deleted_at IS NULL) l
    LEFT JOIN work_sources s ON s.work_id=l.work_id
    WHERE EXISTS (SELECT 1 FROM work_identifiers WHERE work_id=l.work_id AND kind='arxiv')
      AND NOT EXISTS (SELECT 1 FROM versions v WHERE v.work_id=l.work_id AND v.source_text<>'')
      AND (s.work_id IS NULL OR (s.status='pending' AND s.observed_at<now()-interval '1 hour'))
    ORDER BY s.work_id IS NOT NULL,l.work_id LIMIT 1`)).rows[0];
}

async function save(pool,work,status,body=''){
  await inTransaction(pool,async client=>{
    await lockCatalogAndPdfFiles(client);
    await client.query(`INSERT INTO work_sources(work_id,arxiv_id,status,body,observed_at) SELECT $1,$2,$3,$4,now() WHERE EXISTS (SELECT 1 FROM works WHERE id=$1)
      ON CONFLICT (work_id) DO UPDATE SET arxiv_id=$2,status=$3,body=$4,observed_at=now()`,[work.work_id,work.arxiv_id,status,body]);
  });
}

export async function runSourceOnce(pool,{fetchSource=collectLatexSourcePaced}={}){
  const work=await nextWork(pool);
  if(!work)return {status:'idle'};
  try{
    const body=(await fetchSource(work.arxiv_id)).replaceAll('\0','');
    await save(pool,work,body?'available':'unavailable',body);
    return {status:'worked'};
  }catch(error){
    if(error.code==='ERR_BUFFER_TOO_LARGE'){await save(pool,work,'too_large');return {status:'worked'};}
    await save(pool,work,'pending');
    if(error.code==='HTTP_429'||/^HTTP_5\d\d$/.test(error.code||''))return {status:'retry',retryAfterMs:Math.max(60000,Math.min(error.retryAfterMs??3600000,6*3600000))};
    throw error;
  }
}

export function startSourceCollection(pool,{fetchSource=collectLatexSourcePaced,wait=delay}={}){
  let stopped=false;
  (async()=>{
    while(!stopped){
      let result={status:'failed'};
      try{result=await runSourceOnce(pool,{fetchSource});}catch(error){console.error('arXiv source collection failed:',error.code||error.name);}
      await wait(result.status==='retry'?result.retryAfterMs:result.status==='worked'?10000:result.status==='idle'?120000:600000);
    }
  })();
  return ()=>{stopped=true;};
}
