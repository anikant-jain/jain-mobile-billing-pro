import express from 'express';
import cookieParser from 'cookie-parser';
import helmet from 'helmet';
import path from 'node:path';
import {ZodError} from 'zod';
import {startDatabase} from './database.js';
import {initializeSetup,bindAuth} from './auth.js';
import {defaults} from './common.js';
import {routes} from './routes.js';
import {startQueue} from './queue.js';
import {personalRoutes} from './mydrive.js';
const port=Number(process.env.PORT||18742);
const origin=new URL(process.env.APP_ORIGIN||'http://127.0.0.1:'+port).origin;
const production=process.env.NODE_ENV==='production';
if(production&&!origin.startsWith('https://'))throw Error('APP_ORIGIN must use HTTPS in production.');
const stopDb=await startDatabase();
const {PrismaClient}=process.env.JM_HOSTED==='1'?await import('../hosted/generated/client/index.js'):await import('@prisma/client');
const db=new PrismaClient();
await db.$connect();
await db.shopSettings.upsert({where:{id:1},create:{data:defaults},update:{}});
await initializeSetup(db);
const app=express();app.disable('x-powered-by');
if(process.env.JM_HOSTED==='1')app.set('trust proxy',1);
app.use(helmet({strictTransportSecurity:production?undefined:false,contentSecurityPolicy:{directives:{'script-src':["'self'","'wasm-unsafe-eval'"],'img-src':["'self'",'data:','blob:'],'style-src':["'self'","'unsafe-inline'"],'worker-src':["'self'",'blob:'],'frame-src':["'self'",'blob:'],'frame-ancestors':["'self'"],'upgrade-insecure-requests':production?[]:null}},crossOriginEmbedderPolicy:false}));
app.use((req,res,next)=>{
 res.setHeader('Permissions-Policy','camera=(self), microphone=(), geolocation=()');
 if(req.path.startsWith('/api/')){res.setHeader('Cache-Control','no-store');if(!['HEAD','GET'].includes(req.method)&&(req.headers.origin!==origin||!req.is('application/json')))return res.status(403).json({error:'Request must originate from the billing application.'});}
 next();
});
app.use(express.json({limit:'1mb'}));app.use(cookieParser());
bindAuth(app,db);personalRoutes(app,db);const queue=startQueue(db);routes(app,db,queue);
app.use('/api',(req,res)=>res.status(404).json({error:'Unknown API route.'}));
app.use(express.static(path.resolve('dist')));app.get('/{*path}',(req,res)=>res.sendFile(path.resolve('dist/index.html')));
app.use((err,req,res,next)=>{
 let code=err.status||500;let msg=err.message;
 if(err instanceof ZodError){code=400;msg=err.issues.map(e=>e.path.join('.')+' '+e.message).join(' · ');}
 if(err.code==='P2002'){code=409;msg='A record with this identifier already exists. Check the IMEI, SKU or invoice number.';}
 if(err.code==='P2025'){code=404;msg='Record not found.';}
 if(code>=500){console.error('Request failed:',err.name,err.code||'',req.route?.path);msg='The request could not be completed. Check the server log and retry.';}
 res.status(code).json({error:msg});
});
const server=app.listen(port,process.env.BIND_HOST||'127.0.0.1',()=>console.log('Jain Mobile Billing Pro is ready at '+origin));
async function shutdown(){queue.stop();server.close(async()=>{await db.$disconnect();await stopDb();process.exit(0);});}
process.on('SIGINT',shutdown);process.on('SIGTERM',shutdown);
