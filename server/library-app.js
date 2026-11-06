import express from 'express';
import multer from 'multer';
import { DatabaseSync } from 'node:sqlite';
import { randomUUID } from 'node:crypto';
import { mkdirSync, writeFileSync, unlinkSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
import { gunzipSync } from 'node:zlib';
import tar from 'tar-stream';
import { libraryRoutes } from './library.js';
import { summaryRoutes } from './summaries.js';
import { layoutRoutes } from './layout.js';
import { aiRoutes } from './ai.js';
import { createSharedLibrary } from './shared-library.js';
import { flattenLatex } from './latex.js';

export function createLibraryApp(data, shared=createSharedLibrary(resolve(data,'shared'))) {
const app = express();
const aiEnabled=process.env.SUNLIGHT_AI!=='false'&&Boolean(process.env.OPENAI_API_KEY);
mkdirSync(data, { recursive: true, mode: 0o700 });
const db = new DatabaseSync(resolve(data, 'library.sqlite'));
db.exec(`PRAGMA foreign_keys=ON; CREATE TABLE IF NOT EXISTS papers(id TEXT PRIMARY KEY, title TEXT NOT NULL, arxiv_id TEXT, filename TEXT NOT NULL, text TEXT NOT NULL DEFAULT '', rating INTEGER NOT NULL DEFAULT 0, note TEXT NOT NULL DEFAULT '', created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, last_opened_at TEXT); CREATE TABLE IF NOT EXISTS highlights(id TEXT PRIMARY KEY, paper_id TEXT NOT NULL REFERENCES papers(id) ON DELETE CASCADE, page INTEGER NOT NULL, text TEXT NOT NULL, rects TEXT NOT NULL, color TEXT NOT NULL, created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP); CREATE INDEX IF NOT EXISTS highlights_paper_idx ON highlights(paper_id); CREATE TABLE IF NOT EXISTS messages(id TEXT PRIMARY KEY, paper_id TEXT NOT NULL REFERENCES papers(id) ON DELETE CASCADE, role TEXT NOT NULL, content TEXT NOT NULL, created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP); CREATE INDEX IF NOT EXISTS messages_paper_idx ON messages(paper_id);`);
if(!db.prepare("PRAGMA table_info(papers)").all().some(c=>c.name==='source_text')) db.exec("ALTER TABLE papers ADD COLUMN source_text TEXT NOT NULL DEFAULT ''");
if(!db.prepare("PRAGMA table_info(papers)").all().some(c=>c.name==='shared_version_id')) db.exec('ALTER TABLE papers ADD COLUMN shared_version_id TEXT');
for(const p of db.prepare('SELECT * FROM papers WHERE shared_version_id IS NULL').all()) {
  try {
    const version=shared.add(readFileSync(resolve(data,p.filename)),{title:'',text:p.text,sourceText:p.source_text,arxivId:p.arxiv_id});
    if(db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='paper_summaries'").get()) {
      for(const row of db.prepare("SELECT * FROM paper_summaries WHERE paper_id=? AND mode LIKE 'demo:%'").all(p.id)) shared.db.prepare('INSERT OR IGNORE INTO summaries(version_id,mode,short_summary,summary) VALUES(?,?,?,?)').run(version.id,row.mode,row.short_summary,row.summary);
    }
    db.prepare('UPDATE papers SET shared_version_id=? WHERE id=?').run(version.id,p.id);
  } catch(error) { console.error('기존 논문의 공용 저장소 연결 실패:',p.id,error.message); }
}

app.use((req,res,next)=>{ const origin=req.get('origin'); if(!['localhost','127.0.0.1',process.env.PUBLIC_HOST,process.env.INTERNAL_HOST].includes(req.hostname)||(origin && origin!==`${process.env.PUBLIC_ORIGIN}` && !/^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin))) return res.status(403).json({error:'잘못된 요청 출처입니다.'}); next(); });
app.use(express.json({limit:'2mb'}));
const upload=multer({storage:multer.memoryStorage(),limits:{fileSize:30*1024*1024}});
const paper=(id)=>{const p=db.prepare('SELECT * FROM papers WHERE id=?').get(id);if(!p)return p;const version=p.shared_version_id&&shared.version(p.shared_version_id);return version?{...p,text:version.text,source_text:version.source_text}:p};
libraryRoutes(app,db,paper);
summaryRoutes(app,db,paper,aiEnabled,data,shared);
layoutRoutes(app,db,paper,aiEnabled,shared);
aiRoutes(app,db,paper,aiEnabled);
async function addPdf(buffer,title,arxivId=null,knownMetadata=null) {
 if(!buffer.subarray(0,5).equals(Buffer.from('%PDF-'))) throw new Error('유효한 PDF 파일을 선택해 주세요.');
 const id=randomUUID(), filename=`${id}.pdf`, path=resolve(data,filename); writeFileSync(path,buffer,{mode:0o600});
 const result=spawnSync('pdftotext',[path,'-'],{encoding:'utf8',maxBuffer:12*1024*1024,timeout:30000});
 const content=result.status===0?result.stdout.slice(0,1000000):'';
 const info=spawnSync('pdfinfo',[path],{encoding:'utf8',maxBuffer:1024*1024,timeout:10000});
 try { const identity=arxivId?{arxivId,...knownMetadata}:await identifyArxiv(content); const metadata=identity.doi?identity:await verifiedDoi(content)||await lookupDoi(info.stdout||'',content); const version=shared.add(buffer,{title:metadata?.title||identity.title||'',text:content,arxivId:identity.arxivId,doi:metadata?.doi}); const previous=db.prepare('SELECT id FROM papers WHERE shared_version_id=? LIMIT 1').get(version.id);if(previous){db.prepare('UPDATE papers SET deleted_at=NULL WHERE id=?').run(previous.id);unlinkSync(path);return paper(previous.id)} db.prepare('INSERT INTO papers(id,title,arxiv_id,filename,text,shared_version_id) VALUES(?,?,?,?,?,?)').run(id,(metadata?.title||identity.title||title).slice(0,500),identity.arxivId||null,version.filename,'',version.id); unlinkSync(path); } catch(error){try{unlinkSync(path)}catch{}throw error;}
 return paper(id);
}
app.get('/api/config',(_,res)=>res.json({ai:aiEnabled,model:process.env.OPENAI_MODEL||'gpt-6-luna'}));
app.get('/api/papers',(req,res)=>{const items=db.prepare('SELECT id,title,arxiv_id,rating,note,created_at,last_opened_at,deleted_at FROM papers WHERE (deleted_at IS NOT NULL)=? ORDER BY COALESCE(last_opened_at,created_at) DESC').all(req.query.trash==='1'?1:0);const tags=db.prepare('SELECT tag FROM paper_tags WHERE paper_id=? ORDER BY tag');const folders=db.prepare('SELECT folder_id FROM paper_folders WHERE paper_id=?');res.json(items.map(p=>({...p,tags:tags.all(p.id).map(x=>x.tag),folders:folders.all(p.id).map(x=>x.folder_id)})))});
app.post('/api/papers',upload.single('file'),async(req,res)=>{try {if(!req.file) throw new Error('PDF 파일이 필요합니다.');res.status(201).json(await addPdf(req.file.buffer,req.file.originalname.replace(/\.pdf$/i,'')));} catch(e){res.status(400).json({error:e.message});}});
async function verifiedDoi(text){
 const first=String(text||'').slice(0,12000),header=paperHeader(text);
 const candidates=[...new Set((first.match(/10\.\d{4,9}\/[-._;()/:a-z0-9]+/gi)||[]).map(x=>x.replace(/[.,;:]+$/,'').toLowerCase()))].slice(0,3);
 const normalize=value=>value.toLowerCase().replace(/[^a-z0-9]+/g,'');
 for(const doi of candidates){
  try{const r=await fetch(`https://api.crossref.org/works/${encodeURIComponent(doi)}`,{signal:AbortSignal.timeout(5000),redirect:'error'});if(!r.ok)continue;const data=await r.json();const title=normalize(data.message?.title?.[0]||'');if(title.length>=20&&normalize(header).includes(title))return {doi,title:data.message.title[0]}}catch{}
 }
 return null;
}
async function lookupDoi(info,text){
 const title=info.match(/^Title:\s*(.+)$/mi)?.[1]?.trim(),author=info.match(/^Author:\s*(.+)$/mi)?.[1]?.trim();
 if(!title||!author||title.length<20||title.length>500||author.length>300)return null;
 const normalized=normalizeTitle(title),first=normalizeTitle(paperHeader(text));
 const authorParts=author.toLowerCase().match(/[a-z]{3,}/g)||[];
 if(!first.includes(normalized)||!authorParts.some(part=>first.includes(part)))return null;
 try {
  const query=new URLSearchParams({'query.bibliographic':`${title} ${author}`,rows:'3'});
  const r=await fetch(`https://api.crossref.org/works?${query}`,{signal:AbortSignal.timeout(5000),redirect:'error'});if(!r.ok)return null;
  const data=await r.json();
  for(const item of data.message?.items||[]){
   if(normalizeTitle(item.title?.[0])!==normalized)continue;
   const families=(item.author||[]).map(x=>normalizeTitle(x.family)).filter(x=>x.length>=3);
   if(!families.some(x=>normalizeTitle(author).includes(x)&&first.includes(x)))continue;
   const doi=String(item.DOI||'').toLowerCase();if(/^10\.\d{4,9}\/[-._;()/:a-z0-9]+$/i.test(doi))return {doi,title:item.title[0]};
  }
 }catch{}
 return null;
}
async function latexSource(id){
 const response=await fetch(`https://arxiv.org/src/${id}`,{signal:AbortSignal.timeout(15000),redirect:'error'});if(!response.ok)return '';
 const length=Number(response.headers.get('content-length'));if(length>15*1024*1024)return '';
 const raw=Buffer.from(await response.arrayBuffer());if(raw.length>15*1024*1024)return '';
 const unpacked=raw[0]===0x1f&&raw[1]===0x8b?gunzipSync(raw,{maxOutputLength:20*1024*1024}):raw;
 if(unpacked.subarray(257,262).toString()!=='ustar')return flattenLatex({'main.tex':unpacked.toString('utf8')});
 return await new Promise((resolve,reject)=>{const files={};let size=0;const extract=tar.extract();extract.on('entry',(header,stream,next)=>{const use=header.type==='file'&&/\.tex$/i.test(header.name)&&header.size<=2*1024*1024;const chunks=[];stream.on('data',chunk=>{if(use&&size+chunk.length<=2000000){chunks.push(chunk);size+=chunk.length}});stream.on('end',()=>{if(use&&Buffer.concat(chunks).length===header.size)files[header.name]=Buffer.concat(chunks).toString('utf8');next()});stream.on('error',reject);stream.resume()});extract.on('finish',()=>resolve(flattenLatex(files)));extract.on('error',reject);extract.end(unpacked)});
}
const normalizeTitle=value=>String(value||'').toLowerCase().replace(/[^a-z0-9]+/g,'');
const paperHeader=value=>String(value||'').slice(0,4000).split(/\b(?:abstract|introduction|references|bibliography)\b/i)[0];
async function arxivMetadata(id){
 const response=await fetch(`https://export.arxiv.org/api/query?id_list=${encodeURIComponent(id)}`,{signal:AbortSignal.timeout(10000),redirect:'error'});if(!response.ok)return null;
 const xml=(await response.text()).slice(0,300000);const entry=xml.match(/<entry[\s>][\s\S]*?<\/entry>/i)?.[0];if(!entry)return null;
 const decode=value=>String(value||'').replace(/&amp;/g,'&').replace(/&lt;/g,'<').replace(/&gt;/g,'>').replace(/&quot;/g,'"').replace(/&#39;|&apos;/g,"'").replace(/\s+/g,' ').trim();
 const entryId=decode(entry.match(/<id>([\s\S]*?)<\/id>/i)?.[1]);
 const requested=id.replace(/v\d+$/i,'').toLowerCase();
 if(!entryId.toLowerCase().replace(/v\d+$/,'').endsWith('/'+requested))return null;
 const title=decode(entry.match(/<title>([\s\S]*?)<\/title>/i)?.[1]).slice(0,500);
 const doi=decode(entry.match(/<arxiv:doi(?:\s[^>]*)?>([\s\S]*?)<\/arxiv:doi>/i)?.[1]).toLowerCase();
 return {title,doi:/^10\.\d{4,9}\/[-._;()/:a-z0-9]+$/i.test(doi)?doi:null};
}
async function identifyArxiv(text){
 const first=String(text||'').slice(0,4000);
 const match=first.match(/arxiv\s*:\s*(\d{4}\.\d{4,5}(?:v\d+)?|[a-z-]+(?:\.[A-Z]{2})?\/\d{7}(?:v\d+)?)/i);
 if(!match)return {};
 try{const meta=await arxivMetadata(match[1]);const title=normalizeTitle(meta?.title);if(title.length>=20&&normalizeTitle(paperHeader(first)).includes(title))return {arxivId:match[1],doi:meta.doi,title:meta.title}}catch{}
 return {};
}
app.post('/api/import/arxiv',async(req,res)=>{try {let id=String(req.body.id||'').trim().replace(/^https?:\/\/arxiv\.org\/(abs|pdf)\//,'').replace(/\.pdf$/,'');if(!/^(\d{4}\.\d{4,5}(v\d+)?|[a-z-]+(\.[A-Z]{2})?\/\d{7}(v\d+)?)$/.test(id)) return res.status(400).json({error:'올바른 arXiv ID 또는 주소를 입력해 주세요.'}); const response=await fetch(`https://arxiv.org/pdf/${id}`,{signal:AbortSignal.timeout(30000),redirect:'error'});if(!response.ok) throw new Error('arXiv에서 논문을 가져오지 못했습니다.');const len=Number(response.headers.get('content-length'));if(len>30*1024*1024) throw new Error('파일 크기가 30MB를 초과합니다.');const bytes=Buffer.from(await response.arrayBuffer());if(bytes.length>30*1024*1024) throw new Error('파일 크기가 30MB를 초과합니다.');const [source,metadata]=await Promise.all([latexSource(id).catch(()=>''),arxivMetadata(id).catch(()=>null)]);const added=await addPdf(bytes,`arXiv ${id}`,id,metadata);if(source)shared.db.prepare("UPDATE versions SET source_text=? WHERE id=? AND source_text=''").run(source,added.shared_version_id);db.prepare('UPDATE papers SET arxiv_id=COALESCE(arxiv_id,?), title=CASE WHEN title=? THEN ? ELSE title END WHERE id=?').run(id,`arXiv ${id}`,metadata?.title||added.title,added.id);res.status(201).json(paper(added.id));}catch(e){res.status(400).json({error:e.message});}});
app.get('/api/papers/:id',(req,res)=>{const p=paper(req.params.id);if(!p)return res.sendStatus(404);db.prepare('UPDATE papers SET last_opened_at=CURRENT_TIMESTAMP WHERE id=?').run(p.id);res.json(p);});
app.patch('/api/papers/:id',(req,res)=>{const p=paper(req.params.id);if(!p)return res.sendStatus(404);const title=String(req.body.title??p.title).slice(0,500),note=String(req.body.note??p.note).slice(0,10000),rating=Math.max(0,Math.min(5,Number(req.body.rating??p.rating)||0));db.prepare('UPDATE papers SET title=?,note=?,rating=?,updated_at=CURRENT_TIMESTAMP WHERE id=?').run(title,note,rating,p.id);res.json(paper(p.id));});
app.get('/api/papers/:id/file',(req,res)=>{const p=paper(req.params.id);if(!p)return res.sendStatus(404);const version=p.shared_version_id&&shared.version(p.shared_version_id);res.sendFile(resolve(version?shared.root:data,version?version.filename:p.filename),{dotfiles:'allow'});});
app.get('/api/papers/:id/highlights',(req,res)=>res.json(db.prepare('SELECT * FROM highlights WHERE paper_id=? ORDER BY created_at DESC').all(req.params.id)));
app.post('/api/papers/:id/highlights',(req,res)=>{if(!paper(req.params.id))return res.sendStatus(404);const {page,text,rects,color}=req.body;if(!Number.isInteger(page)||!text||!Array.isArray(rects))return res.status(400).json({error:'선택한 텍스트가 없습니다.'});const id=randomUUID();db.prepare('INSERT INTO highlights(id,paper_id,page,text,rects,color) VALUES(?,?,?,?,?,?)').run(id,req.params.id,page,String(text).slice(0,10000),JSON.stringify(rects),String(color||'yellow').slice(0,30));res.status(201).json(db.prepare('SELECT * FROM highlights WHERE id=?').get(id));});
app.delete('/api/highlights/:id',(req,res)=>{db.prepare('DELETE FROM highlights WHERE id=?').run(req.params.id);res.sendStatus(204);});
app.get('/api/papers/:id/messages',(req,res)=>res.json(db.prepare('SELECT * FROM messages WHERE paper_id=? ORDER BY rowid').all(req.params.id)));
app.use((err,req,res,next)=>res.status(400).json({error:err.code==='LIMIT_FILE_SIZE'?'파일 크기는 30MB 이하여야 합니다.':'요청을 처리하지 못했습니다.'}));
return app;
}
