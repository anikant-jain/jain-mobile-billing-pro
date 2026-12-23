import bcrypt from 'bcryptjs';
import {randomBytes,createHash,timingSafeEqual} from 'node:crypto';
import {mkdirSync,readFileSync,writeFileSync,existsSync,unlinkSync} from 'node:fs';
import {rateLimit} from 'express-rate-limit';
import path from 'node:path';
import {z} from 'zod';
import {audit,fail} from './common.js';
const hash=s=>createHash('sha256').update(s).digest('hex');
const password=z.string().min(12).refine(v=>Buffer.byteLength(v)<=72,'Use a password of at most 72 bytes.');
const username=z.string().trim().min(3).max(100).transform(v=>v.toLowerCase());
const ownerInput=z.object({username,password});
const ownerState=process.env.JM_STATE_DIR||'.local';
const tokenFile=path.join(ownerState,'owner-setup.key');
export async function initializeSetup(db) {
 if(await db.adminUser.count()||process.env.JM_HOSTED==='1')return;
 mkdirSync(ownerState,{recursive:true});
 if(!existsSync(tokenFile))writeFileSync(tokenFile,randomBytes(32).toString('base64url'),{flag:'wx',mode:0o600});
}
export function bindAuth(app,db){
 const limit=rateLimit({windowMs:15*60*1000,limit:15,standardHeaders:'draft-7',legacyHeaders:false,message:{error:'Too many attempts. Try again in 15 minutes.'}});
 const cookie={httpOnly:true,secure:process.env.NODE_ENV==='production',sameSite:'strict',path:'/'};
 const issue=async(res,id)=>{
  const token=randomBytes(32).toString('base64url');
  await db.session.create({data:{id:hash(token),adminId:id,expires:new Date(Date.now()+12*3600000)}});
  res.cookie('jm_session',token,{...cookie,maxAge:12*3600000});
 };
 app.get('/api/auth/status',async(req,res)=>{res.json({data:{setup:!(await db.adminUser.count())}});});
 app.post('/api/auth/setup',limit,async(req,res)=>{
  const hosted=process.env.JM_HOSTED==='1';
  const expected=hosted?process.env.JM_OWNER_SETUP_KEY:existsSync(tokenFile)?readFileSync(tokenFile,'utf8').trim():null;
  if(await db.adminUser.count()||!expected)fail('Initial setup is closed.',403);
  const supplied=String(req.body.token||'');
  if(!timingSafeEqual(Buffer.from(hash(supplied)),Buffer.from(hash(expected))))fail('Check your server setup key.',403);
  const u=ownerInput.parse(req.body);const user=await db.adminUser.create({data:{id:1,username:u.username,passwordHash:await bcrypt.hash(u.password,12)}});
  if(!hosted)unlinkSync(tokenFile);
  await audit(db,'owner initialized',String(user.id));await issue(res,user.id);res.json({data:{username:user.username}});
 });
 app.post('/api/auth/login',limit,async(req,res)=>{
  const user=await db.adminUser.findUnique({where:{id:1}});
  const ok=user&&await bcrypt.compare(String(req.body.password||''),user.passwordHash);
  if(!ok||user.username!==String(req.body.username||'').trim().toLowerCase()){await audit(db,'login rejected','owner');fail('Incorrect username or password.',401);}
  await issue(res,user.id);await audit(db,'login','owner');res.json({data:{username:user.username}});
 });
 app.use('/api',async(req,res,next)=>{
  const token=req.cookies.jm_session;const session=token&&await db.session.findUnique({where:{id:hash(token)},include:{admin:{select:{username:true}}}});
  if(!session||session.expires<=new Date())fail('Sign in to continue.',401);
  req.session=session;next();
 });
 app.get('/api/auth/me',(req,res)=>res.json({data:{username:req.session.admin.username}}));
 app.post('/api/auth/logout',async(req,res)=>{await db.session.deleteMany({where:{id:req.session.id}});res.clearCookie('jm_session',cookie);res.json({data:true});});
 app.post('/api/auth/password',limit,async(req,res)=>{
  const user=await db.adminUser.findUnique({where:{id:1}});
  if(!await bcrypt.compare(String(req.body.current||''),user.passwordHash))fail('Current password is incorrect.',400);
  const passwordHash=await bcrypt.hash(password.parse(req.body.password),12);
  await db.$transaction([db.adminUser.update({where:{id:1},data:{passwordHash}}),db.session.deleteMany({}),db.auditLog.create({data:{action:'password changed',entity:'owner'}})]);
  await issue(res,1);res.json({data:true});
 });
}
