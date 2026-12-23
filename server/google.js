import { createHash, createSign, randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { shopDate, summarize } from './reports.js';
import { includeInvoice, invoiceView, consistentRead } from './common.js';
import { personalConnected,refreshPersonal } from './mydrive.js';

const DRIVE = 'https://www.googleapis.com/drive/v3';
const UPLOAD = 'https://www.googleapis.com/upload/drive/v3/files';
const SHEETS = 'https://sheets.googleapis.com/v4/spreadsheets';
const DOCS = 'https://docs.googleapis.com/v1/documents';
const TOKEN = 'https://oauth2.googleapis.com/token';
const FOLDER = 'application/vnd.google-apps.folder';
const SPREADSHEET = 'application/vnd.google-apps.spreadsheet';
const DOCUMENT = 'application/vnd.google-apps.document';
const fileFields = 'id,name,mimeType,driveId,parents,appProperties,trashed';

export function googleConfigured(env = process.env) {
  return personalConnected(env)||Boolean(env.GOOGLE_APPLICATION_CREDENTIALS && env.GOOGLE_DRIVE_FOLDER_ID && env.GOOGLE_DOC_TEMPLATE_ID);
}

function googleId(value) {
  if (!/^[\w-]+$/.test(value)) throw new Error('A configured Google file ID is invalid. Use the file ID from its URL.');
  return value;
}

function withQuery(base, params) {
  const url = new URL(base);
  for (const [key, value] of Object.entries(params)) if (value !== undefined) url.searchParams.set(key, value);
  return url.href;
}

function json(method, body) {
  return { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) };
}

async function client(env) {
  let key;
  const personal=personalConnected(env);
  try { if(!personal)key = JSON.parse(await readFile(env.GOOGLE_APPLICATION_CREDENTIALS, 'utf8')); }
  catch { throw new Error('Cannot read the Google service account JSON file on the server.'); }
  if (!personal&&(key.type !== 'service_account' || !key.client_email || !key.private_key)) throw new Error('Invalid service account credentials.');
  let currentToken, expires = 0;
  async function token() {
    const now = Math.floor(Date.now() / 1000);
    if (expires > now + 60) return currentToken;
    if(personal){const t=await refreshPersonal();currentToken=t.access_token;expires=now+Number(t.expires_in);return currentToken;}
    const enc = value => Buffer.from(JSON.stringify(value)).toString('base64url');
    const unsigned = enc({ alg: 'RS256', typ: 'JWT', kid: key.private_key_id }) + '.' + enc({
      iss: key.client_email, scope: 'https://www.googleapis.com/auth/drive',
      aud: TOKEN, iat: now, exp: now + 3500
    });
    const signature = createSign('RSA-SHA256').update(unsigned).sign(key.private_key, 'base64url');
    const result = await fetch(TOKEN, { method: 'POST', redirect: 'error', signal: AbortSignal.timeout(30000),
      body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion: unsigned + '.' + signature }) });
    if (!result.ok) throw new Error('Google service account sign-in failed (HTTP ' + result.status + '). Check the key and server clock.');
    const data = await result.json();
    currentToken = data.access_token;
    expires = now + Number(data.expires_in);
    return currentToken;
  }
  return async (url, options = {}) => {
    const res = await fetch(url, { ...options, redirect: 'error', signal: AbortSignal.timeout(90000),
      headers: { ...options.headers, Authorization: 'Bearer ' + await token() } });
    if (!res.ok) {
      const body = await res.json().catch(() => ({}));
      // Do not persist request bodies, customer data, credential paths or tokens in queue logs.
      const reason = String(body.error?.errors?.[0]?.reason || body.error?.status || '').replace(/[^a-zA-Z0-9_]/g, '').slice(0, 64);
      throw new Error('Google ' + new URL(url).hostname + ' returned HTTP ' + res.status + (reason ? ' (' + reason + ')' : '') + '.');
    }
    return res.status === 204 ? {} : res.json();
  };
}

async function requirePrivate(api, id) {
  let pageToken;
  do {
    const data = await api(withQuery(DRIVE + '/files/' + id + '/permissions', {
      fields: 'nextPageToken,permissions(type)', supportsAllDrives: true, pageSize: 100, pageToken
    }));
    if (data.permissions.some(p => p.type === 'anyone' || p.type === 'domain')) {
      throw new Error('Google destination has public or domain-wide sharing. Restrict access before syncing shop records.');
    }
    pageToken = data.nextPageToken;
  } while (pageToken);
}

// A single database-backed queue worker owns a reconciliation. Tag every created
// artifact in the create/copy request itself, including empty or unfinished files.
async function directory(api, parent, driveId) {
  const byKey = new Map();
  let pageToken;
  do {
    const batch = await api(withQuery(DRIVE + '/files', {
      q: "'" + googleId(parent) + "' in parents and trashed = false", fields: 'nextPageToken,files(' + fileFields + ')',
      corpora: driveId?'drive':'user', driveId, includeItemsFromAllDrives: true, supportsAllDrives: true, pageSize: 1000, pageToken
    }));
    for (const file of batch.files) {
      const key = file.appProperties?.jmbKey;
      if (!key) continue;
      if (byKey.has(key)) throw new Error('Google reconciliation found duplicate managed files in one folder. Resolve the duplicates in Drive and retry.');
      byKey.set(key, file);
    }
    pageToken = batch.nextPageToken;
  } while (pageToken);
  return {
    async ensure(key, name, mimeType, copyFrom) {
      let file = byKey.get(key);
      if (!file) {
        const metadata = { name, parents: [parent], appProperties: { jmbKey: key } };
        const url = copyFrom ? DRIVE + '/files/' + googleId(copyFrom) + '/copy' : DRIVE + '/files';
        if (!copyFrom) metadata.mimeType = mimeType;
        file = await api(withQuery(url, { fields: fileFields, supportsAllDrives: true }), json('POST', metadata));
        byKey.set(key, file);
      }
      if (file.mimeType !== mimeType) throw new Error('A managed Google file has an unexpected file type.');
      await requirePrivate(api, file.id);
      return file;
    }
  };
}

function hash(value) {
  return createHash('sha256').update(value).digest('hex');
}

async function putBytes(api, file, mimeType, bytes, revision) {
  if (file.appProperties?.jmbRevision === revision) return;
  const boundary = 'jmb-' + randomUUID();
  const meta = { appProperties: { ...file.appProperties, jmbRevision: revision } };
  const body = Buffer.concat([Buffer.from('--' + boundary + '\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n' +
    JSON.stringify(meta) + '\r\n--' + boundary + '\r\nContent-Type: ' + mimeType + '\r\n\r\n'), Buffer.from(bytes),
    Buffer.from('\r\n--' + boundary + '--\r\n')]);
  await api(withQuery(UPLOAD + '/' + file.id, { uploadType: 'multipart', supportsAllDrives: true, fields: 'id' }),
    { method: 'PATCH', headers: { 'Content-Type': 'multipart/related; boundary=' + boundary }, body });
}

const rupees = paise => (Number(paise || 0) / 100).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

function replacementPlan(invoice, shop) {
  const replacements = {
    SHOP_NAME: shop.name, SHOP_ADDRESS: shop.address, SHOP_PHONE: [shop.phone, shop.phone2].filter(Boolean).join(' / '),
    GSTIN: shop.gstin, INVOICE_NUMBER: invoice.number, INVOICE_DATE: new Date(invoice.date).toLocaleDateString('en-IN', { timeZone: 'Asia/Kolkata' }),
    CUSTOMER_NAME: invoice.customer.name, CUSTOMER_ADDRESS: invoice.customer.address, CUSTOMER_PHONE: invoice.customer.phone,
    ITEMS: invoice.items.map((line, index) => [
      (index + 1) + '. ' + line.description, line.details,
      'Qty ' + line.quantity + ' × INR ' + rupees(line.unitPrice) + '   Discount ' + rupees(line.discount) +
      '   Tax ' + rupees(line.tax) + '   Amount ' + rupees(line.total)
    ].filter(Boolean).join('\n')).join('\n\n'),
    SUBTOTAL: rupees(invoice.subtotal), TAX: rupees(invoice.tax), DISCOUNT: rupees(invoice.discount),
    TOTAL: rupees(invoice.total), RECEIVED: rupees(invoice.paid), BALANCE: rupees(invoice.balance),
    STATUS: invoice.status, PAYMENT_INFO: [shop.paymentInfo, shop.upi, shop.bank].filter(Boolean).join('\n'), FOOTER: shop.footer
  };
  const nonce = randomUUID();
  const replace = (from, to) => ({ replaceAllText: { containsText: { text: from, matchCase: true }, replaceText: String(to ?? '') } });
  // A customer could have a name containing '{{TOTAL}}'. Random temporary markers
  // keep later replacement requests from changing data inserted earlier in the batch.
  return [
    ...Object.keys(replacements).map(key => replace('{{' + key + '}}', nonce + key)),
    ...Object.entries(replacements).map(([key, value]) => replace(nonce + key, value))
  ];
}

async function fillCopy(api, copy, invoice, shop) {
  if (copy.appProperties?.jmbFilled === '1') return;
  const marker = 'JainMobileMerge_' + copy.id;
  const url = DOCS + '/' + copy.id;
  const doc = await api(withQuery(url, { fields: 'revisionId,namedRanges' }));
  if (!doc.namedRanges?.[marker]) {
    // The marker commits atomically with the text. A lost success response can
    // therefore never make a retry substitute text inside an owner's edits.
    const requests = replacementPlan(invoice, shop);
    requests.push({ createNamedRange: { name: marker, range: { startIndex: 1, endIndex: 2 } } });
    await api(url + ':batchUpdate', json('POST', { writeControl: { requiredRevisionId: doc.revisionId }, requests }));
  }
  await api(withQuery(DRIVE + '/files/' + copy.id, { supportsAllDrives: true, fields: 'id' }),
    json('PATCH', { appProperties: { ...copy.appProperties, jmbFilled: '1' } }));
}

const cell = value => ({ userEnteredValue: typeof value === 'number' && Number.isFinite(value)
  ? { numberValue: value } : { stringValue: String(value ?? '') } });

function flat(row) {
  const out = {};
  for (const [name, value] of Object.entries(row)) {
    if (value instanceof Date) out[name] = value.toISOString();
    else if (value && typeof value === 'object' && !Array.isArray(value)) {
      for (const [nested, data] of Object.entries(value)) {
        if (nested === 'logo') continue; // Logo bytes already live in the invoice PDF.
        out[name + '.' + nested] = data && typeof data === 'object' ? JSON.stringify(data) : data;
      }
    } else out[name] = Array.isArray(value) ? JSON.stringify(value) : value;
  }
  return out;
}

// Untrusted strings, including IMEIs and values beginning with '=', remain text.
// Update deterministic row offsets in chunks, then clear stale tail rows/columns.
async function reconcileSheets(api, sheetId, tables) {
  const endpoint = SHEETS + '/' + sheetId;
  const metadata = await api(withQuery(endpoint, { fields: 'sheets(properties(sheetId,title,gridProperties))' }));
  const tabs = new Map(metadata.sheets.map(s => [s.properties.title, s.properties]));
  const batch = requests => api(endpoint + ':batchUpdate', json('POST', { requests }));
  for (const [title, records] of Object.entries(tables)) {
    const rows = records.map(flat);
    const keys = [...new Set(['id', ...rows.flatMap(row => Object.keys(row))])];
    let tab = tabs.get(title);
    if (!tab) {
      const created = await batch([{ addSheet: { properties: { title, gridProperties: { frozenRowCount: 1,
        rowCount: Math.max(100, rows.length + 1), columnCount: Math.max(5, keys.length) } } } }]);
      tab = created.replies[0].addSheet.properties;
    }
    const grid = tab.gridProperties;
    const rowCount = Math.max(grid.rowCount, rows.length + 1);
    const columnCount = Math.max(grid.columnCount, keys.length);
    if (rowCount !== grid.rowCount || columnCount !== grid.columnCount) {
      await batch([{ updateSheetProperties: { properties: { sheetId: tab.sheetId, gridProperties: { rowCount, columnCount } },
        fields: 'gridProperties.rowCount,gridProperties.columnCount' } }]);
    }
    let startRowIndex = 0;
    let chunk = [], size = 0;
    async function flush() {
      if (!chunk.length) return;
      await batch([{ updateCells: { start: { sheetId: tab.sheetId, rowIndex: startRowIndex, columnIndex: 0 },
        rows: chunk, fields: 'userEnteredValue' } }]);
      startRowIndex += chunk.length;
      chunk = []; size = 0;
    }
    for (let i = -1; i < rows.length; i++) {
      const row = { values: (i < 0 ? keys : keys.map(k => rows[i][k])).map(cell) };
      const bytes = Buffer.byteLength(JSON.stringify(row));
      if (size + bytes > 900000) await flush();
      chunk.push(row); size += bytes;
    }
    await flush();
    const clears = [];
    if (startRowIndex < rowCount) clears.push({ sheetId: tab.sheetId, startRowIndex });
    if (keys.length < columnCount) clears.push({ sheetId: tab.sheetId, startColumnIndex: keys.length });
    if (clears.length) await batch(clears.map(range => ({ updateCells: { range, rows: [], fields: 'userEnteredValue' } })));
  }
}

async function snapshot(db) {
  const byId = { orderBy: { id: 'asc' } };
  const [invoices, customers, devices, products, repairs, payments, expenses, transactions, jobs, suppliers, settings] =
    await db.$transaction([
      db.invoice.findMany({ ...byId, include: includeInvoice }),
      db.customer.findMany(byId), db.device.findMany({ ...byId, include: { identifiers: true } }), db.product.findMany(byId),
      db.repairJob.findMany({ ...byId, include: { parts: true } }), db.payment.findMany(byId), db.expense.findMany(byId),
      db.inventoryTransaction.findMany(byId), db.googleSyncJob.findMany(byId), db.supplier.findMany(byId),
      db.shopSettings.findUnique({ where: { id: 1 } })
    ], consistentRead());
  return { invoices, customers, devices, products, repairs, payments, expenses, transactions, jobs, suppliers, settings };
}

function months(snapshot) {
  const monthIds = new Set([shopDate().slice(0, 7)]);
  for (const record of [...snapshot.invoices, ...snapshot.payments, ...snapshot.expenses]) {
    monthIds.add(shopDate(record.date).slice(0, 7));
    if (record.cancelledAt) monthIds.add(shopDate(record.cancelledAt).slice(0, 7));
  }
  return [...monthIds].sort().map(id => {
    const [year, month] = id.split('-').map(Number);
    const from = id + '-01';
    const to = new Date(Date.UTC(year, month, 0)).toISOString().slice(0, 10);
    const period = { from, to, start: Date.parse(from + 'T00:00:00+05:30'), end: Date.parse(to + 'T00:00:00+05:30') + 86400000 };
    return { id, ...summarize(snapshot, period, { monthly: true }).totals };
  });
}

function tablesFrom(data, monthly) {
  return {
    Invoices: data.invoices.map(({ items, payments, requestId, ...invoice }) => invoice),
    'Invoice Items': data.invoices.flatMap(i => i.items),
    Customers: data.customers,
    'Mobile Devices': data.devices.map(({ identifiers, ...device }) => ({
      ...device, imei1: identifiers.find(i => i.slot === 1)?.value ?? '', imei2: identifiers.find(i => i.slot === 2)?.value ?? ''
    })),
    Products: data.products, Repairs: data.repairs.map(({ parts, ...repair }) => repair),
    Payments: data.payments.map(({ requestId, ...payment }) => payment), Expenses: data.expenses,
    'Inventory Transactions': data.transactions, 'Monthly Sales Summary': monthly, 'Sync Logs': data.jobs,
    'Repair Parts': data.repairs.flatMap(r => r.parts), Suppliers: data.suppliers
  };
}

function templateText(doc) {
  const parts = [];
  function visit(element) {
    if (Array.isArray(element)) return element.forEach(visit);
    if (!element || typeof element !== 'object') return;
    if (element.textRun) parts.push(element.textRun.content);
    else Object.values(element).forEach(visit);
  }
  visit(doc);
  return parts.join('');
}

export async function syncGoogle(db, { env = process.env, renderPdf } = {}) {
  if (!googleConfigured(env)) throw new Error('Google sync is disconnected. Configure the credentials file, destination folder and Docs template.');
  const api = await client(env);
  const personal=personalConnected(env);
  const rootId = personal?'root':googleId(env.GOOGLE_DRIVE_FOLDER_ID);
  let templateId = personal?null:googleId(env.GOOGLE_DOC_TEMPLATE_ID);
  let driveId;
  if(!personal){
  const root = await api(withQuery(DRIVE + '/files/' + rootId, { fields: fileFields, supportsAllDrives: true }));
  driveId=root.driveId;
  if (root.mimeType !== FOLDER || !root.driveId || root.trashed) throw new Error('Choose a private folder in a Google Workspace shared drive.');
  await requirePrivate(api, rootId);
  }
  const parent = await directory(api, rootId, driveId);
  const billing = await parent.ensure('billing-root', 'Jain Mobile Billing', FOLDER);
  const tree = await directory(api, billing.id, driveId);
  if(personal){
    templateId=(await tree.ensure('invoice-template','Invoice template',DOCUMENT)).id;
    const doc=await api(DOCS+'/'+templateId);
    if(!templateText(doc).trim())await api(DOCS+'/'+templateId+':batchUpdate',json('POST',{writeControl:{requiredRevisionId:doc.revisionId},requests:[{insertText:{location:{index:1},text:'{{SHOP_NAME}}\nInvoice {{INVOICE_NUMBER}}\n{{INVOICE_DATE}}\n{{CUSTOMER_NAME}}\n{{ITEMS}}\nTotal INR {{TOTAL}}\nPaid {{RECEIVED}}\nBalance {{BALANCE}}'}}]}));
  }
  const template = await api(DOCS + '/' + templateId);
  const text = templateText(template);
  for (const field of ['INVOICE_NUMBER', 'CUSTOMER_NAME', 'ITEMS', 'TOTAL']) {
    if (!text.includes('{{' + field + '}}')) throw new Error('Google Docs template is missing {{' + field + '}}.');
  }

  const invoiceFolder = await tree.ensure('invoices', 'Invoices', FOLDER);
  const invoiceTree = await directory(api, invoiceFolder.id, driveId);
  const folder = async (dir, key, name) => directory(api, (await dir.ensure(key, name, FOLDER)).id, driveId);
  const pdfs = await folder(invoiceTree, 'pdfs', 'Invoice PDFs');
  const docs = await folder(invoiceTree, 'documents', 'Invoice Documents');
  const reports = await folder(tree, 'reports', 'Monthly Reports');
  const backups = await folder(tree, 'backups', 'Backups');
  let sheet;
  if (!personal && env.GOOGLE_SPREADSHEET_ID) {
    const id = googleId(env.GOOGLE_SPREADSHEET_ID);
    sheet = await api(withQuery(DRIVE + '/files/' + id, { fields: fileFields, supportsAllDrives: true }));
    if (sheet.mimeType !== SPREADSHEET || sheet.driveId !== driveId || sheet.trashed) throw new Error('The configured spreadsheet must belong to the same private shared drive.');
    await requirePrivate(api, id);
  } else sheet = await tree.ensure('spreadsheet', 'Shop records', SPREADSHEET);
  const data = await snapshot(db);
  for (const record of data.invoices) {
    const invoice = invoiceView(record);
    const shop = record.shop;
    const copy = await docs.ensure('doc-' + record.id, 'Invoice ' + record.number, DOCUMENT, templateId);
    await fillCopy(api, copy, invoice, shop);
    const pdf = await pdfs.ensure('pdf-' + record.id, 'Invoice ' + record.number + '.pdf', 'application/pdf');
    const revision = hash(JSON.stringify([shop, record.number, record.date, record.customerInfo, record.items, record.totals,
      record.taxMode, record.status, invoice.paid, invoice.balance]));
    if (revision !== pdf.appProperties?.jmbRevision) {
      const renderer = renderPdf || (await import('./print.js')).invoicePdf;
      await putBytes(api, pdf, 'application/pdf', await renderer(invoice, shop, 'a4'), revision);
    }
    const docUrl = 'https://docs.google.com/document/d/' + copy.id + '/edit';
    const pdfUrl = 'https://drive.google.com/open?id=' + pdf.id;
    if (record.docUrl !== docUrl || record.pdfUrl !== pdfUrl) {
      await db.invoice.update({ where: { id: record.id }, data: { docUrl, pdfUrl } });
      Object.assign(record, { docUrl, pdfUrl });
    }
  }
  const monthly = months(data);
  await reconcileSheets(api, sheet.id, tablesFrom(data, monthly));
  for (const row of monthly) {
    const report = await reports.ensure('report-' + row.id, row.id + '.csv', 'text/csv');
    const csv = [Object.keys(row).join(','), Object.values(row).join(',')].join('\r\n') + '\r\n';
    await putBytes(api, report, 'text/csv', csv, hash(csv));
  }
  const date = shopDate();
  const backup = await backups.ensure('backup-' + date, 'Business records ' + date + '.json', 'application/json');
  const { jobs, ...business } = data;
  const contents = JSON.stringify({ schemaVersion: 1, currency: 'INR', amountUnit: 'paise', ...business });
  await putBytes(api, backup, 'application/json', contents, hash(contents));
  return { spreadsheetUrl: 'https://docs.google.com/spreadsheets/d/' + sheet.id + '/edit', invoiceCount: data.invoices.length };
}
