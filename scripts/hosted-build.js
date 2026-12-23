import {execFileSync} from 'node:child_process';
const run = (args, env = process.env) => execFileSync(process.execPath, args, {stdio:'inherit', env});
run([process.env.npm_execpath, '--prefix', 'imei-scanner', 'ci', '--omit=dev']);
run(['node_modules/prisma/build/index.js', 'generate', '--schema', 'hosted/prisma/schema.prisma'], {
  ...process.env, DATABASE_URL:'file:./build.db'
});
run(['scripts/build.js']);
