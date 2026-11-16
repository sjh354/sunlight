import OpenAI from 'openai';
import {aiStatus,canStoreKeys,encryptKey,kstDay} from './ai-access.js';

const LIMITS={display_name:50,bio:1000,current_work:500,system_prompt:2000};
const profileOf=row=>({displayName:row?.display_name||'',birthYear:row?.birth_year??null,bio:row?.bio||'',currentWork:row?.current_work||'',interests:row?.interests||[],systemPrompt:row?.system_prompt||''});

// 사용자 페이지: 프로필(저장만 하고 AI 요청에는 넣지 않음)과 AI 이용 방식.
export function userRoutes(app,pool,{verifyKey=defaultVerifyKey}={}) {
  app.get('/api/me',async(req,res)=>{
    const profile=(await pool.query('SELECT * FROM user_profiles WHERE user_id=$1',[req.userId])).rows[0];
    res.json({email:req.user?.email||'',name:req.user?.name||'',profile:profileOf(profile),ai:await aiStatus(pool,req.user,req.userId)});
  });
  app.put('/api/me/profile',async(req,res)=>{
    const b=req.body||{},text=(key,field)=>typeof b[key]==='string'&&b[key].trim().length<=LIMITS[field]?b[key].trim():null;
    const values={display_name:text('displayName','display_name'),bio:text('bio','bio'),current_work:text('currentWork','current_work'),system_prompt:text('systemPrompt','system_prompt')};
    const birthYear=b.birthYear===null||b.birthYear===''||b.birthYear===undefined?null:Number(b.birthYear),thisYear=Number(kstDay().slice(0,4));
    const interests=Array.isArray(b.interests)?[...new Set(b.interests.filter(x=>typeof x==='string').map(x=>x.trim()).filter(Boolean))]:null;
    if(Object.values(values).some(v=>v===null)||(birthYear!==null&&(!Number.isInteger(birthYear)||birthYear<1900||birthYear>thisYear))||!interests||interests.length>20||interests.some(x=>x.length>50))return res.status(400).json({error:'입력한 값의 길이나 범위를 확인해 주세요.'});
    const row=(await pool.query(`INSERT INTO user_profiles(user_id,display_name,birth_year,bio,current_work,interests,system_prompt) VALUES($1,$2,$3,$4,$5,$6,$7)
      ON CONFLICT(user_id) DO UPDATE SET display_name=EXCLUDED.display_name,birth_year=EXCLUDED.birth_year,bio=EXCLUDED.bio,current_work=EXCLUDED.current_work,interests=EXCLUDED.interests,system_prompt=EXCLUDED.system_prompt,updated_at=now() RETURNING *`,
      [req.userId,values.display_name,birthYear,values.bio,values.current_work,JSON.stringify(interests),values.system_prompt])).rows[0];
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
  app.delete('/api/me/ai/key',async(req,res)=>{
    await pool.query('UPDATE user_ai_settings SET openai_key_encrypted=NULL,openai_key_hint=NULL,updated_at=now() WHERE user_id=$1',[req.userId]);
    res.json(await aiStatus(pool,req.user,req.userId));
  });
}

async function defaultVerifyKey(key){await new OpenAI({apiKey:key,maxRetries:0,timeout:15000}).models.list()}
