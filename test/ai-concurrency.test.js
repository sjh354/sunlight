import {test} from 'node:test';
import assert from 'node:assert/strict';
import {openAccess} from '../server/db/ai-access.js';
import {callLlm} from '../server/llm/client.js';

const user={email:'reader@example.com'};
const pool=({balance=0,used=()=>0}={})=>({query:async sql=>sql.startsWith('SELECT plan_enabled')?{rows:balance?[{plan_enabled:true,openai_key_encrypted:null,openai_key_hint:null,credit_balance:balance}]:[]}:sql.startsWith('SELECT credits')?{rows:[{credits:used()}]}:{rows:[]}});

test('one account waits for its previous server-funded request instead of being refused',async()=>{
 const db=pool(),first=await openAccess(db,user,'queue-user','ask');
 let started=false;const second=openAccess(db,user,'queue-user','ask').then(access=>{started=true;return access});
 await new Promise(resolve=>setTimeout(resolve,20));assert.equal(started,false);
 await assert.rejects(callLlm({preset:'unknown',onSettled:first.release}));
 (await second).release();assert.equal(started,true);
});

test('a waiting request checks the free allowance after the previous request is charged',async()=>{
 let used=0;const db=pool({used:()=>used}),first=await openAccess(db,user,'queued-free-user','ask');
 const second=openAccess(db,user,'queued-free-user','ask');
 used=50;first.release();
 await assert.rejects(second,{status:429});
});

test('a small positive plan balance still lets a request through',async()=>{
 const access=await openAccess(pool({balance:5}),user,'small-balance-user','ask');
 try{assert.equal(access.mode,'plan')}finally{access.release()}
});
