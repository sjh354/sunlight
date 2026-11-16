import {randomUUID} from 'node:crypto';
import {copyFileSync,existsSync,mkdirSync,renameSync,rmSync} from 'node:fs';
import {resolve} from 'node:path';
import {fileHash,lockCatalog} from './catalog.js';
import {inTransaction} from './transaction.js';

// PDF 파일 저장소. 데이터 디렉터리의 shared/ 파일은 그것을 가리키는 판본(versions 행)이 있을 때만 남긴다.
// withPdfStore(pool,root,work)는 트랜잭션 하나를 열고 work(c,store)를 부른다.
//  - store.save(path): 파일을 SHA-256 이름으로 저장하고 {hash,filename}을 돌려준다. 같은 이름의 파일 내용이 다르면 새 파일로 바꾼다.
//  - store.dropUnused(rows): 서재 항목이 더는 가리키지 않는 업로드·웹 캡처 판본을 지운다. rows: {version_id,work_id,origin,filename}
// 커밋하면 쓰이지 않게 된 파일을 지우고, 실패하면 이번에 새로 만든 파일을 지운다. 파일 저장과 삭제는 공용 목록 잠금 안에서 하므로
// 동시에 같은 파일을 올리는 요청과 지우는 요청이 서로의 파일을 지우지 않는다.
export async function withPdfStore(pool,root,work){
  // root가 없으면(데이터 디렉터리 없이 만든 테스트용 앱) DB만 정리하고 파일은 다루지 않는다.
  const dir=root&&resolve(root,'shared'),created=new Set(),unused=new Set();
  let result;
  try{
    result=await inTransaction(pool,c=>work(c,{
      async save(source){
        await lockCatalog(c);
        const hash=await fileHash(source),filename=`${hash}.pdf`,path=resolve(dir,filename);
        if(!existsSync(path)||await fileHash(path)!==hash){
          if(!existsSync(path))created.add(filename);
          mkdirSync(dir,{recursive:true,mode:0o700});
          const staging=resolve(dir,`.${randomUUID()}.tmp`);
          try{copyFileSync(source,staging);renameSync(staging,path)}finally{rmSync(staging,{force:true})}
        }
        return {hash,filename};
      },
      async dropUnused(rows){
        for(const r of rows){
          if(!r.version_id||r.origin==='arxiv')continue;
          if((await c.query('SELECT 1 FROM library_items WHERE version_id=$1 LIMIT 1',[r.version_id])).rowCount)continue;
          await c.query('DELETE FROM shared_summaries WHERE version_id=$1',[r.version_id]);
          await c.query('DELETE FROM shared_translations WHERE version_id=$1',[r.version_id]);
          await c.query('DELETE FROM versions WHERE id=$1',[r.version_id]);
          // 판본이 하나도 남지 않은 논문의 식별 확인 작업에는 PDF에서 읽은 제목이 있으므로 함께 지운다.
          if(!(await c.query('SELECT 1 FROM versions WHERE work_id=$1 LIMIT 1',[r.work_id])).rowCount){
            await c.query('DELETE FROM identity_jobs WHERE work_id=$1',[r.work_id]);
            if(r.origin==='web')await c.query('DELETE FROM works WHERE id=$1 AND NOT EXISTS (SELECT 1 FROM library_items WHERE work_id=$1)',[r.work_id]);
          }
          unused.add(r.filename);
        }
      }
    }));
  }catch(error){await removeUnreferenced(pool,dir,created);throw error}
  await removeUnreferenced(pool,dir,unused);
  return result;
}

// 같은 파일을 가리키는 판본이 정말 없을 때만 지운다. 정리에 실패해도 이미 끝난 작업은 되돌리지 않는다.
async function removeUnreferenced(pool,dir,files){
  if(!dir)return;
  for(const filename of files){
    if(!/^[0-9a-f]{64}\.pdf$/.test(filename||''))continue;
    try{await inTransaction(pool,async c=>{await lockCatalog(c);
      if(!(await c.query('SELECT 1 FROM versions WHERE filename=$1 LIMIT 1',[filename])).rowCount)rmSync(resolve(dir,filename),{force:true});
    })}catch(error){console.error('pdf file cleanup failed:',error.code||error.name)}
  }
}
