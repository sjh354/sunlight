import test from 'node:test';
import assert from 'node:assert/strict';
import pg from 'pg';
import {applySchema} from '../server/db/schema.js';
import {lockCatalog,saveOpenAlexWork} from '../server/db/catalog.js';
import {DAILY_REQUESTS,metadataStatus,pickMetadata,runMetadataOnce} from '../server/db/work-metadata.js';
import {openalexUrl} from '../server/openalex.js';

const W=n=>`https://openalex.org/W${n}`;
const sample=(n,extra={})=>({id:W(n),cited_by_count:100+n,publication_year:2017,publication_date:'2017-06-12',type:'preprint',language:'en',
  primary_location:{source:{display_name:'arXiv (Cornell University)',type:'repository'}},
  locations:[{source:{display_name:'arXiv (Cornell University)',type:'repository'}},{source:{display_name:'Neural Information Processing Systems',type:'conference'}}],
  authorships:Array.from({length:25},(_,i)=>({author:{display_name:`Author ${i}`,orcid:i?null:'https://orcid.org/0000-0001'},institutions:[{display_name:'Google',country_code:'US',ror:'https://ror.org/00njsd438'}]})),
  primary_topic:{display_name:'NLP',subfield:{display_name:'AI'},field:{display_name:'CS'},domain:{display_name:'Physical Sciences'}},
  keywords:[{display_name:'transformer'}],abstract_inverted_index:{attention:[1],Dominant:[0],models:[2]},
  counts_by_year:[{year:2025,cited_by_count:5},{year:2024,cited_by_count:3}],fwci:null,citation_normalized_percentile:{value:.99},
  open_access:{oa_url:'https://arxiv.org/pdf/1706.03762'},is_retracted:false,...extra});

test('metadata keeps the useful fields and prefers a conference over arXiv',()=>{
  const m=pickMetadata(sample(1));
  assert.equal(m.venue,'Neural Information Processing Systems');
  assert.equal(m.authors.length,20);assert.equal(m.author_count,25);assert.equal(m.authors[0].orcid,'0000-0001');
  assert.deepEqual(m.authors[0].institutions,[{name:'Google',country:'US',ror:'00njsd438'}]);
  assert.equal(m.abstract,'Dominant attention models');
  assert.deepEqual(m.counts_by_year,[{year:2024,count:3},{year:2025,count:5}]);
  assert.equal(m.citation_percentile,.99);assert.equal(m.fwci,null);assert.equal(m.topic.field,'CS');
  assert.equal(pickMetadata(sample(2,{locations:[]})).venue,'arXiv (Cornell University)');
});

test('OpenAlex requests carry the API key only when one is configured',()=>{
  const address='https://api.openalex.org/works?filter=openalex:W1|W2&select=id';
  const saved=process.env.OPENALEX_API_KEY;
  try{
    delete process.env.OPENALEX_API_KEY;assert.equal(openalexUrl(address),address);
    process.env.OPENALEX_API_KEY='test-key';const keyed=new URL(openalexUrl(address));
    assert.equal(keyed.searchParams.get('api_key'),'test-key');assert.equal(keyed.searchParams.get('filter'),'openalex:W1|W2');
  }finally{if(saved===undefined)delete process.env.OPENALEX_API_KEY;else process.env.OPENALEX_API_KEY=saved}
});

const url=process.env.SUNLIGHT_TEST_POSTGRES;
test('metadata collection fills new works first, spreads refreshes and respects the daily budget',{skip:!url},async()=>{
  const name=`sunlight_metadata_${process.pid}`,admin=new pg.Client({connectionString:url}),target=new URL(url);target.pathname=`/${name}`;
  let pool;
  try{
    await admin.connect();await admin.query(`CREATE DATABASE "${name}"`);pool=new pg.Pool({connectionString:target.href});await applySchema(pool);
    const ids={};
    for(const n of [1,2,3]){const c=await pool.connect();try{await c.query('BEGIN');await lockCatalog(c);ids[n]=await saveOpenAlexWork(c,{id:W(n),title:`Work ${n}`,cited_by_count:1,referenced_works:[]});await c.query('COMMIT')}finally{c.release()}}
    const requests=[];let reply=()=>new Response(JSON.stringify({results:[sample(1),sample(2)]}),{headers:{'x-ratelimit-limit':'1000','x-ratelimit-remaining':'900','x-ratelimit-reset':'3600'}});
    const fetcher=async address=>{requests.push(String(address));return reply()};
    const row=async n=>(await pool.query("SELECT status,venue,author_count,extract(epoch FROM next_refresh_at-now())/86400 AS wait FROM work_metadata WHERE work_id=$1",[ids[n]])).rows[0];
    const days=Number;

    assert.equal(await runMetadataOnce(pool,{fetcher}),'worked');
    assert.equal(requests.length,1);assert.match(requests[0],/filter=openalex:W\d+\|W\d+\|W\d+&select=/);
    const first=await row(1);assert.equal(first.status,'ok');assert.equal(first.venue,'Neural Information Processing Systems');assert.equal(first.author_count,25);
    assert.ok(days(first.wait)>=14.9&&days(first.wait)<=45,'first refresh is spread over 15–45 days');
    assert.equal((await row(3)).status,'missing');
    assert.equal((await pool.query('SELECT citation_count FROM works WHERE id=$1',[ids[1]])).rows[0].citation_count,101);
    assert.equal(await runMetadataOnce(pool,{fetcher}),'idle');assert.equal(requests.length,1);

    // A due work is refreshed 30 days ahead; works without metadata would have come first.
    await pool.query("UPDATE work_metadata SET next_refresh_at=now()-interval '1 day' WHERE work_id=$1",[ids[1]]);
    reply=()=>new Response(JSON.stringify({results:[sample(1)]}),{headers:{'x-ratelimit-limit':'1000','x-ratelimit-remaining':'100','x-ratelimit-reset':'7200'}});
    assert.equal(await runMetadataOnce(pool,{fetcher}),'limited','stops when less than a fifth of the shared budget remains');
    assert.ok(Math.abs(days((await row(1)).wait)-30)<.01);
    await pool.query("UPDATE work_metadata SET next_refresh_at=now()-interval '1 day' WHERE work_id=$1",[ids[2]]);
    assert.equal(await runMetadataOnce(pool,{fetcher}),'limited');assert.equal(requests.length,2,'paused until the budget resets');

    // The daily cap applies even when OpenAlex has budget left; a 429 pauses as well.
    await pool.query("UPDATE metadata_usage SET paused_until=NULL,requests=$1",[DAILY_REQUESTS]);
    assert.equal(await runMetadataOnce(pool,{fetcher}),'limited');assert.equal(requests.length,2);
    await pool.query('UPDATE metadata_usage SET requests=0');
    reply=()=>new Response('{}',{status:429,headers:{'retry-after':'120'}});
    assert.equal(await runMetadataOnce(pool,{fetcher}),'limited');assert.equal(await runMetadataOnce(pool,{fetcher}),'limited');assert.equal(requests.length,3);

    const status=await metadataStatus(pool);
    assert.deepEqual([status.works,status.collected,status.missing,status.today.limit,status.today.paused],[3,2,1,DAILY_REQUESTS,true]);
  }finally{await pool?.end();await admin.query(`DROP DATABASE IF EXISTS "${name}"`).catch(()=>{});await admin.end();}
});
