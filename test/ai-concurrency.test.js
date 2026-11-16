import {test} from 'node:test';
import assert from 'node:assert/strict';
import {openAccess} from '../server/db/ai-access.js';
import {callLlm} from '../server/llm/client.js';

test('one account cannot start simultaneous server-funded requests and errors release its slot',async()=>{
 const pool={query:async sql=>sql.startsWith('SELECT plan_enabled')?{rows:[]}:{rows:[]}};
 const user={email:'reader@example.com'},id='test-concurrent-user';
 const first=await openAccess(pool,user,id,'ask');
 await assert.rejects(openAccess(pool,user,id,'ask'),{status:429});
 await assert.rejects(callLlm({preset:'unknown',onSettled:first.release}));
 const next=await openAccess(pool,user,id,'ask');next.release();
});

test('reservation rejects a request whose maximum exceeds the remaining free allowance',async()=>{
 const pool={query:async sql=>sql.startsWith('SELECT plan_enabled')?{rows:[]}:{rows:[{credits:49}]}};
 const access=await openAccess(pool,{email:'reader@example.com'},'test-reservation-user','ask');
 try{await assert.rejects(access.reserve({input_tokens:0,output_tokens:1000}),{status:429})}finally{access.release()}
});
