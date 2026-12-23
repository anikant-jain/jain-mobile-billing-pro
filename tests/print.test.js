import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { invoiceHtml, invoicePdf } from '../server/print.js';

const invoice = {
  number: 'JM-00001', date: '2026-11-22T19:30:00Z', customer: {name: '<Test customer>'},
  items: [{description: 'Phone & cover', details: 'IMEI 1: 490154203237518', quantity: 1,
    unitPrice: 10001, discount: 0, rateBps:1800, tax: 1801, total: 11802}],
  subtotal: 10001, discount: 0, tax: 1801, total: 11802, paid: 1000, balance: 10802,
  taxMode: 'split', cgst: 900, sgst: 901
};
const shop = {name:'JAIN MOBILE PACHORE', gstin:'TEST-GSTIN'};

test('uses the original embedded JPEG and protects the standalone document', () => {
  const html = invoiceHtml(invoice, {...shop, logo:'https://invalid.example/logo'});
  const jpeg = Buffer.from(html.match(/src="data:image\/jpeg;base64,([^"]+)/)[1], 'base64');
  assert.equal(createHash('sha256').update(jpeg).digest('hex'), '20e4001ac335be7903f04233d654e44c327e2b37fd57ca1b74069730d343743e');
  assert.doesNotMatch(html, /invalid\.example/);
  assert.match(html, /&lt;Test customer&gt;/);
  assert.match(html, /Phone &amp; cover/);
  assert.match(html, /default-src 'none'/);
  assert.match(html, /IMEI 1: 490154203237518/);
  assert.match(html, /23\/11\/2026/);
});

test('uses stored split-tax rounding and preserves payment amounts', () => {
  const html = invoiceHtml(invoice, shop);
  assert.match(html, /<h1>TAX INVOICE<\/h1>/);
  assert.match(html, /<dt>CGST<\/dt><dd>9\.00<\/dd>/);
  assert.match(html, /<dt>SGST<\/dt><dd>9\.01<\/dd>/);
  assert.match(html, /<td>18%<\/td><td>100\.01<\/td><td>18\.01<\/td>/);
  assert.match(html, /Balance due \(INR\) &nbsp; 108\.02/);
  assert.match(invoiceHtml({...invoice, taxMode:'igst'}, shop), /<dt>IGST<\/dt><dd>18\.01<\/dd>/);
});

test('supports a compact thermal receipt and an ordinary sales invoice without a tax title', () => {
  const html = invoiceHtml({...invoice, taxMode:'none'}, {}, '80mm');
  assert.match(html, /size:80mm 297mm/);
  assert.match(html, /<section class="receipt-items">/);
  assert.match(html, /<h1>INVOICE<\/h1>/);
  assert.doesNotMatch(html, /<h1>TAX INVOICE/);
});

test('renders A4, multipage and 80 mm PDFs with the original logo at its native resolution',
  { skip: !process.env.JM_PRINT_E2E, timeout:90000 }, async () => {
    const original = await readFile(new URL('../public/original-jm.jpg', import.meta.url));
    for (const [format, count] of [['a4',1],['a4',65],['80mm',1]]) {
      const items = Array.from({length:count}, (_, i)=>({...invoice.items[0],description:'Print test device '+(i+1)}));
      const pdf = await invoicePdf({...invoice, items},shop,format);
      assert.ok(pdf.includes(original), 'Chromium should retain the embedded original JPEG');
      const source = pdf.toString('latin1');
      const pageCount = [...source.matchAll(/\/Type\s+\/Page\b/g)].length;
      const [, width, height] = source.match(/\/MediaBox\s*\[\s*0\s+0\s+([\d.]+)\s+([\d.]+)/);
      assert.ok(count>1 ? pageCount>1 : pageCount===1);
      assert.ok(Math.abs(Number(width) - (format==='a4'?595.28:226.77)) < 1);
      assert.ok(format==='a4' ? Math.abs(Number(height)-841.89)<1 : Number(height)<841.89);
    }
  });
