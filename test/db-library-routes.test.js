import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {randomUUID} from 'node:crypto';
import express from 'express';
import pg from 'pg';
import {postgresLibraryRoutes} from '../server/db/library-routes.js';
const url=process.env.SUNLIGHT_TEST_POSTGRES;

test('PostgreSQL private routes isolate folders and annotations across accounts', {skip:!url},async()=>{
  const name=`sunlight_routes_${process.pid}`, admin=new pg.Client({connectionString:url});
  const target=new URL(url);target.pathname=`/${name}`;
  let pool,server;
  try {
    await admin.connect();await admin.query(`CREATE DATABASE "${name}"`);
    pool=new pg.Pool({connectionString:target.href});
    await pool.query(readFileSync(new URL('../server/db/schema.sql',import.meta.url),'utf8'));
    const [a,b,work,version,paper]=Array.from({length:5},()=>randomUUID());
    await pool.query('INSERT INTO users(id,google_sub_hash) VALUES($1,$2),($3,$4)',[a,'a'.repeat(64),b,'b'.repeat(64)]);
    await pool.query('INSERT INTO works(id,title) VALUES($1,$2)',[work,'paper']);
    await pool.query('INSERT INTO versions(id,work_id,pdf_hash,filename) VALUES($1,$2,$3,$4)',[version,work,'hash','paper.pdf']);
    await pool.query('INSERT INTO library_items(id,user_id,version_id,title) VALUES($1,$2,$3,$4)',[paper,a,version,'paper']);
    const app=express();app.use(express.json());app.use((req,res,next)=>{req.userId=req.get('x-test-user');next()});postgresLibraryRoutes(app,pool);
    server=app.listen(0,'127.0.0.1');await new Promise(r=>server.once('listening',r));
    const base=`http://127.0.0.1:${server.address().port}`;
    const call=(user,path,method='GET',body)=>fetch(base+path,{method,headers:{'x-test-user':user,'content-type':'application/json'},...(body?{body:JSON.stringify(body)}:{})});
    const fa=await(await call(a,'/api/folders','POST',{name:'shared name'})).json();
    const fb=await(await call(b,'/api/folders','POST',{name:'shared name'})).json();
    assert.equal((await call(a,`/api/papers/${paper}/organization`,'PUT',{folders:[fb.id]})).status,400);
    assert.equal((await call(a,`/api/papers/${paper}/organization`,'PUT',{folders:[fa.id],tags:['first']})).status,200);
    assert.equal((await call(b,`/api/papers/${paper}/organization`)).status,404);
    assert.equal((await call(a,`/api/papers/${paper}/annotations/batch`,'POST',{groups:[{page:1,text:'text',rects:[{x:0.1,y:0.1,w:0.2,h:0.05}]}],body:'private'})).status,201);
    const annotations=await(await call(a,`/api/papers/${paper}/annotations`)).json();
    assert.equal(annotations[0].body,'private');assert.deepEqual(JSON.parse(annotations[0].rects),[{x:0.1,y:0.1,w:0.2,h:0.05}]);
    assert.equal((await call(b,`/api/annotations/${annotations[0].id}`,'DELETE')).status,404);
    assert.equal((await(await call(a,`/api/papers/${paper}/annotations`)).json()).length,1);
  } finally {
    if(server)await new Promise(r=>server.close(r));await pool?.end();
    await admin.query(`DROP DATABASE IF EXISTS "${name}"`).catch(()=>{});
    await admin.end().catch(()=>{});
  }
});

test('PostgreSQL permanent delete only removes the owner\'s trashed item and its records', {skip:!url},async()=>{
  const name=`sunlight_purge_${process.pid}`, admin=new pg.Client({connectionString:url});
  const target=new URL(url);target.pathname=`/${name}`;
  let pool,server;
  try {
    await admin.connect();await admin.query(`CREATE DATABASE "${name}"`);
    pool=new pg.Pool({connectionString:target.href});
    await pool.query(readFileSync(new URL('../server/db/schema.sql',import.meta.url),'utf8'));
    const [a,b,work,version,paper]=Array.from({length:5},()=>randomUUID());
    await pool.query('INSERT INTO users(id,google_sub_hash) VALUES($1,$2),($3,$4)',[a,'a'.repeat(64),b,'b'.repeat(64)]);
    await pool.query('INSERT INTO works(id,title) VALUES($1,$2)',[work,'paper']);
    await pool.query('INSERT INTO versions(id,work_id,pdf_hash,filename) VALUES($1,$2,$3,$4)',[version,work,'hash','paper.pdf']);
    await pool.query('INSERT INTO library_items(id,user_id,version_id,title) VALUES($1,$2,$3,$4)',[paper,a,version,'paper']);
    const app=express();app.use(express.json());app.use((req,res,next)=>{req.userId=req.get('x-test-user');next()});postgresLibraryRoutes(app,pool);
    server=app.listen(0,'127.0.0.1');await new Promise(r=>server.once('listening',r));
    const base=`http://127.0.0.1:${server.address().port}`;
    const call=(user,path,method='GET',body)=>fetch(base+path,{method,headers:{'x-test-user':user,'content-type':'application/json'},...(body?{body:JSON.stringify(body)}:{})});
    assert.equal((await call(a,`/api/papers/${paper}/highlights/batch`,'POST',{groups:[{page:1,text:'text',rects:[{x:0.1,y:0.1,w:0.2,h:0.05}]}],color:'yellow'})).status,201);
    assert.equal((await call(a,`/api/papers/${paper}`,'DELETE')).status,404,'not in trash yet');
    assert.equal((await call(a,`/api/papers/${paper}/trash`,'POST')).status,204);
    assert.equal((await call(b,`/api/papers/${paper}`,'DELETE')).status,404,'other account');
    assert.equal((await call(a,`/api/papers/${paper}`,'DELETE')).status,204);
    assert.equal((await pool.query('SELECT count(*)::int n FROM library_items')).rows[0].n,0);
    assert.equal((await pool.query('SELECT count(*)::int n FROM highlights')).rows[0].n,0);
    assert.equal((await pool.query('SELECT count(*)::int n FROM versions')).rows[0].n,1,'shared version stays');
  } finally {
    if(server)await new Promise(r=>server.close(r));await pool?.end();
    await admin.query(`DROP DATABASE IF EXISTS "${name}"`).catch(()=>{});
    await admin.end().catch(()=>{});
  }
});
