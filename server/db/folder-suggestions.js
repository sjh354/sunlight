import {callLlm,describeError} from '../llm/client.js';
import {askModel,accessFailure} from './ai-access.js';
import {isId} from './id.js';

// 폴더 자동 제안(planning/auto-organize.md). 폴더 없는 서재 항목에 사용자의 기존 폴더 하나를 제안한다.
// 자동 제안은 하루 한 번 서버 키로 만들고, 사용자가 누르는 다시 제안 받기는 사용자의 이용 방식과 한도를 따른다.
export const BATCH=50;
const DAY=24*3600000;
const aiEnabled=()=>process.env.SUNLIGHT_AI!=='false'&&Boolean(process.env.OPENAI_API_KEY);

// 폴더 경로('상위 / 하위')를 만든다. 순환이나 끊긴 상위는 그 자리에서 멈춘다.
function folderPaths(folders){
  const byId=new Map(folders.map(f=>[f.id,f]));
  return folders.map(f=>{const names=[];for(let x=f,n=0;x&&n<10;x=byId.get(x.parent_id),n++)names.unshift(x.name);return {id:f.id,path:names.join(' / ')}}).sort((a,b)=>a.path.localeCompare(b.path));
}

// 제안 기록의 상태. none은 "맞는 폴더 없음"(제안된 폴더가 지워진 경우 포함), pending은 아직 받지도 거절하지도 않은 제안, dismissed는 거절.
export const REDO=['none','pending','dismissed'];
const recordState="CASE WHEN s.dismissed THEN 'dismissed' WHEN s.folder_id IS NULL THEN 'none' ELSE 'pending' END";
// 보낼 서재 항목의 조건: 휴지통 밖, 라이브러리·읽을 목록에 보이고, 폴더가 없고, 제안 기록이 없거나 그 상태가 redo에 든 것.
const pendingCondition=(redo,user)=>`i.deleted_at IS NULL AND (i.version_id IS NOT NULL OR i.in_reading_list)
  AND NOT EXISTS (SELECT 1 FROM paper_folders f WHERE f.library_item_id=i.id)
  AND NOT EXISTS (SELECT 1 FROM folder_suggestions s WHERE s.library_item_id=i.id AND NOT (${recordState}=ANY(${redo}::text[])))
  AND (${user}::uuid IS NULL OR i.user_id=${user})`;
async function unfiledItems(pool,userId,{redo=[],itemId=null}={}){
  return (await pool.query(`SELECT i.id,i.title,COALESCE(v.work_id,i.work_id) AS work_id,left(m.abstract,1000) AS abstract,
      COALESCE((SELECT short_summary FROM private_summaries p WHERE p.library_item_id=i.id LIMIT 1),(SELECT short_summary FROM shared_summaries s WHERE s.version_id=i.version_id LIMIT 1)) AS short_summary
    FROM library_items i LEFT JOIN versions v ON v.id=i.version_id LEFT JOIN work_metadata m ON m.work_id=COALESCE(v.work_id,i.work_id) AND m.status='ok'
    WHERE ${pendingCondition('$2','$1')} AND ($3::uuid IS NULL OR i.id=$3)
    ORDER BY i.created_at,i.id`,[userId,redo,itemId])).rows;
}

// 각 논문과 인용 관계가 있는 같은 사용자의 폴더 논문 수. {work_id: {folder_id: n}}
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

// 모델 요청 하나: 폴더와 논문은 짧은 번호(f1, p1)로 보내고 응답의 번호를 실제 ID로 바꾼다. 폴더는 enum으로만 고르게 하고 none을 둔다.
export function buildRequest(folders,items,hints=new Map()){
  const paths=folderPaths(folders),folderKey=new Map(paths.map((f,i)=>[f.id,`f${i+1}`]));
  const lines=['폴더 목록:',...paths.map(f=>`${folderKey.get(f.id)}: ${f.path}`),'','논문 목록:'];
  items.forEach((item,i)=>{
    lines.push(`p${i+1} 제목: ${item.title}`);
    const about=item.abstract||item.short_summary;if(about)lines.push(`  내용: ${String(about).replace(/\s+/g,' ').slice(0,1000)}`);
    const cited=[...(hints.get(item.work_id)||[])].filter(([id])=>folderKey.has(id)).map(([id,n])=>`${folderKey.get(id)} 폴더 논문 ${n}편`);
    if(cited.length)lines.push(`  인용 힌트: ${cited.join(', ')}과 인용 관계`);
  });
  const paperKeys=items.map((_,i)=>`p${i+1}`),folderKeys=[...folderKey.values()];
  const format={type:'json_schema',name:'folder_suggestions',strict:true,schema:{type:'object',additionalProperties:false,required:['results'],properties:{results:{type:'array',items:{type:'object',additionalProperties:false,required:['paper','folder','reason'],
    properties:{paper:{type:'string',enum:paperKeys},folder:{type:'string',enum:[...folderKeys,'none']},reason:{type:'string',description:'그 폴더를 고른 이유 또는 맞는 폴더가 없는 이유. 한국어 한 문장.'}}}}}}};
  const byFolderKey=new Map([...folderKey].map(([id,key])=>[key,id]));
  // 응답 검사: 모르는 번호는 버리고, 같은 논문이 두 번 나오면 첫 번째만 쓴다. 빠진 논문은 결과에 없으므로 다음에 다시 보낸다.
  const read=parsed=>{const out=new Map();for(const r of Array.isArray(parsed?.results)?parsed.results:[]){const i=paperKeys.indexOf(r?.paper);if(i<0||out.has(items[i].id)||typeof r.reason!=='string')continue;if(r.folder!=='none'&&!byFolderKey.has(r.folder))continue;out.set(items[i].id,{folderId:r.folder==='none'?null:byFolderKey.get(r.folder),reason:r.reason.trim().slice(0,300)})}return out};
  return {input:lines.join('\n'),format,maxOutputTokens:Math.min(8000,200+items.length*120),read};
}

// 결과를 저장한다. 그사이 폴더에 들어간 논문은 건너뛰고, 그사이 지워진 폴더는 "맞는 폴더 없음"으로 둔다.
async function save(pool,userId,results){
  for(const [itemId,{folderId,reason}] of results)await pool.query(`INSERT INTO folder_suggestions(library_item_id,folder_id,reason)
    SELECT i.id,(SELECT id FROM folders WHERE id=$3 AND user_id=$2),$4 FROM library_items i WHERE i.id=$1 AND i.user_id=$2 AND NOT EXISTS (SELECT 1 FROM paper_folders WHERE library_item_id=i.id)
    ON CONFLICT (library_item_id) DO UPDATE SET folder_id=EXCLUDED.folder_id,reason=EXCLUDED.reason,dismissed=false,created_at=now()`,[itemId,userId,folderId,reason]);
}

async function suggest(pool,userId,items,call){
  const folders=(await pool.query('SELECT id,name,parent_id FROM folders WHERE user_id=$1',[userId])).rows;
  if(!folders.length||!items.length)return new Map();
  const hints=await citationHints(pool,userId,items.map(i=>i.work_id)),all=new Map();
  for(let i=0;i<items.length;i+=BATCH){
    const request=buildRequest(folders,items.slice(i,i+BATCH),hints),results=request.read(await call(request));
    await save(pool,userId,results);for(const entry of results)all.set(...entry);
  }
  return all;
}

// 하루 한 번 작업과 운영자 명령이 함께 쓴다. 제안 기록이 없는 미분류 논문을 사용자별로 묶어 서버 키로 보낸다.
// 운영자 명령은 redo로 기록 상태(REDO)가 같은 논문을 다시 보내고, userId로 한 계정만 처리하며, dryRun이면 모델을 부르지 않고 보낼 편수만 센다.
// 한 사용자의 실패는 기록하고 다음 사용자로 넘어간다. 실패한 묶음의 논문은 기록이 없으므로 다음 실행에서 다시 보낸다.
export async function runFolderSuggestions(pool,{call,redo=[],userId=null,dryRun=false}={}){
  call||=request=>callLlm({preset:'folder-suggestion',input:request.input,format:request.format,maxOutputTokens:request.maxOutputTokens,
    onUsage:usage=>{if(usage)console.log(`folder suggestions: input ${usage.input_tokens||0} tokens, output ${usage.output_tokens||0} tokens`)}});
  const users=(await pool.query(`SELECT i.user_id,count(*)::int AS papers FROM library_items i WHERE ${pendingCondition('$1','$2')}
    AND EXISTS (SELECT 1 FROM folders f WHERE f.user_id=i.user_id) GROUP BY i.user_id ORDER BY i.user_id`,[redo,userId])).rows;
  if(dryRun)return {users:users.length,papers:users.reduce((sum,u)=>sum+u.papers,0),perUser:users.map(u=>u.papers)};
  let papers=0;
  for(const {user_id} of users){
    try{papers+=(await suggest(pool,user_id,await unfiledItems(pool,user_id,{redo}),call)).size}
    catch(error){console.error('folder suggestions failed:',describeError(error))}
  }
  return {users:users.length,papers};
}

// 서버가 켜져 있는 동안 하루 한 번 돈다. 서버 AI가 꺼져 있으면 돌지 않는다.
export function startFolderSuggestions(pool){
  if(!aiEnabled())return ()=>{};
  const run=async()=>{try{const {users,papers}=await runFolderSuggestions(pool);if(papers)console.log(`folder suggestions: ${papers} papers for ${users} users`)}catch(error){console.error('folder suggestions failed:',error.code||error.name)}};
  const first=setTimeout(run,10*60000),timer=setInterval(run,DAY);first.unref?.();timer.unref?.();
  return ()=>{clearTimeout(first);clearInterval(timer)};
}

export function folderSuggestionRoutes(app,pool){
  // 다시 제안 받기: 폴더 없는 논문 하나를 사용자의 이용 방식과 한도로 즉시 요청한다. 거절했던 논문도 다시 받을 수 있다.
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
  // 거절: 이 논문은 자동 제안에서 뺀다. 폴더에 넣으면 기록이 지워져 나중에 폴더에서 빼면 다시 제안된다.
  app.delete('/api/papers/:id/folder-suggestion',async(req,res)=>{
    if(!isId(req.params.id))return res.sendStatus(404);
    const result=await pool.query(`INSERT INTO folder_suggestions(library_item_id,dismissed) SELECT id,true FROM library_items WHERE id=$1 AND user_id=$2
      ON CONFLICT (library_item_id) DO UPDATE SET dismissed=true`,[req.params.id,req.userId]);
    res.sendStatus(result.rowCount?204:404);
  });
}
