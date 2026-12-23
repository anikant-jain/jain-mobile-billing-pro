import { mkdir, readdir, copyFile } from 'node:fs/promises';
import { basename, join } from 'node:path';

const dest = 'public/imei-assets';
await mkdir(dest, { recursive: true });
const core = 'node_modules/tesseract.js-core';
const files = [
  'node_modules/zxing-wasm/dist/reader/zxing_reader.wasm',
  'node_modules/tesseract.js/dist/worker.min.js',
  'node_modules/tesseract.js/dist/worker.min.js.LICENSE.txt',
  'node_modules/@tesseract.js-data/eng/4.0.0_best_int/eng.traineddata.gz',
  ...(await readdir(core)).filter(name => name.endsWith('-lstm.wasm.js')).map(name => join(core, name))
];
for (const file of files) {
  await copyFile(file, join(dest, basename(file)));
}
