import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import pg from 'pg';
import { addVersion } from '../server/db/catalog.js';
import {withPdfStore} from '../server/db/pdf-store.js';
import {applySchema} from '../server/db/schema.js';

const url=process.env.SUNLIGHT_TEST_POSTGRES;
test('catalog links works and preserves citation edges across merges', {skip:!url}, async()=>{
  const root=mkdtempSync(join(tmpdir(),'sunlight-catalog-pg-'));
  const name=`sunlight_catalog_${process.pid}`, admin=new pg.Client({connectionString:url});
  const target=new URL(url);target.pathname=`/${name}`;
  let pool;
  try {
    await admin.connect(); await admin.query(`CREATE DATABASE "${name}"`);
    pool=new pg.Pool({connectionString:target.href});
    await applySchema(pool);
    async function add(buffer,meta) {
      const path=join(root,`input-${randomUUID()}`);writeFileSync(path,buffer);
      return withPdfStore(pool,root,async(c,store)=>addVersion(c,await store.save(path),meta));
    }
    const a=await add('first',{title:'first',text:'References\n[1] Other doi:10.1234/other',doi:'10.1234/first'});
    const b=await add('second',{title:'second',text:'none',arxivId:'2401.12345v1'});
    assert.notEqual(a.work_id,b.work_id);
    await pool.query('INSERT INTO citations(cited_work_id,citing_work_id) VALUES ($1,$2)',[b.work_id,a.work_id]);
    const merged=await add('first',{title:'first',text:'References\n[1] Other doi:10.1234/other',doi:'10.1234/first',arxivId:'2401.12345v2'});
    assert.equal(merged.work_id,a.work_id);
    assert.equal((await pool.query('SELECT work_id FROM versions WHERE id=$1',[b.id])).rows[0].work_id,a.work_id);
    assert.equal(Number((await pool.query('SELECT count(*) FROM work_identifiers')).rows[0].count),2);
    assert.equal(Number((await pool.query('SELECT count(*) FROM citations WHERE citing_work_id=$1',[a.work_id])).rows[0].count),1);
    const [x,y]=await Promise.all([add('same',{title:'same'}),add('same',{title:'same'})]);
    assert.equal(x.id,y.id);
  } finally {
    await pool?.end();
    await admin.query(`DROP DATABASE IF EXISTS "${name}"`).catch(()=>{});
    await admin.end().catch(()=>{});rmSync(root,{recursive:true,force:true});
  }
});
