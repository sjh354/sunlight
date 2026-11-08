import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import pg from 'pg';
import {ingestVerified,runHarvest} from '../scripts/run-catalog-keyless.mjs';
import {collectSources} from '../server/db/load-catalog-sources.js';

const url=process.env.SUNLIGHT_TEST_POSTGRES;
test('keyless ingest preserves existing identity and records reference edges',{skip:!url},async()=>{
 const name=`sunlight_harvest_${process.pid}`,admin=new pg.Client({connectionString:url}),target=new URL(url);target.pathname=`/${name}`;let pool;
 try{
  await admin.connect();await admin.query(`CREATE DATABASE "${name}"`);pool=new pg.Pool({connectionString:target.href});
  await pool.query(readFileSync(new URL('../server/db/catalog-migration.sql',import.meta.url),'utf8'));
  const base={openalex_id:'https://openalex.org/W1',verified_arxiv_id:'1706.03762',identity_status:'verified_title',title:'A',citation_count:500,references:['https://openalex.org/W3']};
  await ingestVerified(pool,[base]);await ingestVerified(pool,[base]);
  await ingestVerified(pool,[{...base,openalex_id:'https://openalex.org/W2'}]);
  assert.equal(Number((await pool.query('SELECT count(*) FROM catalog_entries')).rows[0].count),1);
  assert.equal(Number((await pool.query('SELECT count(*) FROM catalog_references')).rows[0].count),1);
  assert.equal((await pool.query('SELECT payload->>\'identity_status\' AS status FROM catalog_pending')).rows[0].status,'duplicate_arxiv_id');
  await ingestVerified(pool,[{...base,openalex_id:'https://openalex.org/W5',verified_arxiv_id:'1706.03763'}]);
  assert.deepEqual(await collectSources(pool,{allowedIds:['https://openalex.org/W5'],fetchSource:async()=> 'sample',pause:async()=>{}}),{done:1,failed:0});
  assert.equal((await pool.query("SELECT source_status FROM catalog_entries WHERE openalex_id='https://openalex.org/W1'")).rows[0].source_status,'pending');
  await pool.query("INSERT INTO catalog_related_works(openalex_id,payload,common_citations) VALUES ('https://openalex.org/W4','{}',5)");
  assert.equal(Number((await pool.query('SELECT count(*) FROM catalog_related_works')).rows[0].count),1);
 }finally{await pool?.end();await admin.query(`DROP DATABASE IF EXISTS "${name}"`).catch(()=>{});await admin.end().catch(()=>{})}
});

test('keyless workflow stores seeds and one-depth common metadata end to end',{skip:!url},async()=>{
 const name=`sunlight_workflow_${process.pid}`,admin=new pg.Client({connectionString:url}),target=new URL(url);target.pathname=`/${name}`;
 const dir=await mkdtemp(join(tmpdir(),'sunlight-workflow-'));let pool;
 try{
  await admin.connect();await admin.query(`CREATE DATABASE "${name}"`);pool=new pg.Pool({connectionString:target.href,max:5});
  await pool.query(readFileSync(new URL('../server/db/catalog-migration.sql',import.meta.url),'utf8'));
  const works=Array.from({length:5},(_,i)=>({id:`https://openalex.org/W${i+1}`,publication_year:2020,cited_by_count:500,title:`Paper ${i}`,doi:null,referenced_works:['https://openalex.org/W100'],locations:[{source:{id:'https://openalex.org/S4306400194'},landing_page_url:`https://arxiv.org/abs/2001.0000${i+1}`}]}));
  const fetcher=async url=>{
   const p=url.searchParams;if(p.has('group_by'))return Response.json({meta:{count:5},group_by:[{key:'2020',count:5}]});
   if(p.get('filter').startsWith('ids.openalex:'))return Response.json({results:[{id:'https://openalex.org/W100',title:'Common',cited_by_count:30,locations:[],referenced_works:[]}]});
   return Response.json({meta:{count:5},results:works});
  };
  const resolver=async rows=>rows.map(row=>({...row,verified_arxiv_id:row.arxiv_ids[0],identity_status:'verified_title'}));
  await runHarvest({directory:dir,pool,fetcher,resolver,pause:async()=>{},sourceFetcher:async()=> 'text'});
  assert.equal(Number((await pool.query("SELECT count(*) FROM catalog_entries WHERE source_status='available'")).rows[0].count),5);
  const result=await pool.query('SELECT openalex_id,common_citations FROM catalog_related_works');
  assert.deepEqual(result.rows,[{openalex_id:'https://openalex.org/W100',common_citations:5}]);
 }finally{await pool?.end();await admin.query(`DROP DATABASE IF EXISTS "${name}"`).catch(()=>{});await admin.end().catch(()=>{});await rm(dir,{recursive:true,force:true})}
});

test('OpenAlex graph stores edges without arXiv identities and can be resumed',{skip:!url},async()=>{
 const {ingestGraph}=await import('../scripts/load-openalex-graph.mjs');
 const name=`sunlight_graph_${process.pid}`,admin=new pg.Client({connectionString:url}),target=new URL(url);target.pathname=`/${name}`;let pool;
 try{
  await admin.connect();await admin.query(`CREATE DATABASE "${name}"`);pool=new pg.Pool({connectionString:target.href});
  await pool.query(readFileSync(new URL('../server/db/catalog-migration.sql',import.meta.url),'utf8'));
  const works=[{id:'https://openalex.org/W1',title:'One',cited_by_count:500,referenced_works:['https://openalex.org/W2','https://openalex.org/W2']}];
  await ingestGraph(pool,works);await ingestGraph(pool,works);
  assert.equal((await pool.query('SELECT count(*)::int n FROM catalog_graph_references')).rows[0].n,1);
  assert.equal((await pool.query('SELECT count(*)::int n FROM catalog_entries')).rows[0].n,0);
  await assert.rejects(ingestGraph(pool,[...works,{id:'invalid'}]));
  assert.equal((await pool.query('SELECT count(*)::int n FROM catalog_graph_works')).rows[0].n,1);
 }finally{await pool?.end();await admin.query(`DROP DATABASE IF EXISTS "${name}"`).catch(()=>{});await admin.end().catch(()=>{})}
});
