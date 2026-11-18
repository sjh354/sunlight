import {isId} from './id.js';
import OpenAI from 'openai';
import {aiStatus,canStoreKeys,encryptKey,kstDay,usageHistory} from './ai-access.js';
import {deleteAccount} from './account-data.js';
import {exportData} from './export.js';

const LIMITS={display_name:50,bio:1000,current_work:500,system_prompt:2000,research_field:100};
const CAREER=['undergraduate','masters','phd','postdoc','researcher','professor','industry','other'],LEVEL=['basic','major','expert'];
const choice=(value,allowed)=>value===null||value===undefined||value===''?null:allowed.includes(value)?value:undefined;
// 계정에 저장하는 마지막 화면 선택. 허용한 키와 값 범위만 받는다(planning/user-page.md의 마지막 선택 기억).
const int=(min,max)=>v=>Number.isInteger(v)&&v>=min&&v<=max,num=(min,max)=>v=>typeof v==='number'&&Number.isFinite(v)&&v>=min&&v<=max,one=(...values)=>v=>values.includes(v),bool=v=>typeof v==='boolean',hex=v=>typeof v==='string'&&/^#[0-9a-f]{6}$/i.test(v);
export const PREFERENCES={
  'library.view':v=>['recent','all','graph'].includes(v)||(typeof v==='string'&&isId(v)),
  'library.sort':one('opened','added','title'),'library.pageSize':one(10,20,50,100),
  'library.columns':v=>Array.isArray(v)&&v.length<=9&&new Set(v).size===v.length&&v.every(key=>['rating','note','summary','tags','folder','authors','venue','year','opened'].includes(key)),
  'library.navCollapsed':bool,'library.navWidth':num(200,400),'library.detailsWidth':num(260,640),
  'library.openFolders':v=>Array.isArray(v)&&v.length<=500&&v.every(id=>typeof id==='string'&&isId(id)),
  'graph.depth':int(0,5),'graph.priorDepth':int(0,5),'graph.minimum':int(500,2147483647),'graph.arrangement':one('free','year'),
  'reader.panel':one('ai','annotations','highlights','info'),'reader.open':bool,'reader.rightWidth':num(300,800),'reader.leftWidth':num(200,560),
  'reader.penColor':hex,'reader.penWidth':one(.5,1,2,3,5,8),'reader.penPressure':bool,'reader.favoritePens':v=>Array.isArray(v)&&v.length<=3&&v.every(p=>p&&typeof p==='object'&&Object.keys(p).length===3&&hex(p.color)&&(p.tool==='pen'?one(.5,1,2,3,5,8):p.tool==='highlighter'?one(12,20,28):()=>false)(p.width)),'reader.markerColor':hex,'reader.markerWidth':one(12,20,28),'reader.paperTone':bool,'reader.paperBrightness':v=>int(5,100)(v)&&v%5===0
};
const profileOf=row=>({displayName:row?.display_name||'',birthYear:row?.birth_year??null,researchField:row?.research_field||'',careerStage:row?.career_stage||null,answerLevel:row?.answer_level||null,bio:row?.bio||'',currentWork:row?.current_work||'',interests:row?.interests||[],systemPrompt:row?.system_prompt||''});

// 사용자 페이지: 프로필(저장만 하고 AI 요청에는 넣지 않음)과 AI 이용 방식.
export function userRoutes(app,pool,{verifyKey=defaultVerifyKey,dataRoot,onAccountDeleted}={}) {
  app.get('/api/me',async(req,res)=>{
    const profile=(await pool.query('SELECT * FROM user_profiles WHERE user_id=$1',[req.userId])).rows[0];
    res.json({email:req.user?.email||'',name:req.user?.name||'',profile:profileOf(profile),ai:await aiStatus(pool,req.user,req.userId)});
  });
  app.put('/api/me/profile',async(req,res)=>{
    const b=req.body||{},text=(key,field)=>b[key]===undefined?'':typeof b[key]==='string'&&b[key].trim().length<=LIMITS[field]?b[key].trim():null;
    const values={research_field:text('researchField','research_field'),display_name:text('displayName','display_name'),bio:text('bio','bio'),current_work:text('currentWork','current_work'),system_prompt:text('systemPrompt','system_prompt')};
    const birthYear=b.birthYear===null||b.birthYear===''||b.birthYear===undefined?null:Number(b.birthYear),thisYear=Number(kstDay().slice(0,4));
    const interests=Array.isArray(b.interests)?[...new Set(b.interests.filter(x=>typeof x==='string').map(x=>x.trim()).filter(Boolean))]:null;
    const careerStage=choice(b.careerStage,CAREER),answerLevel=choice(b.answerLevel,LEVEL);
    if(Object.values(values).some(v=>v===null)||careerStage===undefined||answerLevel===undefined||(birthYear!==null&&(!Number.isInteger(birthYear)||birthYear<1900||birthYear>thisYear))||!interests||interests.length>20||interests.some(x=>x.length>50))return res.status(400).json({error:'입력한 값의 길이나 범위를 확인해 주세요.'});
    const row=(await pool.query(`INSERT INTO user_profiles(user_id,display_name,birth_year,bio,current_work,interests,system_prompt,research_field,career_stage,answer_level) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)
      ON CONFLICT(user_id) DO UPDATE SET display_name=EXCLUDED.display_name,birth_year=EXCLUDED.birth_year,bio=EXCLUDED.bio,current_work=EXCLUDED.current_work,interests=EXCLUDED.interests,system_prompt=EXCLUDED.system_prompt,research_field=EXCLUDED.research_field,career_stage=EXCLUDED.career_stage,answer_level=EXCLUDED.answer_level,updated_at=now() RETURNING *`,
      [req.userId,values.display_name,birthYear,values.bio,values.current_work,JSON.stringify(interests),values.system_prompt,values.research_field,careerStage,answerLevel])).rows[0];
    res.json(profileOf(row));
  });
  app.put('/api/me/ai',async(req,res)=>{
    if(typeof req.body?.planEnabled!=='boolean')return res.status(400).json({error:'요금제 설정을 확인해 주세요.'});
    await pool.query('INSERT INTO user_ai_settings(user_id,plan_enabled) VALUES($1,$2) ON CONFLICT(user_id) DO UPDATE SET plan_enabled=EXCLUDED.plan_enabled,updated_at=now()',[req.userId,req.body.planEnabled]);
    res.json(await aiStatus(pool,req.user,req.userId));
  });
  app.put('/api/me/ai/key',async(req,res)=>{
    const key=typeof req.body?.key==='string'?req.body.key.trim():'';
    if(!/^sk-[A-Za-z0-9_-]{20,300}$/.test(key))return res.status(400).json({error:'OpenAI API 키 형식이 아닙니다.'});
    if(!canStoreKeys())return res.status(503).json({error:'서버에 키 암호화 설정이 없어 저장할 수 없습니다. 운영자에게 문의해 주세요.'});
    // 저장하기 전에 OpenAI에 키가 유효한지 확인한다. 키는 로그에 남기지 않는다.
    try{await verifyKey(key)}catch(error){const rejected=[401,403].includes(error?.status);console.error('api key check failed:',error?.status||error?.name);return res.status(rejected?400:502).json({error:rejected?'OpenAI가 이 키를 거부했습니다. 키를 확인해 주세요.':'OpenAI에 키를 확인하지 못했습니다. 잠시 후 다시 시도해 주세요.'})}
    await pool.query('INSERT INTO user_ai_settings(user_id,openai_key_encrypted,openai_key_hint) VALUES($1,$2,$3) ON CONFLICT(user_id) DO UPDATE SET openai_key_encrypted=EXCLUDED.openai_key_encrypted,openai_key_hint=EXCLUDED.openai_key_hint,updated_at=now()',[req.userId,encryptKey(key),key.slice(-4)]);
    res.json(await aiStatus(pool,req.user,req.userId));
  });
  app.get('/api/me/usage',async(req,res)=>res.json(await usageHistory(pool,req.userId)));
  app.get('/api/me/export',async(req,res)=>{
    const format=String(req.query.format||'');if(!['bib','md','json'].includes(format))return res.status(400).json({error:'내보낼 형식을 확인해 주세요.'});
    const file=await exportData(pool,req.userId,format);
    res.set('Content-Type',file.type);res.attachment(file.filename);res.send(file.body);
  });
  // 계정 삭제: 로그인한 Google 이메일을 그대로 입력해야 한다. 지운 뒤 이 브라우저의 세션 쿠키도 지운다.
  app.delete('/api/me',async(req,res)=>{
    const typed=String(req.body?.confirmEmail||'').trim().toLowerCase(),email=String(req.user?.email||'').toLowerCase();
    if(!email||typed!==email)return res.status(400).json({error:'이메일이 로그인한 계정과 같지 않습니다.'});
    const subHash=await deleteAccount(pool,dataRoot,req.userId);if(subHash)onAccountDeleted?.(subHash);
    res.clearCookie('sunlight_session',{path:'/'});res.sendStatus(204);
  });
  app.get('/api/me/preferences',async(req,res)=>res.json((await pool.query('SELECT prefs FROM user_preferences WHERE user_id=$1',[req.userId])).rows[0]?.prefs||{}));
  app.put('/api/me/preferences',async(req,res)=>{
    const body=req.body&&typeof req.body==='object'&&!Array.isArray(req.body)?req.body:null,entries=body?Object.entries(body):[];
    if(!entries.length||entries.length>30||entries.some(([key,value])=>!PREFERENCES[key]?.(value)))return res.status(400).json({error:'화면 설정을 확인해 주세요.'});
    const row=await pool.query(`INSERT INTO user_preferences(user_id,prefs) VALUES($1,$2) ON CONFLICT(user_id) DO UPDATE SET prefs=user_preferences.prefs||EXCLUDED.prefs,updated_at=now() RETURNING prefs`,[req.userId,JSON.stringify(Object.fromEntries(entries))]);
    res.json(row.rows[0].prefs);
  });
  app.delete('/api/me/preferences',async(req,res)=>{await pool.query('DELETE FROM user_preferences WHERE user_id=$1',[req.userId]);res.sendStatus(204)});
  app.put('/api/papers/:id/position',async(req,res)=>{
    const page=req.body?.page;if(!Number.isInteger(page)||page<1||page>10000||!isId(req.params.id))return res.status(400).json({error:'쪽 번호를 확인해 주세요.'});
    const result=await pool.query('UPDATE library_items SET last_page=$3 WHERE id=$1 AND user_id=$2',[req.params.id,req.userId,page]);
    res.sendStatus(result.rowCount?204:404);
  });
  app.delete('/api/me/ai/key',async(req,res)=>{
    await pool.query('UPDATE user_ai_settings SET openai_key_encrypted=NULL,openai_key_hint=NULL,updated_at=now() WHERE user_id=$1',[req.userId]);
    res.json(await aiStatus(pool,req.user,req.userId));
  });
}

async function defaultVerifyKey(key){await new OpenAI({apiKey:key,maxRetries:0,timeout:15000}).models.list()}
