import {createReadStream} from 'node:fs';
import {createInterface} from 'node:readline';
import {join} from 'node:path';

const doiKey=value=>String(value||'').trim().toLowerCase().replace(/^https?:\/\/(?:dx\.)?doi\.org\//,'');
const arxivKey=value=>String(value||'').trim().toLowerCase().replace(/v\d+$/,'');
const add=(map,key,id)=>{if(!key)return;const ids=map.get(key)||new Set();ids.add(id);map.set(key,ids)};

// The retained seed file contains DOI metadata that the graph tables do not store.
export async function seedDois(dataRoot){
  const result=new Map();
  try{
    const stream=createReadStream(join(dataRoot,'catalog-keyless-full','seeds.jsonl'));
    for await(const line of createInterface({input:stream,crlfDelay:Infinity})){
      if(!line.trim())continue;
      const work=JSON.parse(line);if(/^https:\/\/openalex\.org\/W\d+$/.test(work.id||''))add(result,doiKey(work.doi),work.id);
    }
  }catch(error){if(error.code!=='ENOENT')throw error;}
  return result;
}

export function libraryGraphRoutes(app,pool,dataRoot){
 let seedIndex,active=0;
 app.get('/api/library/graph',async(req,res)=>{
  const depth=Number(req.query.depth??2),priorDepth=Number(req.query.priorDepth??0),minimum=Number(req.query.minimum??500);
  if(!Number.isSafeInteger(depth)||depth<0||depth>5||!Number.isSafeInteger(priorDepth)||priorDepth<0||priorDepth>5||!Number.isSafeInteger(minimum)||minimum<500||minimum>2147483647)return res.status(400).json({error:'탐색 설정을 확인해 주세요.'});
  if(active>=2)return res.status(429).json({error:'그래프 조회가 많습니다. 잠시 후 다시 시도해 주세요.'});
  active++;
  let client;
  try{
   client=await pool.connect();await client.query('BEGIN READ ONLY');await client.query("SET LOCAL statement_timeout = '5s'");
   const papers=(await client.query(`SELECT i.id,i.title,i.arxiv_id,i.rating,i.note, COALESCE(array_agg(DISTINCT t.tag) FILTER (WHERE t.tag IS NOT NULL),'{}') tags,
     COALESCE(array_agg(DISTINCT wi.value) FILTER (WHERE wi.kind='doi'),'{}') dois,
     COALESCE(array_agg(DISTINCT wi.value) FILTER (WHERE wi.kind='arxiv'),'{}') arxiv_ids
     FROM library_items i JOIN versions v ON v.id=i.version_id LEFT JOIN work_identifiers wi ON wi.work_id=v.work_id
     LEFT JOIN paper_tags t ON t.library_item_id=i.id WHERE i.user_id=$1 AND i.deleted_at IS NULL GROUP BY i.id ORDER BY i.id`,[req.userId])).rows;
   const hasDois=papers.some(p=>p.dois.length);
   if(hasDois&&!seedIndex)seedIndex=seedDois(dataRoot).catch(error=>{seedIndex=null;throw error});
   const seeds=hasDois?await seedIndex:new Map();
   const wantedArxiv=[...new Set(papers.flatMap(p=>[p.arxiv_id,...p.arxiv_ids].map(arxivKey)).filter(Boolean))];
   const verified=(await client.query('SELECT openalex_id,arxiv_id FROM catalog_entries WHERE lower(arxiv_id)=ANY($1::text[])',[wantedArxiv])).rows;
   const arxiv=new Map();for(const row of verified)add(arxiv,arxivKey(row.arxiv_id),row.openalex_id);
   const wantedDois=[...new Set(papers.flatMap(p=>p.dois.map(doiKey)).filter(Boolean))];
   const related=hasDois?(await client.query(`SELECT openalex_id,payload->>'doi' AS doi FROM catalog_related_works
     WHERE lower(regexp_replace(btrim(payload->>'doi'),'^https?://(dx[.])?doi[.]org/','','i'))=ANY($1::text[])`,[wantedDois])).rows:[];
   const dois=new Map([...seeds].map(([key,ids])=>[key,new Set(ids)]));for(const row of related)add(dois,doiKey(row.doi),row.openalex_id);
   const own=new Map(),unmatched=[];
   for(const paper of papers){
    const matches=new Set();for(const value of [paper.arxiv_id,...paper.arxiv_ids])for(const id of arxiv.get(arxivKey(value))||[])matches.add(id);
    for(const doi of paper.dois)for(const id of dois.get(doiKey(doi))||[])matches.add(id);
    if(matches.size!==1){unmatched.push({id:paper.id,title:paper.title});continue;}
    const id=[...matches][0];if(!own.has(id))own.set(id,paper);
   }
   const ids=[...own.keys()];const roots=(await client.query('SELECT openalex_id,title,citation_count FROM catalog_graph_works WHERE openalex_id=ANY($1::text[])',[ids])).rows;
   const nodes=new Map(),edges=new Map();
   roots.sort((a,b)=>a.openalex_id.localeCompare(b.openalex_id));
   for(const root of roots.slice(0,500)){const paper=own.get(root.openalex_id);nodes.set(root.openalex_id,{id:root.openalex_id,title:paper.title,citation_count:root.citation_count,paper,depth:0});}
   const rootIds=new Set(roots.map(root=>root.openalex_id));
   for(const id of ids)if(!rootIds.has(id)){const paper=own.get(id);unmatched.push({id:paper.id,title:paper.title});}
   let truncated=roots.length>500;
   const rootNodes=[...nodes.keys()];
   const directions=[{prior:false,max:depth,frontier:rootNodes,visited:new Set(rootNodes)},
    {prior:true,max:priorDepth,frontier:rootNodes,visited:new Set(rootNodes)}];
   for(let level=1;level<=Math.max(depth,priorDepth);level++)for(const direction of directions){
    if(level>direction.max||!direction.frontier.length)continue;
    const rows=(await client.query(direction.prior
      ? `SELECT r.cited_id,r.citing_id,g.title,g.citation_count,e.arxiv_id
         FROM catalog_graph_references r JOIN catalog_graph_works g ON g.openalex_id=r.cited_id
         LEFT JOIN catalog_entries e ON e.openalex_id=g.openalex_id
         WHERE r.citing_id=ANY($1::text[]) AND g.citation_count >= $2
         ORDER BY g.citation_count DESC,r.cited_id,r.citing_id LIMIT 2001`
      : `SELECT r.cited_id,r.citing_id,g.title,g.citation_count,e.arxiv_id
         FROM catalog_graph_references r JOIN catalog_graph_works g ON g.openalex_id=r.citing_id
         LEFT JOIN catalog_entries e ON e.openalex_id=g.openalex_id
         WHERE r.cited_id=ANY($1::text[]) AND g.citation_count >= $2
         ORDER BY g.citation_count DESC,r.citing_id,r.cited_id LIMIT 2001`,[direction.frontier,minimum])).rows;
    if(rows.length>2000)truncated=true;
    const next=new Set();
    for(const row of rows.slice(0,2000)){
     const id=direction.prior?row.cited_id:row.citing_id;
     if(!nodes.has(id)){
      if(nodes.size>=500){truncated=true;continue;}
      const paper=own.get(id)||null;
      nodes.set(id,{id,title:paper?.title||row.title,citation_count:row.citation_count,paper,arxiv_id:row.arxiv_id,depth:level});
     }
     if(!direction.visited.has(id)){direction.visited.add(id);next.add(id);}
     edges.set(`${row.cited_id}|${row.citing_id}`,{source:row.cited_id,target:row.citing_id});
    }
    direction.frontier=[...next];
   }
   await client.query('COMMIT');res.json({nodes:[...nodes.values()],edges:[...edges.values()],unmatched,truncated});
  }catch(error){if(client)await client.query('ROLLBACK').catch(()=>{});if(error.code==='57014')return res.status(503).json({error:'그래프 조회 시간이 초과됐습니다. 탐색 깊이를 줄여 주세요.'});throw error;}
  finally{client?.release();active--;}
 });
}
