import { createReaders } from './readers.js';
import { confirmImeis } from './imei.js';
import './scanner.css';

function snapshot(source, width, height, limit) {
  if (!width || !height) throw new Error('The camera is starting. Try again in a moment.');
  const scale = Math.min(1, limit / Math.max(width, height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(width * scale));
  canvas.height = Math.max(1, Math.round(height * scale));
  canvas.getContext('2d', { willReadFrequently: true }).drawImage(source, 0, 0, canvas.width, canvas.height);
  return canvas;
}

async function uploadedFrame(file) {
  if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type) || file.size > 16 * 1024 * 1024) {
    throw new Error('Choose a JPEG, PNG, or WebP image under 16 MB.');
  }
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    return snapshot(img, img.naturalWidth, img.naturalHeight, 2400);
  } finally { URL.revokeObjectURL(url); }
}

// Invoke from a user gesture. An AbortSignal lets a host cancel on navigation.
export function scanImei({ assetBase = '/imei-assets/', signal } = {}) {
  if (signal?.aborted) return Promise.resolve(null);
  const dialog = document.createElement('dialog');
  dialog.className = 'jm-imei';
  dialog.setAttribute('aria-label', 'Scan IMEI');
  dialog.innerHTML = `
    <header><h2>Scan IMEI</h2><button type="button" data-close aria-label="Close scanner">Close</button></header>
    <div class="jm-body">
      <section data-acquire>
        <div class="jm-camera"><video playsinline muted autoplay></video><div class="jm-frame"></div></div>
        <p>Centre one phone label in the frame. Hold steady and keep all digits in view.</p>
        <div class="jm-actions">
          <button type="button" data-capture class="jm-primary" disabled>Capture label</button>
          <button type="button" data-switch hidden>Switch camera</button>
          <button type="button" data-torch aria-pressed="false" hidden>Torch</button>
          <button type="button" data-retry hidden>Retry camera</button>
          <button type="button" data-upload>Upload image</button>
          <button type="button" data-manual>Enter manually</button>
          <input hidden type="file" accept="image/jpeg,image/png,image/webp">
        </div>
      </section>
      <section data-review hidden>
        <h3>Review IMEI numbers</h3>
        <p>Compare each digit and SIM slot with the label before confirming.</p>
        <div data-options></div>
        <label>IMEI 1<input type="text" inputmode="numeric" autocomplete="off" data-first></label>
        <label>IMEI 2 (optional)<input type="text" inputmode="numeric" autocomplete="off" data-second></label>
        <div class="jm-actions"><button type="button" class="jm-primary" data-confirm>Confirm IMEI</button>
        <button type="button" data-again>Scan again</button></div>
      </section>
      <p role="status" aria-live="polite" data-status></p>
    </div>`;
  const find = selector => dialog.querySelector(selector);
  const el = name => find('[data-' + name + ']');
  const video = find('video');
  const status = text => { el('status').textContent = text; };
  const media = navigator.mediaDevices;
  let stream, readers, timer, generation = 0, busy = false, done = false;
  let cameras = [];
  let resolveResult;
  const result = new Promise(resolve => { resolveResult = resolve; });

  function stop() {
    generation++;
    clearTimeout(timer);
    stream?.getTracks().forEach(track => track.stop());
    stream = null;
    video.srcObject = null;
    readers?.close();
    readers = null;
    busy = false;
    el('capture').disabled = true;
    el('torch').hidden = el('switch').hidden = true;
    el('torch').setAttribute('aria-pressed', 'false');
  }

  function finish(value = null) {
    if (done) return;
    done = true;
    stop();
    signal?.removeEventListener('abort', abort);
    window.removeEventListener('pagehide', abort);
    document.removeEventListener('visibilitychange', onVisibility);
    dialog.close();
    dialog.remove();
    resolveResult(value);
  }
  const abort = () => finish();
  function onVisibility() {
    if (document.hidden && !el('acquire').hidden) {
      stop();
      el('retry').hidden = false;
      status('Camera paused. Tap Retry camera to resume.');
    }
  }

  function review(candidates, message = '') {
    stop();
    el('acquire').hidden = true;
    el('review').hidden = false;
    el('options').replaceChildren();
    const unique = [...new Set(candidates.map(c => c.value))];
    const slots = [el('first'), el('second')];
    slots.forEach(input => { input.value = ''; input.removeAttribute('aria-invalid'); });
    // Labels take precedence over decoder order. Ambiguous labels require a choice.
    const ambiguous = [1, 2].some(n => new Set(candidates.filter(c => c.slot === n).map(c => c.value)).size > 1)
      || unique.some(v => new Set(candidates.filter(c => c.value === v && c.slot).map(c => c.slot)).size > 1);
    if (unique.length <= 2 && !ambiguous) {
      for (const { value, slot } of candidates) if (slot) slots[slot - 1].value = value;
      for (const value of unique) {
        if (!slots.some(input => input.value === value)) slots.find(input => !input.value).value = value;
      }
    } else {
      const note = document.createElement('p');
      note.textContent = 'Multiple labels found. Choose the numbers from one device.';
      el('options').append(note);
      for (const value of unique) {
        const row = document.createElement('div');
        row.className = 'jm-choice';
        row.append(value);
        slots.forEach((input, i) => {
          const button = document.createElement('button');
          button.textContent = 'Use as IMEI ' + (i + 1);
          button.onclick = () => { input.value = value; };
          row.append(button);
        });
        el('options').append(row);
      }
    }
    status(message);
    el('first').focus();
  }

  async function live(token) {
    if (generation !== token || !stream || busy) return;
    if (video.readyState >= 2) {
      busy = true;
      let frame;
      try {
        frame = snapshot(video, video.videoWidth, video.videoHeight, 1280);
        const hits = await readers.barcodes(frame);
        if (hits.length && token === generation) review(hits);
      } catch {
        if (token === generation) {
          status('Live barcode reading paused. Capture the label to read printed text.');
          return;
        }
      } finally {
        if (frame) frame.width = frame.height = 0;
        if (token === generation) busy = false;
      }
    }
    if (token === generation) timer = setTimeout(() => live(token), 750);
  }

  async function start(deviceId) {
    stop();
    el('acquire').hidden = false;
    el('review').hidden = el('retry').hidden = true;
    const token = generation;
    try {
      if (!window.isSecureContext) throw new Error('Open this page over HTTPS to use the camera.');
      if (!media?.getUserMedia) throw new Error('This browser could not open a camera. Upload an image or enter the IMEI.');
      status('Opening camera…');
      const next = await media.getUserMedia({ audio: false, video: {
        ...(deviceId ? { deviceId: { exact: deviceId } } : { facingMode: { ideal: 'environment' } }),
        width: { ideal: 1920 }, height: { ideal: 1080 }
      } });
      if (token !== generation) { next.getTracks().forEach(t => t.stop()); return; }
      stream = next;
      video.srcObject = stream;
      await video.play();
      if (token !== generation) return;
      const track = stream.getVideoTracks()[0];
      const caps = track.getCapabilities?.() || {};
      if (caps.focusMode?.includes('continuous')) {
        await track.applyConstraints({ advanced: [{ focusMode: 'continuous' }] }).catch(() => {});
      }
      const devices = (await media.enumerateDevices().catch(() => [])).filter(d => d.kind === 'videoinput');
      if (token !== generation) return;
      cameras = devices;
      el('torch').hidden = !caps.torch;
      el('switch').hidden = cameras.length < 2;
      el('capture').disabled = false;
      readers = createReaders(assetBase);
      status('Looking for barcodes. Capture the label to read printed numbers.');
      live(token);
    } catch (error) {
      if (token !== generation) return;
      stop();
      el('retry').hidden = false;
      const messages = {
        NotAllowedError: 'Camera access was denied. Allow camera access in browser settings, upload an image, or enter the IMEI.',
        NotFoundError: 'No camera found. Upload an image or enter the IMEI.',
        NotReadableError: 'Camera is busy. Close other camera apps and retry.'
      };
      status(messages[error.name] || error.message);
    }
  }

  async function capture(file) {
    let canvas;
    if (!file) {
      try { canvas = snapshot(video, video.videoWidth, video.videoHeight, 2400); }
      catch (error) { status(error.message); return; }
    }
    stop();
    const token = generation;
    el('retry').hidden = false;
    try {
      if (file) canvas = await uploadedFrame(file);
      if (token !== generation) return;
      readers = createReaders(assetBase);
      status('Reading barcodes and printed IMEIs on this device…');
      const decoded = await Promise.allSettled([readers.barcodes(canvas, true), readers.printed(canvas)]);
      if (token !== generation) return;
      const hits = decoded.flatMap(r => r.status === 'fulfilled' ? r.value : []);
      if (hits.length) review(hits);
      else if (decoded.some(r => r.status === 'rejected')) status('A reader could not finish. Retry the scan or enter the IMEI manually.');
      else status('No valid IMEI found. Improve the light, straighten the label, and retry or enter it manually.');
    } catch (error) {
      if (token === generation) status(error.message);
    } finally {
      if (canvas) canvas.width = canvas.height = 0;
      if (token === generation) { readers?.close(); readers = null; }
    }
  }

  el('close').onclick = abort;
  dialog.oncancel = event => { event.preventDefault(); finish(); };
  el('manual').onclick = () => review([]);
  el('again').onclick = el('retry').onclick = () => start();
  el('capture').onclick = () => capture();
  el('upload').onclick = () => find('[type=file]').click();
  find('[type=file]').onchange = event => {
    const file = event.target.files[0];
    event.target.value = '';
    if (file) capture(file);
  };
  el('switch').onclick = () => {
    const id = stream?.getVideoTracks()[0]?.getSettings().deviceId;
    start(cameras[(cameras.findIndex(d => d.deviceId === id) + 1) % cameras.length]?.deviceId);
  };
  el('torch').onclick = async () => {
    const token = generation;
    const enabled = el('torch').getAttribute('aria-pressed') !== 'true';
    try {
      await stream.getVideoTracks()[0].applyConstraints({ advanced: [{ torch: enabled }] });
      if (token === generation) el('torch').setAttribute('aria-pressed', String(enabled));
    } catch { if (token === generation) status('The camera could not change its torch setting.'); }
  };
  el('confirm').onclick = () => {
    try { finish(confirmImeis(el('first').value, el('second').value)); }
    catch (error) { status(error.message); }
  };
  signal?.addEventListener('abort', abort, { once: true });
  window.addEventListener('pagehide', abort);
  document.addEventListener('visibilitychange', onVisibility);
  document.body.append(dialog);
  dialog.showModal();
  start();
  return result;
}
