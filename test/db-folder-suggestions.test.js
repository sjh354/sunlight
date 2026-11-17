import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {createServer} from 'node:http';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import express from 'express';
import pg from 'pg';
import {applySchema} from '../server/db/schema.js';
import {postgresLibraryRoutes} from '../server/db/library-routes.js';
import {postgresPaperRoutes} from '../server/db/paper-routes.js';
import {buildRequest,folderSuggestionRoutes,runFolderSuggestions} from '../server/db/folder-suggestions.js';

const url=process.env.SUNLIGHT_TEST_POSTGRES;

test('the model request names folders by path, offers none, and its answer is checked',()=>{
 const folders=[{id:'a',name:'Research',parent_id:null},{id:'b',name:'Vision',parent_id:'a'}];
 const items=[{id:'x',title:'Paper X',work_id:'wx',abstract:'About images'},{id:'y',title:'Paper Y',work_id:'wy'}];
 const request=buildRequest(folders,items,new Map([['wx',new Map([['b',2]])]]));
 assert.match(request.input,/f1: Research\nf2: Research \/ Vision/);assert.match(request.input,/p1 제목: Paper X\n  내용: About images\n  인용 힌트: f2 폴더 논문 2편과 인용 관계/);
 const results=request.format.schema.properties.results.items.properties;
 assert.deepEqual(results.paper.enum,['p1','p2']);assert.deepEqual(results.folder.enum,['f1','f2','none']);
 const read=request.read({results:[{paper:'p1',folder:'f2',reason:'이미지 논문'},{paper:'p1',folder:'f1',reason:'중복'},{paper:'p9',folder:'f1',reason:'모름'},{paper:'p2',folder:'none',reason:'맞는 폴더 없음'}]});
 assert.deepEqual([...read],[['x',{folderId:'b',reason:'이미지 논문'}],['y',{folderId:null,reason:'맞는 폴더 없음'}]]);
});

test('PostgreSQL folder suggestions run once per unfiled paper and follow accept, dismiss and paid requests',{skip:!url},async()=>{
 const name=`sunlight_folder_suggestions_${process.pid}`,admin=new pg.Client({connectionString:url}),target=new URL(url);target.pathname=`/${name}`;
 const before={};for(const key of ['SUNLIGHT_AI','OPENAI_API_KEY','OPENAI_BASE_URL'])before[key]=process.env[key];
 let pool,server,openai;const root=mkdtempSync(join(tmpdir(),'sunlight-folder-suggestions-'));
 try{
  await admin.connect();await admin.query(`CREATE DATABASE "${name}"`);pool=new pg.Pool({connectionString:target.href});await applySchema(pool);
  const [user,other,research,vision,filed,cites,reading,trashed,lonely]=Array.from({length:9},()=>randomUUID());
  await pool.query('INSERT INTO users(id,google_sub_hash) VALUES($1,$2),($3,$4)',[user,'a'.repeat(64),other,'b'.repeat(64)]);
  const work=async(title)=>{const id=randomUUID();await pool.query('INSERT INTO works(id,title) VALUES($1,$2)',[id,title]);return id};
  const pdf=async(item,owner,title,workId)=>{const version=randomUUID();await pool.query('INSERT INTO versions(id,work_id,pdf_hash,filename) VALUES($1,$2,$3,$4)',[version,workId,version.replaceAll('-',''),'x.pdf']);await pool.query('INSERT INTO library_items(id,user_id,version_id,title) VALUES($1,$2,$3,$4)',[item,owner,version,title])};
  const [w1,w2,w3,w4,w5]=await Promise.all(['Filed','Cites filed','Reading','Trashed','Lonely'].map(work));
  await pdf(filed,user,'Filed paper',w1);await pdf(cites,user,'Cites filed paper',w2);await pdf(trashed,user,'Trashed paper',w4);await pdf(lonely,other,'Other account paper',w5);
  await pool.query('INSERT INTO library_items(id,user_id,work_id,title,in_reading_list) VALUES($1,$2,$3,$4,true)',[reading,user,w3,'Reading list paper']);
  await pool.query('UPDATE library_items SET deleted_at=now() WHERE id=$1',[trashed]);
  await pool.query("INSERT INTO work_metadata(work_id,abstract,next_refresh_at) VALUES($1,'A study of image models',now())",[w2]);
  await pool.query('INSERT INTO citations(cited_work_id,citing_work_id) VALUES($1,$2)',[w1,w2]);
  await pool.query('INSERT INTO folders(id,user_id,name,parent_id) VALUES($1,$3,$4,NULL),($2,$3,$5,$1)',[research,vision,user,'Research','Vision']);
  await pool.query('INSERT INTO paper_folders(library_item_id,folder_id,user_id) VALUES($1,$2,$3)',[filed,vision,user]);

  // 하루 한 번 작업: 폴더가 있는 사용자의 휴지통 밖 미분류 논문(읽을 목록 포함)만 보낸다. 폴더가 없는 다른 계정은 건너뛴다.
  const requests=[];const answer=parsed=>request=>{requests.push(request);return parsed(request)};
  let result=await runFolderSuggestions(pool,{call:answer(()=>({results:[{paper:'p1',folder:'f2',reason:'Vision 논문을 인용함'},{paper:'p2',folder:'none',reason:'맞는 폴더 없음'}]}))});
  assert.deepEqual(result,{users:1,papers:2});assert.equal(requests.length,1);
  assert.match(requests[0].input,/p1 제목: Cites filed paper\n  내용: A study of image models\n  인용 힌트: f2 폴더 논문 1편과 인용 관계\np2 제목: Reading list paper/);
  assert.doesNotMatch(requests[0].input,/Trashed|Other account|Filed paper\n/);
  // 기록이 생긴 논문은 다시 보내지 않는다("맞는 폴더 없음" 포함).
  result=await runFolderSuggestions(pool,{call:answer(()=>{throw Error('should not be called')})});assert.deepEqual(result,{users:0,papers:0});

  // 목록에는 폴더가 있는 제안만 실린다.
  const app=express();app.use(express.json());app.use((req,res,next)=>{req.userId=user;req.user={email:'reader@example.com'};next()});
  postgresPaperRoutes(app,pool,root);postgresLibraryRoutes(app,pool);folderSuggestionRoutes(app,pool);
  server=app.listen(0,'127.0.0.1');await new Promise(r=>server.once('listening',r));
  const call=(path,method='GET',body)=>fetch(`http://127.0.0.1:${server.address().port}${path}`,{method,headers:{'content-type':'application/json'},...(body?{body:JSON.stringify(body)}:{})});
  const suggestion=async id=>(await(await call('/api/papers')).json()).find(p=>p.id===id).folderSuggestion;
  assert.deepEqual(await suggestion(cites),{folderId:vision,reason:'Vision 논문을 인용함'});assert.equal(await suggestion(reading),null);

  // 거절하면 목록에서 사라지고 자동 제안에서도 빠진다.
  assert.equal((await call(`/api/papers/${cites}/folder-suggestion`,'DELETE')).status,204);assert.equal(await suggestion(cites),null);
  assert.deepEqual(await runFolderSuggestions(pool,{call:answer(()=>{throw Error('should not be called')})}),{users:0,papers:0});

  // 폴더에 넣으면 기록을 지우고, 다시 빼면 다음 실행에서 새로 제안한다.
  assert.equal((await call(`/api/papers/${cites}/organization`,'PUT',{folders:[research],tags:[]})).status,200);
  assert.equal((await pool.query('SELECT 1 FROM folder_suggestions WHERE library_item_id=$1',[cites])).rowCount,0);
  assert.equal((await call(`/api/papers/${cites}/organization`,'PUT',{folders:[],tags:[]})).status,200);
  result=await runFolderSuggestions(pool,{call:answer(()=>({results:[{paper:'p1',folder:'f1',reason:'다시 제안'}]}))});assert.deepEqual(result,{users:1,papers:1});

  // 운영자 명령의 옵션: 기록 상태(none·pending·dismissed)별로 다시 보내고, 한 계정만 처리하며, dry-run은 모델을 부르지 않고 센다.
  const never=answer(()=>{throw Error('should not be called')});
  assert.deepEqual(await runFolderSuggestions(pool,{call:never,dryRun:true}),{users:0,papers:0,perUser:[]});
  assert.deepEqual(await runFolderSuggestions(pool,{call:never,dryRun:true,redo:['none']}),{users:1,papers:1,perUser:[1]});
  const sent=requests.length;
  assert.deepEqual(await runFolderSuggestions(pool,{redo:['none'],userId:user,call:answer(()=>({results:[{paper:'p1',folder:'f2',reason:'폴더를 만든 뒤 다시 제안'}]}))}),{users:1,papers:1});
  assert.equal(requests.length,sent+1);assert.match(requests.at(-1).input,/p1 제목: Reading list paper/);assert.doesNotMatch(requests.at(-1).input,/Cites filed/);
  assert.deepEqual(await suggestion(reading),{folderId:vision,reason:'폴더를 만든 뒤 다시 제안'});
  assert.equal((await call(`/api/papers/${cites}/folder-suggestion`,'DELETE')).status,204);
  assert.equal((await runFolderSuggestions(pool,{call:never,dryRun:true,redo:['pending']})).papers,1);
  assert.equal((await runFolderSuggestions(pool,{call:never,dryRun:true,redo:['dismissed']})).papers,1);
  assert.equal((await runFolderSuggestions(pool,{call:never,dryRun:true,redo:['none','pending','dismissed']})).papers,2);
  assert.deepEqual(await runFolderSuggestions(pool,{call:never,dryRun:true,redo:['none','pending','dismissed'],userId:other}),{users:0,papers:0,perUser:[]});

  // 다시 제안 받기: 사용자 한도로 그 논문 하나만 요청하고, 거절했던 논문이나 "맞는 폴더 없음"이던 논문도 받을 수 있다.
  openai=createServer(async(req,res)=>{let body='';for await(const chunk of req)body+=chunk;const sent=JSON.parse(body);assert.match(sent.input,/p1 제목: Reading list paper/);assert.deepEqual(sent.text.format.schema.properties.results.items.properties.folder.enum,['f1','f2','none']);
   res.writeHead(200,{'content-type':'application/json'});res.end(JSON.stringify({id:'r',object:'response',status:'completed',usage:{input_tokens:1000,output_tokens:100},output:[{id:'m',type:'message',role:'assistant',status:'completed',content:[{type:'output_text',annotations:[],text:JSON.stringify({results:[{paper:'p1',folder:'f1',reason:'연구 일반'}]})}]}]}))});
  await new Promise(r=>openai.listen(0,'127.0.0.1',r));
  Object.assign(process.env,{SUNLIGHT_AI:'true',OPENAI_API_KEY:'sk-server',OPENAI_BASE_URL:`http://127.0.0.1:${openai.address().port}/v1`});
  const paid=await call(`/api/papers/${reading}/folder-suggestion`,'POST',{});assert.equal(paid.status,200);assert.deepEqual(await paid.json(),{folderId:research,reason:'연구 일반'});
  assert.deepEqual(await suggestion(reading),{folderId:research,reason:'연구 일반'});
  assert.ok((await pool.query('SELECT credits FROM ai_daily_usage WHERE user_id=$1',[user])).rows[0].credits>0);
  // 폴더가 있는 논문은 다시 제안 받을 수 없다.
  assert.equal((await call(`/api/papers/${filed}/folder-suggestion`,'POST',{})).status,404);

  // 제안된 폴더를 지우면 제안이 보이지 않는다.
  await pool.query('DELETE FROM folders WHERE id=$1',[research]);assert.equal(await suggestion(reading),null);
 }finally{
  for(const [key,value] of Object.entries(before))if(value===undefined)delete process.env[key];else process.env[key]=value;
  server?.close();openai?.close();await pool?.end();await admin.query(`DROP DATABASE IF EXISTS "${name}"`).catch(()=>{});await admin.end().catch(()=>{});rmSync(root,{recursive:true,force:true});
 }
});
