import test from 'node:test';
import assert from 'node:assert/strict';
import { getReport, shopDate, summarize } from '../server/reports.js';
import { calculate } from '../server/billing.js';

const november = {from:'2026-11-01',to:'2026-11-30',start:Date.parse('2026-10-31T18:30:00Z'),end:Date.parse('2026-11-30T18:30:00Z')};
const invoice = {id:'i1',number:'JM-1',date:'2026-11-01T00:00:00Z',status:'finalized',customerInfo:{name:'Test customer'},
  totals:{total:11000,tax:1000,cost:7500,discount:500},items:[
    {kind:'device',description:'Phone',quantity:1,total:7500,tax:600},{kind:'product',description:'Case',quantity:2,total:3500,tax:400}
  ]};
const payment = {amount:6500,date:'2026-11-01T00:05:00Z',invoiceId:'i1',method:'UPI'};
test('sales, receipts, taxes, expenses, profit and receivables are calculated independently', () => {
  const r = summarize({invoices:[invoice],payments:[payment],expenses:[{date:invoice.date,amount:500}]},november);
  assert.equal(r.totals.sales,11000);assert.equal(r.totals.revenue,10000);assert.equal(r.totals.received,6500);
  assert.equal(r.totals.outstanding,4500);assert.equal(r.totals.grossProfit,2500);assert.equal(r.totals.netProfit,2000);
  assert.equal(r.totals.mobileSales+r.totals.accessorySales,r.totals.revenue);
  assert.equal(r.series.length,30);assert.equal(r.series[0].netProfit,2000);
  assert.deepEqual(r.methods,[{name:'UPI',amount:6500}]);assert.equal(r.topProducts[0].name,'Case');
});
test('cancellation and refund of a prior-period sale reduce this period on their own dates', () => {
  const old={...invoice,date:'2026-10-20',cancelledAt:'2026-11-05',status:'cancelled'};
  const r=summarize({invoices:[old],payments:[{...payment,date:'2026-10-21'},{...payment,amount:-6500,date:'2026-11-07'}],expenses:[]},november);
  assert.equal(r.totals.sales,-11000);assert.equal(r.totals.invoiceCount,0);assert.equal(r.totals.cancellations,1);
  assert.equal(r.totals.revenue,-10000);assert.equal(r.totals.cost,-7500);assert.equal(r.totals.netProfit,-2500);
  assert.equal(r.totals.cashNet,-6500);assert.equal(r.totals.refunds,6500);assert.equal(r.totals.received,0);
  assert.equal(r.movements[0].type,'Cancellation');assert.equal(r.totals.outstanding,0);
});
test('period-end balance includes opening sales and excludes subsequent settlement and cancellation', () => {
  const old={...invoice,date:'2026-10-01',status:'cancelled',cancelledAt:'2026-12-05',items:undefined};
  const r=summarize({invoices:[old],payments:[payment,{...payment,date:'2026-12-01',amount:4500}],expenses:[]},november);
  assert.equal(r.totals.outstanding,4500);assert.equal(r.totals.sales,0);assert.equal(r.totals.received,6500);
});
test('boundaries use Indian midnight and exclude the next day',()=>{
  assert.equal(shopDate('2026-11-30T18:29:59.999Z'),'2026-11-30');
  assert.equal(shopDate('2026-11-30T18:30:00.000Z'),'2026-12-01');
  const r=summarize({invoices:[{...invoice,date:new Date(november.end)}],payments:[],expenses:[]},november);
  assert.equal(r.totals.invoiceCount,0);assert.equal(r.totals.outstanding,0);
});
test('invalid and inverted periods are rejected before database access',async()=>{
  await assert.rejects(getReport(null,{from:'2026-02-30',to:'2026-03-01'}),/valid date/);
  await assert.rejects(getReport(null,{from:'2026-11-05',to:'2026-11-01'}),/end date/);
});

test('category and profit totals reconcile to the billing engine with inclusive GST and paise discounts',()=>{
  const {items,totals}=calculate([
    {kind:'device',description:'Phone',unitPrice:1234999,quantity:1,discount:3999,rateBps:1800,cost:900000},
    {kind:'product',description:'Case',unitPrice:34781,quantity:2,discount:13,rateBps:1200,cost:22000}
  ],{inclusive:true,taxMode:'split',discount:7777});
  const r=summarize({invoices:[{...invoice,items,totals}],payments:[],expenses:[]},november);
  assert.equal(r.totals.sales,totals.total);
  assert.equal(r.totals.tax,totals.cgst+totals.sgst);
  assert.equal(r.totals.mobileSales,items[0].total-items[0].tax);
  assert.equal(r.totals.mobileSales+r.totals.accessorySales,r.totals.revenue);
  assert.equal(r.totals.discounts,11789);
  assert.equal(r.totals.grossProfit,totals.total-totals.tax-922000);
});
