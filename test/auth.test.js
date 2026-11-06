import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {get} from 'node:http';
import {createApp} from '../server/app.js';

test('Google login requires matching state and keeps account libraries isolated',async()=>{
 const dir=mkdtempSync(join(tmpdir(),'sunlight-auth-'));let nonce;
 const client={generateAuthUrl(options){nonce=options.nonce;return `https://accounts.google.com/?state=${options.state}`},async getToken(code){return {tokens:{id_token:code}}},async verifyIdToken({idToken}){return {getPayload:()=>({sub:idToken,nonce,name:idToken})}}};
 const server=createApp({dataRoot:dir,authOptions:{client,clientId:'test',clientSecret:'test'}}).listen(0,'127.0.0.1');await new Promise(r=>server.once('listening',r));const url=`http://127.0.0.1:${server.address().port}`;
 const login=async(name)=>{let r=await fetch(url+'/api/auth/google',{redirect:'manual'});let state=new URL(r.headers.get('location')).searchParams.get('state');let cookie=r.headers.get('set-cookie').split(';')[0];r=await fetch(`${url}/api/auth/callback?state=${state}&code=${name}`,{redirect:'manual',headers:{cookie}});assert.equal(r.status,302);return r.headers.getSetCookie().find(x=>x.startsWith('sunlight_session=')).split(';')[0]};
 try{
  assert.equal((await fetch(url+'/api/papers')).status,401);
  let r=await fetch(url+'/api/auth/google',{redirect:'manual'});let state=new URL(r.headers.get('location')).searchParams.get('state');assert.equal((await fetch(`${url}/api/auth/callback?state=${state}&code=alice`,{redirect:'manual'})).status,400);
  const alice=await login('alice'),bob=await login('bob');
  r=await fetch(url+'/api/folders',{method:'POST',headers:{cookie:alice,'content-type':'application/json'},body:JSON.stringify({name:'개인 폴더'})});assert.equal(r.status,201);const folder=await r.json();
  assert.equal((await (await fetch(url+'/api/folders',{headers:{cookie:alice}})).json()).length,1);
  assert.equal((await (await fetch(url+'/api/folders',{headers:{cookie:bob}})).json()).length,0);
  r=await fetch(url+`/api/folders/${folder.id}`,{method:'DELETE',headers:{cookie:bob}});assert.ok(r.status===404||r.status===204);
  assert.equal((await (await fetch(url+'/api/folders',{headers:{cookie:alice}})).json()).length,1);
  assert.equal((await fetch(url+'/api/auth/logout',{method:'POST',headers:{cookie:alice,origin:'https://evil.example'}})).status,403);
  assert.equal((await fetch(url+'/api/auth/logout',{method:'POST',headers:{cookie:alice}})).status,204);
  assert.equal((await fetch(url+'/api/papers',{headers:{cookie:alice}})).status,401);
 }finally{await new Promise(r=>server.close(r));rmSync(dir,{recursive:true,force:true})}
});

test('configured internal health host is accepted while unknown hosts are rejected',async()=>{
 const previous=process.env.INTERNAL_HOST;process.env.INTERNAL_HOST='sunlight';
 const dir=mkdtempSync(join(tmpdir(),'sunlight-host-'));
 const server=createApp({dataRoot:dir}).listen(0,'127.0.0.1');await new Promise(r=>server.once('listening',r));
 try{const status=host=>new Promise((resolve,reject)=>get({host:'127.0.0.1',port:server.address().port,path:'/api/auth/session',headers:{host}},res=>{res.resume();resolve(res.statusCode)}).on('error',reject));
  assert.equal(await status('sunlight:3001'),200);
  assert.equal(await status('unknown.example'),403);
 }finally{await new Promise(r=>server.close(r));rmSync(dir,{recursive:true,force:true});if(previous===undefined)delete process.env.INTERNAL_HOST;else process.env.INTERNAL_HOST=previous}
});
