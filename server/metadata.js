import { gunzipSync } from 'node:zlib';
import tar from 'tar-stream';
import {spawnSync} from 'node:child_process';
import {setTimeout as delay} from 'node:timers/promises';
import { flattenLatex } from './latex.js';
import {arxivFetch} from './arxiv.js';

export function legacyTarLatex(buffer){
 const env={...process.env};delete env.TAR_OPTIONS;
 const options={input:buffer,encoding:'utf8',maxBuffer:2*1024*1024,timeout:10000,env};
 const listing=spawnSync('tar',['-tf','-'],options);if(listing.status!==0)throw Object.assign(Error('Unable to list source archive'),{code:'SOURCE_ARCHIVE_READ'});
 const names=listing.stdout.split('\n').filter(name=>/^[a-z0-9_./-]+\.(?:tex|macro)$/i.test(name)&&!name.startsWith('/')&&!name.split('/').includes('..'));
 if(names.length>20||new Set(names).size!==names.length)return '';
 const files={};let size=0;
 for(const name of names){
  const entry=spawnSync('tar',['-xOf','-','--',name],options);
  if(entry.status!==0||entry.error)throw Object.assign(Error('Unable to read source archive'),{code:'SOURCE_ARCHIVE_READ'});
  size+=Buffer.byteLength(entry.stdout);if(size>2000000)return '';
  files[name]=entry.stdout;
 }
 return flattenSourceFiles(files);
}

function flattenSourceFiles(files){
 const direct=flattenLatex(files);if(direct)return direct;
 const roots=Object.entries(files).filter(([,text])=>/\\begin\s*\{document\}/.test(text));
 const titled=roots.filter(([,text])=>/\\title\s*(?:\[[^\]]*\]\s*)?\{/.test(text.replace(/(^|[^\\])%[^\n]*/g,'$1')));
 if(titled.length!==1)return '';
 const otherRoots=new Set(roots.filter(([name])=>name!==titled[0][0]).map(([name])=>name));
 return flattenLatex(Object.fromEntries(Object.entries(files).filter(([name])=>!otherRoots.has(name))));
}

export async function verifiedDoi(text){
 const first=String(text||'').slice(0,12000),header=paperHeader(text);
 const candidates=[...new Set((first.match(/10\.\d{4,9}\/[-._;()/:a-z0-9]+/gi)||[]).map(x=>x.replace(/[.,;:]+$/,'').toLowerCase()))].slice(0,3);
 const normalize=value=>value.toLowerCase().replace(/[^a-z0-9]+/g,'');
 for(const doi of candidates){
  try{const r=await fetch(`https://api.crossref.org/works/${encodeURIComponent(doi)}`,{signal:AbortSignal.timeout(5000),redirect:'error'});if(!r.ok){if(r.status!==404)console.error('Crossref DOI lookup failed:',r.status);continue}const data=await r.json();const title=normalize(data.message?.title?.[0]||'');if(title.length>=20&&normalize(header).includes(title))return {doi,title:data.message.title[0]}}catch(error){console.error('Crossref DOI lookup failed:',error.code||error.name)}
 }
 return null;
}
export async function lookupDoi(info,text){
 const title=info.match(/^Title:\s*(.+)$/mi)?.[1]?.trim(),author=info.match(/^Author:\s*(.+)$/mi)?.[1]?.trim();
 if(!title||!author||title.length<20||title.length>500||author.length>300)return null;
 const normalized=normalizeTitle(title),first=normalizeTitle(paperHeader(text));
 const authorParts=author.toLowerCase().match(/[a-z]{3,}/g)||[];
 if(!first.includes(normalized)||!authorParts.some(part=>first.includes(part)))return null;
 try {
  // 외부 검색에는 제목만 보내고 저자는 결과 대조에만 쓴다.
  const query=new URLSearchParams({'query.bibliographic':title,rows:'3'});
  const r=await fetch(`https://api.crossref.org/works?${query}`,{signal:AbortSignal.timeout(5000),redirect:'error'});if(!r.ok){console.error('Crossref search failed:',r.status);return null}
  const data=await r.json();
  for(const item of data.message?.items||[]){
   if(normalizeTitle(item.title?.[0])!==normalized)continue;
   const families=(item.author||[]).map(x=>normalizeTitle(x.family)).filter(x=>x.length>=3);
   if(!families.some(x=>normalizeTitle(author).includes(x)&&first.includes(x)))continue;
   const doi=String(item.DOI||'').toLowerCase();if(/^10\.\d{4,9}\/[-._;()/:a-z0-9]+$/i.test(doi))return {doi,title:item.title[0]};
  }
 }catch(error){console.error('Crossref search failed:',error.code||error.name)}
 return null;
}
// PDF 문서 정보의 제목은 첫 페이지 머리말에 그대로 나올 때만 믿는다.
export function pdfTitle(info,text){
 const title=String(info||'').match(/^Title:\s*(.+)$/mi)?.[1]?.trim()||'',normalized=normalizeTitle(title);
 return title.length<=500&&normalized.length>=10&&normalizeTitle(paperHeader(text)).includes(normalized)?title:'';
}
// Recover a truncated filename title only when it appears at the beginning of the PDF header.
export function headerTitle(filename,text){
 const expected=normalizeTitle(filename);if(expected.length<20)return '';
 const lines=paperHeader(text).split(/\r?\n/).map(line=>line.trim()).filter(Boolean).slice(0,4);
 for(let n=1;n<=lines.length;n++){
  const title=lines.slice(0,n).join(' ').replace(/\s+/g,' ').trim(),actual=normalizeTitle(title);
  if(actual.startsWith(expected)&&actual.length<=expected.length+30&&title.length<=500)return title;
 }
 return '';
}
export function retryAfterMs(value,now=Date.now()){
 if(!value)return null;
 if(/^\d+$/.test(value)){const seconds=Number(value);return Number.isSafeInteger(seconds)&&seconds<=Number.MAX_SAFE_INTEGER/1000?seconds*1000:null}
 const date=Date.parse(value);return Number.isFinite(date)?Math.max(0,date-now):null;
}
export async function latexSource(id,{bulk=false}={}){
 // 백그라운드 수집(bulk)은 export.arxiv.org로 간격을 지키고, 사용자가 누른 가져오기는 arxiv.org에서 바로 받는다.
 const response=await (bulk?arxivFetch:fetch)(`https://${bulk?'export.arxiv.org':'arxiv.org'}/src/${id}`,{signal:AbortSignal.timeout(15000),redirect:'error'});if(response.status===429||response.status>=500)throw Object.assign(Error('arXiv temporarily unavailable'),{code:`HTTP_${response.status}`,retryAfterMs:retryAfterMs(response.headers.get('retry-after'))});if(!response.ok)return '';
 const length=Number(response.headers.get('content-length'));if(length>15*1024*1024)return '';
 const raw=Buffer.from(await response.arrayBuffer());if(raw.length>15*1024*1024)return '';
 const unpacked=raw[0]===0x1f&&raw[1]===0x8b?gunzipSync(raw,{maxOutputLength:20*1024*1024}):raw;
 if(unpacked.subarray(0,5).toString()==='%PDF-')return '';
 if(unpacked.subarray(257,262).toString()!=='ustar')return flattenLatex({'main.tex':unpacked.toString('utf8')});
 try{return await new Promise((resolve,reject)=>{const files={};let size=0;const extract=tar.extract();extract.on('entry',(header,stream,next)=>{const use=header.type==='file'&&/\.(?:tex|macro)$/i.test(header.name)&&header.size<=2*1024*1024;const chunks=[];stream.on('data',chunk=>{if(use&&size+chunk.length<=2000000){chunks.push(chunk);size+=chunk.length}});stream.on('end',()=>{if(use&&Buffer.concat(chunks).length===header.size)files[header.name]=Buffer.concat(chunks).toString('utf8');next()});stream.on('error',reject);stream.resume()});extract.on('finish',()=>resolve(flattenSourceFiles(files)));extract.on('error',reject);extract.end(unpacked)});}catch{return legacyTarLatex(unpacked)}
}
export const normalizeTitle=value=>String(value||'').toLowerCase().replace(/[^a-z0-9]+/g,'');
export const paperHeader=value=>String(value||'').slice(0,4000).split(/\b(?:abstract|introduction|references|bibliography)\b/i)[0];
// 429·5xx는 Retry-After(최대 10초, 없으면 3초)만큼 기다려 한 번 재시도하고, 계속되면 오류로 알린다.
export async function arxivMetadata(id,{fetcher=arxivFetch}={}){
 let response;
 for(let attempt=0;;attempt++){
  response=await fetcher(`https://export.arxiv.org/api/query?id_list=${encodeURIComponent(id)}`,{signal:AbortSignal.timeout(10000),redirect:'error'});
  if(response.status!==429&&response.status<500)break;
  const wait=retryAfterMs(response.headers.get('retry-after'))??3000;
  if(attempt||wait>10000)throw Object.assign(Error('arXiv metadata temporarily unavailable'),{code:`HTTP_${response.status}`,retryAfterMs:wait});
  await delay(wait);
 }
 if(!response.ok)return null;
 const xml=(await response.text()).slice(0,300000);const entry=xml.match(/<entry[\s>][\s\S]*?<\/entry>/i)?.[0];if(!entry)return null;
 const decode=value=>String(value||'').replace(/&amp;/g,'&').replace(/&lt;/g,'<').replace(/&gt;/g,'>').replace(/&quot;/g,'"').replace(/&#39;|&apos;/g,"'").replace(/\s+/g,' ').trim();
 const entryId=decode(entry.match(/<id>([\s\S]*?)<\/id>/i)?.[1]);
 const requested=id.replace(/v\d+$/i,'').toLowerCase();
 if(!entryId.toLowerCase().replace(/v\d+$/,'').endsWith('/'+requested))return null;
 const title=decode(entry.match(/<title>([\s\S]*?)<\/title>/i)?.[1]).slice(0,500);
 const doi=decode(entry.match(/<arxiv:doi(?:\s[^>]*)?>([\s\S]*?)<\/arxiv:doi>/i)?.[1]).toLowerCase();
 const authors=[...entry.matchAll(/<author>\s*<name>([\s\S]*?)<\/name>/gi)].map(m=>decode(m[1]).slice(0,200)).filter(Boolean);
 const abstract=decode(entry.match(/<summary>([\s\S]*?)<\/summary>/i)?.[1]).slice(0,8000);
 return {title,doi:/^10\.\d{4,9}\/[-._;()/:a-z0-9]+$/i.test(doi)?doi:null,authors,abstract};
}
// 첫 페이지에 인쇄된 arXiv ID. 다른 논문의 인용일 수 있어 확인 전에는 후보일 뿐이다.
export const arxivCandidate=text=>String(text||'').slice(0,4000).match(/arxiv\s*:\s*(\d{4}\.\d{4,5}(?:v\d+)?|[a-z-]+(?:\.[A-Z]{2})?\/\d{7}(?:v\d+)?)/i)?.[1]||'';
// arXiv 제목이 첫 페이지 머리말에 있을 때만 확인된 식별자를 돌려준다. 일시 오류는 던진다.
export async function verifyArxiv(id,text,options){
 const meta=await arxivMetadata(id,options),title=normalizeTitle(meta?.title);
 return title.length>=20&&normalizeTitle(paperHeader(text)).includes(title)?{arxivId:id,doi:meta.doi,title:meta.title}:null;
}
export async function identifyArxiv(text){
 const id=arxivCandidate(text);if(!id)return {};
 try{return await verifyArxiv(id,text)||{}}catch(error){console.error('arXiv identification failed:',id,error.code||error.name);return {}}
}
