import test from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync, verify } from 'node:crypto';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { googleConfigured, syncGoogle } from '../server/google.js';

const template = '{{INVOICE_NUMBER}} {{CUSTOMER_NAME}}\n{{ITEMS}}\n{{TOTAL}}';
const fixture = () => {
  const date = new Date('2026-11-20T04:00:00Z');
  const invoice = { id: 'sale-1', number: 'TEST-1', date, taxMode: 'none', status: 'finalized',
    shop: { name: 'Test shop' }, customerInfo: { name: '=TEST {{TOTAL}}' },
    totals: { total: 10000, subtotal: 10000, tax: 0, cost: 5000, discount: 0 }, payments: [],
    items: [{ id: 'line-1', description: 'Test mobile', quantity: 1, unitPrice: 10000,
      discount: 0, tax: 0, total: 10000, kind: 'device', snapshot: { details: 'IMEI 1: 490154203237518' } }] };
  const tables = { invoice: [invoice], customer: [{ id: 'customer-1', name: '=TEST {{TOTAL}}' }],
    device: [], product: [], repairJob: [], payment: [], expense: [], inventoryTransaction: [], googleSyncJob: [], supplier: [] };
  const db = { $transaction: promises => Promise.all(promises),
    shopSettings: { findUnique: async () => ({ id: 1, data: invoice.shop }) } };
  for (const [name, rows] of Object.entries(tables)) db[name] = { findMany: async () => structuredClone(rows) };
  db.invoice.update = async ({ data }) => Object.assign(invoice, data);
  return { db, invoice };
};

async function fakeGoogle(t) {
  const dir = await mkdtemp(join(tmpdir(), 'jm-google-test-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const credentials = join(dir, 'service.json');
  await writeFile(credentials, JSON.stringify({ type: 'service_account', client_email: 'example@test.invalid',
    private_key: privateKey.export({ type: 'pkcs8', format: 'pem' }) }));
  const env = { GOOGLE_APPLICATION_CREDENTIALS: credentials, GOOGLE_DRIVE_FOLDER_ID: 'root', GOOGLE_DOC_TEMPLATE_ID: 'template' };
  const state = { files: [], tabs: [], writes: [], docBodies: {}, markers: {}, uploads: [], rejectDocs: true, public: false };
  const ok = data => Response.json(data);
  t.mock.method(globalThis, 'fetch', async (input, options = {}) => {
    const u = new URL(input), path = u.pathname;
    if (u.hostname === 'oauth2.googleapis.com') {
      const [header, claim, signature] = options.body.get('assertion').split('.');
      assert.ok(verify('RSA-SHA256', Buffer.from(header + '.' + claim), publicKey, Buffer.from(signature, 'base64url')));
      assert.equal(JSON.parse(Buffer.from(claim, 'base64url')).aud, 'https://oauth2.googleapis.com/token');
      return ok({ access_token: 'test-only', expires_in: 3600 });
    }
    assert.equal(options.headers.Authorization, 'Bearer test-only');
    if (path === '/drive/v3/files/root') return ok({ id: 'root', driveId: 'shared', mimeType: 'application/vnd.google-apps.folder' });
    if (path.endsWith('/permissions')) return ok({ permissions: [{ type: state.public ? 'anyone' : 'user' }] });
    if (path === '/v1/documents/template') return ok({ body: { content: [{ textRun: { content: template } }] } });
    if (path === '/drive/v3/files' && !options.method) {
      const parent = u.searchParams.get('q').split("'")[1];
      return ok({ files: state.files.filter(f => f.parents[0] === parent) });
    }
    if (path.startsWith('/drive/v3/files') && options.method === 'POST') {
      const body = { ...JSON.parse(options.body), id: 'file-' + (state.files.length + 1) };
      if (path.endsWith('/copy')) {
        body.mimeType = 'application/vnd.google-apps.document';
        state.docBodies[body.id] = template;
      }
      state.files.push(body);
      return ok(body);
    }
    if (u.hostname === 'docs.googleapis.com' && !options.method) {
      return ok({ revisionId: 'v-test', namedRanges: state.markers[path.split('/').pop()] || {} });
    }
    if (u.hostname === 'docs.googleapis.com' && path.endsWith(':batchUpdate')) {
      if (state.rejectDocs) return Response.json({ error: { status: 'UNAVAILABLE' } }, { status: 503 });
      const id = path.split('/').pop().split(':')[0];
      for (const { replaceAllText, createNamedRange } of JSON.parse(options.body).requests) {
        if (createNamedRange) state.markers[id] = { [createNamedRange.name]: { namedRanges: [] } };
        else state.docBodies[id] = state.docBodies[id].replaceAll(replaceAllText.containsText.text, () => replaceAllText.replaceText);
      }
      if (state.loseResponse) throw new Error('Simulated lost response');
      return ok({});
    }
    if (options.method === 'PATCH') {
      const file = state.files.find(f => f.id === path.split('/').pop());
      if (path.startsWith('/upload')) {
        const multipart = options.body.toString();
        const chunks = multipart.split('\r\n\r\n');
        Object.assign(file, JSON.parse(chunks[1].split('\r\n')[0]));
        state.uploads.push({ id: file.id, body: chunks.slice(2).join('\r\n\r\n') });
      } else Object.assign(file, JSON.parse(options.body));
      return ok({ id: file.id });
    }
    if (u.hostname === 'sheets.googleapis.com') {
      if (!options.method) return ok({ sheets: state.tabs.map(properties => ({ properties })) });
      const { requests } = JSON.parse(options.body);
      if (requests[0].addSheet) {
        const properties = { ...requests[0].addSheet.properties, sheetId: state.tabs.length + 1 };
        state.tabs.push(properties);
        return ok({ replies: [{ addSheet: { properties } }] });
      }
      state.writes.push(...requests);
      return ok({ replies: [] });
    }
    throw new Error('Unexpected test route ' + u.hostname + path);
  });
  return { env, state };
}

test('unconfigured Google sync reports disconnection before touching the network', async () => {
  assert.equal(googleConfigured({}), false);
  await assert.rejects(syncGoogle({}, { env: {} }), /disconnected/);
});

test('a public Drive destination blocks writes before business records are read', async t => {
  const { env, state } = await fakeGoogle(t);
  state.public = true;
  await assert.rejects(syncGoogle({}, { env }), /Restrict access/i);
  assert.equal(state.files.length, 0);
});

test('interrupted Docs merge retries one copy, reconciles typed cells, uploads PDF and preserves owner edits', async t => {
  const { env, state } = await fakeGoogle(t);
  const { db, invoice } = fixture();
  let rendered = 0;
  const options = { env, renderPdf: async view => {
    assert.equal(view.items[0].details, 'IMEI 1: 490154203237518');
    rendered++;
    return Buffer.from('%PDF-test');
  } };
  await assert.rejects(syncGoogle(db, options), /HTTP 503/);
  assert.equal(invoice.totals.total, 10000);
  assert.equal(invoice.docUrl, undefined);
  state.rejectDocs = false;
  state.loseResponse = true;
  await assert.rejects(syncGoogle(db, options), /lost response/);
  state.loseResponse = false;
  const result = await syncGoogle(db, options);
  assert.equal(result.invoiceCount, 1);
  const docId = new URL(invoice.docUrl).pathname.split('/')[3];
  assert.ok(state.docBodies[docId].includes('=TEST {{TOTAL}}'));
  assert.ok(state.docBodies[docId].includes('IMEI 1: 490154203237518'));
  assert.ok(invoice.pdfUrl);
  assert.ok(state.uploads.some(file => file.body.includes('%PDF-test')));
  const names = state.tabs.map(tab => tab.title);
  for (const tab of ['Invoices', 'Invoice Items', 'Customers', 'Monthly Sales Summary', 'Sync Logs', 'Mobile Devices']) assert.ok(names.includes(tab));
  assert.ok(JSON.stringify(state.writes).includes('"stringValue":"=TEST {{TOTAL}}"'));
  assert.ok(!JSON.stringify(state.writes).includes('formulaValue'));
  const files = state.files.length;
  state.docBodies[docId] += ' Owner correction';
  await syncGoogle(db, options);
  assert.equal(state.files.length, files);
  assert.ok(state.docBodies[docId].endsWith(' Owner correction'));
  assert.equal(rendered, 1);
  invoice.payments.push({ id: 'partial', amount: 1000, date: new Date() });
  await syncGoogle(db, options);
  assert.equal(rendered, 2);
  assert.equal(state.files.length, files);
});
