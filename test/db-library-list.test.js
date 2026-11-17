import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import express from 'express';
import pg from 'pg';
import {applySchema} from '../server/db/schema.js';
import {postgresPaperRoutes} from '../server/db/paper-routes.js';
import {postgresLibraryRoutes} from '../server/db/library-routes.js';
const url=process.env.SUNLIGHT_TEST_POSTGRES;

test('PostgreSQL library list filters, sorts and pages in the database, and folders carry their paper counts',{skip:!url},async()=>{
  const name=`sunlight_library_list_${process.pid}`,admin=new pg.Client({connectionString:url}),target=new URL(url);target.pathname=`/${name}`;
  const before={};for(const key of ['SUNLIGHT_AI','OPENAI_API_KEY'])before[key]=process.env[key];
  delete process.env.OPENAI_API_KEY;
  let pool,server;const root=mkdtempSync(join(tmpdir(),'sunlight-library-list-'));
  try{
    await admin.connect();await admin.query(`CREATE DATABASE "${name}"`);pool=new pg.Pool({connectionString:target.href});await applySchema(pool);
    const [user,other,research,vision]=Array.from({length:4},()=>randomUUID());
    await pool.query('INSERT INTO users(id,google_sub_hash) VALUES($1,$2),($3,$4)',[user,'a'.repeat(64),other,'b'.repeat(64)]);
    await pool.query('INSERT INTO folders(id,user_id,name,parent_id) VALUES($1,$3,$4,NULL),($2,$3,$5,$1)',[research,vision,user,'Research','Vision']);
    // 논문 25편: 앞의 3편은 Research, 다음 2편은 Vision, 나머지는 폴더 없음. 제목 번호가 클수록 최근에 열었다.
    const ids=[];
    for(let n=0;n<25;n++){
      const work=randomUUID(),version=randomUUID(),item=randomUUID();ids.push(item);
      await pool.query('INSERT INTO works(id,title) VALUES($1,$2)',[work,`Paper ${n}`]);
      await pool.query('INSERT INTO versions(id,work_id,pdf_hash,filename) VALUES($1,$2,$3,$4)',[version,work,version.replaceAll('-',''),'x.pdf']);
      await pool.query(`INSERT INTO library_items(id,user_id,version_id,title,rating,last_opened_at,created_at) VALUES($1,$2,$3,$4,$5,now()-make_interval(hours=>$6),now()-make_interval(days=>$6))`,
        [item,user,version,`Paper ${String(n).padStart(2,'0')}${n===7?' 100%_done':''}`,n%6,25-n]);
      if(n<3)await pool.query('INSERT INTO paper_folders(library_item_id,folder_id,user_id) VALUES($1,$2,$3)',[item,research,user]);
      else if(n<5)await pool.query('INSERT INTO paper_folders(library_item_id,folder_id,user_id) VALUES($1,$2,$3)',[item,vision,user]);
      if(n%5===0)await pool.query('INSERT INTO paper_tags(library_item_id,tag) VALUES($1,$2)',[item,n%10===0?'vision':'nlp']);
      if(n===10){
        await pool.query(`INSERT INTO work_metadata(work_id,venue,publication_year,authors,author_count,next_refresh_at) VALUES($1,'NeurIPS',2024,$2,3,now())`,[work,JSON.stringify([{name:'Ada Lovelace'},{name:'B'},{name:'C'}])]);
        await pool.query("INSERT INTO shared_summaries(version_id,mode,short_summary,summary) VALUES($1,'demo:v2','**문제** 지금 요약','상세'),($1,'openai:v5:old','예전 요약','상세')",[version]);
      }
    }
    // 휴지통 논문과 다른 계정 논문은 목록과 폴더 수에 들어가지 않는다.
    await pool.query('UPDATE library_items SET deleted_at=now() WHERE id=$1',[ids[24]]);
    const otherVersion=randomUUID(),otherWork=randomUUID();
    await pool.query('INSERT INTO works(id,title) VALUES($1,$2)',[otherWork,'Other']);
    await pool.query('INSERT INTO versions(id,work_id,pdf_hash,filename) VALUES($1,$2,$3,$4)',[otherVersion,otherWork,'other','x.pdf']);
    await pool.query("INSERT INTO library_items(id,user_id,version_id,title) VALUES($1,$2,$3,'Paper other')",[randomUUID(),other,otherVersion]);

    const app=express();app.use(express.json());app.use((req,res,next)=>{req.userId=user;next()});
    postgresPaperRoutes(app,pool,root);postgresLibraryRoutes(app,pool,root);
    server=app.listen(0,'127.0.0.1');await new Promise(r=>server.once('listening',r));
    const list=async query=>{const res=await fetch(`http://127.0.0.1:${server.address().port}/api/library?${query}`);assert.equal(res.status,200);return res.json()};
    const titles=r=>r.items.map(p=>p.title.slice(0,8));

    // 라이브러리: 폴더 밖 논문 19편(휴지통 제외)을 최근 연 순으로 10편씩 나눈다.
    let r=await list('view=all&pageSize=10&tags=1');
    assert.deepEqual([r.total,r.page,r.pageSize,r.items.length],[19,1,10,10]);assert.deepEqual(titles(r).slice(0,2),['Paper 23','Paper 22']);
    assert.deepEqual(r.tags,['nlp','vision']);
    r=await list('view=all&pageSize=10&page=2');assert.equal(r.items.length,9);assert.equal(r.tags,undefined);assert.equal(r.items.at(-1).title,'Paper 05');
    // 검색·필터 중에는 폴더 안 논문도 찾는다. %·_는 글자 그대로 찾는다.
    r=await list('view=all&q=paper%200');assert.deepEqual(titles(r).sort(),['Paper 00','Paper 01','Paper 02','Paper 03','Paper 04','Paper 05','Paper 06','Paper 07','Paper 08','Paper 09']);
    r=await list(`view=all&q=${encodeURIComponent('100%_')}`);assert.deepEqual(titles(r),['Paper 07']);
    r=await list('view=all&tag=vision&tag=nlp&sort=title');assert.deepEqual(titles(r),['Paper 00','Paper 05','Paper 10','Paper 15','Paper 20']);
    r=await list('view=all&rating=5&sort=added');assert.deepEqual(titles(r),['Paper 23','Paper 17','Paper 11','Paper 05']);
    // 폴더 화면은 바로 든 논문만 싣고, subtreeTotal은 하위 폴더까지 센다(필터 적용).
    r=await list(`view=${research}`);assert.deepEqual([r.total,r.subtreeTotal],[3,5]);
    r=await list(`view=${research}&rating=3`);assert.deepEqual([r.total,r.subtreeTotal],[0,2]);
    r=await list(`view=${vision}`);assert.deepEqual([r.total,r.subtreeTotal],[2,2]);
    // 휴지통·저자·학회·연도·지금 형식의 3줄 요약.
    r=await list('view=trash');assert.deepEqual(titles(r),['Paper 24']);
    const ten=(await list('view=all&q=Paper%2010')).items[0];
    assert.deepEqual([ten.first_author,ten.author_count,ten.venue,ten.publication_year,ten.short_summary],['Ada Lovelace',3,'NeurIPS',2024,'**문제** 지금 요약']);
    assert.equal((await list('view=all&q=Paper%2011')).items[0].short_summary,null);
    assert.equal((await fetch(`http://127.0.0.1:${server.address().port}/api/library?view=nope`)).status,400);
    // 폴더 목록의 paper_count는 바로 든 논문 수다.
    const base=`http://127.0.0.1:${server.address().port}`,folderCounts=async()=>Object.fromEntries((await(await fetch(`${base}/api/folders`)).json()).map(f=>[f.name,f.paper_count]));
    assert.deepEqual(await folderCounts(),{Research:3,Vision:2});
    // 여러 편 처리는 한 요청·한 트랜잭션이다. 남의 논문이나 없는 폴더가 섞이면 아무것도 바꾸지 않는다.
    const bulk=body=>fetch(`${base}/api/library/bulk`,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body)});
    await pool.query('INSERT INTO folder_suggestions(library_item_id,folder_id,reason) VALUES($1,$2,$3)',[ids[5],vision,'제안']);
    const foreign=(await pool.query('SELECT id FROM library_items WHERE user_id=$1',[other])).rows[0].id;
    assert.equal((await bulk({action:'move',items:[{id:ids[5],folderId:vision},{id:foreign,folderId:vision}]})).status,404);
    assert.equal((await bulk({action:'move',items:[{id:ids[5],folderId:randomUUID()}]})).status,404);
    assert.equal((await bulk({action:'move',items:[{id:ids[5],folderId:vision},{id:ids[5],folderId:vision}]})).status,400);
    assert.deepEqual(await folderCounts(),{Research:3,Vision:2});
    assert.deepEqual(await(await bulk({action:'move',items:[{id:ids[5],folderId:vision},{id:ids[6],folderId:vision},{id:ids[0],folderId:null}]})).json(),{changed:3});
    assert.deepEqual(await folderCounts(),{Research:2,Vision:4});
    assert.equal((await pool.query('SELECT count(*)::int AS n FROM folder_suggestions WHERE library_item_id=$1',[ids[5]])).rows[0].n,0);
    assert.deepEqual(await(await bulk({action:'reading',ids:[ids[8],ids[9]]})).json(),{changed:2});
    assert.deepEqual(titles(await list('view=recent&sort=title')),['Paper 08','Paper 09']);
    assert.deepEqual(await(await bulk({action:'trash',ids:[ids[8],ids[9]]})).json(),{changed:2});
    assert.deepEqual(await(await bulk({action:'restore',ids:[ids[9]]})).json(),{changed:1});
    // 영구 삭제는 휴지통에 있는 것만 지운다(9번은 복원돼서 남는다).
    assert.deepEqual(await(await bulk({action:'purge',ids:[ids[8],ids[9],ids[24]]})).json(),{changed:2});
    assert.equal((await pool.query('SELECT count(*)::int AS n FROM library_items WHERE id=ANY($1::uuid[])',[[ids[8],ids[9],ids[24]]])).rows[0].n,1);
  }finally{
    for(const [key,value] of Object.entries(before))if(value===undefined)delete process.env[key];else process.env[key]=value;
    server?.close();await pool?.end();await admin.query(`DROP DATABASE IF EXISTS "${name}"`).catch(()=>{});await admin.end().catch(()=>{});rmSync(root,{recursive:true,force:true});
  }
});
