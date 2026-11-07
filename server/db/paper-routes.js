import multer from 'multer';
import {randomUUID} from 'node:crypto';
import {mkdirSync,writeFileSync,unlinkSync} from 'node:fs';
import {resolve} from 'node:path';
import {spawnSync} from 'node:child_process';
import {addVersion} from './catalog.js';
import {verifiedDoi,lookupDoi,latexSource,arxivMetadata,identifyArxiv} from '../metadata.js';

const isId=id=>/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id);
export async function getPaper(pool,userId,id) {
  if(!isId(id))return null;
  return (await pool.query(`SELECT i.id,i.title,i.arxiv_id,i.rating,i.note,i.created_at,i.updated_at,i.last_opened_at,i.deleted_at,
    v.id AS shared_version_id,v.work_id,v.filename,v.extracted_text AS text,v.source_text FROM library_items i
    JOIN versions v ON v.id=i.version_id WHERE i.id=$1 AND i.user_id=$2`,[id,userId])).rows[0]||null;
}
export function postgresPaperRoutes(app,pool,root) {
  const sharedRoot=resolve(root,'shared');
  const upload=multer({storage:multer.memoryStorage(),limits:{fileSize:30*1024*1024}});
  async function addPdf(userId,buffer,title,arxivId=null,knownMetadata=null,sourceText='') {
    if(!buffer.subarray(0,5).equals(Buffer.from('%PDF-'))) throw new Error('유효한 PDF 파일을 선택해 주세요.');
    mkdirSync(sharedRoot,{recursive:true,mode:0o700});
    const temp=resolve(sharedRoot,`.import-${randomUUID()}.pdf`);
    writeFileSync(temp,buffer,{mode:0o600,flag:'wx'});
    try {
      const extracted=spawnSync('pdftotext',[temp,'-'],{encoding:'utf8',maxBuffer:12*1024*1024,timeout:30000});
      const content=extracted.status===0?extracted.stdout.slice(0,1000000):'';
      const info=spawnSync('pdfinfo',[temp],{encoding:'utf8',maxBuffer:1024*1024,timeout:10000});
      const identity=arxivId?{arxivId,...knownMetadata}:await identifyArxiv(content);
      const meta=identity.doi?identity:await verifiedDoi(content)||await lookupDoi(info.stdout||'',content);
      const c=await pool.connect();
      try {
        await c.query('BEGIN');
        const v=await addVersion(c,sharedRoot,buffer,{title:meta?.title||identity.title||'',text:content,sourceText,arxivId:identity.arxivId,doi:meta?.doi});
        await c.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))',[`sunlight:item:${userId}:${v.id}`]);
        const existing=await c.query('SELECT id FROM library_items WHERE user_id=$1 AND version_id=$2 ORDER BY created_at LIMIT 1',[userId,v.id]);
        const id=existing.rows[0]?.id||randomUUID();
        if(existing.rowCount)await c.query("UPDATE library_items SET deleted_at=NULL, arxiv_id=COALESCE(arxiv_id,$3), title=CASE WHEN title=$4 AND $5<>'' THEN $5 ELSE title END WHERE id=$1 AND user_id=$2",[id,userId,identity.arxivId||null,`arXiv ${identity.arxivId}`,meta?.title||identity.title||'']);
        else await c.query('INSERT INTO library_items(id,user_id,version_id,title,arxiv_id) VALUES($1,$2,$3,$4,$5)',[id,userId,v.id,(meta?.title||identity.title||title).slice(0,500),identity.arxivId||null]);
        await c.query('COMMIT');return await getPaper(pool,userId,id);
      }catch(error){await c.query('ROLLBACK');throw error;}finally{c.release();}
    } finally {unlinkSync(temp);}
  }
  app.get('/api/config',(_,res)=>res.json({ai:process.env.SUNLIGHT_AI!=='false'&&Boolean(process.env.OPENAI_API_KEY),model:process.env.OPENAI_MODEL||'gpt-6-luna'}));
  app.get('/api/papers',async(req,res)=>{
    const papers=(await pool.query(`SELECT id,title,arxiv_id,rating,note,created_at,last_opened_at,deleted_at FROM library_items WHERE user_id=$1 AND (deleted_at IS NOT NULL)=$2 ORDER BY COALESCE(last_opened_at,created_at) DESC`,[req.userId,req.query.trash==='1'])).rows;
    for(const p of papers){const [tags,folders]=await Promise.all([pool.query('SELECT tag FROM paper_tags WHERE library_item_id=$1 ORDER BY tag',[p.id]),pool.query('SELECT folder_id FROM paper_folders WHERE library_item_id=$1',[p.id])]);p.tags=tags.rows.map(r=>r.tag);p.folders=folders.rows.map(r=>r.folder_id);}
    res.json(papers);
  });
  app.post('/api/papers',upload.single('file'),async(req,res)=>{
    try {if(!req.file)throw new Error('PDF 파일이 필요합니다.');res.status(201).json(await addPdf(req.userId,req.file.buffer,req.file.originalname.replace(/\.pdf$/i,'')));}
    catch(error){res.status(400).json({error:error.message});}
  });
  app.post('/api/import/arxiv',async(req,res)=>{
    try {
      let id=String(req.body.id||'').trim().replace(/^https?:\/\/arxiv\.org\/(abs|pdf)\//,'').replace(/\.pdf$/,'');
      if(!/^(\d{4}\.\d{4,5}(v\d+)?|[a-z-]+(\.[A-Z]{2})?\/\d{7}(v\d+)?)$/.test(id))throw new Error('올바른 arXiv ID 또는 주소를 입력해 주세요.');
      const response=await fetch(`https://arxiv.org/pdf/${id}`,{signal:AbortSignal.timeout(30000),redirect:'error'});
      if(!response.ok)throw new Error('arXiv에서 논문을 가져오지 못했습니다.');
      if(Number(response.headers.get('content-length'))>30*1024*1024)throw new Error('파일 크기가 30MB를 초과합니다.');
      const bytes=Buffer.from(await response.arrayBuffer());if(bytes.length>30*1024*1024)throw new Error('파일 크기가 30MB를 초과합니다.');
      const [source,metadata]=await Promise.all([latexSource(id).catch(()=>''),arxivMetadata(id).catch(()=>null)]);
      res.status(201).json(await addPdf(req.userId,bytes,`arXiv ${id}`,id,metadata,source));
    }catch(error){res.status(400).json({error:error.message});}
  });
  app.get('/api/papers/:id',async(req,res)=>{
    const paper=await getPaper(pool,req.userId,req.params.id);if(!paper)return res.sendStatus(404);
    await pool.query('UPDATE library_items SET last_opened_at=CURRENT_TIMESTAMP WHERE id=$1 AND user_id=$2',[paper.id,req.userId]);res.json(paper);
  });
  app.patch('/api/papers/:id',async(req,res)=>{
    const p=await getPaper(pool,req.userId,req.params.id);if(!p)return res.sendStatus(404);
    const title=String(req.body.title??p.title).slice(0,500),note=String(req.body.note??p.note).slice(0,10000),rating=Math.max(0,Math.min(5,Number(req.body.rating??p.rating)||0));
    await pool.query('UPDATE library_items SET title=$1,note=$2,rating=$3,updated_at=CURRENT_TIMESTAMP WHERE id=$4 AND user_id=$5',[title,note,rating,p.id,req.userId]);res.json(await getPaper(pool,req.userId,p.id));
  });
  app.get('/api/papers/:id/file',async(req,res)=>{
    const p=await getPaper(pool,req.userId,req.params.id);if(!p)return res.sendStatus(404);
    res.sendFile(resolve(sharedRoot,p.filename),{dotfiles:'allow'});
  });
  app.get('/api/papers/:id/citations',async(req,res)=>{
    const p=await getPaper(pool,req.userId,req.params.id);if(!p)return res.sendStatus(404);
    const [outgoing,incoming]=await Promise.all([
      pool.query("SELECT w.id,w.title,wi.value AS doi FROM citations c JOIN works w ON w.id=c.cited_work_id LEFT JOIN work_identifiers wi ON wi.work_id=w.id AND wi.kind='doi' WHERE c.citing_work_id=$1",[p.work_id]),
      pool.query("SELECT w.id,w.title,wi.value AS doi FROM citations c JOIN works w ON w.id=c.citing_work_id LEFT JOIN work_identifiers wi ON wi.work_id=w.id AND wi.kind='doi' WHERE c.cited_work_id=$1",[p.work_id])
    ]);res.json({references:outgoing.rows,cited_by:incoming.rows});
  });
  app.get('/api/papers/:id/messages',async(req,res)=>{
    const p=await getPaper(pool,req.userId,req.params.id);if(!p)return res.sendStatus(404);
    res.json((await pool.query('SELECT id,library_item_id AS paper_id,role,content,created_at FROM messages WHERE library_item_id=$1 ORDER BY sequence',[p.id])).rows);
  });
}
