import {mkdirSync,readFileSync,readdirSync} from 'node:fs';
import {resolve, join} from 'node:path';
import {DatabaseSync} from 'node:sqlite';

if (!process.env.DATA_DIR) throw new Error('A persistent DATA_DIR is required for the hosted billing app.');
const state = resolve(process.env.DATA_DIR);
mkdirSync(state, {recursive:true, mode:0o700});
const databaseFile=join(state,'jain-billing.db');
Object.assign(process.env, {
  JM_HOSTED: '1',
  JM_STATE_DIR: state,
  DATABASE_URL: 'file:' + databaseFile.replace(/\\/g,'/'),
  LOCAL_POSTGRES: '0',
  BIND_HOST: process.env.BIND_HOST || '0.0.0.0',
  APP_ORIGIN: process.env.APP_ORIGIN || 'https://'+process.env.APP_NAME+'.embarko.app',
  NODE_ENV: process.env.JM_HOSTED_TEST === '1'?'test':'production'
});
const sql=new DatabaseSync(databaseFile);
try {
  sql.exec('PRAGMA journal_mode=WAL; PRAGMA busy_timeout=5000;');
  sql.exec('CREATE TABLE IF NOT EXISTS jm_schema_migrations (name TEXT PRIMARY KEY)');
  const folder=new URL('../hosted/prisma/migrations/',import.meta.url);
  const migrations=readdirSync(folder,{withFileTypes:true}).filter(entry=>entry.isDirectory()).map(entry=>entry.name).sort();
  for(const migration of migrations){
    sql.exec('BEGIN IMMEDIATE');
    try{
      if(!sql.prepare('SELECT 1 FROM jm_schema_migrations WHERE name=?').get(migration)){
        sql.exec(readFileSync(new URL(migration+'/migration.sql',folder),'utf8'));
        sql.prepare('INSERT INTO jm_schema_migrations(name) VALUES (?)').run(migration);
      }
      sql.exec('COMMIT');
    }catch(error){sql.exec('ROLLBACK');throw error;}
  }
} finally {sql.close();}
await import('../server/index.js');
