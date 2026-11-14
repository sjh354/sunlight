// A shared scholarly record must explicitly contain both identifiers; matching titles
// only select candidates for checking and never establish a link by themselves.
const attempted=new Map();
export async function verifyVisibleVersions(pool,nodes,{fetcher=fetch}={}){
  const groups=new Map();
  for(const n of nodes){const key=String(n.title||'').trim().toLowerCase();if(!key)continue;if(!groups.has(key))groups.set(key,[]);groups.get(key).push(n)}
  for(const group of groups.values()){
    if(group.length<2)continue;
    const ids=group.map(n=>n.id);
    const rows=(await pool.query(`SELECT w.id,m.work_type,wi.kind,wi.value FROM works w JOIN work_metadata m ON m.work_id=w.id
      JOIN work_identifiers wi ON wi.work_id=w.id AND wi.kind IN ('doi','arxiv') WHERE w.id=ANY($1::uuid[])`,[ids])).rows;
    const preprints=rows.filter(r=>r.kind==='arxiv'&&r.work_type==='preprint');
    const published=rows.filter(r=>r.kind==='doi'&&['article','journal-article','conference-paper'].includes(r.work_type)&&!r.value.startsWith('10.48550/'));
    for(const pre of preprints)for(const pub of published){
      if(pre.id===pub.id)continue;const key=`${pre.id}:${pub.id}`;
      if(attempted.get(key)>Date.now())continue;attempted.set(key,Date.now()+3600000);
      const exists=await pool.query('SELECT 1 FROM work_version_links WHERE preprint_work_id=$1 AND published_work_id=$2',[pre.id,pub.id]);if(exists.rowCount)continue;
      try{
        const response=await fetcher(`https://api.semanticscholar.org/graph/v1/paper/DOI:${encodeURIComponent(pub.value)}?fields=externalIds`,{signal:AbortSignal.timeout(3500),redirect:'error'});
        if(!response.ok)return;const ext=(await response.json()).externalIds||{};
        if(String(ext.DOI||'').toLowerCase()!==pub.value.toLowerCase()||String(ext.ArXiv||'').toLowerCase()!==pre.value.toLowerCase())return;
        await pool.query(`INSERT INTO work_version_links(preprint_work_id,published_work_id,evidence) VALUES($1,$2,$3) ON CONFLICT(preprint_work_id) DO NOTHING`,[pre.id,pub.id,`Semantic Scholar DOI:${pub.value}`]);
      }catch{};
      return; // At most one external lookup per graph request.
    }
  }
}
