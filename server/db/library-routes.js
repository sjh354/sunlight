import {inTransaction} from './transaction.js';
import {isId} from './id.js';
import {randomUUID} from 'node:crypto';
import {purgeTrashedItem,purgeTrashedItems} from './account-data.js';

export const MAX_FOLDER_DEPTH=5;
const validStroke=({id,page,points,color,width,tool})=>/^#[0-9a-f]{6}$/i.test(color)&&Number.isFinite(width)&&width>=.5&&width<=40&&['pen','highlighter'].includes(tool)&&isId(id)&&Number.isSafeInteger(page)&&page>=1&&Array.isArray(points)&&points.length>=1&&points.length<=10000&&points.every(p=>Array.isArray(p)&&(p.length===2||p.length===3)&&p.every(n=>Number.isFinite(n)&&n>=0&&n<=1));
const owned = (pool,req,id) => isId(id) ? pool.query('SELECT id FROM library_items WHERE id=$1 AND user_id=$2',[id,req.userId]).then(r=>!!r.rowCount) : false;
const checkGroups=groups=>Array.isArray(groups)&&groups.length>0&&groups.length<=50&&groups.every(g=>g&&Number.isSafeInteger(g.page)&&g.page>0&&typeof g.text==='string'&&g.text.trim()&&g.text.length<=10000&&Array.isArray(g.rects)&&g.rects.length>0&&g.rects.length<=500&&g.rects.every(r=>r&&['x','y','w','h'].every(k=>Number.isFinite(r[k])&&r[k]>=0&&r[k]<=1)&&r.w>0&&r.h>0&&r.x+r.w<=1.001&&r.y+r.h<=1.001));

export function postgresLibraryRoutes(app,pool,root) {
  // paper_count는 그 폴더에 바로 든 논문 수(휴지통 제외)다. 하위 폴더까지 합친 수는 화면이 폴더 트리로 더한다(src/folders.js folderTotals).
  app.get('/api/folders',async(req,res)=>res.json((await pool.query(`SELECT f.id,f.name,f.parent_id,f.created_at,
    (SELECT count(*)::int FROM paper_folders pf JOIN library_items i ON i.id=pf.library_item_id WHERE pf.folder_id=f.id AND i.deleted_at IS NULL) AS paper_count
    FROM folders f WHERE f.user_id=$1 ORDER BY lower(f.name),f.name`,[req.userId])).rows));
  // 폴더 만들기·이름 바꾸기·옮기기는 같은 사용자의 폴더를 잠그고 깊이(최대 5단계)와 순환을 확인한다.
  async function folderChange(req,res,change){
    try{
      const result=await inTransaction(pool,async client=>{
        const rows=(await client.query('SELECT id,parent_id FROM folders WHERE user_id=$1 FOR UPDATE',[req.userId])).rows,parents=new Map(rows.map(r=>[r.id,r.parent_id]));
        const result=await change(client,parents);if(result.error)throw Object.assign(new Error(result.error),{folderResult:result});return result;
      });
      return res.status(result.status||200).json(result.row);
    }catch(error){if(error.folderResult)return res.status(error.folderResult.status).json({error:error.folderResult.error});if(error.code==='23505')return res.status(409).json({error:'같은 위치에 같은 이름의 폴더가 있습니다.'});throw error;}
  }
  const depth=(parents,id)=>{let n=0;for(let f=id;f&&n<=MAX_FOLDER_DEPTH;f=parents.get(f))n++;return n};
  const height=(parents,id)=>1+Math.max(0,...[...parents].filter(([,p])=>p===id).map(([child])=>height(parents,child)));
  const parentOf=body=>body.parentId==null||body.parentId===''?null:String(body.parentId).toLowerCase();
  const tooDeep={status:400,error:`폴더는 ${MAX_FOLDER_DEPTH}단계까지만 만들 수 있습니다.`},noParent={status:400,error:'상위 폴더를 찾을 수 없습니다.'};
  app.post('/api/folders',async(req,res)=>{
    const name=String(req.body.name||'').trim().slice(0,100),parent=parentOf(req.body);
    if(!name)return res.status(400).json({error:'폴더 이름을 입력해 주세요.'});
    if(parent&&!isId(parent))return res.status(400).json(noParent);
    return folderChange(req,res,async(client,parents)=>{
      if(parent&&!parents.has(parent))return noParent;
      if(depth(parents,parent)+1>MAX_FOLDER_DEPTH)return tooDeep;
      return {status:201,row:(await client.query('INSERT INTO folders(id,user_id,name,parent_id) VALUES($1,$2,$3,$4) RETURNING id,name,parent_id,created_at',[randomUUID(),req.userId,name,parent])).rows[0]};
    });
  });
  // name이 있으면 이름을 바꾸고, parentId가 있으면(null은 맨 위) 그 폴더 아래로 옮긴다.
  app.patch('/api/folders/:id',async(req,res)=>{
    if(!isId(req.params.id))return res.sendStatus(404);
    const rename='name' in req.body,move='parentId' in req.body,name=String(req.body.name||'').trim().slice(0,100),parent=parentOf(req.body);
    if(!rename&&!move)return res.status(400).json({error:'바꿀 내용을 확인해 주세요.'});
    if(rename&&!name)return res.status(400).json({error:'폴더 이름을 입력해 주세요.'});
    if(parent&&!isId(parent))return res.status(400).json(noParent);
    return folderChange(req,res,async(client,parents)=>{
      const id=req.params.id.toLowerCase();if(!parents.has(id))return {status:404,error:'폴더를 찾을 수 없습니다.'};
      if(move){
        if(parent&&!parents.has(parent))return noParent;
        for(let f=parent;f;f=parents.get(f))if(f===id)return {status:400,error:'폴더를 자기 안으로 옮길 수 없습니다.'};
        if(depth(parents,parent)+height(parents,id)>MAX_FOLDER_DEPTH)return tooDeep;
      }
      return {row:(await client.query(`UPDATE folders SET name=CASE WHEN $3 THEN $4 ELSE name END,parent_id=CASE WHEN $5 THEN $6::uuid ELSE parent_id END WHERE id=$1 AND user_id=$2 RETURNING id,name,parent_id,created_at`,[id,req.userId,rename,name,move,parent])).rows[0]};
    });
  });
  // 폴더를 지우면 하위 폴더도 지워지고, 안의 논문은 폴더 밖 라이브러리에 남는다.
  app.delete('/api/folders/:id',async(req,res)=>{
    if(!isId(req.params.id))return res.sendStatus(404);
    res.sendStatus((await pool.query('DELETE FROM folders WHERE id=$1 AND user_id=$2',[req.params.id,req.userId])).rowCount?204:404);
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
    if(folders.length>1)return res.status(400).json({error:'논문은 폴더 하나에만 넣을 수 있습니다.'});
    if(folders.some(id=>!isId(id)))return res.status(400).json({error:'폴더를 찾을 수 없습니다.'});
    const valid=await inTransaction(pool,async client=>{
      const result=await client.query('SELECT count(*)::int AS n FROM folders WHERE user_id=$1 AND id=ANY($2::uuid[])',[req.userId,folders]);
      if(result.rows[0].n!==folders.length)return false;
      await client.query('DELETE FROM paper_folders WHERE library_item_id=$1',[req.params.id]);
      await client.query('DELETE FROM paper_tags WHERE library_item_id=$1',[req.params.id]);
      for(const id of folders)await client.query('INSERT INTO paper_folders(library_item_id,folder_id,user_id) VALUES($1,$2,$3)',[req.params.id,id,req.userId]);
      // 폴더에 넣으면 폴더 제안 기록을 지운다. 나중에 폴더에서 빼면 다시 제안 대상이 된다.
      if(folders.length)await client.query('DELETE FROM folder_suggestions WHERE library_item_id=$1',[req.params.id]);
      for(const tag of tags)await client.query('INSERT INTO paper_tags(library_item_id,tag) VALUES($1,$2) ON CONFLICT DO NOTHING',[req.params.id,tag]);
      return true;
    });
    if(!valid)return res.status(400).json({error:'폴더를 찾을 수 없습니다.'});
    res.json({folders,tags});
  });
  for(const [action,value] of [['trash','CURRENT_TIMESTAMP'],['restore','NULL']])app.post(`/api/papers/:id/${action}`,async(req,res)=>{
    if(!isId(req.params.id))return res.sendStatus(404);
    const result=await pool.query(`UPDATE library_items SET deleted_at=${value} WHERE id=$1 AND user_id=$2`,[req.params.id,req.userId]);
    res.sendStatus(result.rowCount?204:404);
  });
  // 라이브러리에서 고른 여러 논문을 한 요청·한 트랜잭션으로 처리한다(planning/screens.md S1 여러 논문 선택, 폴더 제안 모두 받기).
  // move: items=[{id, folderId|null}] 폴더를 바꾼다(태그는 그대로, 폴더에 넣으면 폴더 제안 기록을 지움). reading·trash·restore·purge: ids.
  // 남의 논문이나 없는 폴더가 하나라도 있으면 아무것도 바꾸지 않는다. purge는 휴지통에 있는 것만 지운다.
  app.post('/api/library/bulk',async(req,res)=>{
    const action=req.body?.action,items=action==='move'?req.body.items:(Array.isArray(req.body?.ids)?req.body.ids.map(id=>({id})):null);
    if(!['move','reading','trash','restore','purge'].includes(action)||!Array.isArray(items)||!items.length||items.length>100)return res.status(400).json({error:'처리할 논문을 확인해 주세요.'});
    const ids=items.map(item=>item?.id),folders=action==='move'?items.map(item=>item?.folderId??null):[];
    if(ids.some(id=>!isId(id))||new Set(ids).size!==ids.length||folders.some(id=>id!==null&&!isId(id)))return res.status(400).json({error:'처리할 논문을 확인해 주세요.'});
    if(action==='purge')return res.json({changed:await purgeTrashedItems(pool,root,req.userId,ids)});
    const changed=await inTransaction(pool,async client=>{
      const mine=await client.query('SELECT count(*)::int AS n FROM library_items WHERE user_id=$1 AND id=ANY($2::uuid[])',[req.userId,ids]);
      if(mine.rows[0].n!==ids.length)return null;
      if(action==='reading')return (await client.query('UPDATE library_items SET in_reading_list=true WHERE user_id=$1 AND id=ANY($2::uuid[]) AND deleted_at IS NULL',[req.userId,ids])).rowCount;
      if(action!=='move')return (await client.query(`UPDATE library_items SET deleted_at=${action==='trash'?'CURRENT_TIMESTAMP':'NULL'} WHERE user_id=$1 AND id=ANY($2::uuid[])`,[req.userId,ids])).rowCount;
      const targets=[...new Set(folders.filter(Boolean))];
      if(targets.length&&(await client.query('SELECT count(*)::int AS n FROM folders WHERE user_id=$1 AND id=ANY($2::uuid[])',[req.userId,targets])).rows[0].n!==targets.length)return null;
      await client.query('DELETE FROM paper_folders WHERE library_item_id=ANY($1::uuid[])',[ids]);
      const placed=items.filter(item=>item.folderId);
      if(placed.length){
        await client.query('INSERT INTO paper_folders(library_item_id,folder_id,user_id) SELECT unnest($1::uuid[]),unnest($2::uuid[]),$3',[placed.map(item=>item.id),placed.map(item=>item.folderId),req.userId]);
        await client.query('DELETE FROM folder_suggestions WHERE library_item_id=ANY($1::uuid[])',[placed.map(item=>item.id)]);
      }
      return ids.length;
    });
    if(changed===null)return res.status(404).json({error:'논문이나 폴더를 찾을 수 없습니다.'});
    res.json({changed});
  });
  // Permanent delete only empties the trash; personal records cascade, shared registry data stays.
  // 영구 삭제: 다른 서재가 쓰지 않는 업로드·웹 캡처 판본과 서버 파일도 함께 지운다(server/db/account-data.js).
  app.delete('/api/papers/:id',async(req,res)=>{
    if(!isId(req.params.id))return res.sendStatus(404);
    res.sendStatus(await purgeTrashedItem(pool,root,req.userId,req.params.id)?204:404);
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
      const output=[];
      await inTransaction(pool,async c=>{
        for(const g of groups) {
          const id=randomUUID();
          const result=annotation
            ? await c.query('INSERT INTO annotations(id,library_item_id,page,selected_text,body,rects) VALUES($1,$2,$3,$4,$5,$6) RETURNING id,library_item_id AS paper_id,page,selected_text AS text,body,rects::text AS rects,created_at',[id,req.params.id,g.page,g.text,body,JSON.stringify(g.rects)])
            : await c.query('INSERT INTO highlights(id,library_item_id,page,selected_text,rects,color) VALUES($1,$2,$3,$4,$5,$6) RETURNING id,library_item_id AS paper_id,page,selected_text AS text,rects::text AS rects,color,created_at',[id,req.params.id,g.page,g.text,JSON.stringify(g.rects),color]);
          output.push(result.rows[0]);
        }
      });
      res.status(201).json(output);
    });
    app.delete(`/api/${type}/:id`,async(req,res)=>{
      if(!isId(req.params.id))return res.sendStatus(404);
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
    if(!validStroke({id,page,points,color,width,tool}))return res.status(400).json({error:'필기 데이터가 올바르지 않습니다.'});
    const result=await pool.query('INSERT INTO ink_strokes(id,library_item_id,page,points,color,width,tool) VALUES($1,$2,$3,$4,$5,$6,$7) ON CONFLICT(id) DO NOTHING RETURNING id,page,points,color,width,tool',[id,req.params.id,page,JSON.stringify(points),color,width,tool]);
    if(!result.rowCount){const existing=await pool.query('SELECT id,page,points,color,width,tool FROM ink_strokes WHERE id=$1 AND library_item_id=$2',[id,req.params.id]);return existing.rowCount?res.json(existing.rows[0]):res.sendStatus(409)}
    res.status(201).json(result.rows[0]);
  });
  // 올가미로 옮기기·크기 조절·색 바꾸기·붙여 넣기와 그 실행 취소: 이 논문의 선 remove를 지우고 add를 넣는 일을 한 트랜잭션으로 한다.
  // 지울 선이 하나라도 없거나 넣을 선 id가 이미 있으면 아무것도 바꾸지 않고 409를 돌려준다.
  app.post('/api/papers/:id/ink/replace',async(req,res)=>{
    if(!await owned(pool,req,req.params.id))return res.sendStatus(404);
    const {remove=[],add=[]}=req.body||{};
    if(!Array.isArray(remove)||!Array.isArray(add)||!remove.length&&!add.length||remove.length>2000||add.length>2000||new Set(remove).size!==remove.length||!remove.every(isId)||!add.every(s=>s&&validStroke({color:'#17365d',width:3,tool:'pen',...s})))return res.status(400).json({error:'필기 데이터가 올바르지 않습니다.'});
    try{
      await inTransaction(pool,async c=>{
        if(remove.length&&(await c.query('DELETE FROM ink_strokes WHERE library_item_id=$1 AND id=ANY($2::uuid[])',[req.params.id,remove])).rowCount!==remove.length)throw Object.assign(new Error('conflict'),{conflict:true});
        for(const {id,page,points,color='#17365d',width=3,tool='pen'} of add)
          if(!(await c.query('INSERT INTO ink_strokes(id,library_item_id,page,points,color,width,tool) VALUES($1,$2,$3,$4,$5,$6,$7) ON CONFLICT(id) DO NOTHING',[id,req.params.id,page,JSON.stringify(points),color,width,tool])).rowCount)throw Object.assign(new Error('conflict'),{conflict:true});
      });
    }catch(error){if(error.conflict)return res.status(409).json({error:'필기가 그사이 바뀌었습니다. 다시 열어 주세요.'});throw error}
    res.sendStatus(204);
  });
  app.delete('/api/ink/:id',async(req,res)=>{
    if(!isId(req.params.id))return res.sendStatus(404);
    const result=await pool.query('DELETE FROM ink_strokes t USING library_items i WHERE t.id=$1 AND t.library_item_id=i.id AND i.user_id=$2',[req.params.id,req.userId]);
    res.sendStatus(result.rowCount?204:404);
  });
  app.patch('/api/highlights/:id',async(req,res)=>{
    if(!['yellow','green','blue','pink','purple'].includes(req.body.color))return res.status(400).json({error:'색상이 올바르지 않습니다.'});
    if(!isId(req.params.id))return res.sendStatus(404);
    const result=await pool.query('UPDATE highlights h SET color=$1 FROM library_items i WHERE h.id=$2 AND h.library_item_id=i.id AND i.user_id=$3 RETURNING h.id,h.library_item_id AS paper_id,h.page,h.selected_text AS text,h.rects::text AS rects,h.color,h.created_at',[req.body.color,req.params.id,req.userId]);
    return result.rowCount?res.json(result.rows[0]):res.sendStatus(404);
  });
}
