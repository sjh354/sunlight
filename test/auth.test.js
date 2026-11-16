import {test} from 'node:test';
import assert from 'node:assert/strict';
import {get} from 'node:http';
import {createPostgresApp} from '../server/db/app.js';
import {memorySessions} from '../server/auth.js';

// Login, session and host checks all run before any database access.
const pool={query:async()=>{throw Error('No database in auth tests')}};
async function start(authOptions){const server=createPostgresApp({pool,authOptions:{sessions:memorySessions(),...authOptions}}).app.listen(0,'127.0.0.1');await new Promise(r=>server.once('listening',r));return server}
function fakeGoogle(profiles={}){let nonce;return {generateAuthUrl(options){nonce=options.nonce;return `https://accounts.google.com/?state=${options.state}`},async getToken(code){return {tokens:{id_token:code}}},async verifyIdToken({idToken}){return {getPayload:()=>({sub:idToken,nonce,name:idToken,...profiles[idToken]})}}}}
async function callback(url,code){const r=await fetch(url+'/api/auth/google',{redirect:'manual'});const state=new URL(r.headers.get('location')).searchParams.get('state'),cookie=r.headers.get('set-cookie').split(';')[0];return fetch(`${url}/api/auth/callback?state=${state}&code=${code}`,{redirect:'manual',headers:{cookie}})}

test('Google login requires matching state and logout ends the session',async()=>{
 const server=await start({client:fakeGoogle(),clientId:'test',clientSecret:'test'}),url=`http://127.0.0.1:${server.address().port}`;
 try{
  assert.equal((await fetch(url+'/api/papers')).status,401);
  let r=await fetch(url+'/api/auth/google',{redirect:'manual'});const state=new URL(r.headers.get('location')).searchParams.get('state');assert.equal((await fetch(`${url}/api/auth/callback?state=${state}&code=alice`,{redirect:'manual'})).status,400);
  r=await callback(url,'alice');assert.equal(r.status,302);const alice=r.headers.getSetCookie().find(x=>x.startsWith('sunlight_session=')).split(';')[0];
  assert.equal((await(await fetch(url+'/api/auth/session',{headers:{cookie:alice}})).json()).user.sub,'alice');
  assert.equal((await fetch(url+'/api/auth/logout',{method:'POST',headers:{cookie:alice,origin:'https://evil.example'}})).status,403);
  assert.equal((await fetch(url+'/api/auth/logout',{method:'POST',headers:{cookie:alice}})).status,204);
  assert.equal((await(await fetch(url+'/api/auth/session',{headers:{cookie:alice}})).json()).user,null);
 }finally{await new Promise(r=>server.close(r))}
});

test('an allow list admits only its verified email addresses',async()=>{
 const profiles={alice:{email:'Alice@Example.com',email_verified:true},bob:{email:'bob@example.com',email_verified:true},eve:{email:'alice@example.com',email_verified:false}};
 const server=await start({client:fakeGoogle(profiles),clientId:'test',clientSecret:'test',allowedEmails:' alice@example.com, carol@example.com'}),url=`http://127.0.0.1:${server.address().port}`;
 try{
  assert.equal((await callback(url,'alice')).status,302);
  const denied=await callback(url,'bob');assert.equal(denied.status,403);assert.equal(denied.headers.getSetCookie().some(x=>x.startsWith('sunlight_session=')),false);
  assert.equal((await callback(url,'eve')).status,403);
 }finally{await new Promise(r=>server.close(r))}
});

test('configured internal health host is accepted while unknown hosts are rejected',async()=>{
 const previous=process.env.INTERNAL_HOST;process.env.INTERNAL_HOST='sunlight';
 const server=await start();
 try{const status=host=>new Promise((resolve,reject)=>get({host:'127.0.0.1',port:server.address().port,path:'/api/auth/session',headers:{host}},res=>{res.resume();resolve(res.statusCode)}).on('error',reject));
  assert.equal(await status('sunlight:3001'),200);
  assert.equal(await status('unknown.example'),403);
 }finally{await new Promise(r=>server.close(r));if(previous===undefined)delete process.env.INTERNAL_HOST;else process.env.INTERNAL_HOST=previous}
});

test('extension origin is limited to web capture POST, preflight and session check',async()=>{
 const previous=process.env.SUNLIGHT_EXTENSION_ORIGINS,origin='chrome-extension://abcdefghijklmnopabcdefghijklmnop';process.env.SUNLIGHT_EXTENSION_ORIGINS=origin;
 const server=await start(),url=`http://127.0.0.1:${server.address().port}`;
 try{
  const preflight=await fetch(url+'/api/import/web',{method:'OPTIONS',headers:{origin,'access-control-request-method':'POST','access-control-request-headers':'content-type'}});
  assert.equal(preflight.status,204);assert.equal(preflight.headers.get('access-control-allow-origin'),origin);assert.equal(preflight.headers.get('access-control-allow-credentials'),'true');
  assert.equal((await fetch(url+'/api/import/web',{method:'POST',headers:{origin}})).status,401);
  assert.equal((await fetch(url+'/api/papers',{headers:{origin}})).status,403);
  const session=await fetch(url+'/api/auth/session',{headers:{origin}});assert.equal(session.status,200);assert.equal(session.headers.get('access-control-allow-origin'),origin);assert.equal((await session.json()).user,null);
  assert.equal((await fetch(url+'/api/auth/logout',{method:'POST',headers:{origin}})).status,403);
  const denied=await fetch(url+'/api/import/web',{method:'POST',headers:{origin:'chrome-extension://aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa'}});assert.equal(denied.status,403);assert.deepEqual(await denied.json(),{error:'허용되지 않은 요청입니다.'});
 }finally{await new Promise(r=>server.close(r));if(previous===undefined)delete process.env.SUNLIGHT_EXTENSION_ORIGINS;else process.env.SUNLIGHT_EXTENSION_ORIGINS=previous}
});

test('bundled extension origin is allowed by default and can be disabled',async()=>{
 const previous=process.env.SUNLIGHT_EXTENSION_ORIGINS,origin='chrome-extension://ninlemiciglicpikfhikcdljbbckjopg';delete process.env.SUNLIGHT_EXTENSION_ORIGINS;
 const server=await start(),url=`http://127.0.0.1:${server.address().port}`;
 try{
  assert.equal((await fetch(url+'/api/import/web',{method:'OPTIONS',headers:{origin}})).status,204);
  process.env.SUNLIGHT_EXTENSION_ORIGINS='';
  assert.equal((await fetch(url+'/api/import/web',{method:'OPTIONS',headers:{origin}})).status,403);
 }finally{await new Promise(r=>server.close(r));if(previous===undefined)delete process.env.SUNLIGHT_EXTENSION_ORIGINS;else process.env.SUNLIGHT_EXTENSION_ORIGINS=previous}
});

test('existing sessions are rejected after their email leaves the allow list',async()=>{
 const sessions=memorySessions();await sessions.create('existing',{sub:'alice',email:'alice@example.com'},Date.now()+60000);
 const server=await start({sessions,allowedEmails:'bob@example.com'}),url=`http://127.0.0.1:${server.address().port}`;
 try{const headers={cookie:'sunlight_session=existing'};assert.equal((await fetch(url+'/api/papers',{headers})).status,401);assert.equal((await(await fetch(url+'/api/auth/session',{headers})).json()).user,null)}finally{await new Promise(r=>server.close(r))}
});
