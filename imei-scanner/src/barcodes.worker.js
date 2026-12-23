import { prepareZXingModule, readBarcodes } from 'zxing-wasm/reader';

let wasmUrl;
self.onmessage = async ({ data }) => {
  try {
    if (!wasmUrl) {
      wasmUrl = data.wasm;
      prepareZXingModule({ overrides: { locateFile: () => wasmUrl } });
    }
    const results = await readBarcodes(data.frame, {
      formats: ['Code128', 'Code39', 'ITF', 'QRCode', 'DataMatrix', 'PDF417', 'Code93'],
      maxNumberOfSymbols: 16, tryHarder: true
    });
    self.postMessage({ values: results.map(result => result.text) });
  } catch {
    self.postMessage({ error: 'Barcode reader unavailable. Retry, read printed text, or enter the IMEI.' });
  }
};
