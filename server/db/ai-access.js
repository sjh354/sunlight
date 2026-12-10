import {inTransaction} from './transaction.js';
import {callLlm,presetInstructions} from '../llm/client.js';
import {createCipheriv,createDecipheriv,createHash,randomBytes} from 'node:crypto';

export const CREDIT_USD=0.001;
const number=(name,fallback)=>{const value=Number(process.env[name]);return process.env[name]!==undefined&&process.env[name]!==''&&Number.isFinite(value)&&value>=0?value:fallback};
export const usdPerMillionTokens=()=>({input:number('OPENAI_PRICE_INPUT',1.25),cached:number('OPENAI_PRICE_CACHED_INPUT',0.125),output:number('OPENAI_PRICE_OUTPUT',10)});
export const freeDailyCredits=()=>Math.floor(number('SUNLIGHT_FREE_DAILY_CREDITS',50));
export function usageCredits(usage){
  if(!usage)return 0;
  const p=usdPerMillionTokens(),input=usage.input_tokens||0,cached=Math.min(input,usage.input_tokens_details?.cached_tokens||0),output=usage.output_tokens||0;
  const usd=((input-cached)*p.input+cached*p.cached+output*p.output)/1e6;
  return usd>0?Math.ceil(usd/CREDIT_USD-1e-9):0;
}
export const isAdmin=email=>Boolean(email)&&String(process.env.ADMIN_EMAILS||'').split(',').map(x=>x.trim().toLowerCase()).filter(Boolean).includes(String(email).toLowerCase());
export const emailHash=email=>createHash('sha256').update(String(email).trim().toLowerCase()).digest('hex');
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

export async function aiStatus(pool,user,userId){
  const s=await settings(pool,userId),mode=modeOf(user,s),day=kstDay();
  const used=(await pool.query('SELECT credits FROM ai_daily_usage WHERE user_id=$1 AND day=$2',[userId,day])).rows[0]?.credits||0;
  const month=day.slice(0,7)+'-01',spent=(await pool.query("SELECT COALESCE(-SUM(delta),0) AS spent FROM credit_ledger WHERE user_id=$1 AND kind='usage' AND created_at>=($2::date - interval '9 hours')",[userId,month])).rows[0].spent;
  return {mode,planEnabled:s.plan_enabled,keyHint:s.openai_key_hint,credits:Number(s.credit_balance),monthCredits:Number(spent),freeUsed:used,freeLimit:freeDailyCredits(),canStoreKeys:canStoreKeys()};
}

async function logUsage(db,userId,mode,feature,usage,credits,balanceAfter=null){
  await db.query('INSERT INTO ai_usage_log(user_id,mode,feature,input_tokens,cached_input_tokens,output_tokens,credits,balance_after) VALUES($1,$2,$3,$4,$5,$6,$7,$8)',
    [userId,mode,feature,usage.input_tokens||0,usage.input_tokens_details?.cached_tokens||0,usage.output_tokens||0,credits,balanceAfter]);
}

const queues=new Map();
async function serializeQuotaPerUser(userId){
  const previous=queues.get(userId)||Promise.resolve();
  let done;const turn=new Promise(resolve=>done=resolve),tail=previous.then(()=>turn);
  queues.set(userId,tail);await previous;
  return ()=>{done();if(queues.get(userId)===tail)queues.delete(userId)};
}

const INPUT_TOKENS_PER_IMAGE=1500;
const estimatedInputTokens=value=>typeof value==='string'?value.length:Array.isArray(value)?value.reduce((n,part)=>n+estimatedInputTokens(part),0)
  :value&&typeof value==='object'?(value.type==='input_image'?INPUT_TOKENS_PER_IMAGE:estimatedInputTokens(value.text)+estimatedInputTokens(value.content)):0;
export const planReservationCredits=({preset,input,maxOutputTokens})=>usageCredits({input_tokens:estimatedInputTokens(presetInstructions(preset))+estimatedInputTokens(input),output_tokens:maxOutputTokens||0});

async function reservePlanCredits(pool,userId,feature,credits){
  return inTransaction(pool,async c=>{
    const balance=(await c.query('UPDATE user_ai_settings SET credit_balance=credit_balance-$2,updated_at=now() WHERE user_id=$1 AND credit_balance>0 AND credit_balance>=$2 RETURNING credit_balance',[userId,credits])).rows[0]?.credit_balance;
    if(balance===undefined)return null;
    return (await c.query("INSERT INTO credit_ledger(user_id,delta,kind,feature,balance_after) VALUES($1,$2,'usage',$3,$4) RETURNING id",[userId,-credits,feature,balance])).rows[0].id;
  });
}
function planReservation(pool,userId,feature,reserved,ledgerId){
  let settled=false;
  const settle=async usage=>{await inTransaction(pool,async c=>{
    const held=(await c.query('SELECT id FROM credit_ledger WHERE id=$1 AND input_tokens IS NULL FOR UPDATE',[ledgerId])).rows.length>0;
    if(!held){if(usage)await logUsage(c,userId,'plan',feature,usage,0);return}
    const charged=Math.min(usageCredits(usage),reserved);
    const balance=(await c.query('UPDATE user_ai_settings SET credit_balance=credit_balance+$2,updated_at=now() WHERE user_id=$1 RETURNING credit_balance',[userId,reserved-charged])).rows[0].credit_balance;
    if(charged)await c.query('UPDATE credit_ledger SET delta=$2,input_tokens=$3,cached_input_tokens=$4,output_tokens=$5,balance_after=$6 WHERE id=$1',[ledgerId,-charged,usage?.input_tokens||0,usage?.input_tokens_details?.cached_tokens||0,usage?.output_tokens||0,balance]);
    else await c.query('DELETE FROM credit_ledger WHERE id=$1',[ledgerId]);
    if(usage)await logUsage(c,userId,'plan',feature,usage,charged,balance);
  });settled=true};
  return {charge:usage=>settle(usage),refundUnused:()=>settled?Promise.resolve():settle(null)};
}

const STALE_RESERVATION_MINUTES=10;
export async function refundStaleReservations(pool,minutes=STALE_RESERVATION_MINUTES){
  return (await pool.query(`WITH stale AS (DELETE FROM credit_ledger WHERE kind='usage' AND input_tokens IS NULL AND created_at < now() - make_interval(mins => $1) RETURNING user_id,delta),
    owed AS (SELECT user_id,-sum(delta) AS credits FROM stale GROUP BY user_id)
    UPDATE user_ai_settings s SET credit_balance=s.credit_balance+owed.credits,updated_at=now() FROM owed WHERE s.user_id=owed.user_id RETURNING s.user_id`,[minutes])).rowCount;
}
export function startReservationRefunds(pool){
  const run=async()=>{
    try{const users=await refundStaleReservations(pool);if(users)console.log(`AI credit reservations refunded for ${users} users`)}
    catch(error){console.error('AI credit reservation refund failed:',error.code||error.name)}
  };
  const first=setTimeout(run,60000),timer=setInterval(run,STALE_RESERVATION_MINUTES*60000);first.unref?.();timer.unref?.();
  return ()=>{clearTimeout(first);clearInterval(timer)};
}

async function openAccess(pool,user,userId,feature,request){
  let s=await settings(pool,userId);const mode=modeOf(user,s);
  if(mode==='admin')return {mode,apiKey:undefined,charge:async usage=>{if(usage)await logUsage(pool,userId,mode,feature,usage,usageCredits(usage))}};
  if(mode==='byok'){const apiKey=decryptKey(s.openai_key_encrypted);if(!apiKey)throw new AccessError(400,MESSAGES.key);return {mode,apiKey,charge:async usage=>{if(usage)await logUsage(pool,userId,mode,feature,usage,null)}}}
  const release=await serializeQuotaPerUser(userId);
  try{
  s=await settings(pool,userId);
  if(mode==='plan'){
    const reserved=planReservationCredits(request),ledgerId=await reservePlanCredits(pool,userId,feature,reserved);
    if(ledgerId!==null){
      const reservation=planReservation(pool,userId,feature,reserved,ledgerId);
      return {mode,apiKey:undefined,charge:reservation.charge,release:()=>reservation.refundUnused().catch(error=>console.error('AI credit refund failed:',error.code||error.name)).finally(release)};
    }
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

export async function usageHistory(pool,userId){
  const calls=(await pool.query('SELECT created_at,mode,feature,credits,balance_after,input_tokens,cached_input_tokens,output_tokens FROM ai_usage_log WHERE user_id=$1 ORDER BY created_at DESC,id DESC LIMIT 100',[userId])).rows
    .map(r=>({at:r.created_at,kind:'usage',mode:r.mode,feature:r.feature,credits:r.credits===null?null:-r.credits,balanceAfter:r.balance_after===null?null:Number(r.balance_after),tokens:{input:r.input_tokens,cachedInput:r.cached_input_tokens,output:r.output_tokens}}));
  const grants=(await pool.query("SELECT created_at,kind,delta,balance_after FROM credit_ledger WHERE user_id=$1 AND kind<>'usage' ORDER BY created_at DESC,id DESC LIMIT 100",[userId])).rows
    .map(r=>({at:r.created_at,kind:r.kind,mode:'plan',feature:null,credits:Number(r.delta),balanceAfter:r.balance_after===null?null:Number(r.balance_after),tokens:null}));
  const entries=[...calls,...grants].sort((a,b)=>new Date(b.at)-new Date(a.at)).slice(0,100);
  const days=(await pool.query("SELECT day::text AS day,credits FROM ai_daily_usage WHERE user_id=$1 AND day > $2::date - 30 ORDER BY day DESC",[userId,kstDay()])).rows;
  return {entries,freeDays:days,freeLimit:freeDailyCredits()};
}

export async function askModel(pool,{user,userId,feature},{preset,input,maxOutputTokens,format}){
  const access=await openAccess(pool,user,userId,feature,{preset,input,maxOutputTokens});
  try{return await callLlm({preset,input,maxOutputTokens,format,apiKey:access.apiKey,onUsage:access.charge,onSettled:access.release})}
  catch(error){if(access.mode==='byok'&&[401,403].includes(error?.status))throw new AccessError(400,MESSAGES.key);throw error}
}

export function accessFailure(error,fallback){
  if(error instanceof AccessError)return {status:error.status,error:error.message};
  return {status:502,error:fallback};
}
