import express from 'express';
import pg from 'pg';
import {createHash,randomUUID} from 'node:crypto';
import {resolve} from 'node:path';
import {authRoutes} from '../auth.js';
import {userRoutes} from './user-routes.js';
import {pgSessions} from './sessions.js';
import {emailHash} from './ai-access.js';
import {postgresLibraryRoutes} from './library-routes.js';
import {postgresPaperRoutes} from './paper-routes.js';
import {postgresSummaryRoute} from './summary-route.js';
import {readingRoutes} from './reading-routes.js';
import {postgresAiRoutes} from './ai-routes.js';
import {catalogRoutes} from './catalog-routes.js';
import {libraryGraphRoutes} from './library-graph.js';
import {metadataRoutes,publicMetadataRoutes} from './work-metadata.js';
import {webCaptureRoutes} from './web-capture-routes.js';
import {referencePreviewRoutes} from './reference-preview.js';
import {folderSuggestionRoutes} from './folder-suggestions.js';
import {linkRoutes} from './link-routes.js';

export function createPostgresApp({authOptions,dataRoot=resolve('.data'),pool=new pg.Pool({connectionString:process.env.DATABASE_URL,max:5})}={}) {
  const app=express();
  app.use((req,res,next)=>{const origin=req.get('origin'),allowed=String(process.env.SUNLIGHT_EXTENSION_ORIGINS??'chrome-extension://ninlemiciglicpikfhikcdljbbckjopg').split(',').map(x=>x.trim()).filter(x=>/^chrome-extension:\/\/[a-p]{32}$/.test(x));const extension=allowed.includes(origin)&&(((req.path==='/api/import/web'||req.path==='/api/import/link')&&['POST','OPTIONS'].includes(req.method))||(req.path==='/api/auth/session'&&req.method==='GET'));if(!['localhost','127.0.0.1',process.env.PUBLIC_HOST,process.env.INTERNAL_HOST].includes(req.hostname)||(origin&&!extension&&origin!=='http://127.0.0.1:5173'&&origin!==`http://127.0.0.1:${Number(process.env.PORT)||3001}`&&origin!==process.env.PUBLIC_ORIGIN))return res.status(403).json({error:'허용되지 않은 요청입니다.'});if(extension){res.set('Access-Control-Allow-Origin',origin);res.set('Access-Control-Allow-Credentials','true');res.set('Vary','Origin');if(req.method==='OPTIONS'){res.set('Access-Control-Allow-Methods','POST');res.set('Access-Control-Allow-Headers','Content-Type');return res.sendStatus(204)}}next();});
  if(process.env.PUBLIC_ORIGIN)app.set('trust proxy',1);
  app.get('/api/health',async(_req,res)=>{try{await pool.query('SELECT 1');res.json({ok:true});}catch{res.sendStatus(503);}});
  publicMetadataRoutes(app,pool);
  const userIds=new Map();
  const sessions=authOptions?.sessions||pgSessions(pool),login=sessions.login.bind(sessions);
  const requireUser=authRoutes(app,{...authOptions,sessions:{...sessions,login:async user=>{await login(user);userIds.delete(createHash('sha256').update(user.sub).digest('hex'))}}});
  app.use('/api',requireUser);
  app.use(express.static(resolve('dist')));
  app.get('/{*path}',(req,res,next)=>{if(req.path.startsWith('/api/'))return next();res.sendFile(resolve('dist/index.html'));});
  app.use(express.json({limit:'2mb'}));
  app.use('/api',async(req,res,next)=>{
    const hash=createHash('sha256').update(req.user.sub).digest('hex');
    // 이메일은 원문 대신 해시만 남긴다. 운영자가 이메일로 크레딧을 지급할 때 계정을 찾는 데만 쓴다.
    if(!userIds.has(hash)){const result=await pool.query('INSERT INTO users(id,google_sub_hash,email_hash) VALUES($1,$2,$3) ON CONFLICT (google_sub_hash) DO UPDATE SET email_hash=COALESCE(EXCLUDED.email_hash,users.email_hash) RETURNING id',[randomUUID(),hash,req.user.email?emailHash(req.user.email):null]);userIds.set(hash,result.rows[0].id);}
    req.userId=userIds.get(hash);next();
  });
  postgresPaperRoutes(app,pool,dataRoot);
  webCaptureRoutes(app,pool,dataRoot);
  referencePreviewRoutes(app,pool);
  catalogRoutes(app,pool);
  libraryGraphRoutes(app,pool);
  metadataRoutes(app,pool);
  postgresLibraryRoutes(app,pool,dataRoot);
  folderSuggestionRoutes(app,pool);
  linkRoutes(app,pool);
  postgresSummaryRoute(app,pool);
  postgresAiRoutes(app,pool);
  readingRoutes(app,pool,dataRoot);
  userRoutes(app,pool,{dataRoot,onAccountDeleted:subHash=>userIds.delete(subHash)});
  app.use((err,req,res,next)=>{console.error('request failed:',err.code||err.name);res.status(err.code==='LIMIT_FILE_SIZE'?413:400).json({error:err.code==='LIMIT_FILE_SIZE'?'파일 크기는 100MB 이하여야 합니다.':'요청을 처리하지 못했습니다.'});});
  // 계정을 지우면 이 프로세스의 계정 ID 캐시에서도 뺀다. 같은 Google 계정으로 다시 로그인하면 새 계정을 만든다.
  return {app,pool,forgetUser:subHash=>userIds.delete(subHash)};
}
