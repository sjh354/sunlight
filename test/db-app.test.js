import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,readFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import pg from 'pg';
import {createPostgresApp} from '../server/db/app.js';
const url=process.env.SUNLIGHT_TEST_POSTGRES;
function samplePdf(){const text='BT /F1 12 Tf 72 700 Td (A test paper about science.) Tj ET';const objects=['<< /Type /Catalog /Pages 2 0 R >>','<< /Type /Pages /Kids [3 0 R] /Count 1 >>','<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>','<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',`<< /Length ${text.length} >>\nstream\n${text}\nendstream`];let pdf='%PDF-1.4\n',offsets=[0];objects.forEach((x,i)=>{offsets.push(Buffer.byteLength(pdf));pdf+=`${i+1} 0 obj\n${x}\nendobj\n`});let start=Buffer.byteLength(pdf);pdf+='xref\n0 6\n0000000000 65535 f \n'+offsets.slice(1).map(x=>`${String(x).padStart(10,'0')} 00000 n \n`).join('')+`trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n${start}\n%%EOF\n`;return new Blob([pdf],{type:'application/pdf'});}
test('PostgreSQL app shares PDFs but keeps users and AI history private',{skip:!url},async()=>{
 const name=`sunlight_app_${process.pid}`,admin=new pg.Client({connectionString:url}),target=new URL(url),root=mkdtempSync(join(tmpdir(),'sunlight-app-pg-'));target.pathname=`/${name}`;
 let pool,server,nonce;
 try{
  await admin.connect();await admin.query(`CREATE DATABASE "${name}"`);pool=new pg.Pool({connectionString:target.href});await pool.query(readFileSync(new URL('../server/db/schema.sql',import.meta.url),'utf8'));await pool.query(readFileSync(new URL('../server/db/catalog-migration.sql',import.meta.url),'utf8'));
  const client={generateAuthUrl(o){nonce=o.nonce;return `https://accounts.google.com/?state=${o.state}`;},async getToken(code){return {tokens:{id_token:code}};},async verifyIdToken({idToken}){return {getPayload:()=>({sub:idToken,nonce})};}};
  const {app}=createPostgresApp({pool,dataRoot:root,authOptions:{client,clientId:'test',clientSecret:'test'}});server=app.listen(0,'127.0.0.1');await new Promise(r=>server.once('listening',r));const base=`http://127.0.0.1:${server.address().port}`;
  const login=async name=>{let r=await fetch(base+'/api/auth/google',{redirect:'manual'});const state=new URL(r.headers.get('location')).searchParams.get('state'),cookie=r.headers.get('set-cookie').split(';')[0];r=await fetch(`${base}/api/auth/callback?state=${state}&code=${name}`,{redirect:'manual',headers:{cookie}});return r.headers.getSetCookie().find(x=>x.startsWith('sunlight_session=')).split(';')[0];};
  const call=(cookie,path,method='GET',body)=>fetch(base+path,{method,headers:{cookie,...(body?{'content-type':'application/json'}:{})},...(body?{body:JSON.stringify(body)}:{})});
  const upload=async cookie=>{const form=new FormData();form.append('file',samplePdf(),'paper.pdf');const response=await fetch(base+'/api/papers',{method:'POST',headers:{cookie},body:form});assert.equal(response.status,201,await response.clone().text());return response.json();};
  const alice=await login('alice'),bob=await login('bob'),a=await upload(alice),b=await upload(bob);
  await pool.query("INSERT INTO catalog_entries(openalex_id,arxiv_id,title,citation_count) VALUES('https://openalex.org/W1','1706.03762','A 100% test',1000)");
  assert.equal((await(await call(alice,'/api/catalog?q=100%25')).json()).length,1);
  assert.equal((await(await call(alice,'/api/catalog?q=other')).json()).length,0);
  assert.equal((await fetch(base+'/api/catalog?q=test')).status,401);
  await pool.query("INSERT INTO catalog_references(citing_id,cited_id) VALUES('https://openalex.org/W1','https://openalex.org/W2')");
  await pool.query("UPDATE library_items SET arxiv_id='1706.03762v1' WHERE id=$1",[a.id]);
  assert.equal((await(await call(alice,`/api/papers/${a.id}/catalog-references`)).json()).items[0].cited_id,'https://openalex.org/W2');
  await pool.query("INSERT INTO catalog_graph_works(openalex_id,title,citation_count) VALUES('https://openalex.org/W3','Graph paper',501)");
  await pool.query("INSERT INTO catalog_graph_references(citing_id,cited_id) VALUES('https://openalex.org/W3','https://openalex.org/W1')");
  assert.equal((await(await call(alice,'/api/catalog/graph?q=Graph')).json())[0].openalex_id,'https://openalex.org/W3');
  assert.equal((await(await call(alice,'/api/catalog/graph/W1/references?direction=incoming')).json()).items[0].title,'Graph paper');
  assert.equal((await fetch(base+'/api/catalog/graph?q=Graph')).status,401);
  const incoming=await(await call(alice,`/api/papers/${a.id}/catalog-references?direction=incoming`)).json();
  assert.equal(incoming.items[0].title,'Graph paper');
  assert.equal((await call(bob,`/api/papers/${a.id}/catalog-references`)).status,404);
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
  assert.deepEqual(await(await call(alice,`/api/papers/${a.id}/citations`)).json(),{references:[],cited_by:[]});
 }finally{if(server)await new Promise(r=>server.close(r));await pool?.end();await admin.query(`DROP DATABASE IF EXISTS "${name}"`).catch(()=>{});await admin.end().catch(()=>{});rmSync(root,{recursive:true,force:true});}
});
