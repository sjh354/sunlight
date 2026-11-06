import { createHash,randomUUID } from 'node:crypto';
import { callLlm,presetFingerprint } from './llm/client.js';
import { relevantContext } from './context.js';
import { flattenLatex,prepareLatex } from './latex.js';

export function aiRoutes(app,db,paper,aiEnabled){
  db.exec(`CREATE TABLE IF NOT EXISTS ai_responses(paper_id TEXT NOT NULL REFERENCES papers(id) ON DELETE CASCADE, cache_key TEXT NOT NULL, text TEXT NOT NULL, created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, PRIMARY KEY(paper_id,cache_key))`);
  const pending=new Map();
  const model=process.env.OPENAI_MODEL||'gpt-6-luna';
  function sourceFor(p){const latex=p.source_text?flattenLatex({'main.tex':p.source_text}):'';return latex?prepareLatex(latex):p.text}
  function key(value){return createHash('sha256').update(JSON.stringify({model,version:1,...value})).digest('hex')}
  async function cached(p,cacheKey,generate){
    const row=db.prepare('SELECT text FROM ai_responses WHERE paper_id=? AND cache_key=?').get(p.id,cacheKey);if(row)return {text:row.text,cached:true};
    const id=`${p.id}:${cacheKey}`;
    if(!pending.has(id))pending.set(id,(async()=>{const text=await generate();if(!text)throw new Error('empty response');db.prepare('INSERT INTO ai_responses(paper_id,cache_key,text) VALUES(?,?,?)').run(p.id,cacheKey,text);return text})().finally(()=>pending.delete(id)));
    return {text:await pending.get(id),cached:false};
  }
  app.post('/api/ai',async(req,res)=>{
    const p=paper(req.body.paperId);if(!p)return res.sendStatus(404);
    const action=String(req.body.action||'ask');if(!['translate','explain','summary','ask'].includes(action))return res.status(400).json({error:'지원하지 않는 요청입니다.'});
    const selection=String(req.body.selection||'').slice(0,12000),question=String(req.body.question||'').slice(0,4000);
    if(action==='ask'&&!question.trim())return res.status(400).json({error:'질문을 입력해 주세요.'});
    if(!aiEnabled){const excerpt=(selection||p.text).replace(/\s+/g,' ').slice(0,500);const text=excerpt?`데모 모드: 원문 발췌\n\n${excerpt}`:'데모 모드: 문서에서 추출한 텍스트가 없습니다.';if(action==='ask')saveMessages(p.id,question,text);return res.json({demo:true,text})}
    const context=relevantContext(sourceFor(p),`${selection} ${question}`);
    const history=action==='ask'?db.prepare('SELECT role,content FROM messages WHERE paper_id=? ORDER BY rowid DESC LIMIT 8').all(p.id).reverse().map(item=>`${item.role}: ${item.content.slice(0,800)}`).join('\n'):'';
    const generate=()=>callLlm({preset:action,maxOutputTokens:action==='translate'?Math.min(1600,Math.max(350,Math.ceil(selection.length*.7))):1000,input:`논문 제목: ${p.title}\n\n관련 문맥:\n${context}\n\n선택한 텍스트:\n${selection}\n\n최근 대화:\n${history}\n\n질문: ${question}`});
    try{const result=action==='ask'?{text:await generate(),cached:false}:await cached(p,key({action,selection,context,question,title:p.title,preset:presetFingerprint(action)}),generate);if(!result.text)throw new Error('empty response');if(action==='ask')saveMessages(p.id,question,result.text);res.json({demo:false,...result})}catch{res.status(502).json({error:'OpenAI API 요청에 실패했습니다. 키, 모델 접근 권한 및 네트워크를 확인해 주세요.'})}
  });
  function saveMessages(id,question,text){const insert=db.prepare('INSERT INTO messages(id,paper_id,role,content) VALUES(?,?,?,?)');db.exec('BEGIN');try{insert.run(randomUUID(),id,'user',question);insert.run(randomUUID(),id,'assistant',text);db.exec('COMMIT')}catch(error){db.exec('ROLLBACK');throw error}}
  app.post('/api/image-explanation',async(req,res)=>{
    const p=paper(req.body.paperId);if(!p)return res.sendStatus(404);
    const image=String(req.body.image||'');if(!/^data:image\/jpeg;base64,[A-Za-z0-9+/=]+$/.test(image)||image.length>1500000)return res.status(400).json({error:'이미지 영역을 확인해 주세요.'});
    if(!aiEnabled)return res.json({demo:true,text:'데모 모드: 이미지 영역을 선택했습니다. 실제 설명은 AI 활성화 후 생성됩니다.'});
    try{const source=sourceFor(p);const page=Number(req.body.page);const pageText=source===p.text&&Number.isSafeInteger(page)&&page>0?p.text.split('\f')[page-1]:'';const context=pageText?`선택된 이미지와 같은 페이지의 텍스트 (연결 여부 미확인):\n${pageText.slice(0,4500)}`:relevantContext(source,'figure table method results',4500);const result=await cached(p,key({action:'image',image,context,title:p.title,preset:presetFingerprint('image-explanation')}),()=>callLlm({preset:'image-explanation',maxOutputTokens:1000,input:[{role:'user',content:[{type:'input_text',text:`논문: ${p.title}\n본문 맥락: ${context}`},{type:'input_image',image_url:image,detail:'auto'}]}]}));res.json({demo:false,...result})}catch{res.status(502).json({error:'이미지 설명을 생성하지 못했습니다.'})}
  });
}
