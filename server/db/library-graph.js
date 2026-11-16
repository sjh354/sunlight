import {identifierOf} from './catalog-routes.js';
import {verifyVisibleVersions} from './version-links.js';

// Why a library paper is or is not in the shared citation graph yet.
export function linkStatus(work){
 if(work?.openalex_id)return 'linked';
 if(['pending','running'].includes(work?.identity_status))return 'identifying';
 return ['not_found','no_identifier','failed'].includes(work?.status)?work.status:'pending';
}

// Library papers join the shared citation graph through their registry work.
export function libraryGraphRoutes(app,pool){
 let active=0;
 app.get('/api/library/graph',async(req,res)=>{
  const depth=Number(req.query.depth??2),priorDepth=Number(req.query.priorDepth??0),minimum=Number(req.query.minimum??500);
  // 태그·폴더를 고르면 그중 하나라도 해당하는 라이브러리 논문만 시작점으로 쓴다(태그와 폴더를 함께 고르면 둘 다 맞아야 한다).
  const tagFilter=[].concat(req.query.tag??[]).map(String),folderFilter=[].concat(req.query.folder??[]).map(String);
  if(!Number.isSafeInteger(depth)||depth<0||depth>5||!Number.isSafeInteger(priorDepth)||priorDepth<0||priorDepth>5||!Number.isSafeInteger(minimum)||minimum<500||minimum>2147483647
    ||tagFilter.length>50||folderFilter.length>50||tagFilter.some(t=>t.length>50)||folderFilter.some(id=>!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)))return res.status(400).json({error:'탐색 설정을 확인해 주세요.'});
  if(active>=2)return res.status(429).json({error:'그래프 조회가 많습니다. 잠시 후 다시 시도해 주세요.'});
  active++;
  let client;
  try{
   client=await pool.connect();await client.query('BEGIN READ ONLY');await client.query("SET LOCAL statement_timeout = '5s'");
   // 폴더를 고르면 그 하위 폴더에 든 논문도 포함한다.
   const folderScope=new Set(folderFilter.length?(await client.query('WITH RECURSIVE down AS (SELECT id FROM folders WHERE user_id=$1 AND id=ANY($2::uuid[]) UNION SELECT f.id FROM folders f JOIN down ON f.parent_id=down.id) SELECT id::text FROM down',[req.userId,folderFilter])).rows.map(r=>r.id):[]);
   const papers=(await client.query(`SELECT i.id,i.title,i.arxiv_id,i.rating,i.note,i.in_reading_list,i.version_id IS NOT NULL AS has_pdf,COALESCE(v.work_id,i.work_id) AS work_id,
     COALESCE(array_agg(DISTINCT t.tag) FILTER (WHERE t.tag IS NOT NULL),'{}') tags,COALESCE(array_agg(DISTINCT f.folder_id::text) FILTER (WHERE f.folder_id IS NOT NULL),'{}') folders
     FROM library_items i LEFT JOIN versions v ON v.id=i.version_id LEFT JOIN paper_tags t ON t.library_item_id=i.id LEFT JOIN paper_folders f ON f.library_item_id=i.id
     WHERE i.user_id=$1 AND i.deleted_at IS NULL AND (i.version_id IS NOT NULL OR i.in_reading_list) AND (v.origin IS NULL OR v.origin <> 'web') GROUP BY i.id,v.work_id ORDER BY i.id`,[req.userId])).rows
     .filter(p=>(!tagFilter.length||p.tags.some(t=>tagFilter.includes(t)))&&(!folderFilter.length||p.folders.some(f=>folderScope.has(f))));
   const works=(await client.query(`SELECT w.id,w.citation_count,${identifierOf('openalex','w')} AS openalex_id,${identifierOf('arxiv','w')} AS arxiv_id,j.status,ij.status AS identity_status
     FROM works w LEFT JOIN enrichment_jobs j ON j.work_id=w.id LEFT JOIN identity_jobs ij ON ij.work_id=w.id WHERE w.id=ANY($1::uuid[])`,[[...new Set(papers.map(p=>p.work_id))]])).rows;
   const byId=new Map(works.map(work=>[work.id,work])),own=new Map(),unmatched=[];
   for(const paper of papers){
    const work=byId.get(paper.work_id);
    // Upload papers wait for the OpenAlex lookup; the status says why one is missing.
    if(!work?.openalex_id){unmatched.push({id:paper.id,title:paper.title,status:linkStatus(work)});continue;}
    if(!own.has(work.id))own.set(work.id,paper);
   }
   const roots=[...own.keys()].sort(),nodes=new Map(),edges=new Map();
   for(const id of roots.slice(0,500)){const work=byId.get(id),paper=own.get(id);nodes.set(id,{id,openalex_id:work.openalex_id,title:paper.title,citation_count:work.citation_count,paper,arxiv_id:work.arxiv_id,depth:0});}
   let truncated=roots.length>500;
   const linkedRoots=(await client.query(`SELECT CASE WHEN preprint_work_id=ANY($1::uuid[]) THEN published_work_id ELSE preprint_work_id END AS id
     FROM work_version_links WHERE preprint_work_id=ANY($1::uuid[]) OR published_work_id=ANY($1::uuid[])`,[[...nodes.keys()]])).rows.map(r=>r.id).filter(id=>!nodes.has(id));
   if(linkedRoots.length){
    const extra=(await client.query(`SELECT w.id,w.title,w.citation_count,${identifierOf('openalex','w')} AS openalex_id,${identifierOf('arxiv','w')} AS arxiv_id FROM works w WHERE w.id=ANY($1::uuid[])`,[linkedRoots])).rows;
    for(const work of extra){if(nodes.size>=500){truncated=true;break}nodes.set(work.id,{...work,paper:own.get(work.id)||null,depth:0})}
   }
   const rootNodes=[...nodes.keys()];
   const directions=[{prior:false,max:depth,frontier:rootNodes,visited:new Set(rootNodes)},
    {prior:true,max:priorDepth,frontier:rootNodes,visited:new Set(rootNodes)}];
   for(let level=1;level<=Math.max(depth,priorDepth);level++)for(const direction of directions){
    if(level>direction.max||!direction.frontier.length)continue;
    const columns=`c.cited_work_id AS cited,c.citing_work_id AS citing,w.title,w.citation_count,${identifierOf('openalex','w')} AS openalex_id,${identifierOf('arxiv','w')} AS arxiv_id`;
    const rows=(await client.query(direction.prior
      ? `SELECT ${columns} FROM citations c JOIN works w ON w.id=c.cited_work_id
         WHERE c.citing_work_id=ANY($1::uuid[]) AND w.citation_count >= $2
         ORDER BY w.citation_count DESC,c.cited_work_id,c.citing_work_id LIMIT 2001`
      : `SELECT ${columns} FROM citations c JOIN works w ON w.id=c.citing_work_id
         WHERE c.cited_work_id=ANY($1::uuid[]) AND w.citation_count >= $2
         ORDER BY w.citation_count DESC,c.citing_work_id,c.cited_work_id LIMIT 2001`,[direction.frontier,minimum])).rows;
    if(rows.length>2000)truncated=true;
    const next=new Set();
    for(const row of rows.slice(0,2000)){
     const id=direction.prior?row.cited:row.citing;
     if(!nodes.has(id)){
      if(nodes.size>=500){truncated=true;continue;}
      const paper=own.get(id)||null;
      nodes.set(id,{id,openalex_id:row.openalex_id,title:paper?.title||row.title,citation_count:row.citation_count,paper,arxiv_id:row.arxiv_id,depth:level});
     }
     if(!direction.visited.has(id)){direction.visited.add(id);next.add(id);}
     edges.set(`${row.cited}|${row.citing}`,{source:row.cited,target:row.citing});
    }
    direction.frontier=[...next];
   }
   // The citation percentile is shown in node details; the year places nodes in the year layout.
   const metadata=new Map((await client.query("SELECT work_id,citation_percentile,publication_year FROM work_metadata WHERE work_id=ANY($1::uuid[]) AND status='ok'",[[...nodes.keys()]])).rows.map(r=>[r.work_id,r]));
   for(const node of nodes.values()){const m=metadata.get(node.id);node.percentile=m?.citation_percentile??null;node.year=m?.publication_year??null;}
   await client.query('COMMIT');
   await verifyVisibleVersions(client,[...nodes.values()]);
   const links=(await client.query('SELECT preprint_work_id,published_work_id FROM work_version_links WHERE preprint_work_id=ANY($1::uuid[]) OR published_work_id=ANY($1::uuid[])',[[...nodes.keys()]])).rows;
   const aliases=new Map(links.map(r=>[r.preprint_work_id,r.published_work_id]));
   const missing=[...new Set(links.map(r=>r.published_work_id).filter(id=>!nodes.has(id)))];
   if(missing.length){
    const extra=(await client.query(`SELECT w.id,w.title,w.citation_count,${identifierOf('openalex','w')} AS openalex_id,${identifierOf('arxiv','w')} AS arxiv_id,m.publication_year,m.citation_percentile FROM works w LEFT JOIN work_metadata m ON m.work_id=w.id WHERE w.id=ANY($1::uuid[])`,[missing])).rows;
    for(const w of extra)nodes.set(w.id,{...w,paper:null,depth:0,year:w.publication_year,percentile:w.citation_percentile});
   }
   for(const [pre,pub] of aliases){const from=nodes.get(pre),to=nodes.get(pub);if(!from||!to)continue;if(from.paper&&(!to.paper||(!to.paper.has_pdf&&from.paper.has_pdf)))to.paper=from.paper;to.arxiv_id||=from.arxiv_id;if(to.paper&&!to.paper.arxiv_id&&to.arxiv_id)to.paper={...to.paper,arxiv_id:to.arxiv_id};nodes.delete(pre)}
   const combined=new Map();for(const edge of edges.values()){const source=aliases.get(edge.source)||edge.source,target=aliases.get(edge.target)||edge.target;if(source!==target)combined.set(`${source}|${target}`,{source,target})}
   res.json({nodes:[...nodes.values()],edges:[...combined.values()],unmatched,truncated});
  }catch(error){if(client)await client.query('ROLLBACK').catch(()=>{});if(error.code==='57014')return res.status(503).json({error:'그래프 조회 시간이 초과됐습니다. 탐색 깊이를 줄여 주세요.'});throw error;}
  finally{client?.release();active--;}
 });
}
