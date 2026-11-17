import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {askModel} from '../server/db/ai-access.js';

// 가짜 OpenAI: 요청 수를 세고, hold가 true인 동안 받은 요청은 release() 전까지 답하지 않는다. 입력 1,000·출력 500 토큰을 썼다고 답한다.
async function fakeOpenAI(t,{hold=false}={}){
 const waiting=[];let requests=0;
 const server=createServer(async(req,res)=>{for await(const chunk of req){}requests++;const answer=()=>{res.writeHead(200,{'content-type':'application/json'});res.end(JSON.stringify({id:'resp',object:'response',status:'completed',usage:{input_tokens:1000,input_tokens_details:{cached_tokens:0},output_tokens:500,total_tokens:1500},output:[{id:'m',type:'message',role:'assistant',status:'completed',content:[{type:'output_text',text:'답변',annotations:[]}]}]}))};hold?waiting.push(answer):answer()});
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 const before={};for(const key of ['OPENAI_API_KEY','OPENAI_BASE_URL','OPENAI_PRICE_INPUT','OPENAI_PRICE_CACHED_INPUT','OPENAI_PRICE_OUTPUT','SUNLIGHT_FREE_DAILY_CREDITS'])before[key]=process.env[key];
 Object.assign(process.env,{OPENAI_API_KEY:'sk-server',OPENAI_BASE_URL:`http://127.0.0.1:${server.address().port}/v1`,OPENAI_PRICE_INPUT:'2',OPENAI_PRICE_CACHED_INPUT:'0.5',OPENAI_PRICE_OUTPUT:'8',SUNLIGHT_FREE_DAILY_CREDITS:'50'});
 t.after(()=>{for(const [key,value] of Object.entries(before))if(value===undefined)delete process.env[key];else process.env[key]=value;server.close()});
 return {get requests(){return requests},release:()=>{hold=false;waiting.splice(0).forEach(answer=>answer())}};
}
// 가짜 DB: 무료 사용량과 요금제 잔액만 흉내 낸다. 한 번 호출은 (1000×2+500×8)/1e6 = $0.006 → 6 크레딧.
function fakePool({balance=0}={}){
 const state={used:0,balance};
 const query=async(sql,params)=>{
  if(sql.startsWith('SELECT plan_enabled'))return {rows:state.balance?[{plan_enabled:true,openai_key_encrypted:null,openai_key_hint:null,credit_balance:state.balance}]:[]};
  if(sql.startsWith('SELECT credits'))return {rows:[{credits:state.used}]};
  if(sql.startsWith('INSERT INTO ai_daily_usage'))state.used+=params[2];
  if(sql.startsWith('UPDATE user_ai_settings')){state.balance-=params[1];return {rows:[{credit_balance:state.balance}]}}
  return {rows:[]};
 };
 return {state,query,connect:async()=>({query,release(){}})};
}
const user={email:'reader@example.com'},ask=(pool,userId)=>askModel(pool,{user,userId,feature:'ask'},{preset:'ask',input:'질문',maxOutputTokens:100});

test('one account waits for its previous request instead of being refused',async t=>{
 const openai=await fakeOpenAI(t,{hold:true}),pool=fakePool();
 const first=ask(pool,'queue-user'),second=ask(pool,'queue-user');
 await new Promise(resolve=>setTimeout(resolve,50));assert.equal(openai.requests,1);
 openai.release();assert.equal(await first,'답변');assert.equal(await second,'답변');assert.equal(openai.requests,2);
 assert.equal(pool.state.used,12);
});

test('a waiting request checks the free allowance after the previous request is charged',async t=>{
 const openai=await fakeOpenAI(t,{hold:true}),pool=fakePool();process.env.SUNLIGHT_FREE_DAILY_CREDITS='6';
 const first=ask(pool,'queued-free-user'),second=ask(pool,'queued-free-user');
 await new Promise(resolve=>setTimeout(resolve,50));openai.release();
 assert.equal(await first,'답변');await assert.rejects(second,{status:429});assert.equal(openai.requests,1);
});

test('a small positive plan balance still lets a request through and is charged after',async t=>{
 const openai=await fakeOpenAI(t),pool=fakePool({balance:5});
 assert.equal(await ask(pool,'small-balance-user'),'답변');assert.equal(openai.requests,1);assert.equal(pool.state.balance,-1);
});

test('a failed request hands the turn to the next one',async t=>{
 await fakeOpenAI(t);const pool=fakePool();
 await assert.rejects(askModel(pool,{user,userId:'failing-user',feature:'ask'},{preset:'unknown',input:'x',maxOutputTokens:1}));
 assert.equal(await ask(pool,'failing-user'),'답변');
});
