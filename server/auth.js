import { randomBytes } from 'node:crypto';
import { OAuth2Client } from 'google-auth-library';

const token=()=>randomBytes(32).toString('base64url');
const cookies=req=>Object.fromEntries((req.headers.cookie||'').split(';').map(v=>v.trim().split('=')));
// 로그인 세션 저장소. 앱은 서버를 다시 시작해도 유지되는 PostgreSQL 저장소(server/db/sessions.js)를 넘기고, 테스트는 메모리 저장소를 쓴다.
export function memorySessions(){
 const map=new Map();
 return {get:async id=>{const entry=map.get(id);if(entry&&entry.expires>Date.now())return entry.user;map.delete(id);return null},create:async(id,user,expires)=>{map.set(id,{user,expires})},delete:async id=>{map.delete(id)},login:async()=>{}};
}

export function authRoutes(app, { client=new OAuth2Client(process.env.GOOGLE_CLIENT_ID,process.env.GOOGLE_CLIENT_SECRET,`${process.env.PUBLIC_ORIGIN||'http://127.0.0.1:5173'}/api/auth/callback`), clientId=process.env.GOOGLE_CLIENT_ID, clientSecret=process.env.GOOGLE_CLIENT_SECRET, allowedEmails=process.env.ALLOWED_EMAILS, sessions=memorySessions() }={}) {
 const pending=new Map();
 // Empty means any Google account may sign in.
 const allowed=String(allowedEmails||'').split(',').map(v=>v.trim().toLowerCase()).filter(Boolean);
 const cookieOptions={secure:Boolean(process.env.PUBLIC_ORIGIN?.startsWith('https://')),httpOnly:true,sameSite:'lax',path:'/',maxAge:7*24*60*60*1000};
 const configured=Boolean(clientId&&clientSecret);
 const user=async req=>{const id=cookies(req).sunlight_session,profile=id?await sessions.get(id):null;return profile&&(!allowed.length||allowed.includes(String(profile.email||'').toLowerCase()))?profile:null};
 app.get('/api/auth/session',async(req,res,next)=>{try{res.json({user:await user(req),configured})}catch(error){next(error)}});
 app.get('/api/auth/google',(req,res)=>{
  if(!configured)return res.status(503).send('Google OAuth 설정이 필요합니다.');
  for(const [key,value] of pending)if(value.expires<Date.now())pending.delete(key);
  if(pending.size>=10000)return res.status(503).send('로그인 요청이 많습니다. 잠시 후 다시 시도해 주세요.');
  const state=token(),nonce=token();pending.set(state,{nonce,expires:Date.now()+10*60*1000});
  res.cookie('sunlight_oauth',state,{...cookieOptions,maxAge:10*60*1000});
  res.redirect(client.generateAuthUrl({scope:['openid','email','profile'],state,nonce}));
 });
 app.get('/api/auth/callback',async(req,res)=>{
  const state=String(req.query.state||''),entry=pending.get(state);pending.delete(state);res.clearCookie('sunlight_oauth',{path:'/'});
  if(!entry||entry.expires<Date.now()||cookies(req).sunlight_oauth!==state||typeof req.query.code!=='string')return res.status(400).send('로그인 요청이 만료되었거나 유효하지 않습니다.');
  try{
   const {tokens}=await client.getToken(req.query.code);const ticket=await client.verifyIdToken({idToken:tokens.id_token,audience:clientId});const profile=ticket.getPayload();
   if(!profile?.sub||profile.nonce!==entry.nonce)throw Error('Invalid identity');
   if(allowed.length&&!(profile.email_verified&&allowed.includes(String(profile.email||'').toLowerCase())))return res.status(403).send('허용되지 않은 계정입니다.');
   const id=token(),signedIn={sub:profile.sub,name:profile.name||'',email:profile.email||''};await sessions.create(id,signedIn,Date.now()+cookieOptions.maxAge);await sessions.login(signedIn);
   res.cookie('sunlight_session',id,cookieOptions);res.redirect('/');
  }catch{res.status(401).send('Google 로그인에 실패했습니다.')}
 });
 app.post('/api/auth/logout',async(req,res,next)=>{try{await sessions.delete(cookies(req).sunlight_session);res.clearCookie('sunlight_session',{path:'/'});res.sendStatus(204)}catch(error){next(error)}});
 return async(req,res,next)=>{try{req.user=await user(req)}catch(error){return next(error)}if(!req.user)return res.status(401).json({error:'로그인이 필요합니다.'});next()};
}
