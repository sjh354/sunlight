import {randomUUID} from 'node:crypto';
import {callLlm,describeError,submitFolderBackground,retrieveFolderBackground,readLlmResponse} from '../llm/client.js';
import {askModel,accessFailure} from './ai-access.js';
import {isId} from './id.js';
const definitelyRejected=error=>error.status>=400&&error.status<500&&error.status!==408;

export const BATCH=50;
const DAY=24*3600000;
const aiEnabled=()=>process.env.SUNLIGHT_AI!=='false'&&Boolean(process.env.OPENAI_API_KEY);

function folderPaths(folders){
  const byId=new Map(folders.map(f=>[f.id,f]));
  return folders.map(f=>{const names=[];for(let x=f,n=0;x&&n<10;x=byId.get(x.parent_id),n++)names.unshift(x.name);return {id:f.id,path:names.join(' / ')}}).sort((a,b)=>a.path.localeCompare(b.path));
}

export const REDO=['none','pending','dismissed'];
const recordState="CASE WHEN s.dismissed THEN 'dismissed' WHEN s.folder_id IS NULL THEN 'none' ELSE 'pending' END";
const pendingCondition=(redo,user,skipPending=false)=>`i.deleted_at IS NULL AND (i.version_id IS NOT NULL OR i.in_reading_list)
  AND NOT EXISTS (SELECT 1 FROM paper_folders f WHERE f.library_item_id=i.id)
  AND NOT EXISTS (SELECT 1 FROM folder_suggestions s WHERE s.library_item_id=i.id AND NOT (${recordState}=ANY(${redo}::text[])))
  ${skipPending?'AND NOT EXISTS (SELECT 1 FROM folder_suggestion_jobs j WHERE j.user_id=i.user_id AND i.id=ANY(j.item_ids))':''}
  AND (${user}::uuid IS NULL OR i.user_id=${user})`;
async function unfiledItems(pool,userId,{redo=[],itemId=null,skipPending=false}={}){
  return (await pool.query(`SELECT i.id,i.title,COALESCE(v.work_id,i.work_id) AS work_id,left(m.abstract,1000) AS abstract,
      COALESCE((SELECT short_summary FROM private_summaries p WHERE p.library_item_id=i.id LIMIT 1),(SELECT short_summary FROM shared_summaries s WHERE s.version_id=i.version_id LIMIT 1)) AS short_summary
    FROM library_items i LEFT JOIN versions v ON v.id=i.version_id LEFT JOIN work_metadata m ON m.work_id=COALESCE(v.work_id,i.work_id) AND m.status='ok'
    WHERE ${pendingCondition('$2','$1',skipPending)} AND ($3::uuid IS NULL OR i.id=$3)
    ORDER BY i.created_at,i.id`,[userId,redo,itemId])).rows;
}

async function citationHints(pool,userId,workIds){
  const rows=(await pool.query(`WITH x AS (SELECT unnest($2::uuid[]) AS work_id),
    links AS (SELECT x.work_id,c.citing_work_id AS other FROM x JOIN citations c ON c.cited_work_id=x.work_id
      UNION SELECT x.work_id,c.cited_work_id FROM x JOIN citations c ON c.citing_work_id=x.work_id),
    filed AS (SELECT f.folder_id,COALESCE(v.work_id,i.work_id) AS work_id FROM paper_folders f JOIN library_items i ON i.id=f.library_item_id
      LEFT JOIN versions v ON v.id=i.version_id WHERE f.user_id=$1 AND i.deleted_at IS NULL)
    SELECT l.work_id,filed.folder_id,count(DISTINCT l.other)::int AS n FROM links l JOIN filed ON filed.work_id=l.other GROUP BY 1,2`,[userId,workIds.filter(Boolean)])).rows;
  const hints=new Map();for(const r of rows){if(!hints.has(r.work_id))hints.set(r.work_id,new Map());hints.get(r.work_id).set(r.folder_id,r.n)}
  return hints;
}

export function buildRequest(folders,items,hints=new Map(),examples=[]){
  const paths=folderPaths(folders),folderKey=new Map(paths.map((f,i)=>[f.id,`f${i+1}`]));
  const lines=['폴더 목록:',...paths.map(f=>`${folderKey.get(f.id)}: ${f.path}`)];
  for(const example of examples){const key=folderKey.get(example.folder_id);if(key)lines.push(`기존 분류 예시 ${key}: ${JSON.stringify({title:String(example.title).slice(0,300),content:String(example.about||'').replace(/\s+/g,' ').slice(0,500)})}`);}
  lines.push('','논문 목록:');
  items.forEach((item,i)=>{
    lines.push(`p${i+1} 제목: ${item.title}`);
    const about=item.abstract||item.short_summary;if(about)lines.push(`  내용: ${String(about).replace(/\s+/g,' ').slice(0,1000)}`);
    const cited=[...(hints.get(item.work_id)||[])].filter(([id])=>folderKey.has(id)).map(([id,n])=>`${folderKey.get(id)} 폴더 논문 ${n}편`);
    if(cited.length)lines.push(`  인용 힌트: ${cited.join(', ')}과 인용 관계`);
  });
  const paperKeys=items.map((_,i)=>`p${i+1}`),folderKeys=[...folderKey.values()];
  const format={type:'json_schema',name:'folder_suggestions',strict:true,schema:{type:'object',additionalProperties:false,required:['results'],properties:{results:{type:'array',items:{type:'object',additionalProperties:false,required:['paper','folder','reason'],
    properties:{paper:{type:'string',enum:paperKeys},folder:{type:'string',enum:[...folderKeys,'none']},reason:{type:'string',description:'그 폴더를 고른 이유 또는 맞는 폴더가 없는 이유. 한국어 한 문장.'}}}}}}};
  const read=parsed=>readResults(paths.map(f=>f.id),items.map(i=>i.id),parsed);
  return {input:lines.join('\n'),format,maxOutputTokens:Math.min(8000,200+items.length*120),read};
}

function readResults(folderIds,itemIds,parsed){
  const out=new Map();
  for(const r of Array.isArray(parsed?.results)?parsed.results:[]){
    const paper=/^p([1-9]\d*)$/.exec(r?.paper),folder=/^f([1-9]\d*)$/.exec(r?.folder),id=paper&&itemIds[Number(paper[1])-1],folderId=folder&&folderIds[Number(folder[1])-1];
    if(!id||out.has(id)||typeof r.reason!=='string'||(r.folder!=='none'&&!folderId))continue;
    out.set(id,{folderId:r.folder==='none'?null:folderId,reason:r.reason.trim().slice(0,300)});
  }
  return out;
}

async function folderExamples(pool,userId){
  return (await pool.query(`SELECT f.id AS folder_id,e.title,e.about FROM folders f CROSS JOIN LATERAL (
    SELECT i.title,left(COALESCE(NULLIF(m.abstract,''),
      (SELECT short_summary FROM private_summaries WHERE library_item_id=i.id LIMIT 1),
      (SELECT short_summary FROM shared_summaries WHERE version_id=i.version_id LIMIT 1)),500) AS about
    FROM paper_folders pf JOIN library_items i ON i.id=pf.library_item_id
    LEFT JOIN versions v ON v.id=i.version_id LEFT JOIN work_metadata m ON m.work_id=COALESCE(v.work_id,i.work_id) AND m.status='ok'
    WHERE pf.folder_id=f.id AND pf.user_id=$1 AND i.user_id=$1 AND i.deleted_at IS NULL
    ORDER BY i.created_at DESC,i.id LIMIT 5
  ) e WHERE f.user_id=$1 ORDER BY f.id`,[userId])).rows;
}

async function save(pool,userId,results,{automatic=false,jobId=null}={}){
  for(const [itemId,{folderId,reason}] of results)await pool.query(`INSERT INTO folder_suggestions(library_item_id,folder_id,reason)
    SELECT i.id,(SELECT id FROM folders WHERE id=$3 AND user_id=$2),$4 FROM library_items i WHERE i.id=$1 AND i.user_id=$2 AND i.deleted_at IS NULL AND NOT EXISTS (SELECT 1 FROM paper_folders WHERE library_item_id=i.id)
    AND (NOT $5 OR (i.updated_at <= (SELECT created_at FROM folder_suggestion_jobs WHERE id=$6) AND NOT EXISTS (SELECT 1 FROM folder_suggestions WHERE library_item_id=i.id)))
    ON CONFLICT (library_item_id) DO UPDATE SET folder_id=EXCLUDED.folder_id,reason=EXCLUDED.reason,dismissed=false,created_at=now() WHERE NOT $5`,[itemId,userId,folderId,reason,automatic,jobId]);
}

async function suggest(pool,userId,items,call,{background=false,submit=submitFolderBackground}={}){
  const folders=(await pool.query('SELECT id,name,parent_id FROM folders WHERE user_id=$1',[userId])).rows;
  if(!folders.length||!items.length)return new Map();
  const hints=await citationHints(pool,userId,items.map(i=>i.work_id)),examples=await folderExamples(pool,userId),all=new Map();
  for(let i=0;i<items.length;i+=BATCH){
    const batch=items.slice(i,i+BATCH),request=buildRequest(folders,batch,hints,examples);
    if(background){
      const id=randomUUID();
      await pool.query('INSERT INTO folder_suggestion_jobs(id,user_id,folder_ids,item_ids) VALUES($1,$2,$3,$4)',[id,userId,folderPaths(folders).map(f=>f.id),batch.map(item=>item.id)]);
      try{
        const response=await submit(request);
        await pool.query('UPDATE folder_suggestion_jobs SET response_id=$2 WHERE id=$1',[id,response.id]);
      }catch(error){
        if(definitelyRejected(error))await pool.query('DELETE FROM folder_suggestion_jobs WHERE id=$1',[id]);
        throw error;
      }
      continue;
    }
    const results=request.read(await call(request));
    await save(pool,userId,results);for(const entry of results)all.set(...entry);
  }
  return all;
}

export async function runFolderSuggestions(pool,{call,redo=[],userId=null,dryRun=false,background=false,submit}={}){
  call||=request=>callLlm({preset:'folder-suggestion',input:request.input,format:request.format,maxOutputTokens:request.maxOutputTokens,
    onUsage:usage=>{if(usage)console.log(`folder suggestions: input ${usage.input_tokens||0} tokens, output ${usage.output_tokens||0} tokens`)}});
  const users=(await pool.query(`SELECT i.user_id,count(*)::int AS papers FROM library_items i WHERE ${pendingCondition('$1','$2',true)}
    AND EXISTS (SELECT 1 FROM folders f WHERE f.user_id=i.user_id) GROUP BY i.user_id ORDER BY i.user_id`,[redo,userId])).rows;
  if(dryRun)return {users:users.length,papers:users.reduce((sum,u)=>sum+u.papers,0),perUser:users.map(u=>u.papers)};
  let papers=0;
  for(const {user_id} of users){
    try{papers+=(await suggest(pool,user_id,await unfiledItems(pool,user_id,{redo,skipPending:true}),call,{background,submit})).size}
    catch(error){console.error('folder suggestions failed:',describeError(error))}
  }
  return {users:users.length,papers};
}

export async function collectFolderSuggestions(pool,{retrieve=retrieveFolderBackground}={}){
  const jobs=(await pool.query('SELECT * FROM folder_suggestion_jobs ORDER BY created_at')).rows;
  for(const job of jobs){
    try{
      if(!job.response_id){
        if(Date.now()-new Date(job.created_at).getTime()>DAY)await pool.query('DELETE FROM folder_suggestion_jobs WHERE id=$1',[job.id]);
        continue;
      }
      const response=await retrieve(job.response_id);
      if(['queued','in_progress'].includes(response.status))continue;
      let parsed;
      try{parsed=readLlmResponse(response,true)}catch(error){await pool.query('DELETE FROM folder_suggestion_jobs WHERE id=$1',[job.id]);throw error}
      await save(pool,job.user_id,readResults(job.folder_ids,job.item_ids,parsed),{automatic:true,jobId:job.id});
      await pool.query('DELETE FROM folder_suggestion_jobs WHERE id=$1',[job.id]);
      console.log(`folder suggestions background: input ${response.usage?.input_tokens||0} tokens, output ${response.usage?.output_tokens||0} tokens`);
    }catch(error){
      if(error.status===404)await pool.query('DELETE FROM folder_suggestion_jobs WHERE id=$1',[job.id]);
      console.error('folder background collection failed:',describeError(error));
    }
  }
}

export function startFolderSuggestions(pool){
  if(!aiEnabled())return ()=>{};
  let busy=false,due=false;
  const run=async(submit=false)=>{
    if(submit)due=true;
    if(busy)return;
    busy=true;
    const client=await pool.connect().catch(error=>{busy=false;console.error('folder worker connection failed:',error.code||error.name)});
    if(!client)return;
    let locked=false;
    try{
      locked=(await client.query('SELECT pg_try_advisory_lock(73129,1) AS locked')).rows[0].locked;
      if(!locked)return;
      await collectFolderSuggestions(client);
      if(due){due=false;await runFolderSuggestions(client,{background:true});}
    }catch(error){console.error('folder suggestions failed:',describeError(error))}
    finally{
      let releaseError;
      try{if(locked)await client.query('SELECT pg_advisory_unlock(73129,1)')}catch(error){releaseError=error;console.error('folder worker unlock failed:',error.code||error.name)}
      client.release(releaseError);busy=false;
    }
  };
  const first=setTimeout(()=>run(true),10*60000),timer=setInterval(()=>run(true),DAY),poll=setInterval(()=>run(),60000);
  for(const handle of [first,poll,timer])handle.unref?.();
  return ()=>{clearTimeout(first);clearInterval(timer);clearInterval(poll)};
}

export function folderSuggestionRoutes(app,pool){
  app.post('/api/papers/:id/folder-suggestion',async(req,res)=>{
    if(!isId(req.params.id))return res.sendStatus(404);
    if(!aiEnabled())return res.status(503).json({error:'AI가 꺼져 있어 폴더 제안을 받을 수 없습니다.'});
    const items=await unfiledItems(pool,req.userId,{redo:REDO,itemId:req.params.id});
    if(!items.length)return res.status(404).json({error:'폴더 없는 논문만 제안을 받을 수 있습니다.'});
    try{
      const results=await suggest(pool,req.userId,items,request=>askModel(pool,{user:req.user,userId:req.userId,feature:'folder-suggestion'},{preset:'folder-suggestion',input:request.input,format:request.format,maxOutputTokens:request.maxOutputTokens}));
      const result=results.get(req.params.id);
      if(!result)return res.status(409).json({error:'폴더가 없거나 제안을 받지 못했습니다. 다시 시도해 주세요.'});
      res.json({folderId:result.folderId,reason:result.reason});
    }catch(error){console.error('folder suggestion failed:',describeError(error));const failure=accessFailure(error,'폴더 제안을 받지 못했습니다. 잠시 후 다시 시도해 주세요.');res.status(failure.status).json({error:failure.error})}
  });
  app.delete('/api/papers/:id/folder-suggestion',async(req,res)=>{
    if(!isId(req.params.id))return res.sendStatus(404);
    const result=await pool.query(`INSERT INTO folder_suggestions(library_item_id,dismissed) SELECT id,true FROM library_items WHERE id=$1 AND user_id=$2
      ON CONFLICT (library_item_id) DO UPDATE SET dismissed=true`,[req.params.id,req.userId]);
    res.sendStatus(result.rowCount?204:404);
  });
}
