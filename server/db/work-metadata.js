import {setTimeout as delay} from 'node:timers/promises';
import {lockCatalog} from './catalog.js';
import {getLibraryItem,paperInfo} from './paper-routes.js';
import {openalexKey,openalexUrl} from '../openalex.js';

// OpenAlex metadata for shared works. Requests go out one at a time, 100 works each.
// Without OPENALEX_API_KEY the keyless budget (about 1,000 list requests a day) is shared by everything on the
// server's address, so the worker uses at most DAILY_REQUESTS of it. A free key has about 10,000 a day and the
// worker uses at most KEYED_DAILY_REQUESTS. Either way it stops for the day when less than a fifth remains.
export const FIELDS='id,cited_by_count,publication_year,publication_date,type,language,primary_location,locations,authorships,primary_topic,keywords,abstract_inverted_index,counts_by_year,fwci,citation_normalized_percentile,open_access,is_retracted';
export const DAILY_REQUESTS=400,KEYED_DAILY_REQUESTS=2000,BATCH=100;
const dailyRequests=()=>openalexKey()?KEYED_DAILY_REQUESTS:DAILY_REQUESTS;
const openalexId=/^https:\/\/openalex\.org\/W\d+$/;
const text=(value,max)=>typeof value==='string'&&value.trim()?value.trim().slice(0,max):null;
const number=value=>typeof value==='number'&&Number.isFinite(value)?value:null;

// OpenAlex sends abstracts as word → positions.
export function abstractText(index){
  if(!index||typeof index!=='object')return '';
  const words=[];
  for(const [word,positions] of Object.entries(index))if(Array.isArray(positions))for(const at of positions)if(Number.isSafeInteger(at)&&at>=0&&at<5000)words[at]=word;
  return words.filter(Boolean).join(' ').slice(0,8000);
}

// arXiv and other repositories are used only when no journal or conference is known.
export function venueOf(work){
  const sources=[work.primary_location,...(Array.isArray(work.locations)?work.locations:[])].map(l=>l?.source).filter(s=>text(s?.display_name,300));
  return text((sources.find(s=>s.type!=='repository')||sources[0])?.display_name,300);
}

export function pickMetadata(work){
  const authorships=Array.isArray(work.authorships)?work.authorships:[],topic=work.primary_topic,percentile=number(work.citation_normalized_percentile?.value);
  return {
    publication_year:Number.isSafeInteger(work.publication_year)?work.publication_year:null,
    publication_date:/^\d{4}-\d{2}-\d{2}$/.test(work.publication_date||'')?work.publication_date:null,
    work_type:text(work.type,50),language:text(work.language,20),venue:venueOf(work),
    // Large collaborations list hundreds of authors; the first 20 and the total are kept.
    authors:authorships.slice(0,20).map(a=>({name:text(a.author?.display_name,200)||'',orcid:text(a.author?.orcid?.replace('https://orcid.org/',''),40),
      institutions:(Array.isArray(a.institutions)?a.institutions:[]).slice(0,3).map(i=>({name:text(i.display_name,300)||'',country:text(i.country_code,4),ror:text(i.ror?.replace('https://ror.org/',''),20)})).filter(i=>i.name)})),
    author_count:authorships.length,
    topic:text(topic?.display_name,200)?{name:text(topic.display_name,200),subfield:text(topic.subfield?.display_name,200),field:text(topic.field?.display_name,200),domain:text(topic.domain?.display_name,200)}:null,
    keywords:(Array.isArray(work.keywords)?work.keywords:[]).map(k=>text(k?.display_name,100)).filter(Boolean).slice(0,10),
    abstract:abstractText(work.abstract_inverted_index),
    counts_by_year:(Array.isArray(work.counts_by_year)?work.counts_by_year:[]).filter(c=>Number.isSafeInteger(c?.year)&&Number.isSafeInteger(c?.cited_by_count)).map(c=>({year:c.year,count:c.cited_by_count})).sort((a,b)=>a.year-b.year),
    fwci:number(work.fwci),citation_percentile:percentile==null?null:Math.max(0,Math.min(1,percentile)),
    oa_url:/^https?:\/\//.test(work.open_access?.oa_url||'')?work.open_access.oa_url.slice(0,1000):null,
    is_retracted:work.is_retracted===true,
  };
}

const today="(now() AT TIME ZONE 'UTC')::date";
async function usage(pool){
  await pool.query(`INSERT INTO metadata_usage(day) VALUES(${today}) ON CONFLICT DO NOTHING`);
  return (await pool.query(`SELECT requests,works,paused_until>now() AS paused FROM metadata_usage WHERE day=${today}`)).rows[0];
}
const pause=(pool,seconds)=>pool.query(`UPDATE metadata_usage SET paused_until=now()+$1*interval '1 second' WHERE day=${today}`,[Math.max(60,Math.min(seconds,26*3600))]);

// Collects one batch. Works without metadata come first, then refreshes oldest first.
// Returns 'worked', 'idle' (nothing due) or 'limited' (daily cap or OpenAlex budget reached).
export async function runMetadataOnce(pool,{fetcher=fetch}={}){
  const used=await usage(pool);
  if(used.paused||used.requests>=dailyRequests())return 'limited';
  const rows=(await pool.query(`SELECT * FROM (SELECT DISTINCT ON (wi.work_id) wi.work_id,wi.value AS openalex_id,m.next_refresh_at FROM work_identifiers wi LEFT JOIN work_metadata m ON m.work_id=wi.work_id
    WHERE wi.kind='openalex' AND (m.work_id IS NULL OR m.next_refresh_at<=now()) ORDER BY wi.work_id,wi.value) due
    ORDER BY next_refresh_at NULLS FIRST,work_id LIMIT $1`,[BATCH])).rows.filter(r=>openalexId.test(r.openalex_id));
  if(!rows.length)return 'idle';
  await pool.query(`UPDATE metadata_usage SET requests=requests+1,last_run_at=now() WHERE day=${today}`);
  const url=`https://api.openalex.org/works?filter=openalex:${rows.map(r=>r.openalex_id.split('/').pop()).join('|')}&select=${FIELDS}&per-page=${BATCH}`;
  const response=await fetcher(openalexUrl(url),{signal:AbortSignal.timeout(60000),redirect:'error'});
  const header=name=>Number(response.headers.get(name));
  if(response.status===429){await pause(pool,header('retry-after')||header('x-ratelimit-reset')||3600);return 'limited';}
  if(!response.ok)throw Error(`OpenAlex HTTP ${response.status}`);
  const data=await response.json();
  if(!Array.isArray(data?.results))throw Error('Invalid OpenAlex response');
  const found=new Map(data.results.filter(w=>openalexId.test(w?.id||'')).map(w=>[w.id,w]));
  const client=await pool.connect();
  try{
    // The registry lock keeps a merge from removing a work while its metadata is written.
    await client.query('BEGIN');await lockCatalog(client);
    for(const row of rows){
      if(!(await client.query('SELECT 1 FROM works WHERE id=$1',[row.work_id])).rowCount)continue;
      const work=found.get(row.openalex_id);
      // First fetches spread their first refresh over 15–45 days so a bulk fill does not come due all at once.
      const next=`CASE WHEN EXISTS (SELECT 1 FROM work_metadata WHERE work_id=$1) THEN now()+interval '30 days' ELSE now()+interval '15 days'+random()*interval '30 days' END`;
      if(!work){await client.query(`INSERT INTO work_metadata(work_id,status,next_refresh_at) VALUES($1,'missing',${next}) ON CONFLICT (work_id) DO UPDATE SET next_refresh_at=now()+interval '30 days'`,[row.work_id]);continue;}
      const m=pickMetadata(work);
      await client.query(`INSERT INTO work_metadata(work_id,status,publication_year,publication_date,work_type,language,venue,authors,author_count,topic,keywords,abstract,counts_by_year,fwci,citation_percentile,oa_url,is_retracted,fetched_at,next_refresh_at)
        VALUES($1,'ok',$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,now(),${next})
        ON CONFLICT (work_id) DO UPDATE SET status='ok',publication_year=$2,publication_date=$3,work_type=$4,language=$5,venue=$6,authors=$7,author_count=$8,topic=$9,keywords=$10,abstract=$11,counts_by_year=$12,
          fwci=$13,citation_percentile=$14,oa_url=$15,is_retracted=$16,fetched_at=now(),next_refresh_at=now()+interval '30 days'`,
        [row.work_id,m.publication_year,m.publication_date,m.work_type,m.language,m.venue,JSON.stringify(m.authors),m.author_count,m.topic&&JSON.stringify(m.topic),JSON.stringify(m.keywords),m.abstract,JSON.stringify(m.counts_by_year),m.fwci,m.citation_percentile,m.oa_url,m.is_retracted]);
      if(Number.isSafeInteger(work.cited_by_count)&&work.cited_by_count>=0)await client.query('UPDATE works SET citation_count=$2,observed_at=now() WHERE id=$1',[row.work_id,work.cited_by_count]);
    }
    await client.query(`UPDATE metadata_usage SET works=works+$1 WHERE day=${today}`,[rows.length]);
    await client.query('COMMIT');
  }catch(error){await client.query('ROLLBACK');throw error}finally{client.release()}
  // Stop for the day when the shared keyless budget runs low.
  const limit=header('x-ratelimit-limit'),remaining=header('x-ratelimit-remaining');
  if(limit>0&&Number.isFinite(remaining)&&remaining<limit*.2){await pause(pool,header('x-ratelimit-reset')||3600);return 'limited';}
  return 'worked';
}

export function startMetadataCollection(pool,{fetcher=fetch,wait=delay}={}){
  let stopped=false;
  (async()=>{
    while(!stopped){
      let result='failed';
      try{result=await runMetadataOnce(pool,{fetcher});}catch(error){console.error('metadata collection failed:',error.code||error.message);}
      await wait(result==='worked'?3000:result==='failed'?300000:result==='idle'?120000:600000);
    }
  })();
  return ()=>{stopped=true;};
}

let cached=null;
// Public progress numbers only; cached for a minute because the address needs no login.
export async function metadataStatus(pool){
  if(cached&&cached.at>Date.now()-60000)return cached.value;
  const counts=(await pool.query(`SELECT (SELECT count(DISTINCT work_id) FROM work_identifiers WHERE kind='openalex')::int AS works,
    count(*) FILTER (WHERE status='ok')::int AS collected,count(*) FILTER (WHERE status='missing')::int AS missing,
    count(*) FILTER (WHERE next_refresh_at<=now())::int AS due,max(fetched_at) AS last_fetched_at FROM work_metadata`)).rows[0];
  const day=(await pool.query(`SELECT requests,works,paused_until>now() AS paused,last_run_at FROM metadata_usage WHERE day=${today}`)).rows[0];
  const value={...counts,today:{requests:day?.requests||0,limit:dailyRequests(),works:day?.works||0,paused:Boolean(day?.paused)},last_run_at:day?.last_run_at||null};
  cached={at:Date.now(),value};
  return value;
}

const shown=`status,publication_year,publication_date,work_type,language,venue,authors,author_count,topic,keywords,abstract,counts_by_year,fwci,citation_percentile,oa_url,is_retracted,fetched_at`;
const aclAbstracts=new Map();
async function aclAbstract(doi){
  const match=String(doi||'').match(/^10\.18653\/v1\/([a-z0-9-]+)$/i);if(!match)return '';
  const key=match[1].toUpperCase(),cached=aclAbstracts.get(key);if(cached&&cached.until>Date.now())return cached.text;
  try{
    const response=await fetch(`https://aclanthology.org/${key}/`,{signal:AbortSignal.timeout(5000),redirect:'error'});if(!response.ok)return '';
    const html=(await response.text()).slice(0,500000),content=html.match(/class="card-body acl-abstract"[^>]*>[\s\S]*?<span>([\s\S]*?)<\/span>/i)?.[1]||'';
    const text=content.replace(/<[^>]*>/g,' ').replace(/&(?:amp|lt|gt|quot|#39);/g,c=>({'&amp;':'&','&lt;':'<','&gt;':'>','&quot;':'"','&#39;':"'"}[c])).replace(/\s+/g,' ').trim().slice(0,8000);
    aclAbstracts.set(key,{text,until:Date.now()+86400000});return text;
  }catch{return ''}
}
async function metadataOf(pool,workId){
  const row=workId&&(await pool.query(`SELECT ${shown} FROM work_metadata WHERE work_id=$1`,[workId])).rows[0];
  if(row?.status!=='ok')return null;
  const first=row.authors?.[0]?.name;
  if(first&&row.abstract?.toLowerCase().startsWith(first.toLowerCase())&&row.abstract.length<400){
    // ACL's own publication page supplies the abstract when OpenAlex stores a citation instead.
    const doi=(await pool.query("SELECT value FROM work_identifiers WHERE work_id=$1 AND kind='doi' ORDER BY value LIMIT 1",[workId])).rows[0]?.value;
    row.abstract=await aclAbstract(doi);
  }
  return row;
}

export function publicMetadataRoutes(app,pool){
  app.get('/api/status/metadata',async(_req,res)=>{try{res.json(await metadataStatus(pool))}catch{res.sendStatus(503)}});
}

export function metadataRoutes(app,pool){
  app.get('/api/works/:id/metadata',async(req,res)=>{
    if(!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(req.params.id))return res.sendStatus(400);
    res.json({metadata:await metadataOf(pool,req.params.id)});
  });
  app.get('/api/papers/:id/metadata',async(req,res)=>{
    const paper=await getLibraryItem(pool,req.userId,req.params.id);if(!paper)return res.sendStatus(404);
    res.json({metadata:await metadataOf(pool,paper.work_id),info:await paperInfo(pool,paper)});
  });
}
