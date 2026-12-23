import {consistentRead} from './common.js';
// Business days are defined in Asia/Kolkata. Database timestamps remain UTC.
const DAY = 86_400_000;
const IST = 330 * 60_000;
const YMD = /^\d{4}-\d{2}-\d{2}$/;
const segmentNames = { device: 'Mobile phones', product: 'Accessories', repair: 'Repairs', custom: 'Other items' };

export function shopDate(value = new Date()) {
  return new Date(new Date(value).getTime() + IST).toISOString().slice(0, 10);
}

function startTime(day) {
  const time = Date.parse(day + 'T00:00:00.000Z');
  if (!YMD.test(day) || !Number.isFinite(time) || new Date(time).toISOString().slice(0, 10) !== day) {
    const error = new Error('Use a valid date in YYYY-MM-DD format.');
    error.status = 400;
    throw error;
  }
  return time - IST;
}

function range(from, to) {
  const today = shopDate();
  from ??= today.slice(0, 7) + '-01';
  to ??= today;
  const start = startTime(from);
  const end = startTime(to) + DAY;
  if (end <= start) {
    const error = new Error('The end date must be on or after the start date.');
    error.status = 400;
    throw error;
  }
  return { from, to, start, end };
}

function nextMonth(month, offset = 1) {
  const [year, number] = month.slice(0, 7).split('-').map(Number);
  return new Date(Date.UTC(year, number - 1 + offset, 1)).toISOString().slice(0, 7);
}

function intervalSeries(start, end, monthly) {
  const result = new Map();
  if (monthly) {
    const last = shopDate(end - 1).slice(0, 7);
    for (let month = shopDate(start).slice(0, 7); month <= last; month = nextMonth(month)) {
      result.set(month, { date: month, sales: 0, revenue: 0, grossProfit: 0, netProfit: 0 });
    }
  } else {
    for (let day = start; day < end; day += DAY) {
      const date = shopDate(day);
      result.set(date, { date, sales: 0, revenue: 0, grossProfit: 0, netProfit: 0 });
    }
  }
  return result;
}

function inPeriod(value, start, end) {
  if (!value) return false;
  const time = new Date(value).getTime();
  return time >= start && time < end;
}

function sum(map, key, amount) {
  map.set(key, (map.get(key) || 0) + amount);
}

export function summarize(records, dates, { monthly = false } = {}) {
  const { from, to, start, end } = dates;
  const byMonth = monthly || end - start > 62 * DAY;
  const series = intervalSeries(start, end, byMonth);
  const bucket = date => series.get(shopDate(date).slice(0, byMonth ? 7 : 10));
  const categories = new Map();
  const methods = new Map();
  const sellers = new Map();
  const totals = { sales: 0, revenue: 0, tax: 0, discounts: 0, invoiceCount: 0, cancellations: 0,
    reversedSales: 0, received: 0, refunds: 0, cashNet: 0, cost: 0, grossProfit: 0,
    expenses: 0, netProfit: 0, outstanding: 0, mobileSales: 0, accessorySales: 0, repairRevenue: 0 };
  const movements = [];
  const receivable = new Map();
  const register = (invoice, date, sign) => {
    const { total, tax, cost, discount } = invoice.totals;
    const net = total - tax;
    const grossProfit = net - cost;
    const bin = bucket(date);
    bin.sales += sign * total;
    bin.revenue += sign * net;
    bin.grossProfit += sign * grossProfit;
    bin.netProfit += sign * grossProfit;
    totals.sales += sign * total;
    totals.revenue += sign * net;
    totals.tax += sign * tax;
    totals.discounts += sign * discount;
    totals.cost += sign * cost;
    if (sign > 0) totals.invoiceCount++;
    else { totals.cancellations++; totals.reversedSales += total; }
    invoice.items.forEach(item => {
      const revenue = sign * (item.total - item.tax);
      sum(categories, item.kind, revenue);
      const name = item.description;
      const seller = sellers.get(name) || { name, quantity: 0, revenue: 0 };
      seller.quantity += sign * item.quantity;
      seller.revenue += revenue;
      sellers.set(name, seller);
    });
    movements.push({ id: invoice.id, number: invoice.number, date: new Date(date).toISOString(),
      customer: invoice.customerInfo?.name || '', type: sign > 0 ? 'Sale' : 'Cancellation', amount: sign * total });
  };
  for (const invoice of records.invoices) {
    if (!['finalized', 'cancelled'].includes(invoice.status)) continue;
    const cancelled = invoice.status === 'cancelled' && invoice.cancelledAt;
    if (inPeriod(invoice.date, start, end)) register(invoice, invoice.date, 1);
    if (cancelled && inPeriod(invoice.cancelledAt, start, end)) register(invoice, invoice.cancelledAt, -1);
    if (new Date(invoice.date).getTime() < end && (!cancelled || new Date(invoice.cancelledAt).getTime() >= end)) {
      receivable.set(invoice.id, invoice.totals.total);
    }
  }
  for (const payment of records.payments) {
    if (new Date(payment.date).getTime() >= end) continue;
    if (receivable.has(payment.invoiceId)) sum(receivable, payment.invoiceId, -payment.amount);
    if (!inPeriod(payment.date, start, end)) continue;
    if (payment.amount >= 0) {
      totals.received += payment.amount;
      sum(methods, payment.method, payment.amount);
    } else totals.refunds -= payment.amount;
  }
  for (const expense of records.expenses) {
    if (!inPeriod(expense.date, start, end)) continue;
    totals.expenses += expense.amount;
    bucket(expense.date).netProfit -= expense.amount;
  }
  for (const due of receivable.values()) totals.outstanding += Math.max(0, due);
  totals.cashNet = totals.received - totals.refunds;
  totals.grossProfit = totals.revenue - totals.cost;
  totals.netProfit = totals.grossProfit - totals.expenses;
  totals.mobileSales = categories.get('device') || 0;
  totals.accessorySales = categories.get('product') || 0;
  totals.repairRevenue = categories.get('repair') || 0;
  return { from, to, interval: byMonth ? 'month' : 'day', totals, series: [...series.values()],
    categories: Object.entries(segmentNames).map(([key, name]) => ({ name, amount: categories.get(key) || 0 })),
    methods: [...methods].map(([name, amount]) => ({ name, amount })).sort((a,b) => b.amount-a.amount),
    topProducts: [...sellers.values()].filter(v => v.quantity > 0).sort((a,b) => b.quantity-a.quantity || b.revenue-a.revenue).slice(0, 5),
    movements: movements.sort((a,b) => b.date.localeCompare(a.date)) };
}

async function records(db, { start, end }) {
  const cutoff = { lt: new Date(end) };
  const invoiceFields = { id: true, number: true, date: true, status: true, cancelledAt: true, totals: true };
  // Earlier records supply opening receivables. Load line detail only for
  // invoices with sale or cancellation activity in the requested interval.
  const activeDate = { gte: new Date(start), lt: new Date(end) };
  const [activity, opening, payments, expenses] = await Promise.all([
    db.invoice.findMany({ where: { OR: [{ date: activeDate }, { cancelledAt: activeDate }] }, select: {
      ...invoiceFields, customerInfo: true, items: { select: { kind: true, description: true, quantity: true, total: true, tax: true } } } }),
    db.invoice.findMany({ where: { date: { lt: new Date(start) }, OR: [{ cancelledAt: null }, { cancelledAt: { gte: new Date(end) } }] }, select: invoiceFields }),
    db.payment.findMany({ where: { date: cutoff }, select: { date: true, invoiceId: true, amount: true, method: true } }),
    db.expense.findMany({ where: { date: activeDate }, select: { date: true, amount: true } })
  ]);
  return { invoices: [...activity, ...opening], payments, expenses };
}

export async function getReport(db, filters = {}) {
  const period = range(filters.from, filters.to);
  return db.$transaction(async tx => summarize(await records(tx, period), period), consistentRead());
}

export async function dashboard(db) {
  const today = shopDate();
  const current = range(today.slice(0, 7) + '-01', today);
  const history = range(nextMonth(today, -5) + '-01', today);
  return db.$transaction(async tx => {
    const [rows, devices, products, jobs, latest] = await Promise.all([
      records(tx, history),
      tx.device.findMany({ where: { status: 'available' }, select: { cost: true } }),
      tx.product.findMany({ select: { id: true, name: true, stock: true, cost: true, threshold: true } }),
      tx.repairJob.groupBy({ by: ['status'], _count: { _all: true } }),
      tx.invoice.findMany({ take:6, orderBy:[{date:'desc'},{number:'desc'}], select:{
        id:true,number:true,date:true,customerInfo:true,status:true,totals:true
      } })
    ]);
    const month = summarize(rows, current);
    const day = summarize(rows, range(today, today));
    const trend = summarize(rows, history, { monthly: true }).series;
    const completed = jobs.filter(j => j.status === 'Delivered').reduce((a,j) => a + j._count._all, 0);
    const active = jobs.filter(j => !['Delivered','Cancelled'].includes(j.status)).reduce((a,j) => a + j._count._all, 0);
    return { today, day: day.totals, month: month.totals, daily: month.series, monthly: trend, categories: month.categories,
      methods: month.methods, topProducts: month.topProducts, recent: latest.map(invoice => ({
        id:invoice.id,number:invoice.number,date:invoice.date.toISOString(),customer:invoice.customerInfo.name,
        type:invoice.status==='cancelled'?'Cancelled':'Sale',amount:invoice.totals.total
      })),
      inventoryValue: devices.reduce((a,d) => a + d.cost, 0) + products.reduce((a,p) => a + p.stock * p.cost, 0),
      lowStock: products.filter(p => p.stock <= p.threshold).sort((a,b) => a.stock-b.stock), activeRepairs: active, completedRepairs: completed };
  }, consistentRead());
}
