import { existsSync,mkdirSync } from 'node:fs';
import path from 'node:path';
import pgClient from 'pg';
import {execFileSync} from 'node:child_process';
export async function startDatabase() {
 if(process.env.LOCAL_POSTGRES!=='1') return async()=>{};
 const {default:EmbeddedPostgres}=await import('embedded-postgres');
 const url=new URL(process.env.DATABASE_URL);
 if(url.hostname!=='127.0.0.1') throw Error('Local database must bind to loopback.');
 const dir=path.resolve(process.env.LOCAL_PG_DIR||'.local/postgres');
 mkdirSync(dir,{recursive:true});
 const probe=new pgClient.Client({connectionString:url.href,connectionTimeoutMillis:1500});
 try {
  await probe.connect();
  const result=await probe.query('SHOW data_directory');
  if(path.resolve(result.rows[0].data_directory)!==dir)throw Error('The local database port belongs to another PostgreSQL cluster.');
  return async()=>{};
 } catch(e) {if(e.code!=='ECONNREFUSED'&&e.message!=='timeout expired')throw e;} finally {await probe.end().catch(()=>{});}
 const pg=new EmbeddedPostgres({databaseDir:dir,user:url.username,password:decodeURIComponent(url.password),port:Number(url.port),persistent:true,authMethod:'scram-sha-256',postgresFlags:['-h','127.0.0.1'],autoRehydrateSymlinks:true,onLog:()=>{},onError:msg=>console.error(String(msg))});
 if(!existsSync(path.join(dir,'PG_VERSION'))) await pg.initialise();
 if(process.platform==='win32'){
  const ctl=path.resolve('node_modules/@embedded-postgres/windows-x64/native/bin/pg_ctl.exe');
  execFileSync(ctl,['start','-w','-t','120','-D',dir,'-l',path.join(path.dirname(dir),'postgres.log'),'-o','-h 127.0.0.1 -p '+Number(url.port)],{windowsHide:true,stdio:'inherit'});
  return async()=>{execFileSync(ctl,['stop','-w','-D',dir,'-m','fast'],{windowsHide:true,stdio:'inherit'});};
 }
 await pg.start();
 return ()=>pg.stop();
}
