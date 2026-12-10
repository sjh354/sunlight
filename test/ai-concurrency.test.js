import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {askModel,planReservationCredits} from '../server/db/ai-access.js';

const CALL_CREDITS=6;
async function fakeOpenAI(t,{hold=false,fail=false}={}){
 const waiting=[];let requests=0;
 const server=createServer(async(req,res)=>{for await(const chunk of req){}requests++;if(fail){res.writeHead(500,{'content-type':'application/json'});return res.end(JSON.stringify({error:{message:'server error'}}))}const answer=()=>{res.writeHead(200,{'content-type':'application/json'});res.end(JSON.stringify({id:'resp',object:'response',status:'completed',usage:{input_tokens:1000,input_tokens_details:{cached_tokens:0},output_tokens:500,total_tokens:1500},output:[{id:'m',type:'message',role:'assistant',status:'completed',content:[{type:'output_text',text:'답변',annotations:[]}]}]}))};hold?waiting.push(answer):answer()});
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 const before={};for(const key of ['OPENAI_API_KEY','OPENAI_BASE_URL','OPENAI_PRICE_INPUT','OPENAI_PRICE_CACHED_INPUT','OPENAI_PRICE_OUTPUT','SUNLIGHT_FREE_DAILY_CREDITS'])before[key]=process.env[key];
 Object.assign(process.env,{OPENAI_API_KEY:'sk-server',OPENAI_BASE_URL:`http://127.0.0.1:${server.address().port}/v1`,OPENAI_PRICE_INPUT:'2',OPENAI_PRICE_CACHED_INPUT:'0.5',OPENAI_PRICE_OUTPUT:'8',SUNLIGHT_FREE_DAILY_CREDITS:'50'});
 t.after(()=>{for(const [key,value] of Object.entries(before))if(value===undefined)delete process.env[key];else process.env[key]=value;server.close()});
 return {get requests(){return requests},release:()=>{hold=false;waiting.splice(0).forEach(answer=>answer())}};
}
function fakePool({balance=0}={}){
 const state={used:0,balance};
 const query=async(sql,params)=>{
  if(sql.startsWith('SELECT plan_enabled'))return {rows:state.balance?[{plan_enabled:true,openai_key_encrypted:null,openai_key_hint:null,credit_balance:state.balance}]:[]};
  if(sql.startsWith('SELECT credits'))return {rows:[{credits:state.used}]};
  if(sql.startsWith('INSERT INTO ai_daily_usage'))state.used+=params[2];
  if(sql.includes('credit_balance=credit_balance-$2')){if(!(state.balance>0&&state.balance>=params[1]))return {rows:[]};state.balance-=params[1];return {rows:[{credit_balance:state.balance}]}}
  if(sql.includes('credit_balance=credit_balance+$2')){state.balance+=params[1];return {rows:[{credit_balance:state.balance}]}}
  if(sql.startsWith('INSERT INTO credit_ledger')||sql.startsWith('SELECT id FROM credit_ledger'))return {rows:[{id:1}]};
  return {rows:[]};
 };
 return {state,query,connect:async()=>({query,release(){}})};
}
const user={email:'reader@example.com'},ASK_REQUEST={preset:'ask',input:'질문',maxOutputTokens:100},ask=(pool,userId)=>askModel(pool,{user,userId,feature:'ask'},ASK_REQUEST);

test('one account waits for its previous request instead of being refused',async t=>{
 const openai=await fakeOpenAI(t,{hold:true}),pool=fakePool();
 const first=ask(pool,'queue-user'),second=ask(pool,'queue-user');
 await new Promise(resolve=>setTimeout(resolve,50));assert.equal(openai.requests,1);
 openai.release();assert.equal(await first,'답변');assert.equal(await second,'답변');assert.equal(openai.requests,2);
 assert.equal(pool.state.used,2*CALL_CREDITS);
});

test('a waiting request checks the free allowance after the previous request is charged',async t=>{
 const openai=await fakeOpenAI(t,{hold:true}),pool=fakePool();process.env.SUNLIGHT_FREE_DAILY_CREDITS=String(CALL_CREDITS);
 const first=ask(pool,'queued-free-user'),second=ask(pool,'queued-free-user');
 await new Promise(resolve=>setTimeout(resolve,50));openai.release();
 assert.equal(await first,'답변');await assert.rejects(second,{status:429});assert.equal(openai.requests,1);
});

test('a plan request reserves its estimated cost and is charged no more than the reservation',async t=>{
 const openai=await fakeOpenAI(t),reserved=planReservationCredits(ASK_REQUEST),pool=fakePool({balance:reserved});
 assert.equal(await ask(pool,'plan-user'),'답변');assert.equal(openai.requests,1);
 assert.equal(pool.state.balance,reserved-Math.min(CALL_CREDITS,reserved));assert.equal(pool.state.used,0);
});

test('a plan balance below the reservation uses the free allowance instead',async t=>{
 const openai=await fakeOpenAI(t),reserved=planReservationCredits(ASK_REQUEST),pool=fakePool({balance:reserved-1});
 assert.equal(await ask(pool,'small-balance-user'),'답변');assert.equal(openai.requests,1);
 assert.equal(pool.state.balance,reserved-1);assert.equal(pool.state.used,CALL_CREDITS);
});

test('a failed plan request gives the reservation back',async t=>{
 await fakeOpenAI(t,{fail:true});const reserved=planReservationCredits(ASK_REQUEST),pool=fakePool({balance:reserved});
 await assert.rejects(ask(pool,'failed-user'));await new Promise(resolve=>setTimeout(resolve,20));
 assert.equal(pool.state.balance,reserved);
});

test('a failed request hands the turn to the next one',async t=>{
 await fakeOpenAI(t);const pool=fakePool();
 await assert.rejects(askModel(pool,{user,userId:'failing-user',feature:'ask'},{preset:'unknown',input:'x',maxOutputTokens:1}));
 assert.equal(await ask(pool,'failing-user'),'답변');
});
