import {z} from 'zod';
import {confirmImeis} from '../imei-scanner/src/imei.js';
export const defaults={name:'JAIN MOBILE PACHORE',address:'',phone:'',phone2:'',gstin:'',prefix:'JM-',defaultTax:0,taxMode:'none',inclusive:false,footer:'JM MOBILE',upi:'',bank:'',paymentInfo:'',logo:'/original-jm.jpg',format:'a4',timezone:'Asia/Kolkata',currency:'INR'};
export const integer=z.number().int().min(0).max(2000000000);
export const label=z.string().trim().min(1).max(240);
export const note=z.string().trim().max(2000).default('');
export const customerSchema=z.object({name:label,phone:z.string().trim().regex(/^\+?[\d ()-]{7,20}$/).transform(s=>s.replace(/[ ()-]/g,'')),address:note,email:z.union([z.email(),z.literal('')]).default('')});
export const methods=['Cash','UPI','Card','Bank'];
export const statuses=['Received','Diagnosing','Waiting for Parts','Repairing','Ready for Delivery','Delivered','Cancelled'];
export const taxModes=['none','split','igst'];
export const fail=(message,status=400)=>{throw Object.assign(new Error(message),{status});};
export function imeis(a,b,required=true){if(!required&&!a&&!b)return {};try{return confirmImeis(a,b);}catch(e){fail(e.message);}}
export function deviceView(d){const {identifiers,data,...rest}=d;return {...data,...rest,imei1:identifiers.find(i=>i.slot===1)?.value||null,imei2:identifiers.find(i=>i.slot===2)?.value||null};}
export function invoiceView(i){
 const paid=i.payments.reduce((s,p)=>s+p.amount,0);
 return {...i,...i.totals,customer:i.customerInfo,paid,balance:i.status==='cancelled'?0:i.totals.total-paid,items:i.items.map(l=>({...l,...l.snapshot}))};
}
export const includeInvoice={items:{orderBy:{position:'asc'}},payments:{orderBy:{date:'asc'}}};
export const audit=(tx,action,entity,detail='')=>tx.auditLog.create({data:{action,entity,detail}});
export async function enqueue(tx){await tx.googleSyncJob.create({data:{}});}
export async function customerFor(tx,data){const value=customerSchema.parse(data);return tx.customer.upsert({where:{phone:value.phone},create:value,update:{name:value.name,...(value.address?{address:value.address}:{}),...(value.email?{email:value.email}:{})}});}
export const sqliteMode=()=>process.env.DATABASE_URL?.startsWith('file:')===true;
export const consistentRead=()=>({isolationLevel:sqliteMode()?'Serializable':'RepeatableRead'});
let writeTail=Promise.resolve();
export async function serial(db,fn){
 const transaction=async()=>{
  for(let attempt=0;;attempt++){
   try{return await db.$transaction(fn,{isolationLevel:'Serializable',timeout:20000});}
   catch(error){if(error.code!=='P2034'||attempt>=3)throw error;}
  }
 };
 if(!sqliteMode())return transaction();
 const write=writeTail.then(transaction);
 writeTail=write.catch(()=>{});
 return write;
}
