import test from 'node:test';
import assert from 'node:assert/strict';

import {randomUUID} from 'node:crypto';
import {createServer} from 'node:http';
import express from 'express';
import pg from 'pg';
import {postgresAiRoutes} from '../server/db/ai-routes.js';
import {applySchema} from '../server/db/schema.js';
const url=process.env.SUNLIGHT_TEST_POSTGRES;
test('PostgreSQL AI responses are cached per account and chat remains private',{skip:!url},async()=>{
 const name=`sunlight_ai_${process.pid}`,admin=new pg.Client({connectionString:url}),target=new URL(url),before={};target.pathname=`/${name}`;
 let pool,server,mock,calls=0;
 for(const key of ['SUNLIGHT_AI','OPENAI_API_KEY','OPENAI_BASE_URL'])before[key]=process.env[key];
 try {
  await admin.connect();await admin.query(`CREATE DATABASE "${name}"`);pool=new pg.Pool({connectionString:target.href});await applySchema(pool);
  mock=createServer(async(req,res)=>{for await(const chunk of req){}if(req.url.endsWith('/input_tokens')){res.writeHead(200,{'content-type':'application/json'});return res.end(JSON.stringify({object:'response.input_tokens',input_tokens:100}))}calls++;res.writeHead(200,{'content-type':'application/json'});res.end(JSON.stringify({id:'resp_test',object:'response',status:'completed',output:[{id:'message',type:'message',role:'assistant',status:'completed',content:[{type:'output_text',text:'테스트 응답',annotations:[]}]}]}));});await new Promise(r=>mock.listen(0,'127.0.0.1',r));
  Object.assign(process.env,{SUNLIGHT_AI:'true',OPENAI_API_KEY:'test-key',OPENAI_BASE_URL:`http://127.0.0.1:${mock.address().port}/v1`});
  const [a,b,work,version,pa,pb]=Array.from({length:6},()=>randomUUID());
  await pool.query('INSERT INTO users(id,google_sub_hash) VALUES($1,$2),($3,$4)',[a,'a'.repeat(64),b,'b'.repeat(64)]);
  await pool.query('INSERT INTO works(id,title) VALUES($1,$2)',[work,'paper']);
  await pool.query('INSERT INTO versions(id,work_id,pdf_hash,filename,extracted_text) VALUES($1,$2,$3,$4,$5)',[version,work,'hash','paper.pdf','The test paper contains a useful sentence.']);
  await pool.query('INSERT INTO library_items(id,user_id,version_id,title) VALUES($1,$2,$3,$4),($5,$6,$3,$4)',[pa,a,version,'paper',pb,b]);
  const app=express();app.use(express.json());app.use((req,res,next)=>{req.userId=req.get('x-test-user');next();});postgresAiRoutes(app,pool);server=app.listen(0,'127.0.0.1');await new Promise(r=>server.once('listening',r));
  const post=(user,paper,action)=>fetch(`http://127.0.0.1:${server.address().port}/api/ai`,{method:'POST',headers:{'x-test-user':user,'content-type':'application/json'},body:JSON.stringify({paperId:paper,action,selection:'useful sentence',question:action==='ask'?'question':''})});
  assert.equal((await(await post(a,pa,'explain')).json()).text,'테스트 응답');assert.equal((await(await post(a,pa,'explain')).json()).cached,true);assert.equal(calls,1);
  assert.equal((await(await post(b,pb,'explain')).json()).cached,false);assert.equal(calls,2);
  assert.equal((await post(a,pa,'ask')).status,200);assert.equal(Number((await pool.query('SELECT count(*) FROM messages WHERE library_item_id=$1',[pa])).rows[0].count),2);assert.equal(Number((await pool.query('SELECT count(*) FROM messages WHERE library_item_id=$1',[pb])).rows[0].count),0);
  assert.equal((await post(b,pa,'ask')).status,404);
 }finally{
  for(const [key,value] of Object.entries(before))if(value===undefined)delete process.env[key];else process.env[key]=value;
  if(server)await new Promise(r=>server.close(r));if(mock)await new Promise(r=>mock.close(r));await pool?.end();await admin.query(`DROP DATABASE IF EXISTS "${name}"`).catch(()=>{});await admin.end().catch(()=>{});
 }
});
