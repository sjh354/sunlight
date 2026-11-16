import multer from 'multer';
import {randomUUID} from 'node:crypto';
import {closeSync,copyFileSync,existsSync,mkdirSync,openSync,readSync,renameSync,rmSync} from 'node:fs';
import {resolve} from 'node:path';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {fileHash,lockCatalog} from './catalog.js';
import {MAX_PDF_BYTES} from './paper-routes.js';
import {dropUnusedVersions,removeFiles} from './account-data.js';

const run=promisify(execFile);
const isId=id=>/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id);
const KINDS=new Set(['figure','table','equation','code']);
// 확장이 보낸 구조 정보를 알려진 필드만 남겨 다시 만든다. 형식·상한을 어기면 null 대신 예외를 던진다.
export function parseStructure(raw){
 if(raw===undefined||raw==='')return null;
 if(typeof raw!=='string'||Buffer.byteLength(raw)>1000000)throw Error('structure');
 const data=JSON.parse(raw),num=v=>{if(typeof v!=='number'||!Number.isFinite(v)||Math.abs(v)>1e7)throw Error('structure');return v};
 const text=(v,max)=>{if(v===undefined)return undefined;if(typeof v!=='string'||v.length>max)throw Error('structure');return v};
 const rect=v=>{const r={x:num(v?.x),y:num(v?.y),w:num(v?.w),h:num(v?.h)};if(r.w<0||r.h<0)throw Error('structure');return r};
 if(data?.version!==1||!Array.isArray(data.anchors)||!Array.isArray(data.elements)||data.anchors.length>3000||data.elements.length>500)throw Error('structure');
 const elements=data.elements.map(e=>{
  if(!KINDS.has(e?.kind)||(e.media!==undefined&&(!Array.isArray(e.media)||e.media.length>8))||(e.cut!==undefined&&typeof e.cut!=='boolean'))throw Error('structure');
  return {kind:e.kind,...rect(e),caption:text(e.caption,500),tex:text(e.tex,4000),text:text(e.text,4000),cut:e.cut,media:e.media?.map(m=>{if(typeof m?.raster!=='boolean')throw Error('structure');return {...rect(m),raster:m.raster}})};
 });
 const anchors=data.anchors.map(a=>{
  if(typeof a?.k!=='string'||a.k.length<8||a.k.length>32||!Number.isInteger(a.o)||a.o<-1||a.o>=elements.length)throw Error('structure');
  return {k:a.k,x:num(a.x),y:num(a.y),h:num(a.h),o:a.o};
 });
 const width=num(data.width),margin=num(data.margin);if(width<=0||margin<0)throw Error('structure');
 return {version:1,width,margin,anchors,elements};
}
export function webCaptureRoutes(app,pool,root){
 const dir=resolve(root,'shared');
 const upload=multer({storage:multer.diskStorage({destination:(_req,_file,cb)=>{mkdirSync(dir,{recursive:true,mode:0o700});cb(null,dir)},filename:(_req,_file,cb)=>cb(null,`.web-${randomUUID()}.pdf`)}),limits:{fileSize:MAX_PDF_BYTES,files:1,fields:7}});
 app.post('/api/import/web',upload.single('file'),async(req,res)=>{
  const temp=req.file?.path;
  try{
   const {url,title,siteName='',contentHash,capturedAt,mode=''}=req.body||{};
   if(!['','replace','new'].includes(mode))return res.status(400).json({error:'저장 방식을 확인해 주세요.'});
   let structure;try{structure=parseStructure(req.body?.structure)}catch{return res.status(400).json({error:'구조 정보를 확인해 주세요.'})}
   let parsed;try{parsed=new URL(url)}catch{}
   if(!temp||typeof url!=='string'||!parsed||!['http:','https:'].includes(parsed.protocol)||parsed.username||parsed.password||url.length>2000||typeof title!=='string'||!title.trim()||title.length>500||typeof siteName!=='string'||siteName.length>255||typeof contentHash!=='string'||!/^[0-9a-f]{64}$/.test(contentHash)||typeof capturedAt!=='string'||!/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d+)?Z$/.test(capturedAt)||!Number.isFinite(Date.parse(capturedAt)))return res.status(400).json({error:'캡처 정보를 확인해 주세요.'});
   const fd=openSync(temp,'r');let valid;try{const head=Buffer.alloc(5);readSync(fd,head,0,5,0);valid=head.equals(Buffer.from('%PDF-'))}finally{closeSync(fd)}
   if(!valid)return res.status(400).json({error:'유효한 PDF 파일이 필요합니다.'});
   const hash=await fileHash(temp);
   const text=await run('pdftotext',[temp,'-'],{encoding:'utf8',maxBuffer:12*1024*1024,timeout:30000}).then(r=>r.stdout.slice(0,1000000),()=> '');
   const c=await pool.connect();let createdFile=null;try{
    await c.query('BEGIN');
    // 같은 주소는 서재 항목 하나로 유지한다(planning/web-capture.md). 같은 사용자·주소의 동시 업로드는 이 잠금으로 줄을 세운다.
    await c.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))',[JSON.stringify([req.userId,url])]);
    const structureJson=structure?JSON.stringify(structure):null;
    const existing=mode==='new'?null:(await c.query(`SELECT i.id,i.version_id,v.work_id,v.origin,v.filename,w.content_hash,w.structure IS NOT DISTINCT FROM $3::jsonb AS same_structure
      FROM web_captures w JOIN library_items i ON i.id=w.library_item_id JOIN versions v ON v.id=i.version_id
      WHERE i.user_id=$1 AND i.deleted_at IS NULL AND w.url=$2 ORDER BY i.created_at DESC,i.id LIMIT 1 FOR UPDATE OF i`,[req.userId,url,structureJson])).rows[0];
    if(existing&&existing.content_hash===contentHash&&existing.same_structure){await c.query('COMMIT');return res.json({status:'unchanged',itemId:existing.id})}
    if(existing&&mode!=='replace'){
      // 페이지·좌표로 예전 PDF에 묶인 표시가 있으면 바꾸기 전에 사용자에게 묻는다.
      const marks=(await c.query(`SELECT (SELECT count(*) FROM highlights WHERE library_item_id=$1)::int AS highlights,(SELECT count(*) FROM annotations WHERE library_item_id=$1)::int AS annotations,
        (SELECT count(*) FROM ink_strokes WHERE library_item_id=$1)::int AS ink,(SELECT count(*) FROM figure_explanations WHERE library_item_id=$1)::int AS figures`,[existing.id])).rows[0];
      if(Object.values(marks).some(Boolean)){await c.query('COMMIT');return res.status(409).json({status:'confirm',itemId:existing.id,marks})}
    }
    await lockCatalog(c);
    const work=randomUUID(),version=randomUUID(),item=existing?.id||randomUUID(),filename=`${hash}.pdf`,path=resolve(dir,filename);
    if(existsSync(path)){if(await fileHash(path)!==hash)throw Error('Stored PDF hash mismatch')}
    else{const staging=resolve(dir,`.${randomUUID()}.tmp`);try{copyFileSync(temp,staging);renameSync(staging,path);createdFile=path}finally{rmSync(staging,{force:true})}}
    await c.query("INSERT INTO works(id,title) VALUES($1,'')",[work]);
    await c.query("INSERT INTO versions(id,work_id,pdf_hash,filename,extracted_text,origin) VALUES($1,$2,$3,$4,$5,'web')",[version,work,hash,filename,text]);
    await c.query("SELECT set_config('sunlight.web_capture_insert','1',true)");
    if(existing){
      // 같은 항목을 새 캡처로 바꾼다. 제목·노트·태그·폴더·별점·대화는 두고, 예전 PDF 위치에 묶인 표시와 페이지 번역을 지운다. 본문이 바뀌었으면 요약도 다시 만든다.
      await c.query('UPDATE library_items SET version_id=$2,updated_at=now() WHERE id=$1',[item,version]);
      await c.query('UPDATE web_captures SET site_name=$2,content_hash=$3,captured_at=$4,structure=$5 WHERE library_item_id=$1',[item,siteName,contentHash,capturedAt,structureJson]);
      for(const table of ['highlights','annotations','ink_strokes','figure_explanations','private_translations'])await c.query(`DELETE FROM ${table} WHERE library_item_id=$1`,[item]);
      if(existing.content_hash!==contentHash)await c.query('DELETE FROM private_summaries WHERE library_item_id=$1',[item]);
      const files=await dropUnusedVersions(c,[existing]);
      await c.query('COMMIT');createdFile=null;
      await removeFiles(pool,root,files.filter(f=>f!==filename));
      return res.json({status:'updated',itemId:item});
    }
    await c.query('INSERT INTO library_items(id,user_id,version_id,title) VALUES($1,$2,$3,$4)',[item,req.userId,version,title.trim()]);
    await c.query('INSERT INTO web_captures(library_item_id,url,site_name,content_hash,captured_at,structure) VALUES($1,$2,$3,$4,$5,$6)',[item,url,siteName,contentHash,capturedAt,structureJson]);
    await c.query('COMMIT');return res.status(201).json({status:'created',itemId:item});
   }catch(error){
    await c.query('ROLLBACK').catch(()=>{});
    if(createdFile)try{
      await c.query('BEGIN');await lockCatalog(c);
      const references=await c.query('SELECT 1 FROM versions WHERE filename=$1 LIMIT 1',[`${hash}.pdf`]);
      if(!references.rowCount&&existsSync(createdFile)&&await fileHash(createdFile)===hash)rmSync(createdFile);
      await c.query('COMMIT');
    }catch(cleanupError){await c.query('ROLLBACK').catch(()=>{});console.error('web capture cleanup failed:',cleanupError.code||cleanupError.name)}
    throw error
   }finally{c.release()}
  }catch(error){console.error('web capture import failed:',error.code||error.name);return res.status(500).json({error:'웹 문서를 저장하지 못했습니다.'})}
  finally{if(temp)rmSync(temp,{force:true})}
 });
 // 구조 정보는 크기 때문에 서재 항목 조회와 따로 읽는다. 다른 사용자의 항목이나 웹 캡처가 아니면 404다.
 app.get('/api/papers/:id/web-structure',async(req,res)=>{
  if(!isId(req.params.id))return res.sendStatus(404);
  const row=(await pool.query('SELECT w.structure FROM web_captures w JOIN library_items i ON i.id=w.library_item_id WHERE i.id=$1 AND i.user_id=$2',[req.params.id,req.userId])).rows[0];
  if(!row)return res.sendStatus(404);
  res.json({structure:row.structure??null});
 });
}
