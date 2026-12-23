import {randomBytes} from 'node:crypto';
import {existsSync, mkdirSync, readFileSync, writeFileSync} from 'node:fs';
import {join, resolve} from 'node:path';

const host = '127.0.0.1';
const port = Number(process.env.PORT || 18742);
if (!Number.isInteger(port) || port < 1 || port > 65535) {
  throw new Error('PORT must be a number from 1 to 65535.');
}

const state = resolve(process.env.DATA_DIR || '.local');
const setupFile = join(state, 'owner-setup.key');
mkdirSync(state, {recursive: true, mode: 0o700});
if (!existsSync(setupFile)) {
  try {
    writeFileSync(setupFile, randomBytes(32).toString('base64url'), {flag: 'wx', mode: 0o600});
  } catch (error) {
    if (error.code !== 'EEXIST') throw error;
  }
}

Object.assign(process.env, {
  DATA_DIR: state,
  PORT: String(port),
  BIND_HOST: host,
  APP_ORIGIN: `http://${host}:${port}`,
  JM_HOSTED_TEST: '1',
  JM_OWNER_SETUP_KEY: readFileSync(setupFile, 'utf8').trim()
});

console.log(`For first-time owner setup, read the key in ${setupFile}.`);
await import('./hosted-start.js');
