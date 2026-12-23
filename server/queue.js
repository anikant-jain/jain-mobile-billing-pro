import {googleConfigured,syncGoogle} from './google.js';
import pg from 'pg';
import {sqliteMode} from './common.js';
export function startQueue(db){
 let busy=false,closed=false;
 async function run(){
  if(closed||busy||!googleConfigured())return;
  busy=true;let conn;let locked=false;
  try{
   const due=await db.googleSyncJob.findFirst({where:{status:{in:['pending','retry','running']},runAfter:{lte:new Date()}}});
   if(!due)return;
   if(!sqliteMode()){
    conn=new pg.Client({connectionString:process.env.DATABASE_URL});await conn.connect();
    locked=(await conn.query('SELECT pg_try_advisory_lock(78211937) AS ok')).rows[0].ok;if(!locked)return;
   }
   const batch=await db.googleSyncJob.findMany({where:{status:{in:['pending','retry','running']},runAfter:{lte:new Date()}},select:{id:true,attempts:true},take:1000});
   if(!batch.length)return;
   const where={id:{in:batch.map(j=>j.id)}};
   await db.googleSyncJob.updateMany({where,data:{status:'running',attempts:{increment:1}}});
   try{await syncGoogle(db);await db.googleSyncJob.updateMany({where,data:{status:'done',error:null}});}
   catch(e){await db.googleSyncJob.updateMany({where,data:{status:'retry',error:String(e.message).slice(0,500),runAfter:new Date(Date.now()+Math.min(3600000,30000*2**Math.min(7,batch[0].attempts)))}});}
  }catch(e){console.error('Sync worker:',e.code||e.name);}finally{if(conn)await conn.end().catch(()=>{});busy=false;}
 }
 const timer=setInterval(run,30000);timer.unref();return {run,stop(){closed=true;clearInterval(timer);}};
}
