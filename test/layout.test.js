import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';

import { randomUUID } from 'node:crypto';
import express from 'express';
import pg from 'pg';
import { protectText,restoreText,shouldTranslate } from '../shared/layout.js';
import { postgresAiRoutes } from '../server/db/ai-routes.js';
import {applySchema} from '../server/db/schema.js';

const url=process.env.SUNLIGHT_TEST_POSTGRES;

test('mathematics and citation placeholders must survive a translation',()=>{
 const {text,values}=protectText('See [12, 14] at 3.14% and $x^2$ in the study.');
 assert.equal(restoreText(`번역 ${text}`,values),'번역 See [12, 14] at 3.14% and $x^2$ in the study.');
 assert.throws(()=>restoreText(text.replace('⟦P0⟧',''),values));
 assert.throws(()=>restoreText(text+' ⟦P0⟧',values));
 assert.equal(shouldTranslate('E = mc²'),false);
 assert.equal(shouldTranslate('The research method improves accuracy.'),true);
});

test('an unclosed bracket of digits does not stall citation protection',()=>{
 // The previous nested pattern needed about two seconds for 28 digits and doubled per digit.
 const input=`abc [${'1'.repeat(28)}x`,started=Date.now();
 assert.equal(protectText(input).text,input);
 assert.ok(Date.now()-started<500);
});

test('PostgreSQL layout translation is batched, protected, cached and never uses a real API',{skip:!url},async()=>{
 const name=`sunlight_layout_${process.pid}`,admin=new pg.Client({connectionString:url}),target=new URL(url),before={};target.pathname=`/${name}`;
 let pool,server,mock,requests=0,dropToken=false,blank=false,lastBody,lastInput=[];
 for(const key of ['SUNLIGHT_AI','OPENAI_API_KEY','OPENAI_BASE_URL','OPENAI_MODEL'])before[key]=process.env[key];
 try{
  await admin.connect();await admin.query(`CREATE DATABASE "${name}"`);pool=new pg.Pool({connectionString:target.href});await applySchema(pool);
  mock=createServer(async(req,res)=>{let body='';for await(const chunk of req)body+=chunk;if(req.url.endsWith('/input_tokens')){res.writeHead(200,{'content-type':'application/json'});return res.end(JSON.stringify({object:'response.input_tokens',input_tokens:100}))}requests++;lastBody=JSON.parse(body);const input=JSON.parse(lastBody.input);lastInput=input.segments;const segments=input.segments.map((s,i)=>({id:s.id,text:blank&&i===0?'':'번역 '+(dropToken?s.text.replace(/⟦P0⟧/,''):s.text)}));res.writeHead(200,{'content-type':'application/json'});res.end(JSON.stringify({id:'resp_test',object:'response',status:'completed',output:[{id:'msg_test',type:'message',role:'assistant',status:'completed',content:[{type:'output_text',text:JSON.stringify({segments}),annotations:[]}]}]}))});
  await new Promise(r=>mock.listen(0,'127.0.0.1',r));
  Object.assign(process.env,{SUNLIGHT_AI:'true',OPENAI_API_KEY:'mock-only',OPENAI_MODEL:'gpt-6-luna',OPENAI_BASE_URL:`http://127.0.0.1:${mock.address().port}/v1`});
  const segments=[{id:'s0',text:'The model reaches 93.5% accuracy [7].'},{id:'s1',text:'E = mc²'},{id:'s2',text:'The method improves performance.'},{id:'s3',text:'The method improves performance.'}];
  const [user,work,version,paper]=Array.from({length:4},()=>randomUUID());
  await pool.query('INSERT INTO users(id,google_sub_hash) VALUES($1,$2)',[user,'a'.repeat(64)]);
  await pool.query('INSERT INTO works(id,title) VALUES($1,$2)',[work,'paper']);
  await pool.query('INSERT INTO versions(id,work_id,pdf_hash,filename,extracted_text) VALUES($1,$2,$3,$4,$5)',[version,work,'hash','paper.pdf',segments.map(s=>s.text).join('\n')]);
  await pool.query('INSERT INTO library_items(id,user_id,version_id,title) VALUES($1,$2,$3,$4)',[paper,user,version,'paper']);
  const app=express();app.use(express.json());app.use((req,res,next)=>{req.userId=user;next();});postgresAiRoutes(app,pool);server=app.listen(0,'127.0.0.1');await new Promise(r=>server.once('listening',r));
  const post=(page,items=segments)=>fetch(`http://127.0.0.1:${server.address().port}/api/papers/${paper}/layout-translation`,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({page,segments:items})});
  const [a,b]=await Promise.all([post(1),post(1)]);assert.equal(a.status,200);assert.equal(b.status,200);const result=await a.json();
  assert.equal(result.demo,false);assert.equal(lastBody.store,false);assert.equal(lastBody.model,'gpt-6-luna');
  assert.equal(result.translations[0].text,'번역 The model reaches 93.5% accuracy [7].');assert.equal(result.translations[1].text,'E = mc²');assert.equal(result.translations[3].text,'번역 The method improves performance.');
  assert.equal(lastInput.length,2);assert.equal(requests,1);assert.equal((await(await post(1)).json()).cached,true);assert.equal(requests,1);
  // A broken placeholder or an empty segment keeps that segment's original text and the page is not cached.
  dropToken=true;let partial=await post(2);assert.equal(partial.status,200);partial=await partial.json();assert.equal(partial.translations[0].text,segments[0].text);assert.equal(partial.translations[2].text,'번역 The method improves performance.');assert.equal(requests,2);
  assert.equal((await post(5,[segments[0]])).status,502);assert.equal(requests,3);dropToken=false;
  blank=true;partial=await(await post(2)).json();assert.equal(partial.translations[0].text,segments[0].text);assert.equal(partial.translations[2].text,'번역 The method improves performance.');assert.equal(requests,4);blank=false;
  assert.equal((await(await post(2)).json()).translations[0].text,'번역 The model reaches 93.5% accuracy [7].');assert.equal(requests,5);assert.equal((await(await post(2)).json()).cached,true);assert.equal(requests,5);
  assert.equal((await post(0)).status,400);assert.equal((await post(3,[segments[0],segments[0]])).status,400);assert.equal(requests,5);
  assert.equal(Number((await pool.query('SELECT count(*) FROM shared_translations')).rows[0].count),2);
  assert.equal((await post(4,[{id:'s0',text:'A sentence that is not in the paper.'}])).status,200);
  assert.equal(Number((await pool.query('SELECT count(*) FROM private_translations')).rows[0].count),1);
 }finally{
  for(const [key,value] of Object.entries(before))if(value===undefined)delete process.env[key];else process.env[key]=value;
  if(server)await new Promise(r=>server.close(r));if(mock)await new Promise(r=>mock.close(r));await pool?.end();await admin.query(`DROP DATABASE IF EXISTS "${name}"`).catch(()=>{});await admin.end().catch(()=>{});
 }
});
