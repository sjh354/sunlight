import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {readFileSync} from 'node:fs';
import express from 'express';
import pg from 'pg';
import {applySchema} from '../server/db/schema.js';
import {postgresPaperRoutes} from '../server/db/paper-routes.js';

const url=process.env.SUNLIGHT_TEST_POSTGRES;
test('reading list preserves personal data and is independent of PDF and other accounts',{skip:!url},async()=>{
  const name=`sunlight_reading_${process.pid}`,admin=new pg.Client({connectionString:url}),target=new URL(url);target.pathname=`/${name}`;
  let pool,server;
  try{
    await admin.connect();await admin.query(`CREATE DATABASE "${name}"`);pool=new pg.Pool({connectionString:target.href});await applySchema(pool);
    const [a,b,work,version,paper]=Array.from({length:5},()=>randomUUID());
    await pool.query('INSERT INTO users(id,google_sub_hash) VALUES($1,$2),($3,$4)',[a,'a'.repeat(64),b,'b'.repeat(64)]);
    await pool.query('INSERT INTO works(id,title,citation_count) VALUES($1,$2,1)',[work,'Example']);
    await pool.query("INSERT INTO versions(id,work_id,pdf_hash,filename) VALUES($1,$2,'test','test.pdf')",[version,work]);
    await pool.query("INSERT INTO library_items(id,user_id,version_id,title,note) VALUES($1,$2,$3,'Example','kept')",[paper,a,version]);
    const app=express();app.use(express.json());app.use((req,res,next)=>{req.userId=req.get('x-user');next()});postgresPaperRoutes(app,pool,'/tmp');server=app.listen(0,'127.0.0.1');await new Promise(r=>server.once('listening',r));
    const base=`http://127.0.0.1:${server.address().port}`,call=(user,path,method='GET',body)=>fetch(base+path,{method,headers:{'x-user':user,'content-type':'application/json'},...(body?{body:JSON.stringify(body)}:{})});
    assert.equal((await call(b,`/api/papers/${paper}/reading-list`,'PUT',{enabled:true})).status,404);
    assert.equal((await call(a,`/api/papers/${paper}/reading-list`,'PUT',{enabled:true})).status,200);
    assert.equal((await (await call(a,'/api/papers')).json())[0].in_reading_list,true);
    assert.equal((await call(a,`/api/papers/${paper}/reading-list`,'PUT',{enabled:false})).status,200);
    const saved=(await (await call(a,'/api/papers')).json())[0];assert.equal(saved.in_reading_list,false);assert.equal(saved.note,'kept');assert.equal(saved.has_pdf,true);
    const added=await (await call(b,'/api/reading-list','POST',{workId:work})).json();assert.equal(added.has_pdf,false);assert.equal(added.in_reading_list,true);
    await pool.query(readFileSync(new URL('../server/db/reading-list-migration.sql',import.meta.url),'utf8'));
    assert.equal((await (await call(a,'/api/papers')).json())[0].in_reading_list,false);
  }finally{if(server)await new Promise(r=>server.close(r));if(pool)await pool.end();await admin.query(`DROP DATABASE IF EXISTS "${name}"`);await admin.end()}
});

test('verified preprint and publication share a graph node without deleting either work',{skip:!url},async()=>{
  const {libraryGraphRoutes}=await import('../server/db/library-graph.js');
  const name=`sunlight_versions_${process.pid}`,admin=new pg.Client({connectionString:url}),target=new URL(url);target.pathname=`/${name}`;
  let pool,server;
  try{
    await admin.connect();await admin.query(`CREATE DATABASE "${name}"`);pool=new pg.Pool({connectionString:target.href});await applySchema(pool);
    const [user,pre,pub,p1,p2]=Array.from({length:5},()=>randomUUID());
    await pool.query('INSERT INTO users(id,google_sub_hash) VALUES($1,$2)',[user,'c'.repeat(64)]);
    await pool.query("INSERT INTO works(id,title,citation_count) VALUES($1,'Same work',9000),($2,'Same work',7000)",[pre,pub]);
    await pool.query("INSERT INTO work_identifiers(kind,value,work_id) VALUES('openalex','https://openalex.org/W1',$1),('openalex','https://openalex.org/W2',$2),('arxiv','1234.56789',$1),('doi','10.1234/example',$2)",[pre,pub]);
    await pool.query("INSERT INTO work_metadata(work_id,status,work_type,publication_year,next_refresh_at) VALUES($1,'ok','preprint',2018,now()),($2,'ok','conference-paper',2019,now())",[pre,pub]);
    await pool.query("INSERT INTO work_version_links(preprint_work_id,published_work_id,evidence) VALUES($1,$2,'fixture')",[pre,pub]);
    await pool.query("INSERT INTO library_items(id,user_id,work_id,title,in_reading_list) VALUES($1,$3,$4,'Same work',true),($2,$3,$5,'Same work',true)",[p1,p2,user,pre,pub]);
    const app=express();app.use((req,res,next)=>{req.userId=user;next()});libraryGraphRoutes(app,pool);server=app.listen(0,'127.0.0.1');await new Promise(r=>server.once('listening',r));
    const result=await (await fetch(`http://127.0.0.1:${server.address().port}/api/library/graph?depth=0&priorDepth=0`)).json();
    assert.equal(result.nodes.length,1);assert.equal(result.nodes[0].id,pub);assert.equal(result.nodes[0].citation_count,7000);
    assert.equal((await pool.query('SELECT count(*)::int AS n FROM works')).rows[0].n,2);
    assert.equal((await pool.query('SELECT count(*)::int AS n FROM library_items')).rows[0].n,2);
  }finally{if(server)await new Promise(r=>server.close(r));if(pool)await pool.end();await admin.query(`DROP DATABASE IF EXISTS "${name}"`);await admin.end()}
});
