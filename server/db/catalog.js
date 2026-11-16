import { createHash, randomUUID } from 'node:crypto';
import { copyFileSync, createReadStream, existsSync, mkdirSync, renameSync, unlinkSync } from 'node:fs';
import { resolve } from 'node:path';

const openalexId=/^https:\/\/openalex\.org\/W\d+$/;
const doiKey=value=>String(value||'').trim().toLowerCase().replace(/^https?:\/\/(?:dx\.)?doi\.org\//,'');

function normalizedIdentifiers({doi, arxivId}) {
  const ids=[];
  if (doi) ids.push(['doi',doi.trim().toLowerCase()]);
  if (arxivId) ids.push(['arxiv',arxivId.trim().replace(/v\d+$/i,'').toLowerCase()]);
  return ids;
}

// Every shared registry write holds this lock until commit, which serializes merges.
export const lockCatalog=client=>client.query("SELECT pg_advisory_xact_lock(hashtextextended('sunlight:catalog',0))");

// Moves everything recorded for `from` onto `into`, then removes `from`.
export async function mergeWork(client,from,into) {
  // A merge must preserve both directions, including overlapping edges.
  await client.query(`INSERT INTO citations(cited_work_id,citing_work_id)
    SELECT CASE WHEN cited_work_id=$1 THEN $2 ELSE cited_work_id END,
           CASE WHEN citing_work_id=$1 THEN $2 ELSE citing_work_id END
    FROM citations WHERE cited_work_id=$1 OR citing_work_id=$1 ON CONFLICT DO NOTHING`,[from,into]);
  await client.query('DELETE FROM citations WHERE cited_work_id=$1 OR citing_work_id=$1',[from]);
  await client.query('INSERT INTO pending_references(citing_work_id,cited_openalex_id) SELECT $2::uuid,cited_openalex_id FROM pending_references WHERE citing_work_id=$1 ON CONFLICT DO NOTHING',[from,into]);
  await client.query('DELETE FROM pending_references WHERE citing_work_id=$1',[from]);
  await client.query('UPDATE work_identifiers SET work_id=$2 WHERE work_id=$1',[from,into]);
  await client.query('UPDATE versions SET work_id=$2 WHERE work_id=$1',[from,into]);
  await client.query('UPDATE library_items SET work_id=$2 WHERE work_id=$1',[from,into]);
  await client.query('UPDATE work_sources SET work_id=$2 WHERE work_id=$1 AND NOT EXISTS (SELECT 1 FROM work_sources WHERE work_id=$2)',[from,into]);
  await client.query('DELETE FROM work_sources WHERE work_id=$1',[from]);
  await client.query('DELETE FROM enrichment_jobs WHERE work_id=$1',[from]);
  await client.query('DELETE FROM identity_jobs WHERE work_id=$1',[from]);
  await client.query('DELETE FROM work_metadata WHERE work_id=$1',[from]);
  await client.query(`UPDATE works w SET title=CASE WHEN w.title='' THEN f.title ELSE w.title END,
    citation_count=COALESCE(w.citation_count,f.citation_count),observed_at=COALESCE(w.observed_at,f.observed_at) FROM works f WHERE w.id=$2 AND f.id=$1`,[from,into]);
  await client.query('DELETE FROM works WHERE id=$1',[from]);
}

// Streams the file so large PDFs never sit in memory.
export async function fileHash(path) {
  const hash=createHash('sha256');
  for await (const chunk of createReadStream(path)) hash.update(chunk);
  return hash.digest('hex');
}

// Stores the PDF at `file.path` whose SHA-256 is `file.hash`. The caller provides a
// pooled connection and guarantees commit or rollback.
export async function addVersion(client,root,{path:source,hash},{title='',text='',sourceText='',doi,arxivId,origin='upload'}) {
  await lockCatalog(client);
  const ids=normalizedIdentifiers({doi,arxivId});
  mkdirSync(root,{recursive:true,mode:0o700});
  const filename=`${hash}.pdf`, path=resolve(root,filename);
  if (!existsSync(path) || await fileHash(path)!==hash) {
    const temporary=resolve(root,`.${randomUUID()}.tmp`);
    try { copyFileSync(source,temporary); renameSync(temporary,path); }
    finally { if(existsSync(temporary)) unlinkSync(temporary); }
  }
  const existing=(await client.query("SELECT * FROM versions WHERE pdf_hash=$1 AND origin <> 'web'",[hash])).rows[0];
  const found=[];
  for(const [kind,value] of ids) {
    const row=(await client.query('SELECT work_id FROM work_identifiers WHERE kind=$1 AND value=$2',[kind,value])).rows[0];
    if(row) found.push(row.work_id);
  }
  const workId=existing?.work_id || found[0] || randomUUID();
  await client.query('INSERT INTO works(id,title) VALUES($1,$2) ON CONFLICT (id) DO NOTHING',[workId,title]);
  if(title) await client.query("UPDATE works SET title=$2 WHERE id=$1 AND title=''",[workId,title]);
  for(const other of new Set(found)) if(other!==workId) await mergeWork(client,other,workId);
  for(const [kind,value] of ids) await client.query('INSERT INTO work_identifiers(kind,value,work_id) VALUES($1,$2,$3) ON CONFLICT DO NOTHING',[kind,value,workId]);
  let version;
  if(existing) {
    // Bytes fetched from arXiv prove the file is the public arXiv PDF.
    version=(await client.query("UPDATE versions SET source_text=CASE WHEN source_text='' THEN $2 ELSE source_text END,origin=CASE WHEN $3='arxiv' THEN 'arxiv' ELSE origin END WHERE id=$1 RETURNING *",[existing.id,sourceText,origin])).rows[0];
  } else {
    version=(await client.query('INSERT INTO versions(id,work_id,pdf_hash,filename,extracted_text,source_text,origin) VALUES($1,$2,$3,$4,$5,$6,$7) RETURNING *',[randomUUID(),workId,hash,filename,text,sourceText,origin])).rows[0];
  }
  return version;
}

// Records an OpenAlex work and returns its registry work ID. `workId` is a work the
// caller already identified, such as an upload; it merges into a work that already
// carries the OpenAlex ID. The caller holds lockCatalog.
export async function saveOpenAlexWork(client,work,{workId=null}={}) {
  const references=work.referenced_works==null?null:[...new Set(work.referenced_works)];
  if(!openalexId.test(work.id||'')||typeof (work.title??'')!=='string'||!Number.isSafeInteger(work.cited_by_count)||work.cited_by_count<0||
    references&&references.some(id=>!openalexId.test(id)))throw Error('Invalid OpenAlex work');
  const owner=async(kind,value)=>(await client.query('SELECT work_id FROM work_identifiers WHERE kind=$1 AND value=$2',[kind,value])).rows[0]?.work_id;
  let target=await owner('openalex',work.id);
  if(workId&&target&&target!==workId)await mergeWork(client,workId,target);
  target||=workId;
  if(!target){target=randomUUID();await client.query("INSERT INTO works(id,title) VALUES($1,'')",[target]);}
  await client.query("UPDATE works SET title=CASE WHEN $2::text<>'' THEN $2::text ELSE title END,citation_count=$3,observed_at=now() WHERE id=$1",[target,work.title||'',work.cited_by_count]);
  await client.query("INSERT INTO work_identifiers(kind,value,work_id) VALUES('openalex',$1,$2) ON CONFLICT DO NOTHING",[work.id,target]);
  const doi=doiKey(work.doi);
  if(/^10\.\d{4,9}\/\S+$/.test(doi)) {
    const holder=await owner('doi',doi);
    if(!holder)await client.query("INSERT INTO work_identifiers(kind,value,work_id) VALUES('doi',$1,$2)",[doi,target]);
    // An upload identified by this DOI is the same paper; another OpenAlex work keeps its DOI.
    else if(holder!==target&&!(await client.query("SELECT 1 FROM work_identifiers WHERE work_id=$1 AND kind='openalex'",[holder])).rowCount)await mergeWork(client,holder,target);
  }
  // References that waited for this OpenAlex ID now point at the work.
  await client.query('INSERT INTO citations(cited_work_id,citing_work_id) SELECT $1::uuid,citing_work_id FROM pending_references WHERE cited_openalex_id=$2 AND citing_work_id<>$1::uuid ON CONFLICT DO NOTHING',[target,work.id]);
  await client.query('DELETE FROM pending_references WHERE cited_openalex_id=$1',[work.id]);
  if(references?.length) {
    await client.query(`INSERT INTO citations(cited_work_id,citing_work_id) SELECT DISTINCT wi.work_id,$1::uuid FROM unnest($2::text[]) r
      JOIN work_identifiers wi ON wi.kind='openalex' AND wi.value=r WHERE wi.work_id<>$1::uuid ON CONFLICT DO NOTHING`,[target,references]);
    await client.query(`INSERT INTO pending_references(citing_work_id,cited_openalex_id) SELECT $1::uuid,r FROM unnest($2::text[]) r
      WHERE NOT EXISTS (SELECT 1 FROM work_identifiers wi WHERE wi.kind='openalex' AND wi.value=r) ON CONFLICT DO NOTHING`,[target,references]);
  }
  await replaceArxivPlaceholderTitles(client,target);
  return target;
}

// Attaches identifiers verified after upload. An existing owner of the arXiv ID, or else
// of the DOI, absorbs the work; owners are never merged with each other. The caller holds lockCatalog.
export async function attachIdentifiers(client,workId,{doi,arxivId,title=''}) {
  const ids=normalizedIdentifiers({doi,arxivId}).sort(([a],[b])=>a==='arxiv'?-1:b==='arxiv'?1:0);
  let target=workId;
  for(const [kind,value] of ids) {
    const owner=(await client.query('SELECT work_id FROM work_identifiers WHERE kind=$1 AND value=$2',[kind,value])).rows[0]?.work_id;
    if(owner){target=owner;break;}
  }
  if(target!==workId)await mergeWork(client,workId,target);
  for(const [kind,value] of ids)await client.query('INSERT INTO work_identifiers(kind,value,work_id) VALUES($1,$2,$3) ON CONFLICT DO NOTHING',[kind,value,target]);
  if(title)await client.query("UPDATE works SET title=$2 WHERE id=$1 AND title=''",[target,title]);
  await replaceArxivPlaceholderTitles(client,target);
  await client.query('DELETE FROM identity_jobs WHERE work_id=$1',[workId]);
  await enqueueEnrichment(client,target);
  return target;
}

// arXiv 가져오기에서 제목을 못 받아 `arXiv {ID}`로 저장한 서재 항목을, 공용 목록에서 확인된 제목으로 바꾼다.
export async function replaceArxivPlaceholderTitles(client,workId) {
  await client.query(`UPDATE library_items i SET title=left(w.title,500) FROM works w
    WHERE w.id=$1 AND w.title<>'' AND i.title='arXiv '||i.arxiv_id
      AND (i.work_id=w.id OR i.version_id IN (SELECT id FROM versions WHERE work_id=w.id))`,[workId]);
}

// Queues an identity check for a work that has no DOI, arXiv or OpenAlex ID.
export async function enqueueIdentity(client,workId,title='') {
  await client.query(`INSERT INTO identity_jobs(work_id,title) SELECT $1::uuid,$2 WHERE NOT EXISTS (SELECT 1 FROM work_identifiers WHERE work_id=$1::uuid)
    ON CONFLICT (work_id) DO UPDATE SET title=CASE WHEN excluded.title<>'' THEN excluded.title ELSE identity_jobs.title END,status='pending',attempts=0,next_run_at=now(),last_error=NULL
    WHERE identity_jobs.status<>'running'`,[workId,title]);
}

// Queues an OpenAlex lookup for a work that has no OpenAlex ID yet.
export async function enqueueEnrichment(client,workId) {
  await client.query(`INSERT INTO enrichment_jobs(work_id) SELECT $1::uuid WHERE NOT EXISTS (SELECT 1 FROM work_identifiers WHERE work_id=$1::uuid AND kind='openalex')
    ON CONFLICT (work_id) DO UPDATE SET status='pending',attempts=0,next_run_at=now(),last_error=NULL WHERE enrichment_jobs.status<>'running'`,[workId]);
}
