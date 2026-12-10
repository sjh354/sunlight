import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {createServer} from 'node:http';
import express from 'express';
import pg from 'pg';
import {applySchema} from '../server/db/schema.js';
import {userRoutes} from '../server/db/user-routes.js';
import {postgresAiRoutes} from '../server/db/ai-routes.js';
import {decryptKey,encryptKey,freeDailyCredits,refundStaleReservations,usageCredits,kstDay} from '../server/db/ai-access.js';
const url=process.env.SUNLIGHT_TEST_POSTGRES;
const CALL_CREDITS=6,PLAN_GRANT=100;

test('token usage becomes credits at the configured price and keys survive encryption',()=>{
 const before={...process.env};
 try{
  Object.assign(process.env,{OPENAI_PRICE_INPUT:'2',OPENAI_PRICE_CACHED_INPUT:'0.5',OPENAI_PRICE_OUTPUT:'8',SUNLIGHT_SECRET_KEY:'test-secret'});
  assert.equal(usageCredits({input_tokens:1000,input_tokens_details:{cached_tokens:100},output_tokens:500}),6);
  delete process.env.SUNLIGHT_FREE_DAILY_CREDITS;assert.equal(freeDailyCredits(),50);
  assert.equal(usageCredits(undefined),0);assert.equal(usageCredits({input_tokens:0,output_tokens:0}),0);
  const stored=encryptKey('sk-test-abcdefghijklmnopqrstuvwxyz');assert.ok(!stored.toString('utf8').includes('sk-test'));assert.equal(decryptKey(stored),'sk-test-abcdefghijklmnopqrstuvwxyz');
  process.env.SUNLIGHT_SECRET_KEY='other-secret';assert.equal(decryptKey(stored),null);
  assert.equal(kstDay(Date.parse('2026-11-16T14:59:00Z')),'2026-11-16');assert.equal(kstDay(Date.parse('2026-11-16T15:00:00Z')),'2026-11-17');
 }finally{for(const key of Object.keys(process.env))if(!(key in before))delete process.env[key];Object.assign(process.env,before)}
});

test('PostgreSQL user page saves the profile and AI settings and meters AI by plan, own key, free budget or admin',{skip:!url},async()=>{
 const name=`sunlight_user_${process.pid}`,admin=new pg.Client({connectionString:url}),target=new URL(url),before={...process.env};target.pathname=`/${name}`;
 let pool,server,mock;const seen=[];let reject=false;
 try{
  await admin.connect();await admin.query(`CREATE DATABASE "${name}"`);pool=new pg.Pool({connectionString:target.href});await applySchema(pool);
  mock=createServer(async(req,res)=>{for await(const chunk of req){}seen.push(req.headers.authorization);if(reject){res.writeHead(401,{'content-type':'application/json'});return res.end(JSON.stringify({error:{message:'bad key'}}))}
   res.writeHead(200,{'content-type':'application/json'});res.end(JSON.stringify({id:'resp',object:'response',status:'completed',usage:{input_tokens:1000,input_tokens_details:{cached_tokens:0},output_tokens:500,total_tokens:1500},output:[{id:'m',type:'message',role:'assistant',status:'completed',content:[{type:'output_text',text:'답변',annotations:[]}]}]}))});
  await new Promise(r=>mock.listen(0,'127.0.0.1',r));
  Object.assign(process.env,{SUNLIGHT_AI:'true',OPENAI_API_KEY:'sk-server',OPENAI_BASE_URL:`http://127.0.0.1:${mock.address().port}/v1`,OPENAI_PRICE_INPUT:'2',OPENAI_PRICE_CACHED_INPUT:'0.5',OPENAI_PRICE_OUTPUT:'8',SUNLIGHT_FREE_DAILY_CREDITS:'10',SUNLIGHT_SECRET_KEY:'test-secret',ADMIN_EMAILS:'Owner@Example.com'});
  const [a,b,work,version,pa,pb]=Array.from({length:6},()=>randomUUID());
  await pool.query('INSERT INTO users(id,google_sub_hash) VALUES($1,$2),($3,$4)',[a,'a'.repeat(64),b,'b'.repeat(64)]);
  await pool.query('INSERT INTO works(id,title) VALUES($1,$2)',[work,'paper']);
  await pool.query('INSERT INTO versions(id,work_id,pdf_hash,filename,extracted_text) VALUES($1,$2,$3,$4,$5)',[version,work,'hash','paper.pdf','A paper sentence.']);
  await pool.query('INSERT INTO library_items(id,user_id,version_id,title) VALUES($1,$2,$3,$4),($5,$6,$3,$4)',[pa,a,version,'paper',pb,b]);
  const verified=[];
  const app=express();app.use(express.json());app.use((req,res,next)=>{req.userId=req.get('x-test-user');req.user={email:req.get('x-test-email')||'reader@example.com',name:'Reader'};next()});
  userRoutes(app,pool,{verifyKey:async key=>{verified.push(key);if(key.endsWith('bad'))throw Object.assign(Error('denied'),{status:401})}});postgresAiRoutes(app,pool);
  server=app.listen(0,'127.0.0.1');await new Promise(r=>server.once('listening',r));
  const call=(user,path,method='GET',body,email)=>fetch(`http://127.0.0.1:${server.address().port}${path}`,{method,headers:{'x-test-user':user,'content-type':'application/json',...(email?{'x-test-email':email}:{})},...(body?{body:JSON.stringify(body)}:{})});
  const ask=(user,paper,q,email)=>call(user,'/api/ai','POST',{paperId:paper,action:'ask',question:q},email);

  let me=await(await call(a,'/api/me')).json();assert.equal(me.profile.displayName,'');assert.equal(me.ai.mode,'free');assert.equal(me.ai.freeLimit,10);
  const profile={displayName:' 연구자 ',birthYear:1999,bio:'소개',currentWork:'실험',interests:['nlp','nlp',' rl '],systemPrompt:'짧게'};
  assert.deepEqual(await(await call(a,'/api/me/profile','PUT',profile)).json(),{displayName:'연구자',birthYear:1999,researchField:'',careerStage:null,answerLevel:null,bio:'소개',currentWork:'실험',interests:['nlp','rl'],systemPrompt:'짧게'});
  const extra=await(await call(a,'/api/me/profile','PUT',{...profile,researchField:'자연어처리',careerStage:'phd',answerLevel:'expert'})).json();assert.deepEqual([extra.researchField,extra.careerStage,extra.answerLevel],['자연어처리','phd','expert']);
  for(const bad of [{careerStage:'king'},{answerLevel:'easy'},{researchField:'x'.repeat(101)}])assert.equal((await call(a,'/api/me/profile','PUT',{...profile,...bad})).status,400);
  assert.equal((await call(a,'/api/me/profile','PUT',{...profile,birthYear:1899})).status,400);
  assert.equal((await call(a,'/api/me/profile','PUT',{...profile,birthYear:Number(kstDay().slice(0,4))+1})).status,400);
  assert.equal((await call(a,'/api/me/profile','PUT',{...profile,bio:'x'.repeat(1001)})).status,400);
  assert.equal((await(await call(b,'/api/me')).json()).profile.displayName,'');

  assert.equal((await ask(a,pa,'q1')).status,200);assert.equal((await ask(a,pa,'q2')).status,200);
  const refused=await ask(a,pa,'q3');assert.equal(refused.status,429);assert.match((await refused.json()).error,/무료 사용량/);
  assert.equal((await pool.query('SELECT credits FROM ai_daily_usage WHERE user_id=$1 AND day=$2',[a,kstDay()])).rows[0].credits,2*CALL_CREDITS);
  assert.deepEqual(seen,['Bearer sk-server','Bearer sk-server']);

  assert.equal((await call(a,'/api/me/ai/key','PUT',{key:'not-a-key'})).status,400);
  assert.equal((await call(a,'/api/me/ai/key','PUT',{key:'sk-user-aaaaaaaaaaaaaaaaaaaaaabad'})).status,400);
  const saved=await(await call(a,'/api/me/ai/key','PUT',{key:'sk-user-aaaaaaaaaaaaaaaaaaaaaa1234'})).json();assert.equal(saved.mode,'byok');assert.equal(saved.keyHint,'1234');
  const row=(await pool.query('SELECT openai_key_encrypted FROM user_ai_settings WHERE user_id=$1',[a])).rows[0];assert.ok(!row.openai_key_encrypted.toString('utf8').includes('sk-user'));
  assert.equal((await ask(a,pa,'q4')).status,200);assert.equal(seen.at(-1),'Bearer sk-user-aaaaaaaaaaaaaaaaaaaaaa1234');
  reject=true;const badKey=await ask(a,pa,'q5');assert.equal(badKey.status,400);assert.match((await badKey.json()).error,/등록한 OpenAI API 키/);reject=false;

  assert.equal((await(await call(a,'/api/me/ai','PUT',{planEnabled:true})).json()).mode,'plan');
  await pool.query('DELETE FROM ai_daily_usage WHERE user_id=$1',[a]);
  assert.equal((await ask(a,pa,'q6')).status,200);assert.equal(seen.at(-1),'Bearer sk-server');
  assert.equal((await pool.query('SELECT credits FROM ai_daily_usage WHERE user_id=$1',[a])).rows[0].credits,CALL_CREDITS);
  assert.equal((await ask(a,pa,'q6b')).status,200);
  const empty=await ask(a,pa,'q6c');assert.equal(empty.status,402);assert.match((await empty.json()).error,/크레딧과 오늘 무료 사용량/);
  await pool.query('UPDATE user_ai_settings SET credit_balance=$2 WHERE user_id=$1',[a,PLAN_GRANT]);
  assert.equal((await ask(a,pa,'q7')).status,200);assert.equal(seen.at(-1),'Bearer sk-server');
  me=await(await call(a,'/api/me')).json();assert.equal(me.ai.credits,PLAN_GRANT-CALL_CREDITS);assert.equal(me.ai.monthCredits,CALL_CREDITS);assert.equal(me.ai.keyHint,'1234');
  assert.deepEqual((await pool.query("SELECT delta,kind,feature,input_tokens,output_tokens FROM credit_ledger WHERE user_id=$1",[a])).rows,[{delta:String(-CALL_CREDITS),kind:'usage',feature:'ask',input_tokens:1000,output_tokens:500}]);
  await pool.query("INSERT INTO credit_ledger(user_id,delta,kind,balance_after) VALUES($1,100,'grant',100)",[a]);
  await pool.query("UPDATE user_ai_settings SET credit_balance=credit_balance-12 WHERE user_id=$1",[a]);
  await pool.query("INSERT INTO credit_ledger(user_id,delta,kind,feature,created_at) VALUES($1,-5,'usage','ask',now()-interval '11 minutes'),($1,-7,'usage','ask',now())",[a]);
  assert.equal(await refundStaleReservations(pool),1);assert.equal((await call(a,'/api/me').then(r=>r.json())).ai.credits,PLAN_GRANT-CALL_CREDITS-7);
  await pool.query("DELETE FROM credit_ledger WHERE user_id=$1 AND input_tokens IS NULL AND kind='usage'",[a]);await pool.query("UPDATE user_ai_settings SET credit_balance=credit_balance+7 WHERE user_id=$1",[a]);
  const history=await(await call(a,'/api/me/usage')).json();
  const byok=history.entries.find(e=>e.mode==='byok');assert.equal(byok.credits,null);assert.equal(byok.feature,'ask');assert.deepEqual(byok.tokens,{input:1000,cachedInput:0,output:500});
  assert.deepEqual(history.entries.filter(e=>e.mode==='plan'&&e.kind==='usage').map(e=>[e.credits,e.balanceAfter]),[[-CALL_CREDITS,PLAN_GRANT-CALL_CREDITS]]);
  assert.equal(history.entries.filter(e=>e.mode==='free').length,4);assert.ok(history.entries.some(e=>e.kind==='grant'&&e.credits===100));
  assert.equal(history.freeDays[0].credits,2*CALL_CREDITS);assert.equal(history.freeLimit,10);
  assert.equal((await(await call(a,'/api/me/ai','PUT',{planEnabled:false})).json()).mode,'byok');
  assert.equal((await(await call(a,'/api/me/ai/key','DELETE')).json()).mode,'free');

  assert.deepEqual(await(await call(a,'/api/me/preferences')).json(),{});
  assert.deepEqual(await(await call(a,'/api/me/preferences','PUT',{'library.sort':'title','reader.penWidth':5})).json(),{'library.sort':'title','reader.penWidth':5});
  assert.deepEqual(await(await call(a,'/api/me/preferences','PUT',{'library.navWidth':300})).json(),{'library.sort':'title','reader.penWidth':5,'library.navWidth':300});
  assert.equal((await call(a,'/api/me/preferences','PUT',{'reader.paperTone':true,'reader.paperBrightness':5})).status,200);assert.equal((await call(a,'/api/me/preferences','PUT',{'reader.penWidth':.5})).status,200);
  for(const bad of [{'library.sort':'random'},{'reader.penWidth':4},{'reader.penWidth':.25},{'reader.paperTone':'on'},{'reader.paperBrightness':0},{'reader.paperBrightness':42},{'unknown.key':1},{}])assert.equal((await call(a,'/api/me/preferences','PUT',bad)).status,400);
  assert.equal((await call(a,'/api/me/preferences','DELETE')).status,204);assert.deepEqual(await(await call(a,'/api/me/preferences')).json(),{});
  assert.equal((await call(a,`/api/papers/${pa}/position`,'PUT',{page:12})).status,204);assert.equal((await pool.query('SELECT last_page FROM library_items WHERE id=$1',[pa])).rows[0].last_page,12);
  assert.equal((await call(b,`/api/papers/${pa}/position`,'PUT',{page:3})).status,404);assert.equal((await call(a,`/api/papers/${pa}/position`,'PUT',{page:0})).status,400);
  for(let i=0;i<3;i++)assert.equal((await ask(b,pb,`owner ${i}`,'owner@example.com')).status,200);
  assert.equal((await(await call(b,'/api/me','GET',null,'owner@example.com')).json()).ai.mode,'admin');
  assert.equal((await pool.query('SELECT count(*) FROM ai_daily_usage WHERE user_id=$1',[b])).rows[0].count,'0');
 }finally{
  for(const key of Object.keys(process.env))if(!(key in before))delete process.env[key];Object.assign(process.env,before);
  if(server)await new Promise(r=>server.close(r));if(mock)await new Promise(r=>mock.close(r));await pool?.end();await admin.query(`DROP DATABASE IF EXISTS "${name}"`).catch(()=>{});await admin.end().catch(()=>{});
 }
});
