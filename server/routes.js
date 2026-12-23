import {z} from 'zod';
import {defaults,integer,label,note,customerSchema,methods,statuses,taxModes,fail,imeis,deviceView,invoiceView,includeInvoice,audit,enqueue,customerFor,serial,sqliteMode,consistentRead} from './common.js';
import {preview,finalize,cancel} from './billing.js';
import {invoiceHtml,invoicePdf} from './print.js';
import {dashboard,getReport} from './reports.js';
import {googleConfigured} from './google.js';
const id=z.string().min(1).max(100);
const date=z.iso.date().transform(v=>new Date(v+'T12:00:00+05:30'));
const deviceSchema=z.object({brand:label,model:label,imei1:note,imei2:note,ram:note,storage:note,color:note,serial:note,warranty:note,accessories:note,condition:z.enum(['New','Used']).default('New'),notes:note,purchaseDate:z.union([z.iso.date(),z.literal('')]).default(''),cost:integer,sellingPrice:integer,supplier:note});
const productSchema=z.object({name:label,sku:label,category:label,cost:integer,sellingPrice:integer,stock:integer,threshold:integer,supplier:note});
const jobSchema=z.object({customer:customerSchema,brand:label,model:label,imei:note,imei2:note,problem:label,estimate:integer,condition:note,notes:note,receivedDate:z.iso.date(),expectedDate:z.union([z.iso.date(),z.literal('')]).default(''),advance:integer.default(0),method:z.enum(methods).default('Cash'),requestId:z.uuid()});
const jobInclude={customer:true,parts:true,payments:true,invoices:{select:{id:true,number:true,status:true}}};
const supplierLink=name=>name?{supplier:{connectOrCreate:{where:{name},create:{name}}}}:{};
const configSchema=z.object({name:label,address:label,phone:label,phone2:note,gstin:z.string().trim().toUpperCase().regex(/^$|^[0-9]{2}[A-Z0-9]{13}$/),prefix:z.string().trim().max(16),defaultTax:z.number().int().min(0).max(10000),taxMode:z.enum(taxModes),inclusive:z.boolean(),footer:note,upi:note,bank:note,paymentInfo:note,format:z.enum(['a4','thermal']),timezone:z.literal('Asia/Kolkata'),currency:z.literal('INR'),logo:z.string().max(800000).refine(s=>s==='/original-jm.jpg'||/^data:image\/(jpeg;base64,\/9j\/|png;base64,iVBORw0KGgo)[A-Za-z0-9+/=]+$/.test(s),'Upload a JPEG or PNG logo under 550 KB.')});
export function routes(app,db,queue){
 const get=(url,fn)=>app.get('/api/'+url,async(req,res)=>res.json({data:await fn(req)}));
 const post=(url,fn)=>app.post('/api/'+url,async(req,res)=>res.json({data:await fn(req.body,req)}));
 const write=fn=>serial(db,async tx=>{const result=await fn(tx);await enqueue(tx);return result;});
 get('settings',async()=> (await db.shopSettings.findUnique({where:{id:1}})).data);
 post('settings',raw=>write(async tx=>{const data=configSchema.parse(raw);if(!data.gstin&&data.taxMode!=='none')fail('Set GSTIN or select no tax.');await tx.shopSettings.update({where:{id:1},data:{data}});await audit(tx,'settings updated','shop');return data;}));
 get('dashboard',()=>dashboard(db));get('reports',req=>getReport(db,req.query));
 get('devices',async()=> (await db.device.findMany({include:{identifiers:true,supplier:true},orderBy:{createdAt:'desc'}})).map(deviceView));
 post('devices',raw=>write(async tx=>{
  const {brand,model,imei1,imei2,cost,sellingPrice,supplier,...data}=deviceSchema.parse(raw);
  const checked=imeis(imei1,imei2);
  const record=await tx.device.create({data:{brand,model,cost,sellingPrice,data,...supplierLink(supplier),identifiers:{create:[checked.imei1,checked.imei2].flatMap((value,index)=>value?[{slot:index+1,value}]:[])}},include:{identifiers:true}});
  await tx.inventoryTransaction.create({data:{deviceId:record.id,delta:1,reason:'Purchase'}});return deviceView(record);
 }));
 post('devices/lookup',async raw=>{
  const keys=z.array(z.string()).min(1).max(2).parse(raw.identifiers);const checked=imeis(keys[0],keys[1]);const values=Object.values(checked).filter(Boolean);
  const records=await db.device.findMany({where:{identifiers:{some:{value:{in:values}}}},include:{identifiers:true}});
  const purchases=await db.invoice.findMany({where:{items:{some:{deviceId:{in:records.map(d=>d.id)}}}},select:{id:true,number:true,date:true,status:true,customerInfo:true},orderBy:{date:'desc'}});
  const all=[...new Set([...values,...records.flatMap(r=>r.identifiers.map(i=>i.value))])];
  const repairs=await db.repairJob.findMany({where:{OR:[{imei:{in:all}},{imei2:{in:all}}]},include:jobInclude,orderBy:{createdAt:'desc'}});
  return {devices:records.map(deviceView),purchases,repairs};
 });
 get('products',()=>db.product.findMany({include:{supplier:true},orderBy:{name:'asc'}}));
 post('products',raw=>write(async tx=>{const {supplier,...data}=productSchema.parse(raw);const p=await tx.product.create({data:{...data,...supplierLink(supplier)}});await tx.inventoryTransaction.create({data:{productId:p.id,delta:p.stock,reason:'Opening stock'}});return p;}));
 post('products/:id/adjust',(raw,req)=>write(async tx=>{
  const {delta,reason}=z.object({delta:z.number().int().min(-1000000).max(1000000).refine(Boolean),reason:label}).parse(raw);
  const p=await tx.product.updateMany({where:{id:req.params.id,stock:{gte:Math.max(0,-delta)}},data:{stock:{increment:delta}}});if(!p.count)fail('Unknown product or stock would become negative.');
  return tx.inventoryTransaction.create({data:{productId:req.params.id,delta,reason}});
 }));
 get('inventory',()=>db.inventoryTransaction.findMany({orderBy:{createdAt:'desc'},include:{device:true,product:true},take:1000}));
 get('customers',()=>db.customer.findMany({orderBy:{name:'asc'},include:{invoices:{select:{id:true,number:true,date:true,status:true,totals:true,payments:true,items:{select:{snapshot:true}}}},repairs:{select:{number:true,id:true,imei:true,imei2:true,status:true,model:true}}}}));
 post('customers',raw=>write(tx=>customerFor(tx,raw)));
 get('invoices',async()=> (await db.invoice.findMany({orderBy:{date:'desc'},include:includeInvoice})).map(invoiceView));
 get('invoices/:id',async req=>invoiceView(await db.invoice.findUniqueOrThrow({where:{id:req.params.id},include:includeInvoice})));
 post('invoices',raw=>finalize(db,raw));post('invoices/:id/cancel',(raw,req)=>cancel(db,req.params.id,raw.reason));
 app.post('/api/invoice-preview',async(req,res)=>{const draft=await preview(db,req.body);res.json({data:{html:invoiceHtml(draft,draft.shop,req.query.format||'a4'),totals:draft}});});
 app.get('/api/invoices/:id/print',async(req,res)=>{
  const inv=invoiceView(await db.invoice.findUniqueOrThrow({where:{id:req.params.id},include:includeInvoice}));
  const format=req.query.format==='thermal'?'thermal':'a4';
  if(req.query.pdf==='1'){res.attachment(inv.number.replace(/[^a-z0-9-]/gi,'_')+'.pdf').type('application/pdf').send(await invoicePdf(inv,inv.shop,format));}else res.type('html').send(invoiceHtml(inv,inv.shop,format));
 });
 get('payments',()=>db.payment.findMany({include:{invoice:{select:{number:true,customerInfo:true}},repair:{select:{number:true,customer:true}}},orderBy:{date:'desc'}}));
 post('payments',raw=>write(async tx=>{
  const p=z.object({invoiceId:id.optional(),repairId:id.optional(),requestId:z.uuid(),amount:integer.min(1),method:z.enum(methods)}).parse(raw);
  const old=await tx.payment.findUnique({where:{requestId:p.requestId}});if(old)return old;
  if(Boolean(p.invoiceId)===Boolean(p.repairId))fail('Select exactly one invoice or repair.');
  if(p.invoiceId){const i=invoiceView(await tx.invoice.findUniqueOrThrow({where:{id:p.invoiceId},include:includeInvoice}));if(i.status==='cancelled'||p.amount>i.balance)fail('Payment exceeds the outstanding balance.');}
  else{const j=await tx.repairJob.findUniqueOrThrow({where:{id:p.repairId},include:jobInclude});if(j.invoices.some(i=>i.status==='finalized')||j.status==='Cancelled')fail('Use the finalized invoice or select an active job.');const paid=j.payments.filter(v=>!v.invoiceId).reduce((s,v)=>s+v.amount,0);if(p.amount+paid>(j.finalCost??j.estimate))fail('Advance exceeds the repair balance.');}
  return tx.payment.create({data:p});
 }));
 get('repairs',()=>db.repairJob.findMany({include:jobInclude,orderBy:{createdAt:'desc'}}));
 post('repairs',raw=>write(async tx=>{
  const j=jobSchema.parse(raw);const checked=imeis(j.imei,j.imei2,false);if(j.advance>j.estimate)fail('Advance exceeds estimate.');
  const c=await customerFor(tx,j.customer);
  const nextNumber=sqliteMode()?((await tx.repairJob.aggregate({_max:{number:true}}))._max.number||0)+1:undefined;
  const job=await tx.repairJob.create({data:{number:nextNumber,customerId:c.id,brand:j.brand,model:j.model,imei:checked.imei1,imei2:checked.imei2,problem:j.problem,estimate:j.estimate,data:{condition:j.condition,notes:j.notes,receivedDate:j.receivedDate,expectedDate:j.expectedDate}}});
  if(j.advance)await tx.payment.create({data:{requestId:j.requestId,repairId:job.id,amount:j.advance,method:j.method}});
  return job;
 }));
 post('repairs/:id',(raw,req)=>write(async tx=>{
  const p=z.object({status:z.enum(statuses),notes:note,finalCost:integer.nullable(),deliveryDate:z.union([z.iso.date(),z.literal('')]),parts:z.array(z.object({name:label,quantity:integer.min(1).max(10000),cost:integer})).max(100)}).parse(raw);
  const job=await tx.repairJob.findUniqueOrThrow({where:{id:req.params.id},include:jobInclude});
  const billed=job.invoices.some(i=>i.status==='finalized');
  if(billed&&(p.status==='Cancelled'||p.finalCost!==job.finalCost||JSON.stringify(p.parts)!==JSON.stringify(job.parts.map(({name,quantity,cost})=>({name,quantity,cost})))))fail('Billed costs are locked. Cancel the invoice for a correction.');
  if(p.status==='Cancelled'&&job.payments.reduce((s,x)=>s+x.amount,0)>0)fail('Refund collected advances before cancelling.');
  if(!billed&&p.finalCost!==null&&p.finalCost<job.payments.filter(x=>!x.invoiceId).reduce((s,x)=>s+x.amount,0))fail('Final cost is below the advance.');
  return tx.repairJob.update({where:{id:job.id},data:{status:p.status,finalCost:p.finalCost,data:{...job.data,notes:p.notes,deliveryDate:p.deliveryDate},...(!billed?{parts:{deleteMany:{},create:p.parts}}:{})}});
 }));
 post('repairs/:id/refund',(raw,req)=>write(async tx=>{
  const job=await tx.repairJob.findUniqueOrThrow({where:{id:req.params.id},include:jobInclude});
  for(const p of job.payments.filter(x=>!x.invoiceId&&x.amount>0&&!job.payments.some(r=>r.requestId==='refund-'+x.id)))await tx.payment.create({data:{requestId:'refund-'+p.id,repairId:job.id,amount:-p.amount,method:p.method}});
  await audit(tx,'refund repair advance',job.id,label.parse(raw.reason));return true;
 }));
 get('expenses',()=>db.expense.findMany({orderBy:{date:'desc'}}));
 post('expenses',raw=>write(tx=>tx.expense.create({data:z.object({description:label,category:label,amount:integer.min(1),date}).parse(raw)})));
 get('sync',async()=>({configured:googleConfigured(),jobs:await db.googleSyncJob.findMany({orderBy:{updatedAt:'desc'},take:50}),lastSuccess:(await db.googleSyncJob.findFirst({where:{status:'done'},orderBy:{updatedAt:'desc'}}))?.updatedAt}));
 post('sync',async()=>{if(!googleConfigured())fail('Google is disconnected. Configure the server credentials and private Drive folder first.',409);await db.googleSyncJob.updateMany({where:{status:'retry'},data:{runAfter:new Date()}});await enqueue(db);void queue.run();return true;});
 get('audit',()=>db.auditLog.findMany({orderBy:{createdAt:'desc'},take:100}));
 get('backup',()=>db.$transaction(async tx=>Object.fromEntries(await Promise.all(['shopSettings','customer','supplier','device','identifier','product','inventoryTransaction','invoice','invoiceItem','payment','repairJob','repairPart','expense','auditLog','googleSyncJob'].map(async key=>[key,await tx[key].findMany()]))),consistentRead()));
}
