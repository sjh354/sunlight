import test from 'node:test';
import assert from 'node:assert/strict';
import {existsSync,mkdirSync,mkdtempSync,readFileSync,rmSync,writeFileSync} from 'node:fs';
import {createHash,randomUUID} from 'node:crypto';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import pg from 'pg';
import {addVersion} from '../server/db/catalog.js';
import {withPdfStore} from '../server/db/pdf-store.js';
import {applySchema} from '../server/db/schema.js';

const url=process.env.SUNLIGHT_TEST_POSTGRES;
test('stored PDFs exist only while a version points at them',{skip:!url},async()=>{
 const root=mkdtempSync(join(tmpdir(),'sunlight-pdf-store-'));
 const name=`sunlight_pdf_store_${process.pid}`,admin=new pg.Client({connectionString:url}),target=new URL(url);target.pathname=`/${name}`;
 let pool;
 try{
  await admin.connect();await admin.query(`CREATE DATABASE "${name}"`);pool=new pg.Pool({connectionString:target.href});await applySchema(pool);
  const input=text=>{const path=join(root,`input-${randomUUID()}`);writeFileSync(path,text);return path};
  const stored=text=>join(root,'shared',`${createHash('sha256').update(text).digest('hex')}.pdf`);

  // 저장 뒤 작업이 실패하면 이번에 새로 만든 파일을 지운다.
  await assert.rejects(withPdfStore(pool,root,async(c,store)=>{await store.save(input('failed'));throw Error('later step failed')}),/later step failed/);
  assert.equal(existsSync(stored('failed')),false);

  // 같은 이름인데 내용이 다른 파일은 올바른 내용으로 바꾼다.
  mkdirSync(join(root,'shared'),{recursive:true});writeFileSync(stored('kept'),'corrupted');
  const version=await withPdfStore(pool,root,async(c,store)=>addVersion(c,await store.save(input('kept')),{title:'kept'}));
  assert.equal(readFileSync(stored('kept'),'utf8'),'kept');

  // 판본을 지우고 커밋하면 쓰이지 않게 된 파일도 지운다. 실패한 작업은 파일을 남긴다.
  const rows=[{version_id:version.id,work_id:version.work_id,origin:'upload',filename:version.filename}];
  await assert.rejects(withPdfStore(pool,root,async(c,store)=>{await store.dropUnused(rows);throw Error('rolled back')}));
  assert.equal(existsSync(stored('kept')),true);
  await withPdfStore(pool,root,(c,store)=>store.dropUnused(rows));
  assert.equal(existsSync(stored('kept')),false);
  assert.equal((await pool.query('SELECT count(*)::int AS n FROM versions')).rows[0].n,0);
 }finally{
  await pool?.end();await admin.query(`DROP DATABASE IF EXISTS "${name}"`).catch(()=>{});await admin.end().catch(()=>{});rmSync(root,{recursive:true,force:true});
 }
});
