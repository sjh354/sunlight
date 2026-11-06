import { DatabaseSync } from 'node:sqlite';
import { createHash, randomUUID } from 'node:crypto';
import { mkdirSync, writeFileSync, existsSync, readFileSync, renameSync, unlinkSync } from 'node:fs';
import { resolve } from 'node:path';

export function createSharedLibrary(root) {
  mkdirSync(root,{recursive:true,mode:0o700});
  const db=new DatabaseSync(resolve(root,'catalog.sqlite'));
  db.exec(`PRAGMA foreign_keys=ON;
    CREATE TABLE IF NOT EXISTS works(id TEXT PRIMARY KEY,title TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS identifiers(kind TEXT NOT NULL,value TEXT NOT NULL,work_id TEXT NOT NULL REFERENCES works(id),PRIMARY KEY(kind,value));
    CREATE TABLE IF NOT EXISTS versions(id TEXT PRIMARY KEY,work_id TEXT NOT NULL REFERENCES works(id),hash TEXT NOT NULL UNIQUE,filename TEXT NOT NULL,text TEXT NOT NULL,source_text TEXT NOT NULL DEFAULT '');
    CREATE TABLE IF NOT EXISTS summaries(version_id TEXT NOT NULL REFERENCES versions(id),mode TEXT NOT NULL,short_summary TEXT NOT NULL,summary TEXT NOT NULL,keywords TEXT NOT NULL DEFAULT '[]',PRIMARY KEY(version_id,mode));
    CREATE TABLE IF NOT EXISTS translations(version_id TEXT NOT NULL REFERENCES versions(id),page INTEGER NOT NULL,source_hash TEXT NOT NULL,mode TEXT NOT NULL,translations TEXT NOT NULL,PRIMARY KEY(version_id,page,source_hash,mode));
  `);
  if(!db.prepare('PRAGMA table_info(summaries)').all().some(c=>c.name==='keywords')) db.exec("ALTER TABLE summaries ADD COLUMN keywords TEXT NOT NULL DEFAULT '[]'");
  const pending=new Map();
  function add(buffer,{title,text,sourceText='',arxivId=null,doi=null}) {
    const hash=createHash('sha256').update(buffer).digest('hex');
    const existing=db.prepare('SELECT * FROM versions WHERE hash=?').get(hash);
    const ids=[];
    if(arxivId)ids.push(['arxiv',arxivId.replace(/v\d+$/i,'').toLowerCase()]);
    if(doi)ids.push(['doi',doi.toLowerCase()]);
    const found=ids.map(([kind,value])=>db.prepare('SELECT work_id FROM identifiers WHERE kind=? AND value=?').get(kind,value)?.work_id).filter(Boolean);
    const workId=existing?.work_id||found[0]||randomUUID(),id=randomUUID(),filename=`${hash}.pdf`;
    const path=resolve(root,filename);
    if(!existsSync(path)||createHash('sha256').update(readFileSync(path)).digest('hex')!==hash){
      const temporary=resolve(root,`.${randomUUID()}.tmp`);
      try{writeFileSync(temporary,buffer,{mode:0o600,flag:'wx'});renameSync(temporary,path)}finally{if(existsSync(temporary))unlinkSync(temporary)}
    }
    db.exec('BEGIN');
    try {
      db.prepare('INSERT OR IGNORE INTO works(id,title) VALUES(?,?)').run(workId,title);
      if(title)db.prepare("UPDATE works SET title=? WHERE id=? AND title=''").run(title,workId);
      for(const other of new Set(found))if(other!==workId){
        db.prepare('UPDATE identifiers SET work_id=? WHERE work_id=?').run(workId,other);
        db.prepare('UPDATE versions SET work_id=? WHERE work_id=?').run(workId,other);
        db.prepare('DELETE FROM works WHERE id=?').run(other);
      }
      const insert=db.prepare('INSERT OR IGNORE INTO identifiers(kind,value,work_id) VALUES(?,?,?)');
      for(const [kind,value] of ids)insert.run(kind,value,workId);
      if(!existing)db.prepare('INSERT INTO versions(id,work_id,hash,filename,text,source_text) VALUES(?,?,?,?,?,?)').run(id,workId,hash,filename,text,sourceText);
      else if(sourceText)db.prepare("UPDATE versions SET source_text=? WHERE id=? AND source_text=''").run(sourceText,existing.id);
      db.exec('COMMIT');
    } catch(error) {db.exec('ROLLBACK');throw error}
    return db.prepare('SELECT * FROM versions WHERE id=?').get(existing?.id||id);
  }
  return {db,root,pending,add,version:id=>db.prepare('SELECT * FROM versions WHERE id=?').get(id)};
}
