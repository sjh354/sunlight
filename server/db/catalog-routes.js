import { getLibraryItem } from './paper-routes.js';

const isId=id=>/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id);
export const identifierOf=(kind,alias)=>`(SELECT value FROM work_identifiers WHERE work_id=${alias}.id AND kind='${kind}' ORDER BY value LIMIT 1)`;

export function catalogRoutes(app,pool) {
  // Only works with OpenAlex metadata are public; unverified uploads stay private.
  app.get('/api/catalog',async(req,res)=>{
    const query=String(req.query.q||'').trim().slice(0,200);
    if(query.length<2)return res.json([]);
    const escaped=query.replace(/[\\%_]/g,'\\$&');
    const result=await pool.query(`SELECT w.id,w.title,w.citation_count,${identifierOf('openalex','w')} AS openalex_id,${identifierOf('arxiv','w')} AS arxiv_id,
      EXISTS(SELECT 1 FROM library_items i LEFT JOIN versions v ON v.id=i.version_id WHERE i.user_id=$2 AND i.deleted_at IS NULL AND COALESCE(v.work_id,i.work_id)=w.id) AS in_library,
      EXISTS(SELECT 1 FROM library_items i LEFT JOIN versions v ON v.id=i.version_id WHERE i.user_id=$2 AND i.deleted_at IS NULL AND i.in_reading_list AND COALESCE(v.work_id,i.work_id)=w.id) AS in_reading_list
      FROM works w WHERE w.citation_count IS NOT NULL AND (w.title ILIKE $1 ESCAPE '\\'
        OR EXISTS(SELECT 1 FROM work_identifiers wi WHERE wi.work_id=w.id AND wi.kind='arxiv' AND wi.value ILIKE $1 ESCAPE '\\'))
      ORDER BY w.citation_count DESC,w.id LIMIT 30`,[`%${escaped}%`,req.userId]);
    res.json(result.rows);
  });
  // Outgoing lists also show cited OpenAlex IDs that are not registry works yet.
  async function neighbors(workId,req) {
    const offset=Math.min(100000,Math.max(0,Number.parseInt(req.query.offset,10)||0));
    const rows=(await pool.query(req.query.direction==='incoming'
      ? `SELECT w.id,w.title,w.citation_count,${identifierOf('openalex','w')} AS openalex_id FROM citations c JOIN works w ON w.id=c.citing_work_id
         WHERE c.cited_work_id=$1 AND w.citation_count IS NOT NULL ORDER BY w.citation_count DESC,w.id LIMIT 101 OFFSET $2`
      // 공용 목록에 아직 없는 참고 문헌(pending_references)은 OpenAlex ID만 있어 제목을 보일 수 없으므로 목록에서 뺀다.
      : `SELECT w.id,w.title,w.citation_count,${identifierOf('openalex','w')} AS openalex_id FROM citations c JOIN works w ON w.id=c.cited_work_id
           WHERE c.citing_work_id=$1 AND w.citation_count IS NOT NULL ORDER BY w.citation_count DESC,openalex_id LIMIT 101 OFFSET $2`,[workId,offset])).rows;
    return {items:rows.slice(0,100),more:rows.length>100};
  }
  app.get('/api/works/:id/references',async(req,res)=>{
    if(!isId(req.params.id))return res.sendStatus(400);
    res.json(await neighbors(req.params.id,req));
  });
  app.get('/api/papers/:id/catalog-references',async(req,res)=>{
    const paper=await getLibraryItem(pool,req.userId,req.params.id);
    if(!paper)return res.sendStatus(404);
    res.json(await neighbors(paper.work_id,req));
  });
}
