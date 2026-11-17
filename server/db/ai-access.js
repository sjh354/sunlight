import {inTransaction} from './transaction.js';
import {callLlm} from '../llm/client.js';
import {createCipheriv,createDecipheriv,createHash,randomBytes} from 'node:crypto';

// AI 이용 방식: 운영자(서버 키, 제한 없음) → 요금제(서버 키, 크레딧 차감. 크레딧이 없으면 무료 한도) → 사용자 키(BYOK) → 무료(서버 키, 하루 비용 한도).
// 1 크레딧 = 모델 API 비용 $0.001. 무료 한도도 같은 크레딧 단위로 센다.
export const CREDIT_USD=0.001;
const number=(name,fallback)=>{const value=Number(process.env[name]);return process.env[name]!==undefined&&process.env[name]!==''&&Number.isFinite(value)&&value>=0?value:fallback};
// 100만 토큰당 달러. 운영자가 사용하는 모델의 실제 단가로 설정해야 한다.
export const prices=()=>({input:number('OPENAI_PRICE_INPUT',1.25),cached:number('OPENAI_PRICE_CACHED_INPUT',0.125),output:number('OPENAI_PRICE_OUTPUT',10)});
export const freeDailyCredits=()=>Math.floor(number('SUNLIGHT_FREE_DAILY_CREDITS',50));
export function usageCredits(usage){
  if(!usage)return 0;
  const p=prices(),input=usage.input_tokens||0,cached=Math.min(input,usage.input_tokens_details?.cached_tokens||0),output=usage.output_tokens||0;
  const usd=((input-cached)*p.input+cached*p.cached+output*p.output)/1e6;
  return usd>0?Math.ceil(usd/CREDIT_USD-1e-9):0;
}
export const isAdmin=email=>Boolean(email)&&String(process.env.ADMIN_EMAILS||'').split(',').map(x=>x.trim().toLowerCase()).filter(Boolean).includes(String(email).toLowerCase());
export const emailHash=email=>createHash('sha256').update(String(email).trim().toLowerCase()).digest('hex');
// 무료 한도는 한국 시간 자정에 초기화한다.
export const kstDay=(now=Date.now())=>new Date(now+9*3600000).toISOString().slice(0,10);

const secret=()=>process.env.SUNLIGHT_SECRET_KEY?createHash('sha256').update(process.env.SUNLIGHT_SECRET_KEY).digest():null;
export const canStoreKeys=()=>Boolean(secret());
export function encryptKey(key){
  const iv=randomBytes(12),cipher=createCipheriv('aes-256-gcm',secret(),iv),body=Buffer.concat([cipher.update(key,'utf8'),cipher.final()]);
  return Buffer.concat([iv,cipher.getAuthTag(),body]);
}
export function decryptKey(stored){
  const key=secret();if(!key||!stored)return null;
  try{const data=Buffer.from(stored),decipher=createDecipheriv('aes-256-gcm',key,data.subarray(0,12));decipher.setAuthTag(data.subarray(12,28));return Buffer.concat([decipher.update(data.subarray(28)),decipher.final()]).toString('utf8')}catch{return null}
}

export class AccessError extends Error{constructor(status,message){super(message);this.status=status}}
export const MESSAGES={
  free:'오늘 무료 사용량을 모두 썼습니다. 사용자 페이지에서 API 키를 넣거나 요금제를 켜 주세요.',
  credits:'크레딧과 오늘 무료 사용량을 모두 썼습니다. 운영자에게 충전을 요청하거나 요금제를 끄고 API 키를 넣어 주세요.',
  key:'등록한 OpenAI API 키로 요청하지 못했습니다. 사용자 페이지에서 키를 확인해 주세요.'
};

async function settings(pool,userId){
  const row=(await pool.query('SELECT plan_enabled,openai_key_encrypted,openai_key_hint,credit_balance FROM user_ai_settings WHERE user_id=$1',[userId])).rows[0];
  return row||{plan_enabled:false,openai_key_encrypted:null,openai_key_hint:null,credit_balance:0};
}
function modeOf(user,s){return isAdmin(user?.email)?'admin':s.plan_enabled?'plan':s.openai_key_encrypted?'byok':'free'}

// 사용자 페이지에 보여줄 AI 이용 상태.
export async function aiStatus(pool,user,userId){
  const s=await settings(pool,userId),mode=modeOf(user,s),day=kstDay();
  const used=(await pool.query('SELECT credits FROM ai_daily_usage WHERE user_id=$1 AND day=$2',[userId,day])).rows[0]?.credits||0;
  const month=day.slice(0,7)+'-01',spent=(await pool.query("SELECT COALESCE(-SUM(delta),0) AS spent FROM credit_ledger WHERE user_id=$1 AND kind='usage' AND created_at>=($2::date - interval '9 hours')",[userId,month])).rows[0].spent;
  return {mode,planEnabled:s.plan_enabled,keyHint:s.openai_key_hint,credits:Number(s.credit_balance),monthCredits:Number(spent),freeUsed:used,freeLimit:freeDailyCredits(),canStoreKeys:canStoreKeys()};
}

// 모델 호출 한 건의 기록. 사용 내역 화면에 쓰며, 사용자 키는 서버가 비용을 알 수 없어 credits를 비운다.
async function logUsage(db,userId,mode,feature,usage,credits,balanceAfter=null){
  await db.query('INSERT INTO ai_usage_log(user_id,mode,feature,input_tokens,cached_input_tokens,output_tokens,credits,balance_after) VALUES($1,$2,$3,$4,$5,$6,$7,$8)',
    [userId,mode,feature,usage.input_tokens||0,usage.input_tokens_details?.cached_tokens||0,usage.output_tokens||0,credits,balanceAfter]);
}

const queues=new Map();
// 무료·요금제 사용자의 서버 키 요청은 계정마다 하나씩 차례로 보낸다. 앞 요청이 끝나야 다음 요청이 한도를 확인하므로 동시 요청으로 한도를 넘지 않는다.
async function takeTurn(userId){
  const previous=queues.get(userId)||Promise.resolve();
  let done;const turn=new Promise(resolve=>done=resolve),tail=previous.then(()=>turn);
  queues.set(userId,tail);await previous;
  return ()=>{done();if(queues.get(userId)===tail)queues.delete(userId)};
}

// 모델을 부르기 직전에 이용 방식을 정하고 한도를 확인한다. charge는 응답의 토큰 사용량으로 비용과 사용 기록을 남기고, release는 다음 요청에 차례를 넘긴다.
// 무료·요금제는 release를 부를 때까지 그 계정의 다음 요청이 기다리므로 askModel 안에서만 쓴다.
async function openAccess(pool,user,userId,feature){
  let s=await settings(pool,userId);const mode=modeOf(user,s);
  if(mode==='admin')return {mode,apiKey:undefined,charge:async usage=>{if(usage)await logUsage(pool,userId,mode,feature,usage,usageCredits(usage))}};
  if(mode==='byok'){const apiKey=decryptKey(s.openai_key_encrypted);if(!apiKey)throw new AccessError(400,MESSAGES.key);return {mode,apiKey,charge:async usage=>{if(usage)await logUsage(pool,userId,mode,feature,usage,null)}}}
  const release=await takeTurn(userId);
  try{
  // 기다리는 동안 앞 요청이 크레딧을 썼을 수 있으므로 차례가 온 뒤 다시 읽는다.
  s=await settings(pool,userId);
  // 크레딧이 없으면 요금제를 켠 사용자도 무료 한도를 쓴다. 요금제를 켰다고 무료 사용자보다 못 쓰게 되지 않게 하기 위해서다.
  if(mode==='plan'&&Number(s.credit_balance)>0){
    return {mode,apiKey:undefined,release,charge:async usage=>{
      if(!usage)return;
      const cost=usageCredits(usage);
      await inTransaction(pool,async c=>{
        const balance=(await c.query('UPDATE user_ai_settings SET credit_balance=credit_balance-$2,updated_at=now() WHERE user_id=$1 RETURNING credit_balance',[userId,cost])).rows[0].credit_balance;
        if(cost)await c.query("INSERT INTO credit_ledger(user_id,delta,kind,feature,input_tokens,cached_input_tokens,output_tokens,balance_after) VALUES($1,$2,'usage',$3,$4,$5,$6,$7)",[userId,-cost,feature,usage.input_tokens||0,usage.input_tokens_details?.cached_tokens||0,usage.output_tokens||0,balance]);
        await logUsage(c,userId,'plan',feature,usage,cost,balance);
      });
    }};
  }
  const day=kstDay(),used=(await pool.query('SELECT credits FROM ai_daily_usage WHERE user_id=$1 AND day=$2',[userId,day])).rows[0]?.credits||0;
  if(used>=freeDailyCredits())throw mode==='plan'?new AccessError(402,MESSAGES.credits):new AccessError(429,MESSAGES.free);
  return {mode:'free',apiKey:undefined,release,charge:async usage=>{
    if(!usage)return;
    const cost=usageCredits(usage);
    if(cost)await pool.query('INSERT INTO ai_daily_usage(user_id,day,credits) VALUES($1,$2,$3) ON CONFLICT(user_id,day) DO UPDATE SET credits=ai_daily_usage.credits+EXCLUDED.credits',[userId,day,cost]);
    await logUsage(pool,userId,'free',feature,usage,cost);
  }};
  }catch(error){release();throw error}
}

// 사용 내역: 모델 호출 기록과 운영자 지급·조정을 시간순으로 합친 최근 100건, 무료 사용 최근 30일.
export async function usageHistory(pool,userId){
  const calls=(await pool.query('SELECT created_at,mode,feature,credits,balance_after,input_tokens,cached_input_tokens,output_tokens FROM ai_usage_log WHERE user_id=$1 ORDER BY created_at DESC,id DESC LIMIT 100',[userId])).rows
    .map(r=>({at:r.created_at,kind:'usage',mode:r.mode,feature:r.feature,credits:r.credits===null?null:-r.credits,balanceAfter:r.balance_after===null?null:Number(r.balance_after),tokens:{input:r.input_tokens,cachedInput:r.cached_input_tokens,output:r.output_tokens}}));
  const grants=(await pool.query("SELECT created_at,kind,delta,balance_after FROM credit_ledger WHERE user_id=$1 AND kind<>'usage' ORDER BY created_at DESC,id DESC LIMIT 100",[userId])).rows
    .map(r=>({at:r.created_at,kind:r.kind,mode:'plan',feature:null,credits:Number(r.delta),balanceAfter:r.balance_after===null?null:Number(r.balance_after),tokens:null}));
  const entries=[...calls,...grants].sort((a,b)=>new Date(b.at)-new Date(a.at)).slice(0,100);
  const days=(await pool.query("SELECT day::text AS day,credits FROM ai_daily_usage WHERE user_id=$1 AND day > $2::date - 30 ORDER BY day DESC",[userId,kstDay()])).rows;
  return {entries,freeDays:days,freeLimit:freeDailyCredits()};
}

// 사용자 요청 하나로 모델을 부른다. 이용 방식 결정, 계정별 차례, 비용 기록, 차례 반납을 모두 여기서 처리한다.
// 한도·키 문제는 화면에 보일 상태 코드와 문구를 담은 AccessError로 던지고, 그 밖의 실패는 그대로 던진다.
// 키워드·요약 자동 생성처럼 항상 서버 비용으로 만드는 요청은 이 함수 대신 callLlm을 바로 부른다.
export async function askModel(pool,{user,userId,feature},{preset,input,maxOutputTokens,format}){
  const access=await openAccess(pool,user,userId,feature);
  try{return await callLlm({preset,input,maxOutputTokens,format,apiKey:access.apiKey,onUsage:access.charge,onSettled:access.release})}
  catch(error){if(access.mode==='byok'&&[401,403].includes(error?.status))throw new AccessError(400,MESSAGES.key);throw error}
}

// 한도·키 문제는 사용자에게 그 이유를, 나머지는 각 기능의 기본 실패 문구를 보여준다.
export function accessFailure(error,fallback){
  if(error instanceof AccessError)return {status:error.status,error:error.message};
  return {status:502,error:fallback};
}
