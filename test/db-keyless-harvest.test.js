import test from 'node:test';
import assert from 'node:assert/strict';

import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import pg from 'pg';
import {ingestVerified,runHarvest} from '../scripts/run-catalog-keyless.mjs';
import {collectSources} from '../server/db/load-catalog-sources.js';
import {applySchema} from '../server/db/schema.js';

const url=process.env.SUNLIGHT_TEST_POSTGRES;
test('keyless ingest preserves existing identity and records reference edges',{skip:!url},async()=>{
 const name=`sunlight_harvest_${process.pid}`,admin=new pg.Client({connectionString:url}),target=new URL(url);target.pathname=`/${name}`;let pool;
 try{
  await admin.connect();await admin.query(`CREATE DATABASE "${name}"`);pool=new pg.Pool({connectionString:target.href});
  await applySchema(pool);
  const base={openalex_id:'https://openalex.org/W1',verified_arxiv_id:'1706.03762',identity_status:'verified_title',title:'A',citation_count:500,references:['https://openalex.org/W3']};
  await ingestVerified(pool,[base]);await ingestVerified(pool,[base]);
  await ingestVerified(pool,[{...base,openalex_id:'https://openalex.org/W2'}]);
  const count=async(sql,args)=>Number((await pool.query(sql,args)).rows[0].count);
  assert.equal(await count("SELECT count(*) FROM work_identifiers WHERE kind='arxiv'"),1);
  assert.equal(await count('SELECT count(*) FROM pending_references'),2);
  assert.equal((await pool.query("SELECT payload->>'identity_status' AS status FROM identity_candidates")).rows[0].status,'duplicate_arxiv_id');
  await ingestVerified(pool,[{...base,openalex_id:'https://openalex.org/W5',verified_arxiv_id:'1706.03763'}]);
  assert.deepEqual(await collectSources(pool,{allowedIds:['https://openalex.org/W5'],fetchSource:async()=> 'sample',pause:async()=>{}}),{done:1,failed:0});
  const source=openalex=>pool.query("SELECT s.status FROM work_sources s JOIN work_identifiers wi ON wi.work_id=s.work_id AND wi.kind='openalex' WHERE wi.value=$1",[openalex]).then(r=>r.rows[0].status);
  assert.equal(await source('https://openalex.org/W1'),'pending');assert.equal(await source('https://openalex.org/W5'),'available');
  // A paper uploaded with only an arXiv ID becomes the verified OpenAlex work.
  await pool.query("INSERT INTO works(id,title) VALUES('00000000-0000-0000-0000-000000000001','upload')");
  await pool.query("INSERT INTO work_identifiers(kind,value,work_id) VALUES('arxiv','1901.00001','00000000-0000-0000-0000-000000000001')");
  await ingestVerified(pool,[{...base,openalex_id:'https://openalex.org/W6',verified_arxiv_id:'1901.00001'}]);
  assert.equal(await count("SELECT count(DISTINCT work_id) FROM work_identifiers WHERE value IN ('1901.00001','https://openalex.org/W6')"),1);
  assert.equal(await count("SELECT count(*) FROM works WHERE id='00000000-0000-0000-0000-000000000001'"),0);
 }finally{await pool?.end();await admin.query(`DROP DATABASE IF EXISTS "${name}"`).catch(()=>{});await admin.end().catch(()=>{})}
});

test('keyless workflow stores seeds and one-depth common metadata end to end',{skip:!url},async()=>{
 const name=`sunlight_workflow_${process.pid}`,admin=new pg.Client({connectionString:url}),target=new URL(url);target.pathname=`/${name}`;
 const dir=await mkdtemp(join(tmpdir(),'sunlight-workflow-'));let pool;
 try{
  await admin.connect();await admin.query(`CREATE DATABASE "${name}"`);pool=new pg.Pool({connectionString:target.href,max:5});
  await applySchema(pool);
  const works=Array.from({length:5},(_,i)=>({id:`https://openalex.org/W${i+1}`,publication_year:2020,cited_by_count:500,title:`Paper ${i}`,doi:null,referenced_works:['https://openalex.org/W100'],locations:[{source:{id:'https://openalex.org/S4306400194'},landing_page_url:`https://arxiv.org/abs/2001.0000${i+1}`}]}));
  const fetcher=async url=>{
   const p=url.searchParams;if(p.has('group_by'))return Response.json({meta:{count:5},group_by:[{key:'2020',count:5}]});
   if(p.get('filter').startsWith('ids.openalex:'))return Response.json({results:[{id:'https://openalex.org/W100',title:'Common',cited_by_count:30,locations:[],referenced_works:[]}]});
   return Response.json({meta:{count:5},results:works});
  };
  const resolver=async rows=>rows.map(row=>({...row,verified_arxiv_id:row.arxiv_ids[0],identity_status:'verified_title'}));
  await runHarvest({directory:dir,pool,fetcher,resolver,pause:async()=>{},sourceFetcher:async()=> 'text'});
  assert.equal(Number((await pool.query("SELECT count(*) FROM work_sources WHERE status='available'")).rows[0].count),5);
  const result=await pool.query("SELECT w.title,w.citation_count FROM works w JOIN work_identifiers wi ON wi.work_id=w.id WHERE wi.kind='openalex' AND wi.value='https://openalex.org/W100'");
  assert.deepEqual(result.rows,[{title:'Common',citation_count:30}]);
  // Every seed cited W100, so the waiting references became edges once its metadata arrived.
  assert.equal(Number((await pool.query('SELECT count(*) FROM citations')).rows[0].count),5);
 }finally{await pool?.end();await admin.query(`DROP DATABASE IF EXISTS "${name}"`).catch(()=>{});await admin.end().catch(()=>{});await rm(dir,{recursive:true,force:true})}
});

test('OpenAlex graph stores edges without arXiv identities and can be resumed',{skip:!url},async()=>{
 const {ingestGraph}=await import('../scripts/load-openalex-graph.mjs');
 const name=`sunlight_graph_${process.pid}`,admin=new pg.Client({connectionString:url}),target=new URL(url);target.pathname=`/${name}`;let pool;
 try{
  await admin.connect();await admin.query(`CREATE DATABASE "${name}"`);pool=new pg.Pool({connectionString:target.href});
  await applySchema(pool);
  const works=[{id:'https://openalex.org/W1',title:'One',cited_by_count:500,referenced_works:['https://openalex.org/W2','https://openalex.org/W2']}];
  await ingestGraph(pool,works);await ingestGraph(pool,works);
  const count=async sql=>(await pool.query(sql)).rows[0].n;
  assert.equal(await count('SELECT count(*)::int n FROM pending_references'),1);
  assert.equal(await count("SELECT count(*)::int n FROM work_identifiers WHERE kind='arxiv'"),0);
  await assert.rejects(ingestGraph(pool,[...works,{id:'invalid'}]));
  assert.equal(await count('SELECT count(*)::int n FROM works'),1);
  await ingestGraph(pool,[{id:'https://openalex.org/W2',title:'Two',cited_by_count:600,referenced_works:[]}]);
  assert.equal(await count('SELECT count(*)::int n FROM pending_references'),0);
  assert.equal(await count('SELECT count(*)::int n FROM citations'),1);
 }finally{await pool?.end();await admin.query(`DROP DATABASE IF EXISTS "${name}"`).catch(()=>{});await admin.end().catch(()=>{})}
});
