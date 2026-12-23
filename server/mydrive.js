import {createHash,randomBytes} from 'node:crypto';
import {existsSync} from 'node:fs';
import {readFile,writeFile,mkdir,rename} from 'node:fs/promises';
import path from 'node:path';
const email=process.env.GOOGLE_PERSONAL_EMAIL?.trim().toLowerCase();
const store=path.join(process.env.JM_STATE_DIR||'.local','my-drive.json');
const scope='openid email https://www.googleapis.com/auth/drive.file';
const endpoint='https://oauth2.googleapis.com/token';
export const personalConnected=(env=process.env)=>env===process.env&&existsSync(store);
async function exchange(values){
 const r=await fetch(endpoint,{method:'POST',body:new URLSearchParams(values),signal:AbortSignal.timeout(20000)});
 if(!r.ok)throw Error('Google sign-in failed. Check the OAuth client and reconnect your account.');
 return r.json();
}
export async function refreshPersonal(){
 const credentials=JSON.parse(await readFile(store,'utf8'));
 return exchange({...credentials,grant_type:'refresh_token'});
}
export function personalRoutes(app,db){
 const origin=process.env.APP_ORIGIN||'http://127.0.0.1:18742';
 const defaultRedirect=origin+'/google/callback';
 const homeRedirect=origin+'/';
 let pending;
 app.post('/api/my-drive/connect',(req,res)=>{
  if(!email)return res.status(409).json({error:'Set GOOGLE_PERSONAL_EMAIL on the server before connecting My Drive.'});
  const {client_id,client_secret,redirect_uris}=req.body.web||{};
  if(typeof client_id!=='string'||!client_id.endsWith('.apps.googleusercontent.com')||typeof client_secret!=='string'||!client_secret)return res.status(400).json({error:'Select the downloaded Web application OAuth client JSON.'});
  const state=randomBytes(32).toString('hex'),verifier=randomBytes(48).toString('base64url');
  const registered=Array.isArray(redirect_uris)?redirect_uris:[];
  const redirect=registered.includes(homeRedirect)&&!registered.includes(defaultRedirect)?homeRedirect:defaultRedirect;
  const cookiePath=new URL(redirect).pathname;
  pending={state,verifier,session:req.session.id,expires:Date.now()+600000,client_id,client_secret,redirect,cookiePath};
  res.cookie('jm_google_state',state,{httpOnly:true,sameSite:'lax',secure:origin.startsWith('https:'),path:cookiePath,maxAge:600000});
  const query=new URLSearchParams({client_id,redirect_uri:redirect,response_type:'code',scope,state,access_type:'offline',prompt:'consent select_account',login_hint:email,code_challenge_method:'S256',code_challenge:createHash('sha256').update(verifier).digest('base64url')});
  res.json({data:'https://accounts.google.com/o/oauth2/v2/auth?'+query});
 });
 async function callback(req,res){
  res.set('Cache-Control','no-store');const flow=pending;
  if(!flow||req.path!==flow.cookiePath||flow.expires<Date.now()||req.query.state!==flow.state||req.cookies.jm_google_state!==flow.state)return res.status(400).send('Authorization expired. Return to Google Sync and try again.');
  pending=null;res.clearCookie('jm_google_state',{path:flow.cookiePath});
  const owner=await db.session.findUnique({where:{id:flow.session}});
  if(!owner||owner.expires<=new Date()||!req.query.code)return res.status(403).send('Connection cancelled. Return to Google Sync.');
  const {client_id,client_secret,redirect}=flow;
  const t=await exchange({client_id,client_secret,redirect_uri:redirect,code:req.query.code,code_verifier:flow.verifier,grant_type:'authorization_code'});
  const user=await fetch('https://openidconnect.googleapis.com/v1/userinfo',{headers:{Authorization:'Bearer '+t.access_token},signal:AbortSignal.timeout(20000)});
  const who=await user.json();
  if(!user.ok||who.email?.toLowerCase()!==email||who.email_verified!==true||!t.refresh_token||!t.scope?.split(' ').includes('https://www.googleapis.com/auth/drive.file'))return res.status(403).send('Select the configured Google account and approve access to app-created files.');
  await mkdir(path.dirname(store),{recursive:true});
  const temp=store+'.'+randomBytes(8).toString('hex');
  await writeFile(temp,JSON.stringify({client_id,client_secret,refresh_token:t.refresh_token}),{mode:0o600,flag:'wx'});await rename(temp,store);
  await db.googleSyncJob.create({data:{}});res.redirect('/#Google%20Sync');
 }
 app.get('/google/callback',callback);
 app.get('/',(req,res,next)=>{
  if(typeof req.query.state==='string'&&(req.query.code||req.query.error))return callback(req,res);
  next();
 });
}
