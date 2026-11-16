import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {randomUUID} from 'node:crypto';
import express from 'express';
import pg from 'pg';
import {applySchema} from '../server/db/schema.js';
import {postgresLibraryRoutes} from '../server/db/library-routes.js';
import {exportData} from '../server/db/export.js';
const url=process.env.SUNLIGHT_TEST_POSTGRES;
const sql=file=>readFileSync(new URL(`../server/db/${file}`,import.meta.url),'utf8');

async function withDatabase(label,run){
  const name=`sunlight_${label}_${process.pid}`,admin=new pg.Client({connectionString:url}),target=new URL(url);target.pathname=`/${name}`;let pool;
  try{await admin.connect();await admin.query(`CREATE DATABASE "${name}"`);pool=new pg.Pool({connectionString:target.href});await run(pool)}
  finally{await pool?.end();await admin.query(`DROP DATABASE IF EXISTS "${name}"`).catch(()=>{});await admin.end().catch(()=>{})}
}
async function user(pool){const id=randomUUID();await pool.query('INSERT INTO users(id,google_sub_hash) VALUES($1,$2)',[id,randomUUID().replace(/-/g,'').padEnd(64,'0')]);return id}
async function paper(pool,owner){const work=randomUUID(),version=randomUUID(),id=randomUUID();
  await pool.query('INSERT INTO works(id,title) VALUES($1,$2)',[work,'paper']);await pool.query('INSERT INTO versions(id,work_id,pdf_hash,filename) VALUES($1,$2,$3,$4)',[version,work,randomUUID(),'paper.pdf']);
  await pool.query('INSERT INTO library_items(id,user_id,version_id,title) VALUES($1,$2,$3,$4)',[id,owner,version,'paper']);return id}

test('folder tree migration keeps existing folders and can run twice',{skip:!url},()=>withDatabase('folder_migration',async pool=>{
  // 폴더 트리 이관 전까지의 스키마에 기존 폴더·논문 연결을 넣고 이관한다.
  const files=['schema.sql','catalog-migration.sql','registry-migration.sql','identity-migration.sql','metadata-migration.sql','web-capture-migration.sql','ink-migration.sql','ink-style-migration.sql','reading-list-migration.sql','user-settings-migration.sql'];
  for(const file of files)await pool.query(sql(file));
  const owner=await user(pool),item=await paper(pool,owner),folder=randomUUID();
  await pool.query("INSERT INTO folders(id,user_id,name) VALUES($1,$2,'Old')",[folder,owner]);await pool.query('INSERT INTO paper_folders VALUES($1,$2,$3)',[item,folder,owner]);
  await pool.query(sql('folder-tree-migration.sql'));await pool.query(sql('folder-tree-migration.sql'));
  assert.deepEqual((await pool.query('SELECT name,parent_id FROM folders')).rows,[{name:'Old',parent_id:null}]);
  assert.equal((await pool.query('SELECT count(*)::int AS n FROM paper_folders WHERE library_item_id=$1',[item])).rows[0].n,1);
  await assert.rejects(pool.query("INSERT INTO folders(id,user_id,name) VALUES($1,$2,'old')",[randomUUID(),owner]),{code:'23505'});
}));

test('folder tree migration stops when a paper is in two folders',{skip:!url},()=>withDatabase('folder_conflict',async pool=>{
  const files=['schema.sql','catalog-migration.sql','registry-migration.sql','identity-migration.sql','metadata-migration.sql','web-capture-migration.sql','ink-migration.sql','ink-style-migration.sql','reading-list-migration.sql','user-settings-migration.sql'];
  for(const file of files)await pool.query(sql(file));
  const owner=await user(pool),item=await paper(pool,owner),[a,b]=[randomUUID(),randomUUID()];
  await pool.query("INSERT INTO folders(id,user_id,name) VALUES($1,$3,'A'),($2,$3,'B')",[a,b,owner]);await pool.query('INSERT INTO paper_folders VALUES($1,$2,$4),($1,$3,$4)',[item,a,b,owner]);
  const client=await pool.connect();
  try{await client.query('BEGIN');await assert.rejects(client.query(sql('folder-tree-migration.sql')),{code:'23505'});await client.query('ROLLBACK')}finally{client.release()}
  assert.equal((await pool.query("SELECT count(*)::int AS n FROM information_schema.columns WHERE table_name='folders' AND column_name='parent_id'")).rows[0].n,0);
}));

test('folders nest up to five levels, move without cycles, and deleting keeps papers',{skip:!url},()=>withDatabase('folder_routes',async pool=>{
  await applySchema(pool);
  const owner=await user(pool),other=await user(pool),item=await paper(pool,owner);
  const app=express();app.use(express.json());app.use((req,res,next)=>{req.userId=req.get('x-test-user');next()});postgresLibraryRoutes(app,pool);
  const server=app.listen(0,'127.0.0.1');await new Promise(r=>server.once('listening',r));
  try{
    const base=`http://127.0.0.1:${server.address().port}`;
    const call=async(path,method='GET',body,who=owner)=>{const r=await fetch(base+path,{method,headers:{'x-test-user':who,'content-type':'application/json'},...(body?{body:JSON.stringify(body)}:{})});return {status:r.status,body:r.status===204?null:await r.json()}};
    const make=async(name,parentId=null)=>(await call('/api/folders','POST',{name,parentId})).body;
    // 같은 이름은 상위 폴더가 다르면 만들 수 있고, 같은 상위 안에서는 막는다.
    const top=await make('Top'),second=await make('Top');
    assert.equal(second.error,'같은 위치에 같은 이름의 폴더가 있습니다.');
    const levels=[top];for(let i=2;i<=5;i++)levels.push(await make(`L${i}`,levels.at(-1).id));
    assert.equal(levels[4].parent_id,levels[3].id);
    assert.equal((await call('/api/folders','POST',{name:'L6',parentId:levels[4].id})).status,400);
    assert.equal((await call('/api/folders','POST',{name:'x',parentId:top.id},other)).status,400);
    assert.equal((await make('L2',levels[2].id)).name,'L2');
    // 순환·깊이 초과 이동을 막고, 맨 위로 옮기기와 이름 바꾸기는 된다.
    assert.equal((await call(`/api/folders/${top.id}`,'PATCH',{parentId:levels[3].id})).status,400);
    const side=await make('Side');
    assert.equal((await call(`/api/folders/${levels[1].id}`,'PATCH',{parentId:side.id})).status,200);
    assert.equal((await call(`/api/folders/${side.id}`,'PATCH',{parentId:levels[0].id})).status,400);
    assert.deepEqual((await call(`/api/folders/${levels[1].id}`,'PATCH',{parentId:null,name:'Moved'})).body.parent_id,null);
    assert.equal((await call(`/api/folders/${levels[1].id}`,'PATCH',{name:'Other'},other)).status,404);
    // 논문은 폴더 하나에만 들어간다.
    assert.equal((await call(`/api/papers/${item}/organization`,'PUT',{folders:[levels[1].id,side.id],tags:[]})).status,400);
    assert.equal((await call(`/api/papers/${item}/organization`,'PUT',{folders:[levels[3].id],tags:['kept']})).status,200);
    const exported=JSON.parse((await exportData(pool,owner,'json')).body);
    assert.deepEqual(exported.items[0].folders,['Moved/L3/L4']);assert.ok(exported.folders.some(f=>f.path==='Moved/L3/L4/L5'));
    // 폴더를 지우면 하위 폴더도 지워지고 논문은 폴더 밖에 남는다.
    assert.equal((await call(`/api/folders/${levels[1].id}`,'DELETE')).status,204);
    assert.deepEqual((await call('/api/folders')).body.map(f=>f.name).sort(),['Side','Top']);
    assert.deepEqual((await call(`/api/papers/${item}/organization`)).body,{folders:[],tags:['kept']});
  }finally{await new Promise(r=>server.close(r))}
}));
