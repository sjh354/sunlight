import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,readdirSync,rmSync} from 'node:fs';
import {randomUUID} from 'node:crypto';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import pg from 'pg';
import {createPostgresApp} from '../server/db/app.js';
import {applySchema} from '../server/db/schema.js';
import {lockCatalog,saveOpenAlexWork} from '../server/db/catalog.js';
import {runEnrichmentOnce} from '../server/db/enrichment.js';
import {deleteAccount} from '../server/db/account-data.js';
import {arxivPace} from '../server/arxiv.js';
// 이 파일은 가짜 fetch로 arXiv 응답을 흉내 내므로 요청 간격을 기다리지 않는다.
arxivPace.gapMs=0;
const url=process.env.SUNLIGHT_TEST_POSTGRES;
function samplePdf(body='A test paper about science.'){const text=`BT /F1 12 Tf 72 700 Td (${body}) Tj ET`;const objects=['<< /Type /Catalog /Pages 2 0 R >>','<< /Type /Pages /Kids [3 0 R] /Count 1 >>','<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>','<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',`<< /Length ${text.length} >>\nstream\n${text}\nendstream`];let pdf='%PDF-1.4\n',offsets=[0];objects.forEach((x,i)=>{offsets.push(Buffer.byteLength(pdf));pdf+=`${i+1} 0 obj\n${x}\nendobj\n`});let start=Buffer.byteLength(pdf);pdf+='xref\n0 6\n0000000000 65535 f \n'+offsets.slice(1).map(x=>`${String(x).padStart(10,'0')} 00000 n \n`).join('')+`trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n${start}\n%%EOF\n`;return new Blob([pdf],{type:'application/pdf'});}
test('PostgreSQL app shares PDFs but keeps users and AI history private',{skip:!url},async()=>{
 const name=`sunlight_app_${process.pid}`,admin=new pg.Client({connectionString:url}),target=new URL(url),root=mkdtempSync(join(tmpdir(),'sunlight-app-pg-'));target.pathname=`/${name}`;
 let pool,server,nonce;
 try{
  await admin.connect();await admin.query(`CREATE DATABASE "${name}"`);pool=new pg.Pool({connectionString:target.href});await applySchema(pool);
  const client={generateAuthUrl(o){nonce=o.nonce;return `https://accounts.google.com/?state=${o.state}`;},async getToken(code){return {tokens:{id_token:code}};},async verifyIdToken({idToken}){return {getPayload:()=>({sub:idToken,nonce})};}};
  const {app}=createPostgresApp({pool,dataRoot:root,authOptions:{client,clientId:'test',clientSecret:'test'}});server=app.listen(0,'127.0.0.1');await new Promise(r=>server.once('listening',r));const base=`http://127.0.0.1:${server.address().port}`;
  const login=async name=>{let r=await fetch(base+'/api/auth/google',{redirect:'manual'});const state=new URL(r.headers.get('location')).searchParams.get('state'),cookie=r.headers.get('set-cookie').split(';')[0];r=await fetch(`${base}/api/auth/callback?state=${state}&code=${name}`,{redirect:'manual',headers:{cookie}});return r.headers.getSetCookie().find(x=>x.startsWith('sunlight_session=')).split(';')[0];};
  const call=(cookie,path,method='GET',body)=>fetch(base+path,{method,headers:{cookie,...(body?{'content-type':'application/json'}:{})},...(body?{body:JSON.stringify(body)}:{})});
  const upload=async(cookie,pdf=samplePdf())=>{const form=new FormData();form.append('file',pdf,'paper.pdf');const response=await fetch(base+'/api/papers',{method:'POST',headers:{cookie},body:form});assert.equal(response.status,201,await response.clone().text());return response.json();};
  const alice=await login('alice'),bob=await login('bob'),a=await upload(alice),b=await upload(bob);
  const save=async work=>{const c=await pool.connect();try{await c.query('BEGIN');await lockCatalog(c);const id=await saveOpenAlexWork(c,work);await c.query('COMMIT');return id}catch(e){await c.query('ROLLBACK');throw e}finally{c.release()}};
  const W=n=>`https://openalex.org/W${n}`;
  const workOf=async n=>(await pool.query("SELECT work_id FROM work_identifiers WHERE kind='openalex' AND value=$1",[W(n)])).rows[0].work_id;
  const ids=nodes=>new Set(nodes.map(n=>n.openalex_id));
  // Registry works from the bulk collection; W1 is not known until the upload is linked.
  await save({id:W(3),title:'Graph paper',cited_by_count:501,referenced_works:[W(1)]});
  await save({id:W(4),title:'Second level',cited_by_count:900,referenced_works:[W(3)]});
  await save({id:W(5),title:'Below minimum',cited_by_count:499,referenced_works:[W(1)]});
  await save({id:W(6),title:'Prior research',cited_by_count:800,referenced_works:[W(7)]});
  await save({id:W(7),title:'Earlier research',cited_by_count:700,referenced_works:[W(6)]});
  await save({id:W(8),title:'Low citation prior',cited_by_count:400,referenced_works:[]});
  assert.equal(a.shared_version_id,b.shared_version_id);
  const uploaded=(await pool.query('SELECT v.work_id,v.origin FROM versions v WHERE v.id=$1',[a.shared_version_id])).rows[0];
  assert.equal(uploaded.origin,'upload');
  assert.equal((await(await call(alice,'/api/library/graph')).json()).unmatched[0].status,'pending');
  // The upload is linked by an exact DOI lookup and picks up the references that waited for W1.
  await pool.query("INSERT INTO work_identifiers(kind,value,work_id) VALUES('doi','10.1234/example',$1)",[uploaded.work_id]);
  const requested=[];
  const fetcher=async url=>{requested.push(String(url));return Response.json({id:W(1),title:'A 100% test',doi:'https://doi.org/10.1234/example',cited_by_count:10,referenced_works:[W(2),W(6),W(8)]})};
  assert.equal(await runEnrichmentOnce(pool,{fetcher}),true);assert.equal(await runEnrichmentOnce(pool,{fetcher}),false);
  assert.match(requested[0],/works\/doi:10\.1234%2Fexample/);
  assert.equal(await workOf(1),uploaded.work_id);
  assert.equal((await pool.query('SELECT count(*)::int n FROM enrichment_jobs')).rows[0].n,0);
  assert.equal((await(await call(alice,'/api/catalog?q=100%25')).json()).length,1);
  assert.equal((await(await call(alice,'/api/catalog?q=other')).json()).length,0);
  assert.equal((await fetch(base+'/api/catalog?q=test')).status,401);
  const outgoing=await(await call(alice,`/api/papers/${a.id}/catalog-references`)).json();
  assert.deepEqual(outgoing.items.map(x=>x.openalex_id),[W(6),W(8)],'references outside the registry have no title and are not listed');
  const incoming=await(await call(alice,`/api/papers/${a.id}/catalog-references?direction=incoming`)).json();
  assert.deepEqual(incoming.items.map(x=>x.title),['Graph paper','Below minimum']);
  const [graphPaper]=await(await call(alice,'/api/catalog?q=Graph')).json();
  assert.equal(graphPaper.openalex_id,W(3));
  assert.equal((await(await call(alice,`/api/works/${graphPaper.id}/references`)).json()).items[0].id,uploaded.work_id);
  assert.equal((await call(alice,'/api/works/not-a-work/references')).status,400);
  assert.equal((await call(bob,`/api/papers/${a.id}/catalog-references`)).status,404);
  const graph1=await(await call(alice,'/api/library/graph?depth=1&minimum=500')).json();
  assert.deepEqual(ids(graph1.nodes),new Set([W(1),W(3)]));
  assert.equal(graph1.nodes.find(n=>n.openalex_id===W(1)).paper.id,a.id);
  assert.deepEqual(graph1.edges,[{source:uploaded.work_id,target:await workOf(3)}]);
  const graph2=await(await call(alice,'/api/library/graph?depth=2&minimum=500')).json();
  assert.equal(graph2.nodes.find(n=>n.openalex_id===W(4)).depth,2);
  assert.equal(graph2.nodes.some(n=>n.openalex_id===W(5)),false);
  const prior1=await(await call(alice,'/api/library/graph?depth=0&priorDepth=1&minimum=500')).json();
  assert.deepEqual(ids(prior1.nodes),new Set([W(1),W(6)]));
  assert.deepEqual(prior1.edges,[{source:await workOf(6),target:uploaded.work_id}]);
  const prior2=await(await call(alice,'/api/library/graph?depth=0&priorDepth=2&minimum=500')).json();
  assert.equal(prior2.nodes.find(n=>n.openalex_id===W(7)).depth,2);
  assert.equal(prior2.nodes.some(n=>n.openalex_id===W(8)),false);
  const both=await(await call(alice,'/api/library/graph?depth=1&priorDepth=2&minimum=500')).json();
  assert.deepEqual(ids(both.nodes),new Set([W(1),W(3),W(6),W(7)]));
  assert.equal((await call(alice,'/api/library/graph?priorDepth=6')).status,400);
  assert.equal((await call(alice,'/api/library/graph?priorDepth=-1')).status,400);
  const bobGraph=await(await call(bob,'/api/library/graph?depth=1&minimum=500')).json();
  assert.equal(bobGraph.nodes.find(n=>n.openalex_id===W(1)).paper.id,b.id);
  assert.equal((await call(alice,'/api/library/graph?depth=6')).status,400);
  assert.equal((await call(alice,'/api/library/graph?minimum=499')).status,400);
  assert.equal((await fetch(base+'/api/library/graph')).status,401);
  assert.equal(a.shared_version_id,b.shared_version_id);assert.notEqual(a.id,b.id);assert.equal((await call(bob,`/api/papers/${a.id}`)).status,404);
  assert.equal((await call(alice,`/api/papers/${a.id}/file`)).status,200);
  assert.equal((await call(alice,`/api/papers/${a.id}`,'PATCH',{note:'private'})).status,200);assert.equal((await(await call(bob,`/api/papers/${b.id}`)).json()).note,'');
  assert.equal((await call(alice,'/api/ai','POST',{paperId:a.id,action:'ask',question:'question'})).status,200);
  assert.equal((await(await call(alice,`/api/papers/${a.id}/messages`)).json()).length,2);assert.deepEqual(await(await call(bob,`/api/papers/${b.id}/messages`)).json(),[]);
  const first=await(await call(alice,`/api/papers/${a.id}/summary`,'POST')).json();assert.equal(first.demo,true);assert.match(first.summary,/test paper/);
  const second=await(await call(bob,`/api/papers/${b.id}/summary`,'POST')).json();assert.equal(second.cached,true);
  await pool.query("INSERT INTO private_summaries(library_item_id,mode,short_summary,summary) VALUES($1,'demo:v2','private','private summary')",[a.id]);
  assert.equal((await(await call(alice,`/api/papers/${a.id}/summary`,'POST')).json()).summary,'private summary');
  assert.notEqual((await(await call(bob,`/api/papers/${b.id}/summary`,'POST')).json()).summary,'private summary');
  const translation=await(await call(alice,`/api/papers/${a.id}/layout-translation`,'POST',{page:1,segments:[{id:'s0',text:'A test paper about science.'}]})).json();assert.equal(translation.demo,true);
  const folder=await(await call(alice,'/api/folders','POST',{name:'reading'})).json();
  assert.equal((await call(alice,`/api/papers/${a.id}/organization`,'PUT',{folders:[folder.id],tags:['b','a']})).status,200);
  const [listed]=await(await call(alice,'/api/papers')).json();
  assert.deepEqual([listed.id,listed.tags,listed.folders],[a.id,['a','b'],[folder.id]]);
  assert.deepEqual((await(await call(bob,'/api/papers')).json()).map(p=>[p.tags,p.folders]),[[[],[]]]);
  const graphOf=async query=>(await(await call(alice,'/api/library/graph?depth=1&minimum=500'+query)).json());
  assert.equal((await graphOf('&tag=a&tag=zzz')).nodes.find(n=>n.openalex_id===W(1)).paper.id,a.id);
  assert.equal((await graphOf('&tag=zzz')).nodes.length,0);
  assert.equal((await graphOf(`&folder=${folder.id}`)).nodes.find(n=>n.openalex_id===W(1)).paper.id,a.id);
  assert.equal((await graphOf(`&tag=zzz&folder=${folder.id}`)).nodes.length,0);
  assert.equal((await call(alice,'/api/library/graph?folder=not-a-folder')).status,400);
  assert.equal('source_text' in a,false);assert.equal('source_text' in await(await call(alice,`/api/papers/${a.id}`)).json(),false);
  // Reading list: a registry work without a PDF, later linked to a shared arXiv PDF.
  const secondLevel=await workOf(4);
  const added=await call(alice,'/api/reading-list','POST',{workId:secondLevel});assert.equal(added.status,201);
  const item=await added.json();assert.equal(item.has_pdf,false);assert.equal(item.title,'Second level');
  assert.equal((await call(alice,'/api/reading-list','POST',{workId:secondLevel})).status,200);
  assert.equal((await(await call(alice,'/api/papers')).json()).find(p=>p.id===item.id).has_pdf,false);
  assert.equal((await(await call(alice,`/api/papers/${item.id}`)).json()).has_pdf,false);
  assert.equal((await call(alice,`/api/papers/${item.id}/file`)).status,404);
  assert.equal((await call(alice,`/api/papers/${item.id}/summary`,'POST')).status,404);
  assert.equal((await(await call(alice,'/api/catalog?q=Second')).json())[0].in_library,true);
  assert.equal((await(await call(alice,'/api/library/graph?depth=0')).json()).nodes.find(n=>n.openalex_id===W(4)).paper.id,item.id);
  // An earlier arXiv download of the same work is shared without fetching it again.
  await pool.query("INSERT INTO work_identifiers(kind,value,work_id) VALUES('arxiv','2101.00001',$1)",[secondLevel]);
  await pool.query("INSERT INTO versions(id,work_id,pdf_hash,filename,origin) VALUES($1,$2,'arxiv-hash','arxiv-hash.pdf','arxiv')",[randomUUID(),secondLevel]);
  const attached=await(await call(alice,'/api/import/arxiv','POST',{id:'2101.00001'})).json();
  assert.equal(attached.id,item.id);assert.equal(attached.has_pdf,true);
  const bobCopy=await call(bob,'/api/import/arxiv','POST',{id:'2101.00001'});assert.equal(bobCopy.status,201);
  assert.notEqual((await bobCopy.json()).id,item.id);
  // An upload without identifiers stays private and reports why it is not in the graph.
  const carol=await login('carol'),c=await upload(carol,samplePdf('Another private note.'));
  const privateWork=(await pool.query('SELECT work_id FROM versions WHERE id=$1',[c.shared_version_id])).rows[0].work_id;
  assert.equal((await call(carol,'/api/reading-list','POST',{workId:privateWork})).status,404);
  // 공유 링크는 공용 arXiv 판본만 가리킨다. 받은 사람은 제목을 보고 자기 서재에 추가하고, 업로드 판본은 열리지 않는다.
  assert.deepEqual(await(await call(carol,`/api/shared/${attached.shared_version_id}`)).json(),{title:'Second level',arxivId:'2101.00001',itemId:null});
  const received=await call(carol,`/api/shared/${attached.shared_version_id}`,'POST');assert.equal(received.status,201);const receivedItem=await received.json();
  assert.equal(receivedItem.shared_version_id,attached.shared_version_id);assert.equal((await(await call(carol,`/api/shared/${attached.shared_version_id}`)).json()).itemId,receivedItem.id);
  assert.equal((await call(alice,`/api/shared/${c.shared_version_id}`)).status,404);assert.equal((await call(alice,`/api/shared/${c.shared_version_id}`,'POST')).status,404);
  assert.equal(await runEnrichmentOnce(pool,{fetcher:async()=>{throw Error('no lookup expected')}}),true);
  assert.equal((await(await call(carol,'/api/library/graph')).json()).unmatched[0].status,'no_identifier');
  // PDFs are streamed to temporary files, which are removed on every outcome.
  const temporary=()=>readdirSync(join(root,'shared')).filter(f=>f.startsWith('.'));
  const form=new FormData();form.append('file',new Blob(['not a pdf']),'paper.pdf');
  assert.equal((await fetch(base+'/api/papers',{method:'POST',headers:{cookie:carol},body:form})).status,400);
  const realFetch=globalThis.fetch;let arxivPdf,arxivApi=()=>new Response('',{status:404});
  globalThis.fetch=async(address,options)=>{const u=String(address);if(u.startsWith(base))return realFetch(address,options);return u.includes('arxiv.org/pdf/')?arxivPdf():u.includes('export.arxiv.org/api/')?arxivApi(u):new Response('',{status:404})};
  try{
   arxivPdf=async()=>new Response(await samplePdf('A streamed arXiv paper.').arrayBuffer());
   const streamed=await(await call(carol,'/api/import/arxiv','POST',{id:'2101.00002'})).json();
   assert.match(await(await call(carol,`/api/papers/${streamed.id}/file`)).text(),/A streamed arXiv paper/);
   // Without arXiv metadata the ID is a placeholder title until the registry confirms one.
   assert.equal(streamed.title,'arXiv 2101.00002');
   {const db=await pool.connect();try{await db.query('BEGIN');await lockCatalog(db);await saveOpenAlexWork(db,{id:W(20),title:'Confirmed later',cited_by_count:1,referenced_works:[]},{workId:streamed.work_id});await db.query('COMMIT')}catch(e){await db.query('ROLLBACK');throw e}finally{db.release()}}
   assert.equal((await(await call(carol,`/api/papers/${streamed.id}`)).json()).title,'Confirmed later');
   // A registry work that already has a title supplies it at once.
   await save({id:W(21),title:'Known registry paper',cited_by_count:1,referenced_works:[]});
   await pool.query("INSERT INTO work_identifiers(kind,value,work_id) VALUES('arxiv','2101.00006',$1)",[await workOf(21)]);
   arxivPdf=async()=>new Response(await samplePdf('A registry arXiv paper.').arrayBuffer());
   assert.equal((await(await call(carol,'/api/import/arxiv','POST',{id:'2101.00006'})).json()).title,'Known registry paper');
   // A failed metadata request is asked once more.
   let metadataCalls=0;
   arxivApi=u=>{if(metadataCalls++===0)throw Error('network');return new Response(`<feed><entry><id>http://arxiv.org/abs/2101.00007v1</id><title>Retried title</title></entry></feed>`)};
   arxivPdf=async()=>new Response(await samplePdf('A retried arXiv paper.').arrayBuffer());
   assert.equal((await(await call(carol,'/api/import/arxiv','POST',{id:'2101.00007'})).json()).title,'Retried title');assert.equal(metadataCalls,2);
   arxivApi=()=>new Response('',{status:404});
   arxivPdf=()=>new Response('',{headers:{'content-length':String(101*1024*1024)}});
   assert.equal((await(await call(carol,'/api/import/arxiv','POST',{id:'2101.00003'})).json()).error,'파일 크기는 100MB 이하여야 합니다.');
   const chunk=new Uint8Array(1024*1024);let sent=0;
   arxivPdf=()=>new Response(new ReadableStream({pull(controller){if(sent++>101)controller.close();else controller.enqueue(chunk)}}));
   assert.equal((await(await call(carol,'/api/import/arxiv','POST',{id:'2101.00004'})).json()).error,'파일 크기는 100MB 이하여야 합니다.');
  }finally{globalThis.fetch=realFetch}
  assert.deepEqual(temporary(),[]);
  // 별도 프로세스에서 지워진 계정이 다시 로그인하면 예전 캐시가 아닌 새 계정에 저장한다.
  const dave=await login('dave');let daveFolder=await call(dave,'/api/folders','POST',{name:'old'});assert.equal(daveFolder.status,201);
  const oldId=(await pool.query('SELECT user_id FROM folders WHERE id=$1',[(await daveFolder.json()).id])).rows[0].user_id;
  await deleteAccount(pool,root,oldId);
  const newDave=await login('dave');daveFolder=await call(newDave,'/api/folders','POST',{name:'new'});assert.equal(daveFolder.status,201);
  const newId=(await pool.query('SELECT user_id FROM folders WHERE id=$1',[(await daveFolder.json()).id])).rows[0].user_id;assert.notEqual(newId,oldId);
 }finally{if(server)await new Promise(r=>server.close(r));await pool?.end();await admin.query(`DROP DATABASE IF EXISTS "${name}"`).catch(()=>{});await admin.end().catch(()=>{});rmSync(root,{recursive:true,force:true});}
});
