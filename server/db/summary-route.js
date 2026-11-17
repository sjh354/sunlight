import {createHash} from 'node:crypto';
import {callLlm,describeError,presetFingerprint} from '../llm/client.js';
import {expandLatexMacros,flattenLatex,prepareLatex} from '../latex.js';
import {getPaper} from './paper-routes.js';
import {askModel,accessFailure} from './ai-access.js';
import {SUMMARY_AI_MODE,SUMMARY_DEMO_MODE,formatSummary,keywordList,summaryEnabled} from '../llm/summary-format.js';

function demoSummary(text) {
  const raw=String(text||'');
  const abstract=raw.match(/\babstract\b([\s\S]*?)(?=\n\s*(?:\d+\s+)?introduction\b|$)/i)?.[1]||raw;
  const clean=abstract.replace(/\s+/g,' ').trim();
  if(!clean)return {short_summary:'데모 모드: 문서에서 추출한 텍스트가 없습니다.',summary:'데모 모드: 문서에서 추출한 텍스트가 없습니다.'};
  const sentences=(clean.match(/[^.!?]+(?:[.!?]+(?=\s|$)|$)/g)||[clean]).map(s=>s.trim()).filter(Boolean);
  return {short_summary:'데모 모드 · 원문 발췌\n'+sentences.slice(0,3).map((s,i)=>`${i+1}. ${s}`).join('\n'),summary:'데모 모드 · 원문 발췌\n\n'+clean.slice(0,1200)};
}
// 키워드는 {term, anchor, section}으로 저장하고, 화면에는 용어 목록(keywords)과 같은 순서의 정의 위치 문장(keywordAnchors)·절 번호(keywordSections)로 보낸다.
const reply=(row,extra)=>{const keywords=keywordList(row.keywords);return {short_summary:row.short_summary,summary:row.summary,keywords:keywords.map(k=>k.term),keywordAnchors:keywords.map(k=>k.anchor),keywordSections:keywords.map(k=>k.section),...extra}};
export function postgresSummaryRoute(app,pool) {
  const pending=new Map(), enabled=summaryEnabled();
  app.post('/api/papers/:id/summary',async(req,res)=>{
    const p=await getPaper(pool,req.userId,req.params.id);if(!p)return res.sendStatus(404);
    // 사용자 매크로를 펼치기 전에 만든 요약에는 \ours 같은 이름이 남아 있으므로, 매크로가 펼쳐지는 원문만 요약을 다시 만든다.
    const macros=enabled&&p.source_text&&expandLatexMacros(flattenLatex({'main.tex':p.source_text})).changed?':m1':'';
    const preset=p.origin==='web'?'web-summary':'paper-summary';
    const mode=enabled?`${SUMMARY_AI_MODE}:${presetFingerprint(preset)}:${createHash('sha256').update(p.source_text||'').digest('hex').slice(0,16)}${macros}:${process.env.OPENAI_MODEL||'gpt-6-luna'}`:SUMMARY_DEMO_MODE;
    const personal=await pool.query('SELECT short_summary,summary,keywords FROM private_summaries WHERE library_item_id=$1 AND mode=$2',[p.id,mode]);
    if(personal.rowCount)return res.json(reply(personal.rows[0],{demo:!enabled,cached:true}));
    const key=`summary:${p.work_id}:${mode}:${createHash('sha256').update(JSON.stringify([p.text,p.source_text])).digest('hex')}`;
    try {
      if(!pending.has(key))pending.set(key,(async()=>{
        const existing=p.origin==='web'?{rows:[]} :await pool.query('SELECT short_summary,summary,keywords FROM shared_summaries WHERE version_id=$1 AND mode=$2',[p.shared_version_id,mode]);
        if(existing.rowCount)return reply(existing.rows[0],{demo:!enabled,cached:true});
        const equivalent=p.origin==='web'?{rows:[]} :await pool.query('SELECT s.short_summary,s.summary,s.keywords FROM shared_summaries s JOIN versions v ON v.id=s.version_id WHERE v.work_id=$1 AND v.extracted_text=$2 AND v.source_text=$3 AND s.mode=$4 LIMIT 1',[p.work_id,p.text,p.source_text,mode]);
        if(equivalent.rowCount)return reply(equivalent.rows[0],{demo:!enabled,cached:true});
        const reading=p.text;
        let result;
        if(!enabled)result=demoSummary(reading);
        else {
          const latex=p.source_text?flattenLatex({'main.tex':p.source_text}):'';
          const requestInput=latex?prepareLatex(latex):`PDF 텍스트 추출 결과 (구조 및 표 정확성 미확인${reading.length>20000?', 가운데 일부 생략':''}):\n${reading.length>20000?reading.slice(0,14000)+'\n…\n'+reading.slice(-6000):reading}`;
          // 논문 요약은 모두가 재사용하므로 서버 비용으로 만들고, 개인 결과인 웹 캡처 요약은 사용자의 이용 방식과 한도를 따른다.
          // 항목별 글머리표와 키워드마다 정의 위치 문장을 받으므로 예전(1,800)보다 출력 한도를 넉넉히 둔다.
          const request={preset,maxOutputTokens:3000,input:requestInput};
          const parsed=p.origin==='web'?await askModel(pool,{user:req.user,userId:req.userId,feature:'web-summary'},request):await callLlm(request);
          result=formatSummary(parsed,p.origin);
        }
        if(p.origin==='web')await pool.query('INSERT INTO private_summaries(library_item_id,mode,short_summary,summary,keywords) VALUES($1,$2,$3,$4,$5) ON CONFLICT DO NOTHING',[p.id,mode,result.short_summary,result.summary,JSON.stringify(result.keywords||[])]);
        else await pool.query('INSERT INTO shared_summaries(version_id,mode,short_summary,summary,keywords) VALUES($1,$2,$3,$4,$5) ON CONFLICT DO NOTHING',[p.shared_version_id,mode,result.short_summary,result.summary,JSON.stringify(result.keywords||[])]);
        return reply(result,{demo:!enabled,cached:false});
      })().finally(()=>pending.delete(key)));
      res.json(await pending.get(key));
    }catch(error){console.error('summary failed:',p.id,describeError(error));const failure=accessFailure(error,'요약을 생성하지 못했습니다. 잠시 후 다시 시도해 주세요.');res.status(failure.status).json({error:failure.error});}
  });
}
