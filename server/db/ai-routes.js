import {createHash,randomUUID} from 'node:crypto';
import {callLlm,describeError,presetFingerprint} from '../llm/client.js';
import {relevantContext,latexSourceContext,figureSourceContext} from '../context.js';
import {flattenLatex,prepareLatex} from '../latex.js';
import {shouldTranslate,protectText,restoreText} from '../../shared/layout.js';
import {getPaper} from './paper-routes.js';
import {openAccess,accessFailure} from './ai-access.js';
import {inTransaction} from './transaction.js';

export function postgresAiRoutes(app,pool) {
  const enabled=process.env.SUNLIGHT_AI!=='false'&&Boolean(process.env.OPENAI_API_KEY),model=process.env.OPENAI_MODEL||'gpt-6-luna',pending=new Map();
  const hash=value=>createHash('sha256').update(JSON.stringify(value)).digest('hex');
  const sourceFor=p=>{const latex=p.source_text?flattenLatex({'main.tex':p.source_text}):'';return latex?prepareLatex(latex):p.text;};
  async function cached(p,key,generate) {
    const existing=await pool.query('SELECT response FROM ai_responses WHERE library_item_id=$1 AND cache_key=$2',[p.id,key]);
    if(existing.rowCount)return {text:existing.rows[0].response,cached:true};
    const id=`${p.id}:${key}`;
    if(!pending.has(id))pending.set(id,(async()=>{const text=await generate();if(!text)throw new Error('empty response');await pool.query('INSERT INTO ai_responses(library_item_id,cache_key,response) VALUES($1,$2,$3) ON CONFLICT DO NOTHING',[p.id,key,text]);return text})().finally(()=>pending.delete(id)));
    return {text:await pending.get(id),cached:false};
  }
  async function saveMessages(p,question,text) {
    await inTransaction(pool,c=>c.query('INSERT INTO messages(id,library_item_id,role,content) VALUES($1,$2,$3,$4),($5,$2,$6,$7)',[randomUUID(),p.id,'user',question,randomUUID(),'assistant',text]));
  }
  app.post('/api/ai',async(req,res)=>{
    const p=await getPaper(pool,req.userId,req.body.paperId);if(!p)return res.sendStatus(404);
    const action=String(req.body.action||'ask');if(!['translate','explain','summary','ask'].includes(action))return res.status(400).json({error:'지원하지 않는 요청입니다.'});
    const selection=String(req.body.selection||'').slice(0,12000),question=String(req.body.question||'').slice(0,4000);
    if(action==='ask'&&!question.trim())return res.status(400).json({error:'질문을 입력해 주세요.'});
    if(!enabled){const excerpt=(selection||p.text).replace(/\s+/g,' ').slice(0,500);const text=excerpt?`데모 모드: 원문 발췌\n\n${excerpt}`:'데모 모드: 문서에서 추출한 텍스트가 없습니다.';if(action==='ask')await saveMessages(p,question,text);return res.json({demo:true,text});}
    const context=relevantContext(sourceFor(p),`${selection} ${question}`);
    const rows=action==='ask'?(await pool.query('SELECT role,content FROM messages WHERE library_item_id=$1 ORDER BY sequence DESC LIMIT 8',[p.id])).rows.reverse():[];
    const history=rows.map(item=>`${item.role}: ${item.content.slice(0,800)}`).join('\n');
    // 캐시에 없을 때만 이용 방식을 정하고 비용을 기록한다(요약 자동 생성은 이 경로를 쓰지 않는다).
    let mode;const generate=async()=>{const access=await openAccess(pool,req.user,req.userId,action);mode=access.mode;return callLlm({apiKey:access.apiKey,onUsage:access.charge,onSettled:access.release,reserve:access.reserve,preset:action,maxOutputTokens:action==='translate'?Math.min(1600,Math.max(350,Math.ceil(selection.length*.7))):1000,input:`논문 제목: ${p.title}\n\n관련 문맥:\n${context}\n\n선택한 텍스트:\n${selection}\n\n최근 대화:\n${history}\n\n질문: ${question}`})};
    try{const key=hash({model,version:1,action,selection,context,question,title:p.title,preset:presetFingerprint(action)});const result=action==='ask'?{text:await generate(),cached:false}:await cached(p,key,generate);if(!result.text)throw new Error('empty response');if(action==='ask')await saveMessages(p,question,result.text);res.json({demo:false,...result});}catch(error){console.error('ai request failed:',p.id,describeError(error));const failure=accessFailure(error,mode,'OpenAI API 요청에 실패했습니다. 키, 모델 접근 권한 및 네트워크를 확인해 주세요.');res.status(failure.status).json({error:failure.error});}
  });
  app.get('/api/papers/:id/figure-explanations',async(req,res)=>{
    const p=await getPaper(pool,req.userId,req.params.id);if(!p)return res.sendStatus(404);
    const rows=await pool.query('SELECT figure_key,response FROM figure_explanations WHERE library_item_id=$1',[p.id]);
    res.json(Object.fromEntries(rows.rows.map(row=>[row.figure_key,row.response])));
  });
  app.put('/api/papers/:id/figure-explanations',async(req,res)=>{
    const p=await getPaper(pool,req.userId,req.params.id);if(!p)return res.sendStatus(404);
    const {key,text}=req.body;if(typeof key!=='string'||key.length>120||typeof text!=='string'||text.length>20000)return res.sendStatus(400);
    await pool.query('INSERT INTO figure_explanations(library_item_id,figure_key,response) VALUES($1,$2,$3) ON CONFLICT(library_item_id,figure_key) DO UPDATE SET response=EXCLUDED.response',[p.id,key,text]);
    res.sendStatus(204);
  });
  app.post('/api/image-explanation',async(req,res)=>{
    const p=await getPaper(pool,req.userId,req.body.paperId);if(!p)return res.sendStatus(404);
    const image=String(req.body.image||'');if(!/^data:image\/jpeg;base64,[A-Za-z0-9+/=]+$/.test(image)||image.length>1500000)return res.status(400).json({error:'이미지 영역을 확인해 주세요.'});
    if(!enabled)return res.json({demo:true,text:'데모 모드: 이미지 영역을 선택했습니다. 실제 설명은 AI 활성화 후 생성됩니다.'});
    let mode;
    try {
      const source=sourceFor(p),page=Number(req.body.page),pageText=source===p.text&&Number.isSafeInteger(page)&&page>0?p.text.split('\f')[page-1]:'';
      const caption=String(req.body.caption||'').slice(0,500),kind={figure:'그림',table:'표',equation:'수식',algorithm:'알고리즘'}[req.body.kind]||'그림';const matched=kind==='수식'?'':figureSourceContext(p.source_text,caption);const context=[`선택한 영역의 종류(자동 감지): ${kind}`,caption&&`PDF에서 감지한 캡션: ${caption}`,matched,pageText?`같은 페이지의 텍스트 (연결 여부 미확인):\n${pageText.slice(0,2500)}`:relevantContext(source,caption||'figure table method results',2500)].filter(Boolean).join('\n\n');
      const key=hash({model,version:1,action:'image',image,context,title:p.title,preset:presetFingerprint('image-explanation')});
      const result=await cached(p,key,async()=>{const access=await openAccess(pool,req.user,req.userId,'image');mode=access.mode;return callLlm({apiKey:access.apiKey,onUsage:access.charge,onSettled:access.release,reserve:access.reserve,preset:'image-explanation',maxOutputTokens:1000,input:[{role:'user',content:[{type:'input_text',text:`논문: ${p.title}\n본문 맥락: ${context}`},{type:'input_image',image_url:image,detail:'auto'}]}]})});res.json({demo:false,...result});
    }catch(error){console.error('image explanation failed:',p.id,describeError(error));const failure=accessFailure(error,mode,'이미지 설명을 생성하지 못했습니다.');res.status(failure.status).json({error:failure.error});}
  });
  app.post('/api/papers/:id/layout-translation',async(req,res)=>{
    const p=await getPaper(pool,req.userId,req.params.id);if(!p)return res.sendStatus(404);
    const page=Number(req.body.page),segments=req.body.segments;
    if(!Number.isSafeInteger(page)||page<1||page>10000||!Array.isArray(segments)||!segments.length||segments.length>300)return res.status(400).json({error:'페이지 또는 번역 영역이 올바르지 않습니다.'});
    const ids=new Set();let total=0;
    for(const item of segments){if(!item||typeof item.id!=='string'||!/^s\d+$/.test(item.id)||ids.has(item.id)||typeof item.text!=='string'||!item.text.trim()||item.text.length>1000)return res.status(400).json({error:'번역 영역이 올바르지 않습니다.'});ids.add(item.id);total+=item.text.length;}
    if(total>12000)return res.status(400).json({error:'페이지의 텍스트가 너무 많아 한 번에 번역할 수 없습니다.'});
    const safe=segments.map(({id,text})=>({id,text})),sourceHash=hash(enabled?[safe,p.source_text||'']:safe);
    const mode=enabled?`openai:v3:${presetFingerprint('layout-translation')}:${model}`:'demo:v1';
    const legacy=await pool.query('SELECT translations FROM private_translations WHERE library_item_id=$1 AND page=$2 AND source_hash=$3 AND mode=$4',[p.id,page,sourceHash,mode]);
    if(legacy.rowCount)return res.json({translations:legacy.rows[0].translations,demo:!enabled,cached:true});
    const normalize=x=>String(x||'').replace(/\s+/g,' ').trim(),text=normalize(p.text);
    const shared=p.origin!=='web'&&Boolean(text&&safe.every(item=>text.includes(normalize(item.text))));
    const key=`translation:${shared?p.shared_version_id:p.id}:${page}:${mode}:${sourceHash}`;
    let accessMode;
    try {
      if(!pending.has(key))pending.set(key,(async()=>{
        const existing=shared?await pool.query('SELECT translations FROM shared_translations WHERE version_id=$1 AND page=$2 AND source_hash=$3 AND mode=$4',[p.shared_version_id,page,sourceHash,mode]):{rows:[]};
        if(existing.rows.length)return {translations:existing.rows[0].translations,demo:!enabled,cached:true};
        let translations=safe.map(s=>({id:s.id,text:s.text})),partial=false;
        const translatable=safe.filter(s=>shouldTranslate(s.text));
        if(enabled&&translatable.length){
          const unique=new Map();for(const item of translatable)if(!unique.has(item.text))unique.set(item.text,item);
          const protectedItems=[...unique.values()].map(s=>({id:s.id,source:s.text,...protectText(s.text)})),input=protectedItems.map(({id,text})=>({id,text}));
          const latex=p.source_text?flattenLatex({'main.tex':p.source_text}):'';
          const requestInput=JSON.stringify({segments:input,latex_context:latex?latexSourceContext(prepareLatex(latex),input):''});
          const access=await openAccess(pool,req.user,req.userId,'layout-translation');accessMode=access.mode;
          const parsed=await callLlm({apiKey:access.apiKey,onUsage:access.charge,onSettled:access.release,reserve:access.reserve,preset:'layout-translation',maxOutputTokens:4096,input:requestInput});
          if(!Array.isArray(parsed.segments))throw new Error('invalid translation');
          const output=new Map();for(const segment of parsed.segments){if(typeof segment?.id!=='string'||typeof segment.text!=='string'||segment.text.length>4000||output.has(segment.id))throw new Error('invalid translation');output.set(segment.id,segment.text);}
          // 빈·누락·보존 항목이 깨진 조각은 원문을 유지한다. 이런 결과는 캐시하지 않아 다음 요청에서 다시 번역한다.
          const bySource=new Map(),kept=[];
          for(const item of protectedItems){const text=output.get(item.id);if(!text?.trim()){kept.push(`${item.id}:${text===undefined?'missing':'empty'}`);continue;}try{bySource.set(item.source,restoreText(text,item.values));}catch{kept.push(`${item.id}:placeholder`);}}
          if(kept.length)console.error('layout translation kept originals:',p.id,page,kept.join(','));
          if(!bySource.size)throw new Error('no segment translated');
          partial=kept.length>0;
          translations=safe.map(s=>({id:s.id,text:bySource.get(s.text)||s.text}));
        }
        if(partial)return {translations,demo:false,cached:false,complete:false};
        if(shared)await pool.query('INSERT INTO shared_translations(version_id,page,source_hash,mode,translations) VALUES($1,$2,$3,$4,$5) ON CONFLICT DO NOTHING',[p.shared_version_id,page,sourceHash,mode,JSON.stringify(translations)]);
        else await pool.query('INSERT INTO private_translations(library_item_id,page,source_hash,mode,translations) VALUES($1,$2,$3,$4,$5) ON CONFLICT DO NOTHING',[p.id,page,sourceHash,mode,JSON.stringify(translations)]);
        return {translations,demo:!enabled,cached:false,complete:true};
      })().finally(()=>pending.delete(key)));
      res.json(await pending.get(key));
    }catch(error){console.error('layout translation failed:',p.id,describeError(error));const failure=accessFailure(error,accessMode,'번역 결과의 형식이나 보존 항목을 확인하지 못했습니다. 원본은 변경되지 않았습니다.');res.status(failure.status).json({error:failure.error});}
  });
}
