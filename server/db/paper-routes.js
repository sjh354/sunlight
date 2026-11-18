import {inTransaction} from './transaction.js';
import {withPdfStore} from './pdf-store.js';
import {isId} from './id.js';
import {summaryModePattern} from '../llm/summary-format.js';
import multer from 'multer';
import {randomUUID} from 'node:crypto';
import {closeSync,createWriteStream,mkdirSync,openSync,readSync,rmSync} from 'node:fs';
import {resolve} from 'node:path';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {Readable,Transform} from 'node:stream';
import {pipeline} from 'node:stream/promises';
import {setTimeout as delay} from 'node:timers/promises';
import {addVersion,enqueueEnrichment,enqueueIdentity,lockCatalog,replaceArxivPlaceholderTitles} from './catalog.js';
import {identifierOf} from './catalog-routes.js';
import {linkStatus} from './library-graph.js';
import {verifiedDoi,lookupDoi,latexSource,arxivMetadata,identifyArxiv,pdfTitle,headerTitle,arxivCandidate} from '../metadata.js';
import {latexCaptions,latexEquations} from '../latex.js';

const run=promisify(execFile);
// Uploads pass through Cloudflare, which rejects request bodies over 100MB.
export const MAX_PDF_BYTES=100*1024*1024;
const tooLarge='파일 크기는 100MB 이하여야 합니다.';
const isPdf=path=>{const fd=openSync(path,'r');try{const head=Buffer.alloc(5);readSync(fd,head,0,5,0);return head.equals(Buffer.from('%PDF-'))}finally{closeSync(fd)}};
// LaTeX source is only needed by server-side AI routes; the reader gets just its caption and display-equation lists (GET /api/papers/:id).
const withoutSource=({source_text,...paper})=>paper;
// 논문 정보 패널의 식별자 링크·피인용·인용 그래프 연결 상태.
export async function paperInfo(pool,paper){
  const work=paper.work_id&&(await pool.query(`SELECT w.citation_count,${identifierOf('doi','w')} AS doi,${identifierOf('arxiv','w')} AS arxiv_id,${identifierOf('openalex','w')} AS openalex_id,j.status,ij.status AS identity_status
    FROM works w LEFT JOIN enrichment_jobs j ON j.work_id=w.id LEFT JOIN identity_jobs ij ON ij.work_id=w.id WHERE w.id=$1`,[paper.work_id])).rows[0];
  return {doi:work?.doi||null,arxiv_id:paper.arxiv_id||work?.arxiv_id||null,openalex_id:work?.openalex_id||null,citation_count:work?.citation_count??null,link_status:linkStatus(work)};
}
// Reading-list items have a work but no PDF version yet.
export async function getLibraryItem(pool,userId,id) {
  if(!isId(id))return null;
  return (await pool.query(`SELECT i.id,i.title,i.arxiv_id,i.rating,i.note,i.created_at,i.updated_at,i.last_opened_at,i.last_page,i.deleted_at,i.in_reading_list,i.version_id IS NOT NULL AS has_pdf,
    v.id AS shared_version_id,v.origin,COALESCE(v.work_id,i.work_id) AS work_id,v.filename,v.extracted_text AS text,
    (SELECT json_build_object('url',wc.url,'siteName',wc.site_name,'capturedAt',wc.captured_at) FROM web_captures wc WHERE wc.library_item_id=i.id) AS "webCapture",
    -- 업로드한 PDF는 원문이 없으므로, 같은 논문의 arXiv 원문을 받아 두었으면 그것을 쓴다.
    COALESCE(NULLIF(v.source_text,''),(SELECT s.body FROM work_sources s WHERE s.work_id=COALESCE(v.work_id,i.work_id) AND s.status='available'),'') AS source_text FROM library_items i
    LEFT JOIN versions v ON v.id=i.version_id WHERE i.id=$1 AND i.user_id=$2`,[id,userId])).rows[0]||null;
}
// Reader and AI routes need the shared PDF version.
export async function getPaper(pool,userId,id) {
  const item=await getLibraryItem(pool,userId,id);
  return item?.has_pdf?item:null;
}
// Reuses the user's item for this PDF, then a reading-list item for the same work.
async function addToLibrary(c,userId,v,{arxivId,metaTitle,title}) {
  const existing=(await c.query(`SELECT i.id FROM library_items i
    WHERE i.user_id=$1 AND (i.version_id=$2 OR (i.version_id IS NULL AND (i.work_id=$3 OR EXISTS (
      SELECT 1 FROM work_version_links l WHERE (l.preprint_work_id=$3 AND l.published_work_id=i.work_id) OR
      (l.published_work_id=$3 AND l.preprint_work_id=i.work_id)))))
    ORDER BY (i.version_id=$2) DESC, (i.work_id=$3) DESC, i.created_at LIMIT 1`,[userId,v.id,v.work_id])).rows[0];
  const id=existing?.id||randomUUID();
  if(existing)await c.query("UPDATE library_items SET version_id=$6,work_id=NULL,deleted_at=NULL,arxiv_id=COALESCE(arxiv_id,$3),title=CASE WHEN title=$4 AND $5<>'' THEN $5 ELSE title END WHERE id=$1 AND user_id=$2",[id,userId,arxivId||null,`arXiv ${arxivId}`,metaTitle||'',v.id]);
  else await c.query('INSERT INTO library_items(id,user_id,version_id,title,arxiv_id) VALUES($1,$2,$3,$4,$5)',[id,userId,v.id,(metaTitle||title).slice(0,500),arxivId||null]);
  // 공용 목록에 이미 확인된 제목이 있으면 `arXiv {ID}` 대신 그 제목을 쓴다.
  await replaceArxivPlaceholderTitles(c,v.work_id);
  await enqueueEnrichment(c,v.work_id);
  return id;
}
export function postgresPaperRoutes(app,pool,root) {
  const sharedRoot=resolve(root,'shared');
  const tempPath=prefix=>{mkdirSync(sharedRoot,{recursive:true,mode:0o700});return resolve(sharedRoot,`.${prefix}-${randomUUID()}.pdf`)};
  // Files are written to disk as they arrive instead of being held in memory.
  const upload=multer({storage:multer.diskStorage({destination:(_req,_file,cb)=>{mkdirSync(sharedRoot,{recursive:true,mode:0o700});cb(null,sharedRoot)},filename:(_req,_file,cb)=>cb(null,`.upload-${randomUUID()}.pdf`)}),limits:{fileSize:MAX_PDF_BYTES}});
  // Takes ownership of the temporary file at `temp` and removes it when done.
  async function addPdf(userId,temp,title,arxivId=null,knownMetadata=null,sourceText='') {
    try {
      if(!isPdf(temp)) throw new Error('유효한 PDF 파일을 선택해 주세요.');
      const content=await run('pdftotext',[temp,'-'],{encoding:'utf8',maxBuffer:12*1024*1024,timeout:30000}).then(r=>r.stdout.slice(0,1000000),()=>'');
      const info=await run('pdfinfo',[temp],{encoding:'utf8',maxBuffer:1024*1024,timeout:10000}).catch(error=>error);
      const identity=arxivId?{arxivId,...knownMetadata}:await identifyArxiv(content);
      const meta=identity.doi?identity:await verifiedDoi(content)||await lookupDoi(info.stdout||'',content);
      const itemId=await withPdfStore(pool,root,async(c,store)=>{
        const verifiedTitle=meta?.title||identity.title||'';
        const v=await addVersion(c,await store.save(temp),{title:verifiedTitle,text:content,sourceText,arxivId:identity.arxivId,doi:meta?.doi,origin:arxivId?'arxiv':'upload'});
        // 공용 레지스트리 제목은 외부에서 확인한 값만 쓰고, PDF 자체 제목은 개인 서재 표시에만 쓴다.
        const documentTitle=pdfTitle(info.stdout,content)||headerTitle(title,content);
        const id=await addToLibrary(c,userId,v,{arxivId:identity.arxivId,metaTitle:verifiedTitle||documentTitle,title});
        // 확인하지 못한 arXiv ID나 PDF 제목이 있으면 식별 확인 큐가 나중에 다시 확인한다.
        if(arxivCandidate(content)||documentTitle)await enqueueIdentity(c,v.work_id,documentTitle);
        return id;
      });
      return withoutSource(await getPaper(pool,userId,itemId));
    } finally {rmSync(temp,{force:true});}
  }
  app.get('/api/config',(_,res)=>res.json({ai:process.env.SUNLIGHT_AI!=='false'&&Boolean(process.env.OPENAI_API_KEY),model:process.env.OPENAI_MODEL||'gpt-6-luna'}));
  app.get('/api/papers',async(req,res)=>{
    res.json((await pool.query(`SELECT i.id,i.title,i.arxiv_id,i.rating,i.note,i.created_at,i.last_opened_at,i.deleted_at,i.in_reading_list,i.version_id IS NOT NULL AS has_pdf,
      (SELECT json_build_object('url',wc.url,'siteName',wc.site_name,'capturedAt',wc.captured_at) FROM web_captures wc WHERE wc.library_item_id=i.id) AS "webCapture",
      ARRAY(SELECT tag FROM paper_tags t WHERE t.library_item_id=i.id ORDER BY tag) AS tags,
      ARRAY(SELECT folder_id::text FROM paper_folders f WHERE f.library_item_id=i.id) AS folders,
      (SELECT json_build_object('folderId',s.folder_id,'reason',s.reason) FROM folder_suggestions s WHERE s.library_item_id=i.id AND NOT s.dismissed AND s.folder_id IS NOT NULL) AS "folderSuggestion"
      FROM library_items i WHERE i.user_id=$1 AND (i.deleted_at IS NOT NULL)=$2 ORDER BY COALESCE(i.last_opened_at,i.created_at) DESC`,[req.userId,req.query.trash==='1'])).rows);
  });
  // 라이브러리 화면의 목록(planning/screens.md S1). 화면 종류·검색·태그·별점·정렬 조건을 DB에서 걸고 한 페이지만 꺼낸다.
  // view: all(폴더에 넣지 않은 논문, 검색·필터 중이면 전체), recent(읽을 목록), trash, 폴더 id(그 폴더에 바로 든 논문).
  // 응답: items, total(조건에 맞는 전체 수), page, pageSize, subtreeTotal(폴더 화면만, 하위 폴더 포함 수), tags(tags=1일 때만, 같은 휴지통 여부의 모든 태그).
  // 태그 목록은 페이지를 넘겨도 바뀌지 않으므로 화면이 처음과 논문을 고친 뒤에만 요청한다.
  app.get('/api/library',async(req,res)=>{
    const q=req.query,view=String(q.view||'all'),folder=isId(view)?view:null;
    if(!folder&&!['all','recent','trash'].includes(view))return res.status(400).json({error:'목록 종류를 확인해 주세요.'});
    const pageSize=[10,20,50,100].includes(Number(q.pageSize))?Number(q.pageSize):20,page=Math.min(10000,Math.max(1,Number.parseInt(q.page,10)||1));
    const search=String(q.q||'').trim().slice(0,200),tags=[].concat(q.tag||[]).map(String).filter(Boolean).slice(0,50);
    const rating=Math.min(5,Math.max(0,Number.parseInt(q.rating,10)||0)),sort=['opened','added','title'].includes(q.sort)?q.sort:'opened';
    const params=[req.userId,view==='trash'],arg=value=>{params.push(value);return `$${params.length}`};
    const filters=[];
    if(search)filters.push(`i.title ILIKE ${arg('%'+search.replace(/[\\%_]/g,'\\$&')+'%')} ESCAPE '\\'`);
    if(tags.length)filters.push(`EXISTS(SELECT 1 FROM paper_tags t WHERE t.library_item_id=i.id AND t.tag=ANY(${arg(tags)}))`);
    if(rating)filters.push(`i.rating>=${arg(rating)}`);
    const base=['i.user_id=$1','(i.deleted_at IS NOT NULL)=$2',...filters];let folderArg;
    const own=view==='recent'?['i.in_reading_list']:view==='all'?['(i.version_id IS NOT NULL OR i.in_reading_list)',...(filters.length?[]:['NOT EXISTS(SELECT 1 FROM paper_folders f WHERE f.library_item_id=i.id)'])]
      :folder?[`EXISTS(SELECT 1 FROM paper_folders f WHERE f.library_item_id=i.id AND f.folder_id=${folderArg=arg(folder)})`]:[];
    const where=[...base,...own].join(' AND ');
    const order={opened:'i.last_opened_at DESC NULLS LAST,i.created_at DESC,i.id',added:'i.created_at DESC,i.id',title:'lower(i.title),i.id'}[sort];
    const countParams=[...params];
    // 3줄 요약 열은 지금 프리셋·모델로 만든 요약만 보인다(리더가 보여 줄 요약과 같게). 웹 캡처는 개인 요약, 논문은 공용 요약이다.
    const webSummary=arg(summaryModePattern('web-summary')),paperSummary=arg(summaryModePattern('paper-summary'));
    const limit=arg(pageSize),offset=arg((page-1)*pageSize);
    const [items,count,tagRows,subtree]=await Promise.all([
      pool.query(`SELECT i.id,i.title,i.arxiv_id,i.rating,i.note,i.created_at,i.last_opened_at,i.deleted_at,i.in_reading_list,i.version_id IS NOT NULL AS has_pdf,
        (SELECT json_build_object('url',wc.url,'siteName',wc.site_name,'capturedAt',wc.captured_at) FROM web_captures wc WHERE wc.library_item_id=i.id) AS "webCapture",
        ARRAY(SELECT tag FROM paper_tags t WHERE t.library_item_id=i.id ORDER BY tag) AS tags,
        ARRAY(SELECT folder_id::text FROM paper_folders f WHERE f.library_item_id=i.id) AS folders,
        (SELECT json_build_object('folderId',s.folder_id,'reason',s.reason) FROM folder_suggestions s WHERE s.library_item_id=i.id AND NOT s.dismissed AND s.folder_id IS NOT NULL) AS "folderSuggestion",
        m.authors->0->>'name' AS first_author,COALESCE(m.author_count,0) AS author_count,m.venue,m.publication_year,
        COALESCE((SELECT ps.short_summary FROM private_summaries ps WHERE ps.library_item_id=i.id AND ps.mode LIKE ${webSummary} ESCAPE '\\' LIMIT 1),
          (SELECT ss.short_summary FROM shared_summaries ss WHERE ss.version_id=i.version_id AND ss.mode LIKE ${paperSummary} ESCAPE '\\' LIMIT 1)) AS short_summary
        FROM library_items i LEFT JOIN versions v ON v.id=i.version_id LEFT JOIN work_metadata m ON m.work_id=COALESCE(v.work_id,i.work_id) AND m.status='ok'
        WHERE ${where} ORDER BY ${order} LIMIT ${limit} OFFSET ${offset}`,params),
      pool.query(`SELECT count(*)::int AS n FROM library_items i WHERE ${where}`,countParams),
      q.tags==='1'?pool.query(`SELECT DISTINCT t.tag FROM paper_tags t JOIN library_items i ON i.id=t.library_item_id WHERE i.user_id=$1 AND (i.deleted_at IS NOT NULL)=$2 ORDER BY t.tag`,[req.userId,view==='trash']):null,
      folder?pool.query(`WITH RECURSIVE sub(id) AS (SELECT id FROM folders WHERE id=${folderArg} AND user_id=$1 UNION ALL SELECT f.id FROM folders f JOIN sub ON f.parent_id=sub.id WHERE f.user_id=$1)
        SELECT count(*)::int AS n FROM library_items i WHERE ${base.join(' AND ')} AND EXISTS(SELECT 1 FROM paper_folders f WHERE f.library_item_id=i.id AND f.folder_id IN (SELECT id FROM sub))`,countParams):null,
    ]);
    res.json({items:items.rows,total:count.rows[0].n,page,pageSize,...(tagRows?{tags:tagRows.rows.map(r=>r.tag)}:{}),...(subtree?{subtreeTotal:subtree.rows[0].n}:{})});
  });
  app.post('/api/papers',upload.single('file'),async(req,res)=>{
    try {if(!req.file)throw new Error('PDF 파일이 필요합니다.');res.status(201).json(await addPdf(req.userId,req.file.path,req.file.originalname.replace(/\.pdf$/i,'')));}
    catch(error){res.status(400).json({error:error.message});}
  });
  app.post('/api/import/arxiv',async(req,res)=>{
    try {
      let id=String(req.body.id||'').trim().replace(/^https?:\/\/arxiv\.org\/(abs|pdf)\//,'').replace(/\.pdf$/,'');
      if(!/^(\d{4}\.\d{4,5}(v\d+)?|[a-z-]+(\.[A-Z]{2})?\/\d{7}(v\d+)?)$/.test(id))throw new Error('올바른 arXiv ID 또는 주소를 입력해 주세요.');
      // A PDF fetched from arXiv before is shared; uploaded PDFs never are.
      if(!/v\d+$/.test(id)){
        const itemId=await inTransaction(pool,async c=>{
          await lockCatalog(c);
          const v=(await c.query(`SELECT v.id,v.work_id,w.title FROM versions v JOIN works w ON w.id=v.work_id JOIN work_identifiers wi ON wi.work_id=v.work_id
            WHERE wi.kind='arxiv' AND wi.value=$1 AND v.origin='arxiv' ORDER BY v.id LIMIT 1`,[id.toLowerCase()])).rows[0];
          return v&&await addToLibrary(c,req.userId,v,{arxivId:id,metaTitle:v.title,title:`arXiv ${id}`});
        });
        if(itemId)return res.status(201).json(withoutSource(await getPaper(pool,req.userId,itemId)));
      }
      const response=await fetch(`https://arxiv.org/pdf/${id}`,{signal:AbortSignal.timeout(120000),redirect:'error'});
      if(!response.ok)throw new Error('arXiv에서 논문을 가져오지 못했습니다.');
      if(Number(response.headers.get('content-length'))>MAX_PDF_BYTES)throw new Error(tooLarge);
      const temp=tempPath('import');let size=0;
      const limit=new Transform({transform(chunk,_encoding,done){size+=chunk.length;done(size>MAX_PDF_BYTES?new Error(tooLarge):null,chunk)}});
      try {await pipeline(Readable.fromWeb(response.body),limit,createWriteStream(temp,{flags:'wx',mode:0o600}));}
      catch(error){rmSync(temp,{force:true});throw error;}
      // 제목을 일시 오류로 못 받으면 arXiv가 요구하는 3초 간격을 두고 한 번 더 묻는다.
      const [source,metadata]=await Promise.all([latexSource(id).catch(error=>{console.error('arXiv source fetch failed:',id,error.code||error.name);return ''}),arxivMetadata(id).catch(()=>delay(3000).then(()=>arxivMetadata(id))).catch(error=>{console.error('arXiv metadata fetch failed:',id,error.code||error.name);return null})]);
      res.status(201).json(await addPdf(req.userId,temp,`arXiv ${id}`,id,metadata,source));
    }catch(error){res.status(400).json({error:error.message});}
  });
  // 공유 링크(/shared/:versionId): 공용 DB의 arXiv 판본을 가리킬 뿐이다. 받은 사람은 제목을 보고 자기 서재에 추가하며, PDF와 공용 요약·번역은 그 판본에서 그대로 쓴다.
  // 업로드·웹 캡처 판본은 개인 데이터라 열지 않는다(404). 공유한 사람의 필기·하이라이트·메모·대화는 판본이 아니라 그 사람의 서재 항목에 있으므로 따라가지 않는다.
  const sharedVersion=(c,id)=>isId(id)?c.query(`SELECT v.id,v.work_id,w.title,(SELECT wi.value FROM work_identifiers wi WHERE wi.work_id=v.work_id AND wi.kind='arxiv' ORDER BY wi.value LIMIT 1) AS arxiv_id
    FROM versions v JOIN works w ON w.id=v.work_id WHERE v.id=$1 AND v.origin='arxiv'`,[id]).then(r=>r.rows[0]):null;
  app.get('/api/shared/:versionId',async(req,res)=>{
    const v=await sharedVersion(pool,req.params.versionId);if(!v)return res.sendStatus(404);
    const mine=(await pool.query('SELECT id FROM library_items WHERE user_id=$1 AND version_id=$2 AND deleted_at IS NULL ORDER BY created_at LIMIT 1',[req.userId,v.id])).rows[0];
    res.json({title:v.title,arxivId:v.arxiv_id,itemId:mine?.id||null});
  });
  app.post('/api/shared/:versionId',async(req,res)=>{
    const itemId=await inTransaction(pool,async c=>{await lockCatalog(c);const v=await sharedVersion(c,req.params.versionId);return v&&addToLibrary(c,req.userId,v,{arxivId:v.arxiv_id,metaTitle:v.title,title:v.arxiv_id?`arXiv ${v.arxiv_id}`:'공유받은 논문'})});
    if(!itemId)return res.sendStatus(404);
    res.status(201).json(withoutSource(await getPaper(pool,req.userId,itemId)));
  });
  app.post('/api/reading-list',async(req,res)=>{
    const workId=String(req.body.workId||'');if(!isId(workId))return res.status(400).json({error:'논문을 확인해 주세요.'});
    // Only registry works with OpenAlex metadata are public.
    const work=(await pool.query(`SELECT w.title,(SELECT value FROM work_identifiers WHERE work_id=w.id AND kind='arxiv' ORDER BY value LIMIT 1) AS arxiv_id
      FROM works w WHERE w.id=$1 AND w.citation_count IS NOT NULL`,[workId])).rows[0];
    if(!work)return res.sendStatus(404);
    const existing=(await pool.query('SELECT i.id FROM library_items i LEFT JOIN versions v ON v.id=i.version_id WHERE i.user_id=$1 AND COALESCE(v.work_id,i.work_id)=$2 ORDER BY i.created_at LIMIT 1',[req.userId,workId])).rows[0];
    const id=existing?.id||randomUUID();
    if(existing)await pool.query('UPDATE library_items SET deleted_at=NULL,in_reading_list=true WHERE id=$1',[id]);
    else await pool.query('INSERT INTO library_items(id,user_id,work_id,title,arxiv_id,in_reading_list) VALUES($1,$2,$3,$4,$5,true)',[id,req.userId,workId,(work.title||'제목 없는 논문').slice(0,500),work.arxiv_id]);
    res.status(existing?200:201).json(withoutSource(await getLibraryItem(pool,req.userId,id)));
  });
  app.put('/api/papers/:id/reading-list',async(req,res)=>{
    if(typeof req.body.enabled!=='boolean')return res.status(400).json({error:'읽기 목록 상태를 확인해 주세요.'});
    const result=await pool.query('UPDATE library_items SET in_reading_list=$3 WHERE id=$1 AND user_id=$2 AND deleted_at IS NULL RETURNING id',[req.params.id,req.userId,req.body.enabled]);
    if(!result.rowCount)return res.sendStatus(404);
    res.json({in_reading_list:req.body.enabled});
  });
  app.get('/api/papers/:id',async(req,res)=>{
    const paper=await getLibraryItem(pool,req.userId,req.params.id);if(!paper)return res.sendStatus(404);
    await pool.query('UPDATE library_items SET last_opened_at=CURRENT_TIMESTAMP WHERE id=$1 AND user_id=$2',[paper.id,req.userId]);
    res.json({...withoutSource(paper),captions:latexCaptions(paper.source_text),equations:latexEquations(paper.source_text),info:await paperInfo(pool,paper)});
  });
  app.patch('/api/papers/:id',async(req,res)=>{
    const p=await getLibraryItem(pool,req.userId,req.params.id);if(!p)return res.sendStatus(404);
    const title=String(req.body.title??p.title).slice(0,500),note=String(req.body.note??p.note).slice(0,10000),rating=Math.max(0,Math.min(5,Number(req.body.rating??p.rating)||0));
    await pool.query('UPDATE library_items SET title=$1,note=$2,rating=$3,updated_at=CURRENT_TIMESTAMP WHERE id=$4 AND user_id=$5',[title,note,rating,p.id,req.userId]);res.json(withoutSource(await getLibraryItem(pool,req.userId,p.id)));
  });
  app.get('/api/papers/:id/file',async(req,res)=>{
    const p=await getPaper(pool,req.userId,req.params.id);if(!p)return res.sendStatus(404);
    res.sendFile(resolve(sharedRoot,p.filename),{dotfiles:'allow'});
  });
  app.get('/api/papers/:id/messages',async(req,res)=>{
    const p=await getPaper(pool,req.userId,req.params.id);if(!p)return res.sendStatus(404);
    res.json((await pool.query('SELECT id,library_item_id AS paper_id,role,content,created_at FROM messages WHERE library_item_id=$1 ORDER BY sequence',[p.id])).rows);
  });
}
