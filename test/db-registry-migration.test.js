import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import pg from 'pg';

const url=process.env.SUNLIGHT_TEST_POSTGRES;
const sql=file=>readFileSync(new URL(`../server/db/${file}`,import.meta.url),'utf8');
const W=n=>`https://openalex.org/W${n}`;
test('registry migration copies the OpenAlex catalogue and links earlier uploads',{skip:!url},async()=>{
 const name=`sunlight_registry_${process.pid}`,admin=new pg.Client({connectionString:url}),target=new URL(url);target.pathname=`/${name}`;let db;
 try{
  await admin.connect();await admin.query(`CREATE DATABASE "${name}"`);db=new pg.Client({connectionString:target.href});await db.connect();
  await db.query(sql('schema.sql'));await db.query(sql('catalog-migration.sql'));
  const [user,upload,plain,version,item]=['00000000-0000-0000-0000-00000000000a','00000000-0000-0000-0000-00000000000b','00000000-0000-0000-0000-00000000000c','00000000-0000-0000-0000-00000000000d','00000000-0000-0000-0000-00000000000e'];
  await db.query("INSERT INTO users(id,google_sub_hash) VALUES($1,repeat('a',64))",[user]);
  await db.query("INSERT INTO works(id,title) VALUES($1,'uploaded'),($2,'')",[upload,plain]);
  await db.query("INSERT INTO work_identifiers(kind,value,work_id) VALUES('arxiv','1706.03762',$1)",[upload]);
  await db.query("INSERT INTO versions(id,work_id,pdf_hash,filename) VALUES($1,$2,'hash','hash.pdf')",[version,upload]);
  await db.query("INSERT INTO library_items(id,user_id,version_id,title) VALUES($1,$2,$3,'mine')",[item,user,version]);
  await db.query("INSERT INTO catalog_entries(openalex_id,arxiv_id,title,citation_count,source_text,source_status) VALUES($1,'1706.03762','Attention',1000,'tex','available')",[W(1)]);
  await db.query("INSERT INTO catalog_graph_works(openalex_id,title,citation_count) VALUES($1,'Attention',1000),($2,'Graph',600)",[W(1),W(2)]);
  await db.query('INSERT INTO catalog_graph_references(citing_id,cited_id) VALUES($2,$1),($1,$3)',[W(1),W(2),W(9)]);
  await db.query('INSERT INTO catalog_references(citing_id,cited_id) VALUES($1,$2)',[W(1),W(2)]);
  await db.query("INSERT INTO catalog_related_works(openalex_id,payload,common_citations) VALUES($1,$2,5),($3,$4,5)",[W(3),{id:W(3),title:'Common',cited_by_count:50,doi:'https://doi.org/10.5555/x'},W(5),{id:W(5),collection_status:'not_returned'}]);
  await db.query("INSERT INTO catalog_pending(openalex_id,payload) VALUES($1,'{\"identity_status\":\"unresolved\"}')",[W(4)]);
  await db.query('BEGIN');await db.query(sql('registry-migration.sql'));await db.query('COMMIT');
  const one=async(text,args)=>(await db.query(text,args)).rows[0];
  const workOf=async n=>(await one("SELECT work_id FROM work_identifiers WHERE kind='openalex' AND value=$1",[W(n)])).work_id;
  assert.equal(await workOf(1),upload);
  assert.deepEqual(await one('SELECT title,citation_count FROM works WHERE id=$1',[upload]),{title:'uploaded',citation_count:1000});
  assert.equal((await one('SELECT count(*)::int n FROM works')).n,4);
  assert.equal((await one("SELECT count(*)::int n FROM work_identifiers WHERE kind='openalex'")).n,3);
  assert.equal((await one("SELECT work_id FROM work_identifiers WHERE kind='doi' AND value='10.5555/x'")).work_id,await workOf(3));
  const edges=(await db.query('SELECT cited_work_id,citing_work_id FROM citations ORDER BY 1,2')).rows;
  assert.deepEqual(new Set(edges.map(e=>`${e.cited_work_id}|${e.citing_work_id}`)),new Set([`${upload}|${await workOf(2)}`,`${await workOf(2)}|${upload}`]));
  assert.deepEqual((await db.query('SELECT citing_work_id,cited_openalex_id FROM pending_references')).rows,[{citing_work_id:upload,cited_openalex_id:W(9)}]);
  assert.equal((await one('SELECT openalex_id FROM identity_candidates')).openalex_id,W(4));
  assert.deepEqual(await one('SELECT arxiv_id,status,body FROM work_sources WHERE work_id=$1',[upload]),{arxiv_id:'1706.03762',status:'available',body:'tex'});
  // Only the upload without any OpenAlex link waits for a lookup.
  assert.deepEqual((await db.query('SELECT work_id FROM enrichment_jobs')).rows,[{work_id:plain}]);
  assert.deepEqual(await one('SELECT version_id,work_id FROM library_items WHERE id=$1',[item]),{version_id:version,work_id:null});
  assert.equal((await one("SELECT origin FROM versions WHERE id=$1",[version])).origin,'upload');
  assert.equal((await one("SELECT count(*)::int n FROM pg_tables WHERE tablename LIKE 'registry_migration_%'")).n,0);
 }finally{await db?.end();await admin.query(`DROP DATABASE IF EXISTS "${name}"`).catch(()=>{});await admin.end().catch(()=>{})}
});
