import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import pg from 'pg';
import {applySchema} from '../server/db/schema.js';
import {enqueueIdentity,lockCatalog,saveOpenAlexWork} from '../server/db/catalog.js';
import {runIdentityOnce} from '../server/db/enrichment.js';

const url=process.env.SUNLIGHT_TEST_POSTGRES;
const W=n=>`https://openalex.org/W${n}`;
const feed=(id,title)=>`<feed><entry><id>http://arxiv.org/abs/${id}v1</id><title>${title}</title></entry></feed>`;
test('identity checks confirm arXiv IDs and exact PDF titles before touching the registry',{skip:!url},async()=>{
 const name=`sunlight_identity_${process.pid}`,admin=new pg.Client({connectionString:url}),target=new URL(url);target.pathname=`/${name}`;
 let pool;
 try{
  await admin.connect();await admin.query(`CREATE DATABASE "${name}"`);pool=new pg.Pool({connectionString:target.href});await applySchema(pool);
  const tx=async run=>{const c=await pool.connect();try{await c.query('BEGIN');await lockCatalog(c);const r=await run(c);await c.query('COMMIT');return r}catch(e){await c.query('ROLLBACK');throw e}finally{c.release()}};
  const upload=async(text,title='')=>{const work=randomUUID();await pool.query("INSERT INTO works(id,title) VALUES($1,'')",[work]);
   await pool.query('INSERT INTO versions(id,work_id,pdf_hash,filename,extracted_text) VALUES($1,$2,$3,$4,$5)',[randomUUID(),work,randomUUID(),'x.pdf',text]);
   await tx(c=>enqueueIdentity(c,work,title));return work;};
  const job=async work=>(await pool.query('SELECT status,attempts,last_error,next_run_at>now() AS later FROM identity_jobs WHERE work_id=$1',[work])).rows[0];
  const ownerOf=async(kind,value)=>(await pool.query('SELECT work_id FROM work_identifiers WHERE kind=$1 AND value=$2',[kind,value])).rows[0]?.work_id;
  const requested=[];let arxiv,openalex;
  const fetcher=async address=>{const u=String(address);requested.push(u);return u.includes('export.arxiv.org')?arxiv():openalex()};
  const title='Muir: Linear Attention with Sensitivity-Allocated Gating and Matched-Filter Readout';
  const header=`arXiv:2611.08376v1 [cs.LG] 10 Nov 2026\n${title}\nTushaar Gangavarapu Gil Tabak\nAbstract\nWe study attention.`;

  // A verified arXiv ID joins the catalogue work that already holds it.
  const catalogue=await tx(c=>saveOpenAlexWork(c,{id:W(1),title,cited_by_count:3,referenced_works:[]}));
  await pool.query("INSERT INTO work_identifiers(kind,value,work_id) VALUES('arxiv','2611.08376',$1)",[catalogue]);
  const linked=await upload(header);arxiv=()=>new Response(feed('2611.08376',title));
  assert.equal(await runIdentityOnce(pool,{fetcher}),true);
  assert.equal((await pool.query('SELECT work_id FROM versions WHERE extracted_text=$1',[header])).rows[0].work_id,catalogue);
  assert.equal(await job(linked),undefined);assert.equal(await runIdentityOnce(pool,{fetcher}),false);

  // A rate limit keeps the job for a later retry instead of dropping the arXiv ID.
  const limited=await upload(header.replace('2611.08376','2611.09999'));arxiv=()=>new Response('',{status:429,headers:{'Retry-After':'0'}});
  assert.equal(await runIdentityOnce(pool,{fetcher}),true);
  assert.deepEqual(await job(limited),{status:'pending',attempts:1,last_error:'HTTP_429',later:true});
  await pool.query('DELETE FROM identity_jobs WHERE work_id=$1',[limited]);

  // Without an arXiv match, only the title is searched; one exact title with a surname on the page is linked.
  const text=`${title}\nTushaar Gangavarapu Gil Tabak\nAbstract\nWe study attention.`;
  const searched=await upload(text,title);requested.length=0;
  openalex=()=>Response.json({results:[
   {id:W(2),title,doi:'https://doi.org/10.48550/arxiv.2611.08376',cited_by_count:0,referenced_works:[],authorships:[{author:{display_name:'Tushaar Gangavarapu'}}]},
   {id:W(3),title:'Muir: Linear Attention Revisited',cited_by_count:0,referenced_works:[],authorships:[{author:{display_name:'Gil Tabak'}}]}]});
  assert.equal(await runIdentityOnce(pool,{fetcher}),true);
  assert.equal(requested.length,1);assert.match(requested[0],/title\.search:Muir%20Linear%20Attention/);assert.doesNotMatch(requested[0],/Gangavarapu|Tabak/);
  assert.equal(await ownerOf('openalex',W(2)),searched);assert.equal(await job(searched),undefined);

  // Two exact matches, or a surname missing from the page, are not linked; new papers are retried later.
  const ambiguous=await upload(text,title);
  openalex=()=>Response.json({results:[W(4),W(5)].map(id=>({id,title,cited_by_count:0,referenced_works:[],authorships:[{author:{display_name:'Gil Tabak'}}]}))});
  assert.equal(await runIdentityOnce(pool,{fetcher}),true);
  assert.deepEqual(await job(ambiguous),{status:'pending',attempts:1,last_error:null,later:true});
  assert.equal(await ownerOf('openalex',W(4)),undefined);
  await pool.query("UPDATE identity_jobs SET attempts=4,next_run_at=now() WHERE work_id=$1",[ambiguous]);
  openalex=()=>Response.json({results:[{id:W(6),title,cited_by_count:0,referenced_works:[],authorships:[{author:{display_name:'Someone Else'}}]}]});
  assert.equal(await runIdentityOnce(pool,{fetcher}),true);
  assert.equal((await job(ambiguous)).status,'not_found');assert.equal(await ownerOf('openalex',W(6)),undefined);

  // Nothing to check ends at once without any request.
  const nothing=await upload('Untitled notes\nAbstract\nText.');requested.length=0;
  assert.equal(await runIdentityOnce(pool,{fetcher}),true);
  assert.equal((await job(nothing)).status,'not_found');assert.equal(requested.length,0);
 }finally{
  await pool?.end();await admin.query(`DROP DATABASE IF EXISTS "${name}"`).catch(()=>{});await admin.end().catch(()=>{});
 }
});
