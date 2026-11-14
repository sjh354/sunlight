import {randomUUID} from 'node:crypto';

const validId = id => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id);
const owned = (pool,req,id) => validId(id) ? pool.query('SELECT id FROM library_items WHERE id=$1 AND user_id=$2',[id,req.userId]).then(r=>!!r.rowCount) : false;
const checkGroups=groups=>Array.isArray(groups)&&groups.length>0&&groups.length<=50&&groups.every(g=>g&&Number.isSafeInteger(g.page)&&g.page>0&&typeof g.text==='string'&&g.text.trim()&&g.text.length<=10000&&Array.isArray(g.rects)&&g.rects.length>0&&g.rects.length<=500&&g.rects.every(r=>r&&['x','y','w','h'].every(k=>Number.isFinite(r[k])&&r[k]>=0&&r[k]<=1)&&r.w>0&&r.h>0&&r.x+r.w<=1.001&&r.y+r.h<=1.001));

export function postgresLibraryRoutes(app,pool) {
  app.get('/api/folders',async(req,res)=>res.json((await pool.query('SELECT id,name,created_at FROM folders WHERE user_id=$1 ORDER BY name',[req.userId])).rows));
  app.post('/api/folders',async(req,res)=>{
    const name=String(req.body.name||'').trim().slice(0,100);
    if(!name)return res.status(400).json({error:'폴더 이름을 입력해 주세요.'});
    try {res.status(201).json((await pool.query('INSERT INTO folders(id,user_id,name) VALUES($1,$2,$3) RETURNING id,name,created_at',[randomUUID(),req.userId,name])).rows[0]);}
    catch(error){if(error.code==='23505')return res.status(409).json({error:'같은 이름의 폴더가 있습니다.'});throw error;}
  });
  app.patch('/api/folders/:id',async(req,res)=>{
    const name=String(req.body.name||'').trim().slice(0,100);
    if(!name)return res.status(400).json({error:'폴더 이름을 입력해 주세요.'});
    if(!validId(req.params.id))return res.sendStatus(404);
    try {const result=await pool.query('UPDATE folders SET name=$1 WHERE id=$2 AND user_id=$3 RETURNING id,name,created_at',[name,req.params.id,req.userId]);return result.rowCount?res.json(result.rows[0]):res.sendStatus(404);}
    catch(error){if(error.code==='23505')return res.status(409).json({error:'같은 이름의 폴더가 있습니다.'});throw error;}
  });
  app.get('/api/papers/:id/organization',async(req,res)=>{
    if(!await owned(pool,req,req.params.id))return res.sendStatus(404);
    const [folders,tags]=await Promise.all([pool.query('SELECT folder_id FROM paper_folders WHERE library_item_id=$1',[req.params.id]),pool.query('SELECT tag FROM paper_tags WHERE library_item_id=$1 ORDER BY tag',[req.params.id])]);
    res.json({folders:folders.rows.map(r=>r.folder_id),tags:tags.rows.map(r=>r.tag)});
  });
  app.put('/api/papers/:id/organization',async(req,res)=>{
    if(!await owned(pool,req,req.params.id))return res.sendStatus(404);
    const folders=Array.isArray(req.body.folders)?[...new Set(req.body.folders)]:[];
    const tags=Array.isArray(req.body.tags)?[...new Set(req.body.tags.map(t=>String(t).trim().slice(0,50)).filter(Boolean))].slice(0,30):[];
    if(folders.some(id=>!validId(id)))return res.status(400).json({error:'폴더를 찾을 수 없습니다.'});
    const client=await pool.connect();
    try {
      await client.query('BEGIN');
      const valid=await client.query('SELECT count(*)::int AS n FROM folders WHERE user_id=$1 AND id=ANY($2::uuid[])',[req.userId,folders]);
      if(valid.rows[0].n!==folders.length){await client.query('ROLLBACK');return res.status(400).json({error:'폴더를 찾을 수 없습니다.'});}
      await client.query('DELETE FROM paper_folders WHERE library_item_id=$1',[req.params.id]);
      await client.query('DELETE FROM paper_tags WHERE library_item_id=$1',[req.params.id]);
      for(const id of folders)await client.query('INSERT INTO paper_folders(library_item_id,folder_id,user_id) VALUES($1,$2,$3)',[req.params.id,id,req.userId]);
      for(const tag of tags)await client.query('INSERT INTO paper_tags(library_item_id,tag) VALUES($1,$2) ON CONFLICT DO NOTHING',[req.params.id,tag]);
      await client.query('COMMIT');res.json({folders,tags});
    }catch(error){await client.query('ROLLBACK');throw error;}finally{client.release();}
  });
  for(const [action,value] of [['trash','CURRENT_TIMESTAMP'],['restore','NULL']])app.post(`/api/papers/:id/${action}`,async(req,res)=>{
    if(!validId(req.params.id))return res.sendStatus(404);
    const result=await pool.query(`UPDATE library_items SET deleted_at=${value} WHERE id=$1 AND user_id=$2`,[req.params.id,req.userId]);
    res.sendStatus(result.rowCount?204:404);
  });
  // Permanent delete only empties the trash; personal records cascade, shared registry data stays.
  app.delete('/api/papers/:id',async(req,res)=>{
    if(!validId(req.params.id))return res.sendStatus(404);
    const client=await pool.connect();try{
      await client.query('BEGIN');
      const item=await client.query("SELECT i.version_id,v.work_id,v.origin FROM library_items i LEFT JOIN versions v ON v.id=i.version_id WHERE i.id=$1 AND i.user_id=$2 AND i.deleted_at IS NOT NULL FOR UPDATE OF i",[req.params.id,req.userId]);
      if(!item.rowCount){await client.query('ROLLBACK');return res.sendStatus(404)}
      await client.query('DELETE FROM library_items WHERE id=$1 AND user_id=$2',[req.params.id,req.userId]);
      if(item.rows[0].origin==='web'){
        await client.query('DELETE FROM versions WHERE id=$1 AND NOT EXISTS (SELECT 1 FROM library_items WHERE version_id=$1)',[item.rows[0].version_id]);
        await client.query('DELETE FROM works WHERE id=$1 AND NOT EXISTS (SELECT 1 FROM versions WHERE work_id=$1) AND NOT EXISTS (SELECT 1 FROM library_items WHERE work_id=$1)',[item.rows[0].work_id]);
      }
      await client.query('COMMIT');res.sendStatus(204);
    }catch(error){await client.query('ROLLBACK');throw error}finally{client.release()}
  });
  for(const type of ['highlights','annotations']) {
    const annotation=type==='annotations';
    app.get(`/api/papers/:id/${type}`,async(req,res)=>{
      if(!await owned(pool,req,req.params.id))return res.sendStatus(404);
      const fields=annotation?'id,library_item_id AS paper_id,page,selected_text AS text,body,rects::text AS rects,created_at':'id,library_item_id AS paper_id,page,selected_text AS text,rects::text AS rects,color,created_at';
      res.json((await pool.query(`SELECT ${fields} FROM ${type} WHERE library_item_id=$1 ORDER BY created_at DESC`,[req.params.id])).rows);
    });
    app.post(`/api/papers/:id/${type}/batch`,async(req,res)=>{
      if(!await owned(pool,req,req.params.id))return res.sendStatus(404);
      const {groups,body,color}=req.body;
      if(!checkGroups(groups)||(annotation?(typeof body!=='string'||!body.trim()||body.length>10000):!['yellow','green','blue','pink','purple'].includes(color)))return res.status(400).json({error:'선택한 영역이 올바르지 않습니다.'});
      const c=await pool.connect(), output=[];
      try {
        await c.query('BEGIN');
        for(const g of groups) {
          const id=randomUUID();
          const result=annotation
            ? await c.query('INSERT INTO annotations(id,library_item_id,page,selected_text,body,rects) VALUES($1,$2,$3,$4,$5,$6) RETURNING id,library_item_id AS paper_id,page,selected_text AS text,body,rects::text AS rects,created_at',[id,req.params.id,g.page,g.text,body,JSON.stringify(g.rects)])
            : await c.query('INSERT INTO highlights(id,library_item_id,page,selected_text,rects,color) VALUES($1,$2,$3,$4,$5,$6) RETURNING id,library_item_id AS paper_id,page,selected_text AS text,rects::text AS rects,color,created_at',[id,req.params.id,g.page,g.text,JSON.stringify(g.rects),color]);
          output.push(result.rows[0]);
        }
        await c.query('COMMIT');res.status(201).json(output);
      }catch(error){await c.query('ROLLBACK');throw error;}finally{c.release();}
    });
    app.delete(`/api/${type}/:id`,async(req,res)=>{
      if(!validId(req.params.id))return res.sendStatus(404);
      const result=await pool.query(`DELETE FROM ${type} t USING library_items i WHERE t.id=$1 AND t.library_item_id=i.id AND i.user_id=$2`,[req.params.id,req.userId]);
      res.sendStatus(result.rowCount?204:404);
    });
  }
  app.get('/api/papers/:id/ink',async(req,res)=>{
    if(!await owned(pool,req,req.params.id))return res.sendStatus(404);
    res.json((await pool.query('SELECT id,page,points,color,width,tool FROM ink_strokes WHERE library_item_id=$1 ORDER BY created_at',[req.params.id])).rows);
  });
  app.post('/api/papers/:id/ink',async(req,res)=>{
    if(!await owned(pool,req,req.params.id))return res.sendStatus(404);
    const {id,page,points,color='#17365d',width=3,tool='pen'}=req.body;
    if(!/^#[0-9a-f]{6}$/i.test(color)||!Number.isFinite(width)||width<1||width>40||!['pen','highlighter'].includes(tool)||!validId(id)||!Number.isSafeInteger(page)||page<1||!Array.isArray(points)||points.length<1||points.length>10000||!points.every(p=>Array.isArray(p)&&(p.length===2||p.length===3)&&p.every(n=>Number.isFinite(n)&&n>=0&&n<=1)))return res.status(400).json({error:'필기 데이터가 올바르지 않습니다.'});
    const result=await pool.query('INSERT INTO ink_strokes(id,library_item_id,page,points,color,width,tool) VALUES($1,$2,$3,$4,$5,$6,$7) ON CONFLICT(id) DO NOTHING RETURNING id,page,points,color,width,tool',[id,req.params.id,page,JSON.stringify(points),color,width,tool]);
    if(!result.rowCount){const existing=await pool.query('SELECT id,page,points,color,width,tool FROM ink_strokes WHERE id=$1 AND library_item_id=$2',[id,req.params.id]);return existing.rowCount?res.json(existing.rows[0]):res.sendStatus(409)}
    res.status(201).json(result.rows[0]);
  });
  app.delete('/api/ink/:id',async(req,res)=>{
    if(!validId(req.params.id))return res.sendStatus(404);
    const result=await pool.query('DELETE FROM ink_strokes t USING library_items i WHERE t.id=$1 AND t.library_item_id=i.id AND i.user_id=$2',[req.params.id,req.userId]);
    res.sendStatus(result.rowCount?204:404);
  });
  app.patch('/api/highlights/:id',async(req,res)=>{
    if(!['yellow','green','blue','pink','purple'].includes(req.body.color))return res.status(400).json({error:'색상이 올바르지 않습니다.'});
    if(!validId(req.params.id))return res.sendStatus(404);
    const result=await pool.query('UPDATE highlights h SET color=$1 FROM library_items i WHERE h.id=$2 AND h.library_item_id=i.id AND i.user_id=$3 RETURNING h.id,h.library_item_id AS paper_id,h.page,h.selected_text AS text,h.rects::text AS rects,h.color,h.created_at',[req.body.color,req.params.id,req.userId]);
    return result.rowCount?res.json(result.rows[0]):res.sendStatus(404);
  });
}
