import multer from 'multer';
import {randomUUID} from 'node:crypto';
import {closeSync,copyFileSync,existsSync,mkdirSync,openSync,readSync,renameSync,rmSync} from 'node:fs';
import {resolve} from 'node:path';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {fileHash,lockCatalog} from './catalog.js';
import {MAX_PDF_BYTES} from './paper-routes.js';

const run=promisify(execFile);
export function webCaptureRoutes(app,pool,root){
 const dir=resolve(root,'shared');
 const upload=multer({storage:multer.diskStorage({destination:(_req,_file,cb)=>{mkdirSync(dir,{recursive:true,mode:0o700});cb(null,dir)},filename:(_req,_file,cb)=>cb(null,`.web-${randomUUID()}.pdf`)}),limits:{fileSize:MAX_PDF_BYTES,files:1,fields:5}});
 app.post('/api/import/web',upload.single('file'),async(req,res)=>{
  const temp=req.file?.path;
  try{
   const {url,title,siteName='',contentHash,capturedAt}=req.body||{};
   let parsed;try{parsed=new URL(url)}catch{}
   if(!temp||typeof url!=='string'||!parsed||!['http:','https:'].includes(parsed.protocol)||parsed.username||parsed.password||url.length>2000||typeof title!=='string'||!title.trim()||title.length>500||typeof siteName!=='string'||siteName.length>255||typeof contentHash!=='string'||!/^[0-9a-f]{64}$/.test(contentHash)||typeof capturedAt!=='string'||!/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d+)?Z$/.test(capturedAt)||!Number.isFinite(Date.parse(capturedAt)))return res.status(400).json({error:'캡처 정보를 확인해 주세요.'});
   const fd=openSync(temp,'r');let valid;try{const head=Buffer.alloc(5);readSync(fd,head,0,5,0);valid=head.equals(Buffer.from('%PDF-'))}finally{closeSync(fd)}
   if(!valid)return res.status(400).json({error:'유효한 PDF 파일이 필요합니다.'});
   const hash=await fileHash(temp);
   const text=await run('pdftotext',[temp,'-'],{encoding:'utf8',maxBuffer:12*1024*1024,timeout:30000}).then(r=>r.stdout.slice(0,1000000),()=> '');
   const c=await pool.connect();let createdFile=null;try{
    await c.query('BEGIN');
    await c.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))',[JSON.stringify([req.userId,url,contentHash])]);
    const existing=await c.query('SELECT i.id FROM web_captures w JOIN library_items i ON i.id=w.library_item_id WHERE i.user_id=$1 AND i.deleted_at IS NULL AND w.url=$2 AND w.content_hash=$3 LIMIT 1',[req.userId,url,contentHash]);
    if(existing.rowCount){await c.query('COMMIT');return res.json({status:'unchanged',itemId:existing.rows[0].id})}
    await lockCatalog(c);
    const work=randomUUID(),version=randomUUID(),item=randomUUID(),filename=`${hash}.pdf`,path=resolve(dir,filename);
    if(existsSync(path)){if(await fileHash(path)!==hash)throw Error('Stored PDF hash mismatch')}
    else{const staging=resolve(dir,`.${randomUUID()}.tmp`);try{copyFileSync(temp,staging);renameSync(staging,path);createdFile=path}finally{rmSync(staging,{force:true})}}
    await c.query("INSERT INTO works(id,title) VALUES($1,'')",[work]);
    await c.query("INSERT INTO versions(id,work_id,pdf_hash,filename,extracted_text,origin) VALUES($1,$2,$3,$4,$5,'web')",[version,work,hash,filename,text]);
    await c.query("SELECT set_config('sunlight.web_capture_insert','1',true)");
    await c.query('INSERT INTO library_items(id,user_id,version_id,title) VALUES($1,$2,$3,$4)',[item,req.userId,version,title.trim()]);
    await c.query('INSERT INTO web_captures(library_item_id,url,site_name,content_hash,captured_at) VALUES($1,$2,$3,$4,$5)',[item,url,siteName,contentHash,capturedAt]);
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
}
