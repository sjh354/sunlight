import { getPaper } from './paper-routes.js';

export function catalogRoutes(app,pool) {
  app.get('/api/catalog',async(req,res)=>{
    const query=String(req.query.q||'').trim().slice(0,200);
    if(query.length<2)return res.json([]);
    const escaped=query.replace(/[\\%_]/g,'\\$&');
    const result=await pool.query(`SELECT openalex_id,arxiv_id,title,citation_count FROM catalog_entries
      WHERE title ILIKE $1 ESCAPE '\\' OR arxiv_id ILIKE $1 ESCAPE '\\'
      ORDER BY citation_count DESC,openalex_id LIMIT 30`,[`%${escaped}%`]);
    res.json(result.rows);
  });
  app.get('/api/catalog/graph',async(req,res)=>{
    const query=String(req.query.q||'').trim().slice(0,200);
    if(query.length<2)return res.json([]);
    const escaped=query.replace(/[\\%_]/g,'\\$&');
    const result=await pool.query(`SELECT openalex_id,title,citation_count FROM catalog_graph_works WHERE title ILIKE $1 ESCAPE '\\' ORDER BY citation_count DESC,openalex_id LIMIT 30`,[`%${escaped}%`]);
    res.json(result.rows);
  });
  app.get('/api/catalog/graph/:id/references',async(req,res)=>{
    if(!/^W\d+$/.test(req.params.id))return res.sendStatus(400);
    const id=`https://openalex.org/${req.params.id}`;
    const offset=Math.min(100000,Math.max(0,Number.parseInt(req.query.offset,10)||0));
    const incoming=req.query.direction==='incoming';
    const result=await pool.query(incoming
      ? `SELECT r.citing_id AS cited_id,g.title FROM catalog_graph_references r LEFT JOIN catalog_graph_works g ON g.openalex_id=r.citing_id WHERE r.cited_id=$1 ORDER BY r.citing_id LIMIT 101 OFFSET $2`
      : `SELECT r.cited_id,g.title FROM catalog_graph_references r LEFT JOIN catalog_graph_works g ON g.openalex_id=r.cited_id WHERE r.citing_id=$1 ORDER BY r.cited_id LIMIT 101 OFFSET $2`,[id,offset]);
    res.json({items:result.rows.slice(0,100),more:result.rows.length>100});
  });
  app.get('/api/papers/:id/catalog-references',async(req,res)=>{
    const paper=await getPaper(pool,req.userId,req.params.id);
    if(!paper)return res.sendStatus(404);
    const arxivId=String(paper.arxiv_id||'').replace(/v\d+$/i,'').toLowerCase();
    const offset=Math.min(100000,Math.max(0,Number.parseInt(req.query.offset,10)||0));
    const incoming=req.query.direction==='incoming';
    const result=await pool.query(incoming
      ? `SELECT r.citing_id AS cited_id,COALESCE(g.title,e.title) AS title,e.arxiv_id FROM catalog_entries s JOIN LATERAL (SELECT citing_id,cited_id FROM catalog_references WHERE cited_id=s.openalex_id UNION SELECT citing_id,cited_id FROM catalog_graph_references WHERE cited_id=s.openalex_id) r ON true LEFT JOIN catalog_graph_works g ON g.openalex_id=r.citing_id LEFT JOIN catalog_entries e ON e.openalex_id=r.citing_id WHERE s.arxiv_id=$1 ORDER BY r.citing_id LIMIT 101 OFFSET $2`
      : `SELECT r.cited_id,COALESCE(g.title,e.title) AS title,e.arxiv_id FROM catalog_entries s JOIN LATERAL (SELECT citing_id,cited_id FROM catalog_references WHERE citing_id=s.openalex_id UNION SELECT citing_id,cited_id FROM catalog_graph_references WHERE citing_id=s.openalex_id) r ON true LEFT JOIN catalog_graph_works g ON g.openalex_id=r.cited_id LEFT JOIN catalog_entries e ON e.openalex_id=r.cited_id WHERE s.arxiv_id=$1 ORDER BY r.cited_id LIMIT 101 OFFSET $2`,[arxivId,offset]);
    res.json({items:result.rows.slice(0,100),more:result.rows.length>100});
  });
}
