import express from 'express';
import { createHash } from 'node:crypto';
import { resolve } from 'node:path';
import { createLibraryApp } from './library-app.js';
import { authRoutes } from './auth.js';
import { createSharedLibrary } from './shared-library.js';

export function createApp({authOptions,dataRoot=resolve('.data')}={}) {
const app=express();
app.use((req,res,next)=>{const origin=req.get('origin');if(!['localhost','127.0.0.1',process.env.PUBLIC_HOST,process.env.INTERNAL_HOST].includes(req.hostname)||(origin && origin!=='http://127.0.0.1:5173' && origin!==`http://127.0.0.1:${Number(process.env.PORT)||3001}` && origin!==process.env.PUBLIC_ORIGIN))return res.sendStatus(403);next()});
if(process.env.PUBLIC_ORIGIN)app.set('trust proxy',1);
const requireUser=authRoutes(app,authOptions);
const libraries=new Map();
const shared=createSharedLibrary(resolve(dataRoot,'shared'));
app.use('/api',requireUser);
app.use(express.static(resolve('dist')));
app.get('/{*path}',(req,res,next)=>{if(req.path.startsWith('/api/'))return next();res.sendFile(resolve('dist/index.html'))});
app.use((req,res,next)=>{
 if(!req.path.startsWith('/api/'))return res.sendStatus(404);
 const key=createHash('sha256').update(req.user.sub).digest('hex');
 if(!libraries.has(key))libraries.set(key,createLibraryApp(resolve(dataRoot,'users',key),shared));
 libraries.get(key)(req,res,next);
});
return app;
}
