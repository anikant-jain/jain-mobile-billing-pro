import { cp } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
const run = (args, cwd = '.') => execFileSync(process.execPath,args,{cwd,stdio:'inherit'});
run(['scripts/assets.js'],'imei-scanner');
run(['node_modules/vite/bin/vite.js','build']);
await cp('imei-scanner/public/imei-assets','dist/imei-assets',{recursive:true});
