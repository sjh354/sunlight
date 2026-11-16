import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {existsSync,mkdirSync,mkdtempSync,rmSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import express from 'express';
import pg from 'pg';
import {applySchema} from '../server/db/schema.js';
import {deleteAccount,deleteRemovedAccounts,purgeExpiredTrash,purgeTrashedItem} from '../server/db/account-data.js';
import {pgSessions} from '../server/db/sessions.js';
import {userRoutes} from '../server/db/user-routes.js';
import {emailHash} from '../server/db/ai-access.js';
import {toBibtex,toMarkdown} from '../server/db/export.js';
const url=process.env.SUNLIGHT_TEST_POSTGRES;

test('BibTeX and Markdown exports escape text and keep authors, identifiers and notes',()=>{
 const base={note:'',tags:[],folders:[],rating:0,origin:'upload',author_count:0,authors:[]};
 const bib=toBibtex([
  {...base,id:'1',title:'my copy',work_title:'Attention Is All You Need',authors:[{name:'Ashish Vaswani'},{name:'Noam Shazeer'}],author_count:8,publication_year:2017,venue:'NeurIPS',doi:'10.5555/x_y'},
  {...base,id:'2',title:'Attention Is All You Need',work_title:'',authors:[{name:'Ashish Vaswani'}],publication_year:2017,arxiv:'1706.03762'},
  {...base,id:'3',title:'블로그 글 & 메모',origin:'web',web_url:'https://example.com/a_b',web_site:'Example',web_captured_at:'2026-11-16T00:00:00Z'}]);
 assert.match(bib,/@article\{vaswani2017attention,\n  title = \{\{Attention Is All You Need\}\},\n  author = \{Ashish Vaswani and Noam Shazeer and others\}/);
 assert.match(bib,/doi = \{10.5555\/x\\_y\}/);
 assert.match(bib,/@misc\{vaswani2017attentiona,[\s\S]*eprint = \{1706.03762\},\n  archivePrefix = \{arXiv\}/);
 assert.match(bib,/@misc\{paper2026untitled,\n  title = \{\{블로그 글 \\& 메모\}\}[\s\S]*url = \{https:\/\/example.com\/a\\_b\}[\s\S]*urldate = \{2026-11-16\}/);
 const md=toMarkdown([{...base,id:'1',title:'Paper',rating:3,tags:['nlp'],folders:['읽기'],note:'메모'}],new Map([['1',[{page:2,color:'yellow',selected_text:'key\nsentence'}]]]),new Map([['1',[{page:5,selected_text:'claim',body:'의문'}]]]),new Date('2026-11-16T00:00:00Z'));
 assert.match(md,/## Paper\n\n- 별점 ★★★☆☆\n- 태그: nlp\n- 폴더: 읽기\n\n### 노트\n\n메모\n\n### 하이라이트\n\n- 2쪽 \(노랑\) "key sentence"\n\n### 주석\n\n- 5쪽 "claim"\n  - 의문/);
});

test('PostgreSQL retention, account deletion and sessions remove only data no other account uses',{skip:!url},async()=>{
 const name=`sunlight_account_${process.pid}`,admin=new pg.Client({connectionString:url}),target=new URL(url),root=mkdtempSync(join(tmpdir(),'sunlight-data-'));target.pathname=`/${name}`;
 let pool,server;
 try{
  await admin.connect();await admin.query(`CREATE DATABASE "${name}"`);pool=new pg.Pool({connectionString:target.href});await applySchema(pool);
  mkdirSync(join(root,'shared'));
  const [a,b,c,d]=Array.from({length:4},()=>randomUUID()),file=n=>`${String(n).repeat(64)}.pdf`,path=n=>join(root,'shared',file(n));
  for(const n of [1,2,3,4])writeFileSync(path(n),'%PDF-1.4');
  await pool.query('INSERT INTO users(id,google_sub_hash,email_hash,last_login_at) VALUES($1,$2,$3,now()),($4,$5,$6,now() - interval \'100 days\'),($7,$8,$9,now() - interval \'100 days\'),($10,$11,NULL,now() - interval \'100 days\')',
   [a,'a'.repeat(64),emailHash('a@example.com'),b,'b'.repeat(64),emailHash('b@example.com'),c,'c'.repeat(64),emailHash('gone@example.com'),d,'d'.repeat(64)]);
  const work=()=>randomUUID(),[w1,w2,w3,w4]=[work(),work(),work(),work()],[v1,v2,v3,v4]=Array.from({length:4},()=>randomUUID());
  for(const w of [w1,w2,w3,w4])await pool.query("INSERT INTO works(id,title) VALUES($1,'')",[w]);
  await pool.query("INSERT INTO versions(id,work_id,pdf_hash,filename,extracted_text,origin) VALUES($1,$2,$3,$4,'private text','upload'),($5,$6,$7,$8,'shared upload','upload'),($9,$10,$11,$12,'arxiv text','arxiv')",[v1,w1,'1'.repeat(64),file(1),v2,w2,'2'.repeat(64),file(2),v3,w3,'3'.repeat(64),file(3)]);
  await pool.query("INSERT INTO identity_jobs(work_id,title) VALUES($1,'title read from the private PDF')",[w1]);
  await pool.query("INSERT INTO shared_summaries(version_id,mode,short_summary,summary) VALUES($1,'m','s','summary of the private PDF')",[v1]);
  const [a1,a2,a3,a4,b2]=Array.from({length:5},()=>randomUUID());
  await pool.query("INSERT INTO library_items(id,user_id,version_id,title,deleted_at) VALUES($1,$2,$3,'old trash',now() - interval '31 days'),($4,$2,$5,'recent trash',now()),($6,$2,$7,'arxiv paper',NULL),($8,$9,$5,'b copy',NULL)",[a1,a,v1,a2,v2,a3,v3,b2,b]);
  // 웹 캡처 판본은 전용 경로(트리거 허용 표시)로만 서재에 연결된다.
  const cl=await pool.connect();try{await cl.query('BEGIN');await cl.query("INSERT INTO versions(id,work_id,pdf_hash,filename,extracted_text,origin) VALUES($1,$2,$3,$4,'web text','web')",[v4,w4,'4'.repeat(64),file(4)]);
   await cl.query("SELECT set_config('sunlight.web_capture_insert','1',true)");await cl.query("INSERT INTO library_items(id,user_id,version_id,title) VALUES($1,$2,$3,'web page')",[a4,a,v4]);
   await cl.query("INSERT INTO web_captures(library_item_id,url,site_name,content_hash,captured_at) VALUES($1,'https://example.com','Example',$2,now())",[a4,'e'.repeat(64)]);await cl.query('COMMIT')}finally{cl.release()}
  const folder=randomUUID();await pool.query("INSERT INTO folders(id,user_id,name) VALUES($1,$2,'f')",[folder,a]);
  await pool.query("INSERT INTO user_profiles(user_id,display_name) VALUES($1,'A')",[a]);
  const count=async(sql,params=[])=>Number((await pool.query(sql,params)).rows[0].count);

  // 휴지통 30일: 31일 지난 항목만 지우고, 아무도 쓰지 않는 업로드 판본·공용 요약·식별 작업·파일도 지운다.
  assert.equal(await purgeExpiredTrash(pool,root),1);
  assert.equal(await count('SELECT count(*) FROM library_items WHERE id=$1',[a1]),0);assert.equal(await count('SELECT count(*) FROM library_items WHERE id=$1',[a2]),1);
  assert.equal(await count('SELECT count(*) FROM versions WHERE id=$1',[v1]),0);assert.equal(await count('SELECT count(*) FROM shared_summaries WHERE version_id=$1',[v1]),0);
  assert.equal(await count('SELECT count(*) FROM identity_jobs WHERE work_id=$1',[w1]),0);assert.equal(existsSync(path(1)),false);
  // 영구 삭제: 다른 계정이 같은 업로드 판본을 쓰면 판본과 파일을 남긴다. 휴지통 밖 항목은 지우지 않는다.
  assert.equal(await purgeTrashedItem(pool,root,a,a3),0);
  assert.equal(await purgeTrashedItem(pool,root,a,a2),1);
  assert.equal(await count('SELECT count(*) FROM versions WHERE id=$1',[v2]),1);assert.equal(existsSync(path(2)),true);

  // 세션: 해시로 저장하고, 로그인하면 계정 행·이메일 해시·마지막 로그인을 남기며, 만료된 세션은 돌려주지 않는다.
  const sessions=pgSessions(pool),userA={sub:'sub-a',name:'A',email:'A@Example.com'};
  await sessions.create('cookie-a',userA,Date.now()+60000);assert.deepEqual(await sessions.get('cookie-a'),userA);
  assert.equal(await count("SELECT count(*) FROM sessions WHERE id_hash='cookie-a'"),0);
  await sessions.create('cookie-old',userA,Date.now()-1000);assert.equal(await sessions.get('cookie-old'),null);
  await sessions.login(userA);const created=(await pool.query("SELECT email_hash,last_login_at FROM users WHERE email_hash=$1",[emailHash('a@example.com')])).rows;assert.equal(created.length,2);
  await sessions.delete('cookie-a');assert.equal(await sessions.get('cookie-a'),null);

  // 계정 삭제 API: 이메일이 다르면 거부하고, 같으면 서재·폴더·프로필·세션을 지운다. arXiv 판본과 파일은 남기고 웹 캡처 판본과 파일은 지운다.
  await pool.query("INSERT INTO sessions(id_hash,user_sub_hash,profile,expires_at) VALUES($1,$2,'{}',now() + interval '1 day')",['f'.repeat(64),'a'.repeat(64)]);
  const forgotten=[],app=express();app.use(express.json());app.use((req,res,next)=>{req.userId=req.get('x-test-user');req.user={email:req.get('x-test-email')};next()});
  userRoutes(app,pool,{dataRoot:root,onAccountDeleted:hash=>forgotten.push(hash)});server=app.listen(0,'127.0.0.1');await new Promise(r=>server.once('listening',r));
  const remove=(user,email,confirmEmail)=>fetch(`http://127.0.0.1:${server.address().port}/api/me`,{method:'DELETE',headers:{'x-test-user':user,'x-test-email':email,'content-type':'application/json'},body:JSON.stringify({confirmEmail})});
  assert.equal((await remove(a,'a@example.com','b@example.com')).status,400);assert.equal(await count('SELECT count(*) FROM users WHERE id=$1',[a]),1);
  const removed=await remove(a,'a@example.com',' A@example.com ');assert.equal(removed.status,204);assert.match(removed.headers.get('set-cookie'),/sunlight_session=;/);
  assert.deepEqual(forgotten,['a'.repeat(64)]);
  for(const [sql,params] of [['SELECT count(*) FROM users WHERE id=$1',[a]],['SELECT count(*) FROM library_items WHERE user_id=$1',[a]],['SELECT count(*) FROM folders WHERE user_id=$1',[a]],['SELECT count(*) FROM user_profiles WHERE user_id=$1',[a]],["SELECT count(*) FROM sessions WHERE user_sub_hash=$1",['a'.repeat(64)]],['SELECT count(*) FROM versions WHERE id=$1',[v4]],['SELECT count(*) FROM works WHERE id=$1',[w4]],['SELECT count(*) FROM web_captures WHERE library_item_id=$1',[a4]]])
   assert.equal(await count(sql,params),0,sql);
  assert.equal(existsSync(path(4)),false);assert.equal(await count('SELECT count(*) FROM versions WHERE id=$1',[v3]),1);assert.equal(existsSync(path(3)),true);
  assert.equal(await count('SELECT count(*) FROM library_items WHERE user_id=$1',[b]),1);

  // 허용 목록에서 빠지고 90일 넘게 로그인하지 않은 계정만 지운다. 목록에 있거나 이메일 해시가 없는 계정은 남긴다. 목록이 비어 있으면 아무것도 지우지 않는다.
  assert.equal(await deleteRemovedAccounts(pool,root,{allowedEmails:''}),0);
  const gone=[];assert.equal(await deleteRemovedAccounts(pool,root,{allowedEmails:'B@example.com',adminEmails:'',onDeleted:h=>gone.push(h)}),1);
  assert.equal(await count('SELECT count(*) FROM users WHERE id=$1',[c]),0);assert.equal(await count('SELECT count(*) FROM users WHERE id=$1',[b]),1);assert.equal(await count('SELECT count(*) FROM users WHERE id=$1',[d]),1);
  assert.ok(gone.includes('c'.repeat(64)));
  assert.equal(await deleteAccount(pool,root,randomUUID()),null);
 }finally{
  if(server)await new Promise(r=>server.close(r));await pool?.end();await admin.query(`DROP DATABASE IF EXISTS "${name}"`).catch(()=>{});await admin.end().catch(()=>{});rmSync(root,{recursive:true,force:true});
 }
});
