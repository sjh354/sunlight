import {setTimeout as delay} from 'node:timers/promises';
import {lockCatalog} from './catalog.js';
import {latexSource} from '../metadata.js';

// 서재에 있고 arXiv ID가 확인됐지만 LaTeX 원문이 없는 논문 하나. 업로드 PDF는 원문 없이 저장되므로 여기서 채운다.
// 일시 오류로 남은 논문은 1시간 뒤 다시 고른다.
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
  const client=await pool.connect();
  try{
    // 병합으로 논문이 사라지는 중이면 저장하지 않는다.
    await client.query('BEGIN');await lockCatalog(client);
    await client.query(`INSERT INTO work_sources(work_id,arxiv_id,status,body,observed_at) SELECT $1,$2,$3,$4,now() WHERE EXISTS (SELECT 1 FROM works WHERE id=$1)
      ON CONFLICT (work_id) DO UPDATE SET arxiv_id=$2,status=$3,body=$4,observed_at=now()`,[work.work_id,work.arxiv_id,status,body]);
    await client.query('COMMIT');
  }catch(error){await client.query('ROLLBACK');throw error}finally{client.release()}
}

// 원문 하나를 받는다. 'worked', 'idle', 또는 arXiv가 쉬라고 하면 기다릴 밀리초를 돌려준다.
export async function runSourceOnce(pool,{fetchSource=latexSource}={}){
  const work=await nextWork(pool);
  if(!work)return 'idle';
  try{
    const body=(await fetchSource(work.arxiv_id,{bulk:true})).replaceAll('\0','');
    await save(pool,work,body?'available':'unavailable',body);
    return 'worked';
  }catch(error){
    if(error.code==='ERR_BUFFER_TOO_LARGE'){await save(pool,work,'too_large');return 'worked';}
    await save(pool,work,'pending');
    if(error.code==='HTTP_429'||/^HTTP_5\d\d$/.test(error.code||''))return Math.max(60000,Math.min(error.retryAfterMs??3600000,6*3600000));
    throw error;
  }
}

// arXiv 요청은 한 번에 하나씩, 10초 이상 간격으로 보낸다.
export function startSourceCollection(pool,{fetchSource=latexSource,wait=delay}={}){
  let stopped=false;
  (async()=>{
    while(!stopped){
      let result='failed';
      try{result=await runSourceOnce(pool,{fetchSource});}catch(error){console.error('arXiv source collection failed:',error.code||error.name);}
      await wait(typeof result==='number'?result:result==='worked'?10000:result==='idle'?120000:600000);
    }
  })();
  return ()=>{stopped=true;};
}
