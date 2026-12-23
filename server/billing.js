import {z} from 'zod';
import {integer,label,note,taxModes,methods,fail,deviceView,includeInvoice,invoiceView,customerFor,audit,enqueue,serial,defaults} from './common.js';
const lineSchema=z.object({kind:z.enum(['device','product','custom','repair']),ref:z.string().max(100).optional(),description:note,quantity:z.number().int().min(1).max(10000),unitPrice:integer,discount:integer.default(0),rateBps:z.number().int().min(0).max(10000).default(0),notes:note});
export const saleSchema=z.object({requestId:z.uuid(),customer:z.object({name:label,phone:z.string(),address:note,email:z.string().default('')}),items:z.array(lineSchema).min(1).max(150),discount:integer.default(0),received:integer.default(0),method:z.enum(methods).default('Cash'),taxMode:z.enum(taxModes).default('none'),inclusive:z.boolean().default(false),repairId:z.string().optional()});
const roundDiv=(a,b)=>Number((BigInt(a)+BigInt(b)/2n)/BigInt(b));
const portion=(a,b,c)=>roundDiv(BigInt(a)*BigInt(b),c);
export function calculate(lines,input) {
 const subtotal=lines.reduce((n,l)=>n+l.unitPrice*l.quantity,0);
 if(!Number.isSafeInteger(subtotal)||subtotal>2000000000) fail('Invoice exceeds the supported amount.');
 const itemDiscount=lines.reduce((n,l)=>n+l.discount,0);
 const net=subtotal-itemDiscount;
 if(lines.some(l=>l.discount>l.unitPrice*l.quantity)||input.discount>net)fail('Discount exceeds the line or invoice amount.');
 let remaining=net,discountLeft=input.discount,tax=0,cost=0,total=0,cgst=0;
 const items=lines.map(l=>{
  const base=l.unitPrice*l.quantity-l.discount;
  const share=remaining?portion(discountLeft,base,remaining):0;
  remaining-=base;discountLeft-=share;
  const value=base-share;
  const rate=input.taxMode==='none'?0:l.rateBps;
  const lineTax=input.inclusive?value-portion(value,10000,10000+rate):portion(value,rate,10000);
  const amount=input.inclusive?value:value+lineTax;
  tax+=lineTax;total+=amount;cost+=l.cost;
  if(input.taxMode==='split')cgst+=Math.floor(lineTax/2);
  return {...l,rateBps:rate,tax:lineTax,total:amount,discount:l.discount+share,itemDiscount:l.discount,invoiceDiscountShare:share};
 });
 if(total>2000000000||cost>2000000000)fail('Invoice total exceeds the supported amount.');
 return {items,totals:{subtotal,discount:itemDiscount+input.discount,itemDiscount,invoiceDiscount:input.discount,tax,cgst,sgst:input.taxMode==='split'?tax-cgst:0,total,cost,inclusive:input.inclusive}};
}
async function compose(tx,input) {
 const settings=(await tx.shopSettings.findUnique({where:{id:1}}))?.data||defaults;
 if(input.taxMode!=='none'&&!settings.gstin)fail('Set a GSTIN in Settings before issuing a tax invoice.');
 const lines=[],seen=new Set();
 for(const line of input.items){
  let description=line.description,details=line.notes,cost=0,deviceId,productId,snapshot={};
  if(line.kind==='device'||line.kind==='product'){
   if(!line.ref||seen.has(line.kind+line.ref))fail('A stock item occurs twice. Adjust its quantity instead.');
   seen.add(line.kind+line.ref);
  }
  if(line.kind==='device'){
   const record=await tx.device.findUnique({where:{id:line.ref},include:{identifiers:true}});
   if(!record||record.status!=='available'||line.quantity!==1)fail('Device unavailable or already sold.',409);
   const d=deviceView(record);deviceId=d.id;description=[d.brand,d.model].join(' ');cost=d.cost;
   for(const k of ['brand','model','ram','storage','color','imei1','imei2','serial','condition','warranty','accessories','notes'])if(d[k])snapshot[k]=d[k];
   details=[d.ram,d.storage,d.color,d.imei1&&'IMEI 1: '+d.imei1,d.imei2&&'IMEI 2: '+d.imei2,d.serial&&'Serial: '+d.serial,d.condition,d.warranty&&'Warranty: '+d.warranty,d.accessories,d.notes,line.notes].filter(Boolean).join(' · ');
  }else if(line.kind==='product'){
   const p=await tx.product.findUnique({where:{id:line.ref}});
   if(!p||p.stock<line.quantity)fail('Insufficient accessory stock.',409);
   productId=p.id;description=p.name;cost=p.cost*line.quantity;
  }else if(line.kind==='repair'){
   if(!input.repairId||input.items.length!==1||line.quantity!==1)fail('Select a repair job to invoice.');
   const job=await tx.repairJob.findUnique({where:{id:input.repairId},include:{parts:true,invoices:true}});
   if(!job||job.status==='Cancelled'||job.invoices.some(i=>i.status==='finalized'))fail('Repair unavailable or already billed.',409);
   cost=job.parts.reduce((sum,p)=>sum+p.quantity*p.cost,0);
   description='Repair #'+job.number+' · '+job.brand+' '+job.model;
   details=[job.problem,job.imei&&'IMEI: '+job.imei,job.imei2&&'IMEI 2: '+job.imei2].filter(Boolean).join(' · ');
  }
  if(!description)fail('Enter a description for each item.');
  lines.push({...line,description,details,cost,deviceId,productId,snapshot});
 }
 if(input.repairId&&!lines.every(x=>x.kind==='repair'))fail('Repair invoice must contain its repair job.');
 return {...calculate(lines,input),settings};
}
export async function preview(db,raw){
 const input=saleSchema.parse(raw);const {items,totals,settings}=await compose(db,input);
 const advance=input.repairId?(await db.payment.aggregate({where:{repairId:input.repairId,invoiceId:null},_sum:{amount:true}}))._sum.amount||0:0;
 if(advance>totals.total)fail('Invoice total is below the advance already collected.');
 const paid=Math.min(input.received+advance,totals.total);
 return {...totals,items,shop:settings,customer:input.customer,date:new Date(),number:'Draft',taxMode:input.taxMode,paid,balance:totals.total-paid};
}
export async function finalize(db,raw){
 const input=saleSchema.parse(raw);
 return serial(db,async tx=>{
  const old=await tx.invoice.findUnique({where:{requestId:input.requestId},include:includeInvoice});if(old)return invoiceView(old);
  const {items,totals,settings}=await compose(tx,input);
  const customer=await customerFor(tx,input.customer);
  const seq=await tx.shopSettings.update({where:{id:1},data:{nextInvoice:{increment:1}}});
  const inv=await tx.invoice.create({data:{requestId:input.requestId,number:settings.prefix+String(seq.nextInvoice-1).padStart(5,'0'),customerId:customer.id,customerInfo:{name:customer.name,phone:customer.phone,email:customer.email,address:customer.address},shop:settings,totals,taxMode:input.taxMode,repairId:input.repairId}});
  for(const [position,l] of items.entries()){
   if(l.deviceId){const r=await tx.device.updateMany({where:{id:l.deviceId,status:'available'},data:{status:'sold'}});if(!r.count)fail('Device has already been sold.',409);}
   if(l.productId){const r=await tx.product.updateMany({where:{id:l.productId,stock:{gte:l.quantity}},data:{stock:{decrement:l.quantity}}});if(!r.count)fail('Accessory stock changed.',409);}
   const {kind,description,quantity,unitPrice,discount,tax,total,cost,deviceId,productId}=l;
   await tx.invoiceItem.create({data:{invoiceId:inv.id,position,kind,description,quantity,unitPrice,discount,tax,total,cost,deviceId,productId,snapshot:{...l.snapshot,details:l.details,rateBps:l.rateBps,itemDiscount:l.itemDiscount,invoiceDiscountShare:l.invoiceDiscountShare}}});
   if(deviceId||productId)await tx.inventoryTransaction.create({data:{invoiceId:inv.id,deviceId,productId,delta:-quantity,reason:'Sale'}});
  }
  let advance=0;
  if(input.repairId){
   const job=await tx.repairJob.findUnique({where:{id:input.repairId},include:{payments:true}});
   if(job.customerId!==customer.id)fail('Repair customer must match the job card.');
   advance=job.payments.filter(p=>!p.invoiceId).reduce((s,p)=>s+p.amount,0);
   if(advance>totals.total)fail('Invoice total is below the advance already collected.');
   await tx.payment.updateMany({where:{repairId:job.id,invoiceId:null},data:{invoiceId:inv.id}});
   await tx.repairJob.update({where:{id:job.id},data:{finalCost:items[0].unitPrice}});
  }
  const amount=Math.min(input.received,totals.total-advance);
  if(amount)await tx.payment.create({data:{invoiceId:inv.id,amount,method:input.method,requestId:input.requestId}});
  await audit(tx,'finalize invoice',inv.id);await enqueue(tx);
  return invoiceView(await tx.invoice.findUnique({where:{id:inv.id},include:includeInvoice}));
 });
}
export async function cancel(db,id,reason){return serial(db,async tx=>{
 const inv=await tx.invoice.findUnique({where:{id},include:includeInvoice});if(!inv)fail('Invoice not found.',404);
 if(inv.status==='cancelled')return invoiceView(inv);
 await tx.invoice.update({where:{id},data:{status:'cancelled',cancelledAt:new Date()}});
 for(const item of inv.items){
  if(item.deviceId)await tx.device.update({where:{id:item.deviceId},data:{status:'available'}});
  if(item.productId)await tx.product.update({where:{id:item.productId},data:{stock:{increment:item.quantity}}});
  if(item.deviceId||item.productId)await tx.inventoryTransaction.create({data:{invoiceId:id,deviceId:item.deviceId,productId:item.productId,delta:item.quantity,reason:'Invoice cancellation and return'}});
 }
 for(const p of inv.payments.filter(p=>p.amount>0))await tx.payment.create({data:{requestId:'refund-'+p.id,invoiceId:id,amount:-p.amount,method:p.method,repairId:p.repairId}});
 await audit(tx,'cancel invoice and refund',id,label.parse(reason));await enqueue(tx);
 return invoiceView(await tx.invoice.findUnique({where:{id},include:includeInvoice}));
});}
