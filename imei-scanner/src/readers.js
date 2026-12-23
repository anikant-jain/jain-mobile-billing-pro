import { extractCandidates } from './imei.js';

const nativeFormats = ['code_128', 'code_39', 'code_93', 'itf', 'qr_code', 'data_matrix', 'pdf417'];

async function nativeReader() {
  try {
    const supported = await BarcodeDetector.getSupportedFormats();
    const formats = nativeFormats.filter(format => supported.includes(format));
    if (formats.length) return new BarcodeDetector({ formats });
  } catch { /* The local WASM reader covers unsupported browsers. */ }
  return null;
}

export function createReaders(assetBase) {
  const base = new URL(assetBase, location.href);
  if (base.origin !== location.origin) throw new Error('Scanner assets must be hosted on the same origin.');
  const asset = name => new URL(name, base).href;
  const native = nativeReader();
  let decoder, pending, ocr, disposed = false;
  let cancelRecognition;
  const closed = new Promise(resolve => { cancelRecognition = () => resolve([]); });

  async function barcodes(canvas, fullScan = false) {
    const detector = await native;
    let results = [];
    if (detector) {
      try { results = (await detector.detect(canvas)).flatMap(r => extractCandidates(r.rawValue)); }
      catch { /* Some browsers expose a detector that cannot read this frame. */ }
    }
    if (disposed || (results.length && !fullScan)) return results;
    if (!decoder) decoder = new Worker(new URL('./barcodes.worker.js', import.meta.url), { type: 'module' });
    const frame = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height);
    const values = await new Promise((resolve, reject) => {
      pending = reject;
      decoder.onmessage = ({ data }) => {
        pending = null;
        if (data.error) reject(new Error(data.error));
        else resolve(data.values);
      };
      decoder.onerror = () => {
        pending = null;
        decoder.terminate();
        decoder = null;
        reject(new Error('Could not load the barcode reader.'));
      };
      decoder.postMessage({ frame, wasm: asset('zxing_reader.wasm') }, [frame.data.buffer]);
    });
    return [...results, ...values.flatMap(extractCandidates)];
  }

  async function printed(canvas) {
    if (!ocr) {
      const { createWorker, OEM, PSM } = await import('tesseract.js');
      if (disposed) return [];
      ocr = createWorker('eng', OEM.LSTM_ONLY, {
        workerPath: asset('worker.min.js'), corePath: base.href.replace(/\/$/, ''),
        langPath: base.href, workerBlobURL: false, cacheMethod: 'none',
        errorHandler: () => {} // Recognition errors are handled by the caller.
      });
      const worker = await ocr;
      if (disposed) return [];
      await worker.setParameters({ tessedit_pageseg_mode: PSM.SPARSE_TEXT });
    }
    const worker = await ocr;
    if (disposed) return [];
    const { data } = await worker.recognize(canvas);
    return extractCandidates(data.text);
  }

  return { barcodes, printed: canvas => Promise.race([printed(canvas), closed]), close() {
    disposed = true;
    cancelRecognition();
    decoder?.terminate();
    pending?.(new Error('Scanner closed.'));
    ocr?.then(worker => worker.terminate()).catch(() => {});
  } };
}
