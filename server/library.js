import { randomUUID } from 'node:crypto';

export function libraryRoutes(app, db, paper) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS folders(id TEXT PRIMARY KEY, name TEXT NOT NULL COLLATE NOCASE UNIQUE, created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP);
    CREATE TABLE IF NOT EXISTS paper_folders(paper_id TEXT NOT NULL REFERENCES papers(id) ON DELETE CASCADE, folder_id TEXT NOT NULL REFERENCES folders(id) ON DELETE CASCADE, PRIMARY KEY(paper_id,folder_id));
    CREATE TABLE IF NOT EXISTS paper_tags(paper_id TEXT NOT NULL REFERENCES papers(id) ON DELETE CASCADE, tag TEXT NOT NULL COLLATE NOCASE, PRIMARY KEY(paper_id,tag));
    CREATE TABLE IF NOT EXISTS annotations(id TEXT PRIMARY KEY, paper_id TEXT NOT NULL REFERENCES papers(id) ON DELETE CASCADE, page INTEGER NOT NULL, text TEXT NOT NULL, body TEXT NOT NULL, rects TEXT NOT NULL, created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP);
    CREATE INDEX IF NOT EXISTS annotations_paper_idx ON annotations(paper_id);
    CREATE INDEX IF NOT EXISTS paper_folders_folder_idx ON paper_folders(folder_id);
    CREATE INDEX IF NOT EXISTS paper_tags_tag_idx ON paper_tags(tag);
  `);
  if (!db.prepare('PRAGMA table_info(papers)').all().some(c => c.name === 'deleted_at')) db.exec('ALTER TABLE papers ADD COLUMN deleted_at TEXT');
  app.get('/api/folders', (req,res) => res.json(db.prepare('SELECT * FROM folders ORDER BY name').all()));
  app.post('/api/folders', (req,res) => {
    const name=String(req.body.name||'').trim().slice(0,100);
    if(!name) return res.status(400).json({error:'폴더 이름을 입력해 주세요.'});
    const id=randomUUID();
    try {db.prepare('INSERT INTO folders(id,name) VALUES(?,?)').run(id,name);res.status(201).json(db.prepare('SELECT * FROM folders WHERE id=?').get(id));}
    catch {res.status(409).json({error:'같은 이름의 폴더가 있습니다.'});}
  });
  app.patch('/api/folders/:id',(req,res)=>{
    const name=String(req.body.name||'').trim().slice(0,100);
    if(!name) return res.status(400).json({error:'폴더 이름을 입력해 주세요.'});
    try {const result=db.prepare('UPDATE folders SET name=? WHERE id=?').run(name,req.params.id);if(!result.changes)return res.sendStatus(404);res.json(db.prepare('SELECT * FROM folders WHERE id=?').get(req.params.id));}
    catch {res.status(409).json({error:'같은 이름의 폴더가 있습니다.'});}
  });
  app.get('/api/papers/:id/organization',(req,res)=>{
    if(!paper(req.params.id))return res.sendStatus(404);
    res.json({folders:db.prepare('SELECT folder_id FROM paper_folders WHERE paper_id=?').all(req.params.id).map(x=>x.folder_id),tags:db.prepare('SELECT tag FROM paper_tags WHERE paper_id=? ORDER BY tag').all(req.params.id).map(x=>x.tag)});
  });
  app.put('/api/papers/:id/organization',(req,res)=>{
    if(!paper(req.params.id))return res.sendStatus(404);
    const folders=Array.isArray(req.body.folders)?[...new Set(req.body.folders)]:[];
    const tags=Array.isArray(req.body.tags)?[...new Set(req.body.tags.map(t=>String(t).trim().slice(0,50)).filter(Boolean))].slice(0,30):[];
    if(folders.some(id=>!db.prepare('SELECT id FROM folders WHERE id=?').get(id)))return res.status(400).json({error:'폴더를 찾을 수 없습니다.'});
    try {db.exec('BEGIN');db.prepare('DELETE FROM paper_folders WHERE paper_id=?').run(req.params.id);db.prepare('DELETE FROM paper_tags WHERE paper_id=?').run(req.params.id);for(const id of folders)db.prepare('INSERT INTO paper_folders VALUES(?,?)').run(req.params.id,id);for(const tag of tags)db.prepare('INSERT OR IGNORE INTO paper_tags VALUES(?,?)').run(req.params.id,tag);db.exec('COMMIT');res.json({folders,tags});}catch{db.exec('ROLLBACK');res.status(400).json({error:'저장하지 못했습니다.'});}
  });
  app.post('/api/papers/:id/trash',(req,res)=>{
    const result=db.prepare('UPDATE papers SET deleted_at=CURRENT_TIMESTAMP WHERE id=?').run(req.params.id);
    if(!result.changes)return res.sendStatus(404);res.sendStatus(204);
  });
  app.post('/api/papers/:id/restore',(req,res)=>{
    const result=db.prepare('UPDATE papers SET deleted_at=NULL WHERE id=?').run(req.params.id);
    if(!result.changes)return res.sendStatus(404);res.sendStatus(204);
  });
  function validGroups(groups){
    return Array.isArray(groups)&&groups.length>0&&groups.length<=50&&groups.every(g=>g&&Number.isSafeInteger(g.page)&&g.page>0&&typeof g.text==='string'&&g.text.trim()&&g.text.length<=10000&&Array.isArray(g.rects)&&g.rects.length>0&&g.rects.length<=500&&g.rects.every(r=>r&&['x','y','w','h'].every(k=>Number.isFinite(r[k])&&r[k]>=0&&r[k]<=1)&&r.w>0&&r.h>0&&r.x+r.w<=1.001&&r.y+r.h<=1.001));
  }
  app.post('/api/papers/:id/highlights/batch',(req,res)=>{
    if(!paper(req.params.id))return res.sendStatus(404);const {groups,color}=req.body;
    if(!validGroups(groups)||!['yellow','green','blue','pink','purple'].includes(color))return res.status(400).json({error:'선택한 영역이 올바르지 않습니다.'});
    try{db.exec('BEGIN');const insert=db.prepare('INSERT INTO highlights(id,paper_id,page,text,rects,color) VALUES(?,?,?,?,?,?)');const get=db.prepare('SELECT * FROM highlights WHERE id=?');const result=groups.map(g=>{const id=randomUUID();insert.run(id,req.params.id,g.page,g.text,JSON.stringify(g.rects),color);return get.get(id)});db.exec('COMMIT');res.status(201).json(result)}catch{db.exec('ROLLBACK');res.status(400).json({error:'하이라이트를 저장하지 못했습니다.'})}
  });
  app.post('/api/papers/:id/annotations/batch',(req,res)=>{
    if(!paper(req.params.id))return res.sendStatus(404);const {groups,body}=req.body;
    if(!validGroups(groups)||typeof body!=='string'||!body.trim()||body.length>10000)return res.status(400).json({error:'선택한 영역과 주석을 확인해 주세요.'});
    try{db.exec('BEGIN');const insert=db.prepare('INSERT INTO annotations(id,paper_id,page,text,body,rects) VALUES(?,?,?,?,?,?)');const get=db.prepare('SELECT * FROM annotations WHERE id=?');const result=groups.map(g=>{const id=randomUUID();insert.run(id,req.params.id,g.page,g.text,body,JSON.stringify(g.rects));return get.get(id)});db.exec('COMMIT');res.status(201).json(result)}catch{db.exec('ROLLBACK');res.status(400).json({error:'주석을 저장하지 못했습니다.'})}
  });
  app.get('/api/papers/:id/annotations',(req,res)=>{
    if(!paper(req.params.id))return res.sendStatus(404);
    res.json(db.prepare('SELECT * FROM annotations WHERE paper_id=? ORDER BY created_at DESC').all(req.params.id));
  });
  app.post('/api/papers/:id/annotations',(req,res)=>{
    if(!paper(req.params.id))return res.sendStatus(404);
    const {page,text,rects,body}=req.body;
    if(!Number.isInteger(page)||page<1||!text||!String(body||'').trim()||!Array.isArray(rects))return res.status(400).json({error:'선택 영역과 주석을 입력해 주세요.'});
    const id=randomUUID();db.prepare('INSERT INTO annotations(id,paper_id,page,text,body,rects) VALUES(?,?,?,?,?,?)').run(id,req.params.id,page,String(text).slice(0,10000),String(body).slice(0,10000),JSON.stringify(rects));res.status(201).json(db.prepare('SELECT * FROM annotations WHERE id=?').get(id));
  });
  app.delete('/api/annotations/:id',(req,res)=>{db.prepare('DELETE FROM annotations WHERE id=?').run(req.params.id);res.sendStatus(204)});
  app.patch('/api/highlights/:id',(req,res)=>{
    const colors=['yellow','green','blue','pink','purple'];if(!colors.includes(req.body.color))return res.status(400).json({error:'색상이 올바르지 않습니다.'});
    const result=db.prepare('UPDATE highlights SET color=? WHERE id=?').run(req.body.color,req.params.id);if(!result.changes)return res.sendStatus(404);res.json(db.prepare('SELECT * FROM highlights WHERE id=?').get(req.params.id));
  });
}
