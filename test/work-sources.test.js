import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import pg from 'pg';
import {applySchema} from '../server/db/schema.js';
import {getLibraryItem} from '../server/db/paper-routes.js';
import {runSourceOnce} from '../server/db/work-sources.js';

const url=process.env.SUNLIGHT_TEST_POSTGRES;
test('uploaded papers with a verified arXiv ID get the arXiv LaTeX source',{skip:!url},async()=>{
  const name=`sunlight_sources_${process.pid}`,admin=new pg.Client({connectionString:url}),target=new URL(url);target.pathname=`/${name}`;
  let pool;
  try{
    await admin.connect();await admin.query(`CREATE DATABASE "${name}"`);pool=new pg.Pool({connectionString:target.href});await applySchema(pool);
    const user=randomUUID();await pool.query("INSERT INTO users(id,google_sub_hash) VALUES($1,$2)",[user,'a'.repeat(64)]);
    const upload=async(arxiv,inLibrary=true)=>{
      const work=randomUUID(),version=randomUUID(),item=randomUUID();
      await pool.query("INSERT INTO works(id,title) VALUES($1,'Paper')",[work]);
      if(arxiv)await pool.query("INSERT INTO work_identifiers(kind,value,work_id) VALUES('arxiv',$1,$2)",[arxiv,work]);
      await pool.query("INSERT INTO versions(id,work_id,pdf_hash,filename,extracted_text) VALUES($1,$2,$3,'x.pdf','text')",[version,work,randomUUID()]);
      if(inLibrary)await pool.query("INSERT INTO library_items(id,user_id,version_id,title) VALUES($1,$2,$3,'Paper')",[item,user,version]);
      return {work,item};
    };
    const requested=[];let reply=async id=>`\\section{Intro} source of ${id}`;
    const fetchSource=async(id,options)=>{requested.push([id,options]);return reply(id)};

    const a=await upload('1706.03762');await upload('2001.00001',false);await upload(null);
    assert.equal(await runSourceOnce(pool,{fetchSource}),'worked');
    assert.deepEqual(requested,[['1706.03762',{bulk:true}]],'only library papers with an arXiv ID');
    assert.match((await getLibraryItem(pool,user,a.item)).source_text,/source of 1706\.03762/);
    assert.equal(await runSourceOnce(pool,{fetchSource}),'idle');

    // Rate limits pause the worker and the paper is retried an hour later.
    const b=await upload('1512.03385');
    reply=async()=>{throw Object.assign(Error('busy'),{code:'HTTP_429',retryAfterMs:120000})};
    assert.equal(await runSourceOnce(pool,{fetchSource}),120000);
    assert.equal((await pool.query('SELECT status FROM work_sources WHERE work_id=$1',[b.work])).rows[0].status,'pending');
    assert.equal(await runSourceOnce(pool,{fetchSource}),'idle');
    await pool.query("UPDATE work_sources SET observed_at=now()-interval '2 hours' WHERE work_id=$1",[b.work]);
    reply=async()=>'';
    assert.equal(await runSourceOnce(pool,{fetchSource}),'worked');
    assert.equal((await pool.query('SELECT status FROM work_sources WHERE work_id=$1',[b.work])).rows[0].status,'unavailable');
    assert.equal((await getLibraryItem(pool,user,b.item)).source_text,'');
    assert.equal(await runSourceOnce(pool,{fetchSource}),'idle');
  }finally{await pool?.end();await admin.query(`DROP DATABASE IF EXISTS "${name}"`).catch(()=>{});await admin.end();}
});
