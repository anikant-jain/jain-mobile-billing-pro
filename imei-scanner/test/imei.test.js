import test from 'node:test';
import assert from 'node:assert/strict';
import { validImei, extractCandidates, confirmImeis } from '../src/imei.js';
import { resolveScan, invoiceImeiDescription } from '../src/workflows.js';

const a = '490154203237518', b = '356938035643809';
const device = { id: 'test-1', imei1: a, imei2: b, brand: 'Test', model: 'Phone', ram: '8 GB',
  storage: '128 GB', color: 'Blue', sellingPrice: '24000.00', warranty: '1 year', status: 'available' };
const history = { purchases: [{ customerId: 'customer-1' }], repairs: [{ jobId: 'job-1' }] };
const lookup = async ids => ({ devices: ids.includes(b) || ids.includes(a) ? [device] : [], ...history });

test('checks length, digits and Luhn without filling or replacing a digit', () => {
  assert.ok(validImei('490154 20-323751.8'));
  for (const value of [a.slice(1), a + '1', a.slice(0,-1) + '9', a.replace('0','O'), '000000000000000']) {
    assert.equal(validImei(value), false);
    assert.deepEqual(extractCandidates(value), []);
  }
});
test('recognizes reversed dual SIM slot labels and standalone barcodes', () => {
  assert.deepEqual(extractCandidates('IMEI 2: ' + b + '\nIMEI1: 490154 20-323751 8'),
    [{ value: b, slot: 2 }, { value: a, slot: 1 }]);
  assert.deepEqual(extractCandidates(a), [{ value: a, slot: null }]);
  assert.deepEqual(extractCandidates('SN' + a), []);
});
test('confirms only distinct valid slots, including a lone second slot', () => {
  assert.throws(() => confirmImeis(a,a), /same IMEI/);
  assert.throws(() => confirmImeis('', ''), /Enter/);
  assert.throws(() => confirmImeis(a, '123'), /IMEI 2/);
  assert.deepEqual(confirmImeis('', b), { imei1: null, imei2: b });
});
test('invoice draft maps both stored IMEIs and verified product details after a secondary IMEI lookup', async () => {
  const result = await resolveScan('invoice', { imei1: b }, lookup);
  assert.deepEqual(result.line, { deviceId: device.id, imei1: a, imei2: b, brand: 'Test', model: 'Phone',
    ram: '8 GB', storage: '128 GB', color: 'Blue', unitPrice: '24000.00', warranty: '1 year', quantity: 1 });
  assert.equal(device.status, 'available');
  assert.equal(invoiceImeiDescription(result.line), 'IMEI 1: ' + a + ' · IMEI 2: ' + b);
});
test('shows sold status without issuing an add-line action', async () => {
  const sold = async () => ({ devices: [{ ...device, status: 'sold' }], ...history });
  const result = await resolveScan('invoice', { imei1: a }, sold);
  assert.equal(result.action, 'showDevice');
  assert.match(result.warning, /sold/);
});
test('unknown IMEIs prefill Add Device, or allow a new repair', async () => {
  const empty = async () => ({ devices: [], purchases: [], repairs: [] });
  for (const context of ['inventory', 'invoice', 'search']) {
    const r = await resolveScan(context, { imei1: a }, empty);
    assert.equal(r.action, 'openAddDevice');
    assert.equal(r.imeis.imei1, a);
  }
  assert.equal((await resolveScan('repair', { imei1: a }, empty)).action, 'openRepair');
});
test('repairs and search return existing inventory and the associated history', async () => {
  for (const context of ['repair', 'search']) {
    const r = await resolveScan(context, { imei2: b }, lookup);
    assert.deepEqual(r.history, history);
    assert.equal(r.device.id, device.id);
  }
});
test('rejects partial matches and two-device labels', async () => {
  await assert.rejects(resolveScan('invoice', { imei1: a, imei2: b }, async () => ({
    devices: [{ ...device, imei2: null }], ...history })), /part of/);
  await assert.rejects(resolveScan('inventory', { imei1: a }, async () => ({
    devices: [device, device], ...history })), /different inventory/);
});
