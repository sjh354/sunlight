import { createHash, randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { saveCitations } from './citations.js';

function normalizedIdentifiers({doi, arxivId}) {
  const ids=[];
  if (doi) ids.push(['doi',doi.trim().toLowerCase()]);
  if (arxivId) ids.push(['arxiv',arxivId.trim().replace(/v\d+$/i,'').toLowerCase()]);
  return ids;
}

// The caller provides a pooled connection and guarantees commit or rollback.
export async function addVersion(client,root,buffer,{title='',text='',sourceText='',doi,arxivId}) {
  await client.query("SELECT pg_advisory_xact_lock(hashtextextended('sunlight:catalog',0))");
  const hash=createHash('sha256').update(buffer).digest('hex');
  const ids=normalizedIdentifiers({doi,arxivId});
  const lockKeys=[`pdf:${hash}`,...ids.map(([kind,value])=>`${kind}:${value}`)].sort();
  for (const key of lockKeys) await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))',[`sunlight:${key}`]);
  mkdirSync(root,{recursive:true,mode:0o700});
  const filename=`${hash}.pdf`, path=resolve(root,filename);
  if (!existsSync(path) || createHash('sha256').update(readFileSync(path)).digest('hex')!==hash) {
    const temporary=resolve(root,`.${randomUUID()}.tmp`);
    try { writeFileSync(temporary,buffer,{mode:0o600,flag:'wx'}); renameSync(temporary,path); }
    finally { if(existsSync(temporary)) unlinkSync(temporary); }
  }
  const existing=(await client.query('SELECT * FROM versions WHERE pdf_hash=$1',[hash])).rows[0];
  const found=[];
  for(const [kind,value] of ids) {
    const row=(await client.query('SELECT work_id FROM work_identifiers WHERE kind=$1 AND value=$2',[kind,value])).rows[0];
    if(row) found.push(row.work_id);
  }
  const workId=existing?.work_id || found[0] || randomUUID();
  await client.query('INSERT INTO works(id,title) VALUES($1,$2) ON CONFLICT (id) DO NOTHING',[workId,title]);
  if(title) await client.query("UPDATE works SET title=$2 WHERE id=$1 AND title=''",[workId,title]);
  for(const other of new Set(found)) {
    if(other===workId) continue;
    // A merge must preserve both directions, including overlapping edges.
    await client.query(`INSERT INTO citations(cited_work_id,citing_work_id)
      SELECT CASE WHEN cited_work_id=$1 THEN $2 ELSE cited_work_id END,
             CASE WHEN citing_work_id=$1 THEN $2 ELSE citing_work_id END
      FROM citations WHERE cited_work_id=$1 OR citing_work_id=$1 ON CONFLICT DO NOTHING`,[other,workId]);
    await client.query('DELETE FROM citations WHERE cited_work_id=$1 OR citing_work_id=$1',[other]);
    await client.query('UPDATE work_identifiers SET work_id=$2 WHERE work_id=$1',[other,workId]);
    await client.query('UPDATE versions SET work_id=$2 WHERE work_id=$1',[other,workId]);
    await client.query('DELETE FROM works WHERE id=$1',[other]);
  }
  for(const [kind,value] of ids) await client.query('INSERT INTO work_identifiers(kind,value,work_id) VALUES($1,$2,$3) ON CONFLICT DO NOTHING',[kind,value,workId]);
  let version;
  if(existing) {
    version=(await client.query("UPDATE versions SET source_text=CASE WHEN source_text='' THEN $2 ELSE source_text END WHERE id=$1 RETURNING *",[existing.id,sourceText])).rows[0];
  } else {
    version=(await client.query('INSERT INTO versions(id,work_id,pdf_hash,filename,extracted_text,source_text) VALUES($1,$2,$3,$4,$5,$6) RETURNING *',[randomUUID(),workId,hash,filename,text,sourceText])).rows[0];
  }
  await saveCitations(client,workId,text);
  return version;
}
