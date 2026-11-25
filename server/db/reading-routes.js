import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {basename,resolve} from 'node:path';
import {stat} from 'node:fs/promises';
import {parseReadingLayout,readingPlan,readingHash} from '../reading.js';
import {getPaper} from './paper-routes.js';
import {askModel,accessFailure} from './ai-access.js';
import {presetFingerprint,describeError} from '../llm/client.js';
import {protectText,restoreText} from '../../shared/layout.js';

const run=promisify(execFile);
export function readingRoutes(app,pool,root){
  const layouts=new Map(),pending=new Map();
  const enabled=()=>process.env.SUNLIGHT_AI!=='false'&&Boolean(process.env.OPENAI_API_KEY);
  async function structure(p){
    if(!p.filename||basename(p.filename)!==p.filename)throw Error('invalid file');
    const file=resolve(root,'shared',p.filename),info=await stat(file),key=`${p.origin==='web'?p.id:p.filename}:${info.mtimeMs}:${info.size}:${readingHash(p.source_text||'')}`;
    if(!layouts.has(key)){
      if(layouts.size>=8)layouts.delete(layouts.keys().next().value);
      const job=run('pdftotext',['-bbox-layout','-cropbox',file,'-'],{encoding:'utf8',maxBuffer:32*1024*1024,timeout:30000}).then(r=>parseReadingLayout(r.stdout,p.source_text)).catch(error=>{layouts.delete(key);throw error});layouts.set(key,job);
    }
    return layouts.get(key);
  }
  function prefix(p,s,action){return `reading:${readingHash([p.shared_version_id,s.version,action,process.env.OPENAI_MODEL||'gpt-6-luna',presetFingerprint(action)])}:`}
  async function responses(p,base){return new Map((await pool.query('SELECT cache_key,response FROM ai_responses WHERE library_item_id=$1 AND starts_with(cache_key,$2)',[p.id,base])).rows.map(r=>[r.cache_key.slice(base.length),r.response]))}
  function snapshot(s,plan,values){
    const result=plan.paragraphs.flatMap(item=>item.deps.every(d=>values.has(d))?[{id:item.paragraph,text:item.deps.map(d=>values.get(d)).join('\n\n')}]:[]);
    return {target:plan.target,action:plan.action,title:plan.title,total:plan.tasks.length,done:plan.tasks.filter(t=>values.has(t.id)).length,complete:plan.tasks.every(t=>values.has(t.id)),results:plan.action==='translate'?result:[],text:plan.final?values.get(plan.final)||'':'',paragraphs:plan.paragraphs.map(x=>x.paragraph)};
  }
  async function load(req,res){
    const p=await getPaper(pool,req.userId,req.params.id);if(!p||p.deleted_at){res.sendStatus(404);return null}
    const s=await structure(p);return {p,s};
  }
  app.get('/api/papers/:id/reading',async(req,res)=>{
    try{
      const data=await load(req,res);if(!data)return;
      const {p,s}=data;
      if(!req.query.target)return res.json(s);
      const plan=readingPlan(s,req.query.target,req.query.action);if(!plan)return res.sendStatus(400);
      res.json(snapshot(s,plan,await responses(p,prefix(p,s,plan.action))));
    }catch(error){console.error('reading layout failed:',describeError(error));res.status(422).json({error:'문단 범위를 확인하지 못했습니다. 드래그 선택으로 번역·설명을 사용할 수 있습니다.'})}
  });
  app.post('/api/papers/:id/reading',async(req,res)=>{
    try{
      const data=await load(req,res);if(!data)return;
      const {p,s}=data;
      if(req.body.version!==s.version)return res.status(409).json({error:'문서 범위가 바뀌었습니다. 문서를 다시 열어 주세요.'});
      const plan=readingPlan(s,req.body.target,req.body.action);if(!plan)return res.sendStatus(400);
      if(!enabled())return res.json({...snapshot(s,plan,new Map()),demo:true});
      const base=prefix(p,s,plan.action),values=await responses(p,base),task=plan.tasks.find(t=>!values.has(t.id));
      if(!task)return res.json(snapshot(s,plan,values));
      if(task.deps.some(d=>!values.has(d)))throw Error('missing dependency');
      const cacheKey=base+task.id,id=`${p.id}:${cacheKey}`;
      if(!pending.has(id))pending.set(id,(async()=>{
        const saved=(await pool.query('SELECT response FROM ai_responses WHERE library_item_id=$1 AND cache_key=$2',[p.id,cacheKey])).rows[0];if(saved)return saved.response;
        const paragraph=s.paragraphs.find(x=>x.id===task.paragraph),protectedText=task.action==='translate'?protectText(task.text):null;
        const context=paragraph?s.paragraphs.slice(Math.max(0,Number(paragraph.id.slice(1))-1),Number(paragraph.id.slice(1))+2).map(x=>x.text).join('\n').slice(0,6500):'';
        const input=task.text?`논문: ${p.title}\n관련 문맥(번역 대상에 포함하지 않음):\n${context}\n\n대상 원문${paragraph?` [${paragraph.id}](#reading-${paragraph.id})`:''}:\n${protectedText?.text||task.text}`:`논문: ${p.title}\n요청: 아래 부분 설명을 원문에 근거한 하나의 설명으로 통합하세요. 부분 설명의 근거 링크를 유지하고 자료에 없는 주장을 추가하지 마세요.\n\n${task.deps.map(d=>values.get(d)).join('\n\n')}`;
        if(input.length>60000)throw Error('reading input too long');
        const instructions=task.action==='explain'?'\n설명에 근거 문단 링크를 포함하세요. 제공한 #reading-p숫자 링크만 사용하고, 연결된 원문 주장과 부연을 구분하세요.':'';
        let text=await askModel(pool,{user:req.user,userId:req.userId,feature:task.action},{preset:task.action,maxOutputTokens:task.action==='translate'?8192:2400,input:input+instructions});
        if(!text?.trim())throw Error('empty reading response');
        if(protectedText)text=restoreText(text,protectedText.values);
        // A capture can be replaced while its model request is in flight.
        const current=await getPaper(pool,req.userId,p.id);if(!current||current.deleted_at||current.shared_version_id!==p.shared_version_id)throw Error('paper changed');
        await pool.query('INSERT INTO ai_responses(library_item_id,cache_key,response) VALUES($1,$2,$3) ON CONFLICT DO NOTHING',[p.id,cacheKey,text]);return text;
      })().finally(()=>pending.delete(id)));
      values.set(task.id,await pending.get(id));res.json(snapshot(s,plan,values));
    }catch(error){console.error('reading request failed:',describeError(error));const failure=accessFailure(error,'번역·설명을 완료하지 못했습니다. 완료한 결과부터 이어갈 수 있습니다.');res.status(failure.status).json({error:failure.error})}
  });
}
