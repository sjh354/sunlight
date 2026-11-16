import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createHash,randomUUID} from 'node:crypto';
import {existsSync,mkdtempSync,readFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import express from 'express';
import pg from 'pg';
import {applySchema} from '../server/db/schema.js';
import {parseStructure,webCaptureRoutes} from '../server/db/web-capture-routes.js';
import {postgresPaperRoutes} from '../server/db/paper-routes.js';
import {postgresLibraryRoutes} from '../server/db/library-routes.js';
import {postgresSummaryRoute} from '../server/db/summary-route.js';
import {postgresAiRoutes} from '../server/db/ai-routes.js';
import {libraryGraphRoutes} from '../server/db/library-graph.js';
import {referencePreviewRoutes} from '../server/db/reference-preview.js';
const url=process.env.SUNLIGHT_TEST_POSTGRES;
const structure={version:1,width:700,margin:38.4,anchors:[{k:'openingparagraph',x:1,y:2,h:16,o:-1},{k:'codeline0prints',x:3,y:40,h:16,o:0}],elements:[{kind:'code',x:0,y:30,w:500,h:80,text:'codeline0 prints'},{kind:'figure',x:0,y:200,w:400,h:300,caption:'Figure 1',media:[{x:0,y:200,w:400,h:260,raster:true}]}]};
test('web capture structure keeps only known fields within limits',()=>{
 assert.equal(parseStructure(undefined),null);assert.equal(parseStructure(''),null);
 assert.deepEqual(JSON.parse(JSON.stringify(parseStructure(JSON.stringify({...structure,extra:'x',elements:structure.elements.map(e=>({...e,html:'<b>'}))})))),structure);
 const invalid=[{...structure,version:2},{...structure,anchors:[{...structure.anchors[0],o:5}]},{...structure,anchors:[{...structure.anchors[0],k:'short'}]},{...structure,elements:[{...structure.elements[0],kind:'video'}]},
  {...structure,elements:[{...structure.elements[0],w:-1}]},{...structure,elements:[{...structure.elements[0],caption:'x'.repeat(501)}]},{...structure,elements:[{...structure.elements[1],media:Array(9).fill(structure.elements[1].media[0])}]},
  {...structure,elements:Array(501).fill(structure.elements[0])},{...structure,margin:'38'}];
 for(const value of invalid)assert.throws(()=>parseStructure(JSON.stringify(value)));
 assert.throws(()=>parseStructure('{'));assert.throws(()=>parseStructure(JSON.stringify({...structure,elements:[{...structure.elements[0],text:'x'.repeat(4000)}]})+' '.repeat(1000000)));
});
test('web captures isolate duplicate PDFs and personal data',{skip:!url},async()=>{
 const name=`sunlight_web_${process.pid}`,admin=new pg.Client({connectionString:url}),target=new URL(url),dir=mkdtempSync(join(tmpdir(),'sunlight-web-test-'));target.pathname=`/${name}`;
 let pool,server;const old=process.env.SUNLIGHT_AI;
 try{
  process.env.SUNLIGHT_AI='false';await admin.connect();await admin.query(`CREATE DATABASE "${name}"`);pool=new pg.Pool({connectionString:target.href});await applySchema(pool);
  const users=[randomUUID(),randomUUID()];for(let i=0;i<2;i++)await pool.query('INSERT INTO users(id,google_sub_hash) VALUES($1,$2)',[users[i],String(i).repeat(64)]);
  const app=express();app.use(express.json());app.use((req,_res,next)=>{req.userId=users[Number(req.get('test-user')||0)];next()});postgresPaperRoutes(app,pool,dir);webCaptureRoutes(app,pool,dir);postgresLibraryRoutes(app,pool);postgresSummaryRoute(app,pool);postgresAiRoutes(app,pool);libraryGraphRoutes(app,pool);referencePreviewRoutes(app,pool);
  server=app.listen(0,'127.0.0.1');await new Promise(r=>server.once('listening',r));const base=`http://127.0.0.1:${server.address().port}`;
  function post(user=0,url='https://example.com/post',hash='a'.repeat(64),pdf='%PDF-1.4\n%%EOF',structure){
   const body=new FormData();body.append('file',new Blob([pdf],{type:'application/pdf'}),'capture.pdf');for(const [k,v] of Object.entries({url,title:'Test web',siteName:'Example',contentHash:hash,capturedAt:'2026-11-12T12:00:00Z'}))body.append(k,v);if(structure!==undefined)body.append('structure',structure);
   return fetch(`${base}/api/import/web`,{method:'POST',headers:{'test-user':String(user)},body});
  }
  const first=await post();assert.equal(first.status,201);const a=await first.json();assert.equal(a.status,'created');
  const again=await post();assert.equal(again.status,200);assert.equal((await again.json()).itemId,a.itemId);
  const other=await post(1);assert.equal(other.status,201);const b=await other.json();
  const different=await post(0,'https://example.com/other');assert.equal(different.status,201);const c=await different.json();
  const rows=(await pool.query("SELECT id,pdf_hash,work_id FROM versions WHERE origin='web'")).rows;assert.equal(rows.length,3);assert.equal(new Set(rows.map(x=>x.pdf_hash)).size,1);assert.equal(new Set(rows.map(x=>x.work_id)).size,3);
  await pool.query(readFileSync(new URL('../server/db/web-capture-migration.sql',import.meta.url),'utf8'));
  await pool.query(readFileSync(new URL('../server/db/identity-migration.sql',import.meta.url),'utf8'));
  assert.equal(Number((await pool.query("SELECT count(*) FROM identity_jobs j JOIN versions v ON v.work_id=j.work_id WHERE v.origin='web'")).rows[0].count),0);
  const aVersion=(await pool.query('SELECT version_id FROM library_items WHERE id=$1',[a.itemId])).rows[0].version_id;
  await assert.rejects(pool.query('INSERT INTO library_items(id,user_id,version_id,title) VALUES($1,$2,$3,$4)',[randomUUID(),users[1],aVersion,'old application']));
  await assert.rejects(pool.query("UPDATE versions SET origin='arxiv' WHERE id=$1",[aVersion]));
  await assert.rejects(pool.query("INSERT INTO shared_summaries(version_id,mode,short_summary,summary) VALUES($1,'old','a','b')",[aVersion]));
  await assert.rejects(pool.query("INSERT INTO shared_translations(version_id,page,source_hash,mode,translations) VALUES($1,1,'hash','old','[]')",[aVersion]));
  const simultaneous=await Promise.all([post(0,'https://example.com/concurrent'),post(0,'https://example.com/concurrent')]);assert.deepEqual(simultaneous.map(x=>x.status).sort(),[200,201]);
  await pool.query("CREATE FUNCTION fail_capture() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF NEW.url='https://example.com/abort' THEN RAISE EXCEPTION 'test'; END IF; RETURN NEW; END $$; CREATE TRIGGER fail_capture BEFORE INSERT ON web_captures FOR EACH ROW EXECUTE FUNCTION fail_capture()");
  const invalidPdf='%PDF-1.4\nfailed-fixture\n%%EOF';assert.equal((await post(0,'https://example.com/abort','d'.repeat(64),invalidPdf)).status,500);
  assert.equal(existsSync(join(dir,'shared',createHash('sha256').update(invalidPdf).digest('hex')+'.pdf')),false);
  const pdf=new FormData();pdf.append('file',new Blob(['%PDF-1.4\n%%EOF'],{type:'application/pdf'}),'ordinary.pdf');const upload=await fetch(`${base}/api/papers`,{method:'POST',body:pdf});assert.equal(upload.status,201);const uploadItem=await upload.json();assert.equal(uploadItem.origin,'upload');assert.notEqual(uploadItem.shared_version_id,aVersion);
  assert.equal((await fetch(`${base}/api/papers/${a.itemId}`,{headers:{'test-user':'1'}})).status,404);
  const info=await(await fetch(`${base}/api/papers/${a.itemId}`)).json();assert.equal(info.webCapture.url,'https://example.com/post');
  const summaries=await fetch(`${base}/api/papers/${a.itemId}/summary`,{method:'POST'});assert.equal(summaries.status,200);assert.equal(Number((await pool.query('SELECT count(*) FROM shared_summaries')).rows[0].count),0);assert.equal(Number((await pool.query('SELECT count(*) FROM private_summaries')).rows[0].count),1);
  const translation=await fetch(`${base}/api/papers/${a.itemId}/layout-translation`,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({page:1,segments:[{id:'s0',text:'An example paragraph'}]})});assert.equal(translation.status,200);assert.equal(Number((await pool.query('SELECT count(*) FROM private_translations')).rows[0].count),1);assert.equal(Number((await pool.query('SELECT count(*) FROM shared_translations')).rows[0].count),0);
  // 웹 캡처의 인용 미리보기는 외부에 묻지 않고, 다른 사용자의 항목은 404다.
  const preview=body=>({method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body)});
  assert.deepEqual(await(await fetch(`${base}/api/papers/${a.itemId}/reference-preview`,preview({arxiv:'2309.10668',title:'Private page link target'}))).json(),{found:false});
  assert.equal((await fetch(`${base}/api/papers/${a.itemId}/reference-preview`,{...preview({}),headers:{'content-type':'application/json','test-user':'1'}})).status,404);
  assert.equal((await fetch(`${base}/api/papers/${a.itemId}/reference-preview`,preview({title:5}))).status,400);
  // 구조 정보는 소유자의 웹 캡처에서만 읽히고, 형식이 틀리면 저장하지 않는다.
  const structured=await post(0,'https://example.com/structured','e'.repeat(64),undefined,JSON.stringify(structure));assert.equal(structured.status,201);const s=await structured.json();
  assert.deepEqual(await(await fetch(`${base}/api/papers/${s.itemId}/web-structure`)).json(),{structure});
  assert.equal((await fetch(`${base}/api/papers/${s.itemId}/web-structure`,{headers:{'test-user':'1'}})).status,404);
  assert.deepEqual(await(await fetch(`${base}/api/papers/${a.itemId}/web-structure`)).json(),{structure:null});
  assert.equal((await fetch(`${base}/api/papers/${uploadItem.id}/web-structure`)).status,404);
  assert.equal((await post(0,'https://example.com/broken','f'.repeat(64),undefined,'{"version":2}')).status,400);
  assert.equal(Number((await pool.query("SELECT count(*) FROM web_captures WHERE url='https://example.com/broken'")).rows[0].count),0);
  assert.equal((await fetch(`${base}/api/papers/${s.itemId}/trash`,{method:'POST'})).status,204);assert.equal((await fetch(`${base}/api/papers/${s.itemId}`,{method:'DELETE'})).status,204);assert.equal((await fetch(`${base}/api/papers/${s.itemId}/web-structure`)).status,404);
  assert.equal(Number((await pool.query('SELECT count(*) FROM web_captures WHERE library_item_id=$1',[s.itemId])).rows[0].count),0);
  const graph=await(await fetch(`${base}/api/library/graph`)).json();assert.equal(graph.unmatched.some(x=>[a.itemId,c.itemId].includes(x.id)),false);
  assert.equal((await fetch(`${base}/api/papers/${a.itemId}/trash`,{method:'POST'})).status,204);
  const replacement=await post();assert.equal(replacement.status,201);
  assert.equal((await fetch(`${base}/api/papers/${a.itemId}`,{method:'DELETE'})).status,204);
  assert.equal(Number((await pool.query('SELECT count(*) FROM versions WHERE id=$1',[aVersion])).rows[0].count),0);
  assert.equal((await fetch(`${base}/api/papers/${b.itemId}`,{headers:{'test-user':'1'}})).status,200);assert.equal((await fetch(`${base}/api/papers/${c.itemId}`)).status,200);
 }finally{if(old===undefined)delete process.env.SUNLIGHT_AI;else process.env.SUNLIGHT_AI=old;if(server)await new Promise(r=>server.close(r));await pool?.end();await admin.query(`DROP DATABASE IF EXISTS "${name}"`).catch(()=>{});await admin.end().catch(()=>{});rmSync(dir,{recursive:true,force:true})}
});

test('saving the same address again replaces the capture, keeps notes and asks before dropping page marks',{skip:!url},async()=>{
 const name=`sunlight_web_replace_${process.pid}`,admin=new pg.Client({connectionString:url}),target=new URL(url),dir=mkdtempSync(join(tmpdir(),'sunlight-web-replace-'));target.pathname=`/${name}`;
 let pool,server;
 try{
  await admin.connect();await admin.query(`CREATE DATABASE "${name}"`);pool=new pg.Pool({connectionString:target.href});await applySchema(pool);
  const user=randomUUID();await pool.query('INSERT INTO users(id,google_sub_hash) VALUES($1,$2)',[user,'e'.repeat(64)]);
  const app=express();app.use(express.json());app.use((req,_res,next)=>{req.userId=user;next()});webCaptureRoutes(app,pool,dir);
  server=app.listen(0,'127.0.0.1');await new Promise(r=>server.once('listening',r));const base=`http://127.0.0.1:${server.address().port}`;
  const post=async({hash='a'.repeat(64),pdf='%PDF-1.4\nfirst\n%%EOF',shape=structure,mode}={})=>{
   const body=new FormData();body.append('file',new Blob([pdf],{type:'application/pdf'}),'capture.pdf');
   for(const [k,v] of Object.entries({url:'https://example.com/axion',title:'Axion',siteName:'Example',contentHash:hash,capturedAt:'2026-11-16T12:00:00Z',structure:JSON.stringify(shape),...(mode?{mode}:{})}))body.append(k,v);
   const response=await fetch(`${base}/api/import/web`,{method:'POST',body});return {code:response.status,...await response.json()};
  };
  const file=pdf=>join(dir,'shared',createHash('sha256').update(pdf).digest('hex')+'.pdf'),one=async(sql,params)=>(await pool.query(sql,params)).rows[0];
  const first=await post();assert.equal(first.code,201);const item=first.itemId;
  await pool.query("UPDATE library_items SET note='내 노트',rating=4 WHERE id=$1",[item]);await pool.query("INSERT INTO paper_tags(library_item_id,tag) VALUES($1,'agent')",[item]);
  await pool.query("INSERT INTO private_summaries(library_item_id,mode,short_summary,summary) VALUES($1,'m','짧은','요약')",[item]);
  // 본문과 구조가 같으면 바꾸지 않는다.
  assert.deepEqual(await post(),{code:200,status:'unchanged',itemId:item});
  // 레이아웃만 바뀌면(구조 정보가 다름) 같은 항목을 새 PDF로 바꾸고, 노트·태그·별점과 요약은 남기며 예전 판본과 파일을 지운다.
  const oldVersion=(await one('SELECT version_id FROM library_items WHERE id=$1',[item])).version_id,second='%PDF-1.4\nsecond\n%%EOF';
  assert.deepEqual(await post({pdf:second,shape:{...structure,width:900}}),{code:200,status:'updated',itemId:item});
  const after=await one("SELECT i.version_id,i.note,i.rating,v.pdf_hash,w.structure->>'width' AS width FROM library_items i JOIN versions v ON v.id=i.version_id JOIN web_captures w ON w.library_item_id=i.id WHERE i.id=$1",[item]);
  assert.notEqual(after.version_id,oldVersion);assert.deepEqual([after.note,after.rating,after.width],['내 노트',4,'900']);assert.equal(after.pdf_hash,createHash('sha256').update(second).digest('hex'));
  assert.equal((await one('SELECT count(*)::int n FROM versions WHERE id=$1',[oldVersion])).n,0);assert.equal(existsSync(file('%PDF-1.4\nfirst\n%%EOF')),false);assert.equal(existsSync(file(second)),true);
  assert.equal((await one('SELECT count(*)::int n FROM paper_tags WHERE library_item_id=$1',[item])).n,1);assert.equal((await one('SELECT count(*)::int n FROM private_summaries WHERE library_item_id=$1',[item])).n,1);
  // 하이라이트가 있으면 본문이 바뀌어도 먼저 묻는다. 묻는 동안에는 아무것도 바꾸지 않는다.
  await pool.query("INSERT INTO highlights(id,library_item_id,page,selected_text,rects,color) VALUES($1,$2,1,'key','[]','yellow')",[randomUUID(),item]);
  const ask=await post({hash:'b'.repeat(64),pdf:'%PDF-1.4\nthird\n%%EOF'});
  assert.deepEqual(ask,{code:409,status:'confirm',itemId:item,marks:{highlights:1,annotations:0,ink:0,figures:0}});
  assert.equal((await one('SELECT version_id FROM library_items WHERE id=$1',[item])).version_id,after.version_id);
  // 바꾸기: 하이라이트와 (본문이 바뀌었으므로) 요약을 지우고, 노트는 남긴다.
  assert.deepEqual(await post({hash:'b'.repeat(64),pdf:'%PDF-1.4\nthird\n%%EOF',mode:'replace'}),{code:200,status:'updated',itemId:item});
  assert.equal((await one('SELECT count(*)::int n FROM highlights WHERE library_item_id=$1',[item])).n,0);assert.equal((await one('SELECT count(*)::int n FROM private_summaries WHERE library_item_id=$1',[item])).n,0);
  assert.equal((await one('SELECT note FROM library_items WHERE id=$1',[item])).note,'내 노트');assert.equal((await one('SELECT content_hash FROM web_captures WHERE library_item_id=$1',[item])).content_hash,'b'.repeat(64));
  // 따로 저장: 새 항목을 만들고, 다음 비교는 가장 최근 항목을 기준으로 한다. 잘못된 방식은 거부한다.
  const separate=await post({hash:'c'.repeat(64),pdf:'%PDF-1.4\nfourth\n%%EOF',mode:'new'});assert.equal(separate.code,201);assert.notEqual(separate.itemId,item);
  assert.deepEqual(await post({hash:'c'.repeat(64),pdf:'%PDF-1.4\nfifth\n%%EOF'}),{code:200,status:'unchanged',itemId:separate.itemId});
  assert.equal((await post({mode:'merge'})).code,400);
 }finally{
  if(server)await new Promise(r=>server.close(r));await pool?.end();await admin.query(`DROP DATABASE IF EXISTS "${name}"`).catch(()=>{});await admin.end().catch(()=>{});rmSync(dir,{recursive:true,force:true});
 }
});
