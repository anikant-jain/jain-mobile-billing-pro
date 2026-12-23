import { confirmImeis, normalizeImei } from './imei.js';

// lookup receives validated identifiers and returns authoritative, owner-scoped
// { devices, purchases, repairs }. It must search both IMEI columns.
export async function resolveScan(context, confirmed, lookup) {
  if (!['invoice', 'inventory', 'repair', 'search'].includes(context)) throw new Error('Unknown scan context.');
  const imeis = confirmImeis(confirmed.imei1, confirmed.imei2);
  const identifiers = Object.values(imeis).filter(Boolean);
  const { devices, purchases, repairs } = await lookup(identifiers);
  if (devices.length > 1) throw new Error('These IMEIs match different inventory records. Review the label.');
  const device = devices[0];
  if (device && identifiers.some(v => ![device.imei1, device.imei2].map(normalizeImei).includes(v))) {
    throw new Error('Only part of this label matches the stored device. Verify both IMEIs.');
  }
  const history = { purchases, repairs };
  if (context === 'repair') return { action: 'openRepair', imeis, device, history };
  if (!device) return { action: 'openAddDevice', imeis, history, returnTo: context };
  if (context === 'invoice' && device.status === 'available') {
    return { action: 'addInvoiceLine', device, line: {
      deviceId: device.id, imei1: device.imei1, imei2: device.imei2,
      brand: device.brand, model: device.model, ram: device.ram, storage: device.storage,
      color: device.color, unitPrice: device.sellingPrice, warranty: device.warranty,
      quantity: 1
    } };
  }
  return { action: 'showDevice', device, history, warning: device.status === 'sold'
    ? 'This device has already been sold.' : null };
}

export function invoiceImeiDescription(item) {
  return [item.imei1 && 'IMEI 1: ' + item.imei1, item.imei2 && 'IMEI 2: ' + item.imei2].filter(Boolean).join(' · ');
}
