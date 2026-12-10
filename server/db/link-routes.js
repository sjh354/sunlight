import {randomUUID} from 'node:crypto';
import {isId} from './id.js';

export const MAX_LINES=200;

export function normalizeLink(raw){
  let url;try{url=new URL(String(raw||'').trim())}catch{return null}
  if(!['http:','https:'].includes(url.protocol)||url.username||url.password)return null;
  url.hash='';for(const key of [...url.searchParams.keys()])if(key.startsWith('utm_'))url.searchParams.delete(key);
  return url.href.length<=2000?url.href:null;
}

export function parseLinks(text){
  const lines=String(text||'').split(/\r?\n/).filter(line=>line.trim()),links=[];let noUrl=0;
  for(const line of lines){
    let found=line.match(/https?:\/\/[^\s<>"'`]+/i)?.[0];
    if(found){found=found.replace(/[.,;:!?]+$/,'');while(found.endsWith(')')&&(found.match(/\(/g)||[]).length<(found.match(/\)/g)||[]).length)found=found.slice(0,-1)}
    const url=found&&normalizeLink(found);
    if(url){if(!links.includes(url))links.push(url)}else noUrl++;
  }
  return {lines:lines.length,links,noUrl};
}

export function linkRoutes(app,pool){
  app.get('/api/links/count',async(req,res)=>res.json({count:(await pool.query('SELECT count(*)::int AS n FROM saved_links WHERE user_id=$1',[req.userId])).rows[0].n}));
  app.get('/api/links',async(req,res)=>{
    res.json((await pool.query(`SELECT l.id,l.url,l.title,l.site_name AS "siteName",l.created_at AS "createdAt",
      (SELECT i.id FROM web_captures w JOIN library_items i ON i.id=w.library_item_id WHERE i.user_id=l.user_id AND i.deleted_at IS NULL AND w.url=l.url ORDER BY i.created_at DESC LIMIT 1) AS "captureItemId"
      FROM saved_links l WHERE l.user_id=$1 ORDER BY l.created_at DESC,l.id`,[req.userId])).rows);
  });
  app.post('/api/links',async(req,res)=>{
    const {lines,links,noUrl}=parseLinks(typeof req.body?.text==='string'?req.body.text:'');
    if(lines>MAX_LINES)return res.status(400).json({error:`한 번에 ${MAX_LINES}줄까지 추가할 수 있습니다.`});
    let added=0;
    for(const url of links)added+=(await pool.query('INSERT INTO saved_links(id,user_id,url) VALUES($1,$2,$3) ON CONFLICT (user_id,url) DO NOTHING',[randomUUID(),req.userId,url])).rowCount;
    res.json({added,existing:links.length-added,noUrl});
  });
  app.post('/api/import/link',async(req,res)=>{
    const {url:raw,title='',siteName=''}=req.body||{},url=normalizeLink(raw);
    if(!url||typeof title!=='string'||typeof siteName!=='string')return res.status(400).json({error:'링크 정보를 확인해 주세요.'});
    const row=(await pool.query(`INSERT INTO saved_links(id,user_id,url,title,site_name) VALUES($1,$2,$3,$4,$5)
      ON CONFLICT (user_id,url) DO UPDATE SET title=CASE WHEN saved_links.title='' THEN EXCLUDED.title ELSE saved_links.title END,
        site_name=CASE WHEN saved_links.site_name='' THEN EXCLUDED.site_name ELSE saved_links.site_name END
      RETURNING id,(xmax=0) AS created`,[randomUUID(),req.userId,url,title.trim().slice(0,500),siteName.trim().slice(0,255)])).rows[0];
    res.status(row.created?201:200).json({status:row.created?'created':'exists',id:row.id});
  });
  app.delete('/api/links/:id',async(req,res)=>{
    if(!isId(req.params.id))return res.sendStatus(404);
    res.sendStatus((await pool.query('DELETE FROM saved_links WHERE id=$1 AND user_id=$2',[req.params.id,req.userId])).rowCount?204:404);
  });
}
