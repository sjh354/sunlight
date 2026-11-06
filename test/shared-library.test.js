import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync,readdirSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {DatabaseSync} from 'node:sqlite';
import {createHash} from 'node:crypto';
import {createApp} from '../server/app.js';
import {createSharedLibrary} from '../server/shared-library.js';
import {createLibraryApp} from '../server/library-app.js';

function pdf(extra='',title='A sufficiently distinctive research paper title',reference='doi: 10.1234/example',author=null) {
 const text=`BT /F1 12 Tf 72 700 Td (${title}) Tj 0 -20 Td (${reference}) Tj ET`;
 const objects=['<< /Type /Catalog /Pages 2 0 R >>','<< /Type /Pages /Kids [3 0 R] /Count 1 >>','<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>','<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',`<< /Length ${text.length} >>\nstream\n${text}\nendstream`];
 if(author)objects.push(`<< /Title (${title}) /Author (${author}) >>`);
 let out='%PDF-1.4\n',offsets=[0];objects.forEach((v,i)=>{offsets.push(Buffer.byteLength(out));out+=`${i+1} 0 obj\n${v}\nendobj\n`});const xref=Buffer.byteLength(out);out+=`xref\n0 ${objects.length+1}\n0000000000 65535 f \n`+offsets.slice(1).map(x=>`${String(x).padStart(10,'0')} 00000 n \n`).join('')+`trailer\n<< /Size ${objects.length+1} /Root 1 0 R ${author?'/Info 6 0 R':''} >>\nstartxref\n${xref}\n%%EOF\n${extra}`;return new Blob([out],{type:'application/pdf'});
}

test('식별자가 연결되면 서로 다른 파일 판본은 유지하며 논문을 합친다',()=>{
 const dir=mkdtempSync(join(tmpdir(),'sunlight-catalog-'));
 try{const catalog=createSharedLibrary(dir);const a=catalog.add(Buffer.from('one'),{title:'A',text:'a',doi:'10.1234/example'});const b=catalog.add(Buffer.from('two'),{title:'A',text:'b',arxivId:'2401.12345v1'});assert.notEqual(a.work_id,b.work_id);
 const linked=catalog.add(Buffer.from('one'),{title:'A',text:'a',doi:'10.1234/example',arxivId:'2401.12345v2'});assert.equal(linked.work_id,catalog.version(b.id).work_id);assert.equal(catalog.db.prepare('SELECT count(*) n FROM works').get().n,1);assert.equal(catalog.db.prepare('SELECT count(*) n FROM versions').get().n,2);catalog.db.close();
 }finally{rmSync(dir,{recursive:true,force:true})}
});

test('두 계정이 공용 판본과 요약을 재사용하고 개인 기록은 격리한다',async()=>{
 const dir=mkdtempSync(join(tmpdir(),'sunlight-shared-'));let nonce;const originalFetch=globalThis.fetch;
 globalThis.fetch=(url,options)=>{const target=String(url);if(target.startsWith('https://api.crossref.org/works?'))return Promise.resolve(new Response(JSON.stringify({message:{items:[{title:['A sufficiently distinctive research paper title'],author:[{family:'Smith'}],DOI:'10.1234/example'}]}}),{headers:{'content-type':'application/json'}}));if(target.startsWith('https://api.crossref.org/works/'))return Promise.resolve(new Response(JSON.stringify({message:{title:['A sufficiently distinctive research paper title']}}),{headers:{'content-type':'application/json'}}));if(target==='https://arxiv.org/pdf/2401.12345')return Promise.resolve(new Response(pdf('% arxiv version')));if(target==='https://arxiv.org/src/2401.12345')return Promise.resolve(new Response('Public source'));if(target.startsWith('https://export.arxiv.org/api/query?'))return Promise.resolve(new Response('<feed><entry><id>http://arxiv.org/abs/2401.12345v1</id><title>A sufficiently distinctive research paper title</title><arxiv:doi>10.1234/example</arxiv:doi></entry></feed>'));return originalFetch(url,options)};
 const client={generateAuthUrl(o){nonce=o.nonce;return `https://accounts.google.com/?state=${o.state}`},async getToken(code){return {tokens:{id_token:code}}},async verifyIdToken({idToken}){return {getPayload:()=>({sub:idToken,nonce})}}};
 const server=createApp({dataRoot:dir,authOptions:{client,clientId:'test',clientSecret:'test'}}).listen(0,'127.0.0.1');await new Promise(r=>server.once('listening',r));const base=`http://127.0.0.1:${server.address().port}`;
 const login=async name=>{let r=await fetch(base+'/api/auth/google',{redirect:'manual'});const state=new URL(r.headers.get('location')).searchParams.get('state'),cookie=r.headers.get('set-cookie').split(';')[0];r=await fetch(`${base}/api/auth/callback?state=${state}&code=${name}`,{redirect:'manual',headers:{cookie}});return r.headers.getSetCookie().find(x=>x.startsWith('sunlight_session=')).split(';')[0]};
 const call=(cookie,path,method='GET',data)=>fetch(base+path,{method,headers:{cookie,...(data?{'content-type':'application/json'}:{})},...(data?{body:JSON.stringify(data)}:{})});
 try{
  const alice=await login('alice'),bob=await login('bob');
  async function upload(cookie,blob){const form=new FormData();form.append('file',blob,'paper.pdf');const r=await fetch(base+'/api/papers',{method:'POST',headers:{cookie},body:form});assert.equal(r.status,201);return r.json()}
  const a=await upload(alice,pdf()),b=await upload(bob,pdf());assert.notEqual(a.id,b.id);assert.equal(a.shared_version_id,b.shared_version_id);
  assert.equal((await call(bob,`/api/papers/${a.id}`)).status,404);
  await call(alice,`/api/papers/${a.id}`,'PATCH',{note:'개인 메모',rating:5});const repeated=await upload(alice,pdf());assert.equal(repeated.id,a.id);assert.equal(repeated.note,'개인 메모');assert.equal((await(await call(bob,`/api/papers/${b.id}`)).json()).note,'');
  assert.equal((await call(alice,`/api/papers/${a.id}/highlights`,'POST',{page:1,text:'paper',rects:[]})).status,201);assert.deepEqual(await(await call(bob,`/api/papers/${b.id}/highlights`)).json(),[]);
  await call(alice,`/api/papers/${a.id}/annotations`,'POST',{page:1,text:'paper',body:'개인 주석',rects:[]});assert.deepEqual(await(await call(bob,`/api/papers/${b.id}/annotations`)).json(),[]);
  await call(alice,'/api/ai','POST',{paperId:a.id,action:'ask',question:'개인 질문'});assert.deepEqual(await(await call(bob,`/api/papers/${b.id}/messages`)).json(),[]);
  const first=await(await call(alice,`/api/papers/${a.id}/summary`,'POST',{})).json(),second=await(await call(bob,`/api/papers/${b.id}/summary`,'POST',{})).json();assert.equal(first.cached,false);assert.equal(second.cached,true);assert.equal(second.summary,first.summary);
  const body={page:1,segments:[{id:'s0',text:'A sufficiently distinctive research paper title'}]};const t1=await(await call(alice,`/api/papers/${a.id}/layout-translation`,'POST',body)).json(),t2=await(await call(bob,`/api/papers/${b.id}/layout-translation`,'POST',body)).json();assert.equal(t1.cached,false);assert.equal(t2.cached,true);
  const userKey=createHash('sha256').update('alice').digest('hex'),personalDb=new DatabaseSync(join(dir,'users',userKey,'library.sqlite'));const sourceHash=createHash('sha256').update(JSON.stringify(body.segments)).digest('hex');personalDb.prepare('INSERT INTO page_translations(paper_id,page,source_hash,mode,translations) VALUES(?,?,?,?,?)').run(a.id,1,sourceHash,'demo:v1',JSON.stringify([{id:'s0',text:'개인 번역'}]));personalDb.close();
  const mixedTranslations=await Promise.all([[alice,a.id],[bob,b.id]].map(([cookie,id])=>call(cookie,`/api/papers/${id}/layout-translation`,'POST',body).then(r=>r.json())));assert.equal(mixedTranslations[0].translations[0].text,'개인 번역');assert.equal(mixedTranslations[1].translations[0].text,body.segments[0].text);
  const privateBody={page:1,segments:[{id:'s0',text:'개인이 입력한 비공개 문장'}]};const privateA=await(await call(alice,`/api/papers/${a.id}/layout-translation`,'POST',privateBody)).json(),privateB=await(await call(bob,`/api/papers/${b.id}/layout-translation`,'POST',privateBody)).json();assert.equal(privateA.cached,false);assert.equal(privateB.cached,false);
  const c=await upload(bob,pdf('% changed metadata'));assert.notEqual(c.shared_version_id,a.shared_version_id);const sameContent=await(await call(bob,`/api/papers/${c.id}/summary`,'POST',{})).json();assert.equal(sameContent.cached,true);assert.equal(sameContent.summary,first.summary);
  const imported=await call(bob,'/api/import/arxiv','POST',{id:'2401.12345'});assert.equal(imported.status,201);assert.equal((await imported.json()).arxiv_id,'2401.12345');
  const unrelated=await upload(bob,pdf('% unrelated','An entirely different research paper heading'));const metadataMatch=await upload(bob,pdf('% title lookup','A sufficiently distinctive research paper title','Jane Smith','Jane Smith'));
  const db=new DatabaseSync(join(dir,'shared','catalog.sqlite'));assert.equal(db.prepare("SELECT count(*) n FROM identifiers WHERE kind='doi' AND value='10.1234/example'").get().n,1);assert.equal(db.prepare('SELECT count(*) n FROM works').get().n,2);assert.equal(db.prepare('SELECT count(*) n FROM versions').get().n,5);const work=id=>db.prepare('SELECT work_id FROM versions WHERE id=?').get(id).work_id;assert.notEqual(work(unrelated.shared_version_id),work(a.shared_version_id));assert.equal(work(metadataMatch.shared_version_id),work(a.shared_version_id));assert.equal(db.prepare("SELECT count(*) n FROM identifiers WHERE kind='arxiv' AND value='2401.12345'").get().n,1);db.close();
  assert.equal(readdirSync(join(dir,'shared')).filter(x=>x.endsWith('.pdf')).length,5);
 }finally{globalThis.fetch=originalFetch;await new Promise(r=>server.close(r));rmSync(dir,{recursive:true,force:true})}
});

test('기존 개인 데이터와 요약을 보존하고 공용 파일로 연결한다',async()=>{
 const dir=mkdtempSync(join(tmpdir(),'sunlight-migrate-'));const shared=createSharedLibrary(join(dir,'shared'));const user=join(dir,'user');
 const {mkdirSync}=await import('node:fs');mkdirSync(user);writeFileSync(join(user,'old.pdf'),Buffer.from(await pdf().arrayBuffer()));
 const old=new DatabaseSync(join(user,'library.sqlite'));old.exec(`CREATE TABLE papers(id TEXT PRIMARY KEY,title TEXT NOT NULL,arxiv_id TEXT,filename TEXT NOT NULL,text TEXT NOT NULL DEFAULT '',rating INTEGER NOT NULL DEFAULT 0,note TEXT NOT NULL DEFAULT '',created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,last_opened_at TEXT,source_text TEXT NOT NULL DEFAULT '');
 CREATE TABLE highlights(id TEXT PRIMARY KEY,paper_id TEXT NOT NULL,page INTEGER NOT NULL,text TEXT NOT NULL,rects TEXT NOT NULL,color TEXT NOT NULL,created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP);
 CREATE TABLE messages(id TEXT PRIMARY KEY,paper_id TEXT NOT NULL,role TEXT NOT NULL,content TEXT NOT NULL,created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP);
 CREATE TABLE paper_summaries(paper_id TEXT NOT NULL,mode TEXT NOT NULL,short_summary TEXT NOT NULL,summary TEXT NOT NULL,created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,PRIMARY KEY(paper_id,mode));
 INSERT INTO papers(id,title,filename,text,note) VALUES('old','논문','old.pdf','기존 본문','개인 메모');
 INSERT INTO highlights(id,paper_id,page,text,rects,color) VALUES('h','old',1,'본문','[]','yellow');
 INSERT INTO paper_summaries(paper_id,mode,short_summary,summary) VALUES('old','demo:v2','기존 발췌','기존 요약');`);old.close();
 const server=createLibraryApp(user,shared).listen(0,'127.0.0.1');await new Promise(r=>server.once('listening',r));const base=`http://127.0.0.1:${server.address().port}`;
 try{const p=await(await fetch(base+'/api/papers/old')).json();assert.equal(p.note,'개인 메모');assert.ok(p.shared_version_id);assert.equal((await(await fetch(base+'/api/papers/old/highlights')).json()).length,1);const summary=await(await fetch(base+'/api/papers/old/summary',{method:'POST'})).json();assert.equal(summary.summary,'기존 요약');assert.equal(summary.cached,true);assert.equal((await fetch(base+'/api/papers/old/file')).status,200);assert.ok(readdirSync(user).includes('old.pdf'));
 }finally{await new Promise(r=>server.close(r));shared.db.close();rmSync(dir,{recursive:true,force:true})}
});

test('두 계정의 동시 요약은 AI를 한 번 호출하고 키워드를 공유한다',async()=>{
 const {createServer}=await import('node:http');const dir=mkdtempSync(join(tmpdir(),'sunlight-shared-ai-'));let calls=0;
 const mock=createServer(async(req,res)=>{calls++;for await(const chunk of req){};res.writeHead(200,{'content-type':'application/json'});res.end(JSON.stringify({id:'resp_test',object:'response',status:'completed',output:[{id:'msg_test',type:'message',role:'assistant',status:'completed',content:[{type:'output_text',text:JSON.stringify({short_summary:'세 줄',summary:'공용 요약',keywords:['공용 키워드']}),annotations:[]}]}]}))});await new Promise(r=>mock.listen(0,'127.0.0.1',r));
 const before={};for(const key of ['SUNLIGHT_AI','SUNLIGHT_DEMO','OPENAI_API_KEY','OPENAI_BASE_URL'])before[key]=process.env[key];Object.assign(process.env,{SUNLIGHT_AI:'1',SUNLIGHT_DEMO:'0',OPENAI_API_KEY:'test-key',OPENAI_BASE_URL:`http://127.0.0.1:${mock.address().port}/v1`});
 const originalFetch=globalThis.fetch;globalThis.fetch=(url,options)=>String(url).startsWith('https://api.crossref.org/works/')?Promise.resolve(new Response(JSON.stringify({message:{title:['A sufficiently distinctive research paper title']}}),{headers:{'content-type':'application/json'}})):originalFetch(url,options);
 const shared=createSharedLibrary(join(dir,'shared'));const servers=['a','b'].map(name=>createLibraryApp(join(dir,name),shared).listen(0,'127.0.0.1'));await Promise.all(servers.map(s=>new Promise(r=>s.once('listening',r))));const urls=servers.map(s=>`http://127.0.0.1:${s.address().port}`);
 try{const ids=[];for(const url of urls){const form=new FormData();form.append('file',pdf(),'test.pdf');const r=await fetch(url+'/api/papers',{method:'POST',body:form});assert.equal(r.status,201);ids.push((await r.json()).id)}
 const results=await Promise.all(urls.map((url,i)=>fetch(`${url}/api/papers/${ids[i]}/summary`,{method:'POST'}).then(r=>r.json())));assert.equal(calls,1);for(const result of results){assert.equal(result.summary,'공용 요약');assert.deepEqual(result.keywords,['공용 키워드'])}
 const again=await(await fetch(`${urls[1]}/api/papers/${ids[1]}/summary`,{method:'POST'})).json();assert.equal(again.cached,true);assert.deepEqual(again.keywords,['공용 키워드']);
 const personal=new DatabaseSync(join(dir,'a','library.sqlite'));personal.prepare('INSERT INTO paper_summaries(paper_id,mode,short_summary,summary) VALUES(?,?,?,?)').run(ids[0],`openai:v2:${process.env.OPENAI_MODEL||'gpt-6-luna'}`,'개인','개인 제목이 포함된 기존 요약');personal.close();shared.db.exec('DELETE FROM summaries');
 const mixed=await Promise.all(urls.map((url,i)=>fetch(`${url}/api/papers/${ids[i]}/summary`,{method:'POST'}).then(r=>r.json())));assert.equal(mixed[0].summary,'개인 제목이 포함된 기존 요약');assert.equal(mixed[1].summary,'공용 요약');assert.equal(calls,2);
 }finally{globalThis.fetch=originalFetch;for(const [key,value] of Object.entries(before))if(value===undefined)delete process.env[key];else process.env[key]=value;await Promise.all(servers.map(s=>new Promise(r=>s.close(r))));await new Promise(r=>mock.close(r));shared.db.close();rmSync(dir,{recursive:true,force:true})}
});
