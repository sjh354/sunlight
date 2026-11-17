import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import express from 'express';
import pg from 'pg';
import {applySchema} from '../server/db/schema.js';
import {linkRoutes} from '../server/db/link-routes.js';
import {exportData} from '../server/db/export.js';
import {deleteAccount} from '../server/db/account-data.js';

const url=process.env.SUNLIGHT_TEST_POSTGRES;
test('PostgreSQL link collection adds pasted lines once, fills titles from the extension, matches captures and stays private',{skip:!url},async()=>{
 const name=`sunlight_links_${process.pid}`,admin=new pg.Client({connectionString:url}),target=new URL(url);target.pathname=`/${name}`;
 let pool,server;
 try{
  await admin.connect();await admin.query(`CREATE DATABASE "${name}"`);pool=new pg.Pool({connectionString:target.href});await applySchema(pool);
  const [a,b]=[randomUUID(),randomUUID()];
  await pool.query('INSERT INTO users(id,google_sub_hash) VALUES($1,$2),($3,$4)',[a,'a'.repeat(64),b,'b'.repeat(64)]);
  const app=express();app.use(express.json());app.use((req,res,next)=>{req.userId=req.get('x-test-user');next()});linkRoutes(app,pool);
  server=app.listen(0,'127.0.0.1');await new Promise(r=>server.once('listening',r));
  const call=(user,path,method='GET',body)=>fetch(`http://127.0.0.1:${server.address().port}${path}`,{method,headers:{'x-test-user':user,'content-type':'application/json'},...(body?{body:JSON.stringify(body)}:{})});
  const list=async user=>(await(await call(user,'/api/links')).json());

  // 붙여 넣기: 줄마다 첫 주소, 이미 있는 주소와 주소 없는 줄은 건너뛴다.
  assert.deepEqual(await(await call(a,'/api/links','POST',{text:'https://a.com/post?utm_source=x\n메모만 있는 줄\nhttps://b.dev/notes'})).json(),{added:2,existing:0,noUrl:1});
  assert.deepEqual(await(await call(a,'/api/links','POST',{text:'https://a.com/post#top\nhttps://c.org/x'})).json(),{added:1,existing:1,noUrl:0});
  assert.equal((await call(a,'/api/links','POST',{text:Array.from({length:201},(_,i)=>`https://a.com/${i}`).join('\n')})).status,400);
  assert.deepEqual((await list(a)).map(l=>[l.url,l.title]).sort(),[['https://a.com/post',''],['https://b.dev/notes',''],['https://c.org/x','']]);

  // 확장: 새 링크는 만들고, 붙여 넣어 제목이 비어 있던 링크는 제목·사이트 이름만 채운다.
  let r=await call(a,'/api/import/link','POST',{url:'https://a.com/post?utm_medium=mail',title:'A post',siteName:'A'});assert.equal(r.status,200);assert.equal((await r.json()).status,'exists');
  r=await call(a,'/api/import/link','POST',{url:'https://d.net/new',title:'New',siteName:'D'});assert.equal(r.status,201);assert.equal((await r.json()).status,'created');
  assert.equal((await call(a,'/api/import/link','POST',{url:'javascript:alert(1)'})).status,400);
  const filled=(await list(a)).find(l=>l.url==='https://a.com/post');assert.equal(filled.title,'A post');assert.equal(filled.siteName,'A');

  // 같은 주소의 웹 캡처(휴지통 밖)가 있으면 그 서재 항목으로 이어진다.
  const [work,version,item]=[randomUUID(),randomUUID(),randomUUID()];
  await pool.query("INSERT INTO works(id,title) VALUES($1,'')",[work]);
  await pool.query("INSERT INTO versions(id,work_id,pdf_hash,filename,origin) VALUES($1,$2,$3,'x.pdf','web')",[version,work,'f'.repeat(64)]);
  // 웹 캡처 판본의 서재 항목은 캡처 경로처럼 트랜잭션 안에서 표시를 켜야 만들 수 있다.
  const c=await pool.connect();try{await c.query('BEGIN');await c.query("SELECT set_config('sunlight.web_capture_insert','1',true)");await c.query('INSERT INTO library_items(id,user_id,version_id,title) VALUES($1,$2,$3,$4)',[item,a,version,'A post']);await c.query('COMMIT')}finally{c.release()}
  await pool.query("INSERT INTO web_captures(library_item_id,url,content_hash,captured_at) VALUES($1,'https://a.com/post',$2,now())",[item,'e'.repeat(64)]);
  assert.equal((await list(a)).find(l=>l.url==='https://a.com/post').captureItemId,item);
  await pool.query('UPDATE library_items SET deleted_at=now() WHERE id=$1',[item]);
  assert.equal((await list(a)).find(l=>l.url==='https://a.com/post').captureItemId,null);

  // 다른 계정에는 보이지 않고 지울 수도 없다. 내보내기에 들어가고 계정을 지우면 함께 지워진다.
  const own=(await list(a))[0];
  assert.deepEqual(await list(b),[]);assert.equal((await call(b,`/api/links/${own.id}`,'DELETE')).status,404);
  assert.equal((await call(a,`/api/links/${own.id}`,'DELETE')).status,204);assert.equal((await list(a)).length,3);
  const exported=JSON.parse((await exportData(pool,a,'json')).body);assert.equal(exported.links.length,3);
  await deleteAccount(pool,undefined,a);assert.equal((await pool.query('SELECT count(*)::int AS n FROM saved_links')).rows[0].n,0);
 }finally{server?.close();await pool?.end();await admin.query(`DROP DATABASE IF EXISTS "${name}"`).catch(()=>{});await admin.end().catch(()=>{})}
});
