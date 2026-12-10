import {randomUUID} from 'node:crypto';
import {copyFileSync,existsSync,mkdirSync,renameSync,rmSync} from 'node:fs';
import {resolve} from 'node:path';
import {fileHash,lockCatalogAndPdfFiles} from './catalog.js';
import {inTransaction} from './transaction.js';

export async function withPdfStore(pool,root,work){
  const dir=root&&resolve(root,'shared'),created=new Set(),unused=new Set();
  let result;
  try{
    result=await inTransaction(pool,c=>work(c,{
      async save(source){
        await lockCatalogAndPdfFiles(c);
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

async function removeUnreferenced(pool,dir,files){
  if(!dir)return;
  for(const filename of files){
    if(!/^[0-9a-f]{64}\.pdf$/.test(filename||''))continue;
    try{await inTransaction(pool,async c=>{await lockCatalogAndPdfFiles(c);
      if(!(await c.query('SELECT 1 FROM versions WHERE filename=$1 LIMIT 1',[filename])).rowCount)rmSync(resolve(dir,filename),{force:true});
    })}catch(error){console.error('pdf file cleanup failed:',error.code||error.name)}
  }
}
