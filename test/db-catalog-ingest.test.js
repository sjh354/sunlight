import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {spawnSync} from 'node:child_process';
import pg from 'pg';
import {applySchema} from '../server/db/schema.js';

const url=process.env.SUNLIGHT_TEST_POSTGRES;
test('catalogue import keeps reference edges and holds unresolved identities for review', {skip:!url}, async()=>{
  const root=mkdtempSync(join(tmpdir(),'sunlight-ingest-')), name=`sunlight_ingest_${process.pid}`;
  const admin=new pg.Client({connectionString:url}),target=new URL(url);target.pathname=`/${name}`;
  let db;
  try {
    await admin.connect();await admin.query(`CREATE DATABASE "${name}"`);
    db=new pg.Client({connectionString:target.href});await db.connect();
    await applySchema(db);
    const file=join(root,'catalog.jsonl');
    const row={openalex_id:'https://openalex.org/W1',verified_arxiv_id:'1706.03762',identity_status:'verified_title',title:'Test',citation_count:1000,references:['https://openalex.org/W2','https://openalex.org/W3']};
    writeFileSync(file,[row,{...row,openalex_id:'https://openalex.org/W4',identity_status:'unresolved'},
      {...row,openalex_id:'https://openalex.org/W5',verified_arxiv_id:'1706.03763',identity_status:'verified_doi'}].map(x=>JSON.stringify(x)).join('\n'));
    const run=()=>spawnSync(process.execPath,['server/db/load-catalog.js',file],{env:{...process.env,DATABASE_URL:target.href},encoding:'utf8'});
    assert.equal(run().status,0);assert.equal(run().status,0);
    const count=async sql=>(await db.query(sql)).rows[0].n;
    assert.equal(await count("SELECT count(*)::int AS n FROM work_identifiers WHERE kind='openalex'"),3);
    assert.equal(await count("SELECT count(*)::int AS n FROM work_identifiers WHERE kind='arxiv'"),2);
    // Unresolved identities still join the citation graph; only their arXiv link waits for review.
    assert.equal(await count('SELECT count(*)::int AS n FROM pending_references'),6);
    assert.equal(await count("SELECT count(*)::int AS n FROM identity_candidates WHERE openalex_id='https://openalex.org/W4'"),1);
    assert.equal(await count('SELECT count(*)::int AS n FROM identity_candidates'),1);
  }finally{await db?.end();await admin.query(`DROP DATABASE IF EXISTS "${name}"`).catch(()=>{});await admin.end().catch(()=>{});rmSync(root,{recursive:true,force:true});}
});
