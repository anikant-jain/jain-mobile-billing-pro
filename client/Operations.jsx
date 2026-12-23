import React, {useRef,useState} from 'react';
import {api,money,paise,day,Modal,Field,PageHead,Empty} from './ui.jsx';
import {resolveScan} from '../imei-scanner/src/workflows.js';

const stages=['Received','Diagnosing','Waiting for Parts','Repairing','Ready for Delivery','Delivered','Cancelled'];
const methods=['Cash','UPI','Card','Bank'];
const customerBlank={name:'',phone:'',address:'',email:''};
const values = obj => Object.values(obj || {}).filter(v=>typeof v==='string');
const includes = (query,...parts) => parts.flat(Infinity).filter(v=>v!=null).join(' ').toLowerCase().includes(query.trim().toLowerCase());
const dateText = value => value ? new Intl.DateTimeFormat('en-IN',{timeZone:'Asia/Kolkata',day:'numeric',month:'short',year:'numeric'}).format(new Date(value)):'—';
const rupees = amount => amount==null ? '' : (amount/100).toFixed(2);
const totalPaid = rows => (rows || []).reduce((total,p)=>total+p.amount,0);
const activeInvoice = job => job.invoices?.find(i=>i.status==='finalized');
const repairDue = job => Math.max(0,(job.finalCost??job.estimate)-totalPaid(job.payments));
const printLink = (invoice,label=invoice.number) => <a href={'/api/invoices/'+encodeURIComponent(invoice.id)+'/print'} target="_blank" rel="noreferrer">{label}</a>;

function useSave(refresh,notify) {
  const lock=useRef(false);
  const [busy,setBusy]=useState(false),[error,setError]=useState('');
  const save=async(task,onSuccess,message)=>{
    if(lock.current)return;
    lock.current=true;setBusy(true);setError('');
    try {
      await task();
      onSuccess?.();
      await refresh();
      if(message)notify?.(message);
    } catch(e){setError(e.message);notify?.(e.message);}
    finally{lock.current=false;setBusy(false);}
  };
  return {busy,error,save};
}
function Search({value,onChange,label='Search records'}) {
  return <input type="search" aria-label={label} placeholder={label} value={value} onChange={e=>onChange(e.target.value)}/>;
}
function Select({label,value,onChange,options,required}) {
  return <label className="field">{label}<select value={value} required={required} onChange={e=>onChange(e.target.value)}>{options.map(item=><option key={item.value??item} value={item.value??item}>{item.label??item}</option>)}</select></label>;
}
function MoneyField({label,value,onChange,required=false,min='0',disabled=false}) {
  return <Field label={label} type="number" inputMode="decimal" min={min} step="0.01" max="20000000" value={value} onChange={e=>onChange(e.target.value)} required={required} disabled={disabled}/>;
}
function Textarea({label,value,onChange}) {
  return <label className="field">{label}<textarea rows={2} maxLength={2000} value={value} onChange={e=>onChange(e.target.value)}/></label>;
}
function CustomerFields({value,onChange,customers=[]}) {
  const change=(key,v)=>onChange({...value,[key]:v});
  const [search,setSearch]=useState('');
  const matches=search.trim()?customers.filter(c=>includes(search,c.name,c.phone)).slice(0,10):[];
  return <>
    {customers.length>0 && <div className="field"><label>Find existing customer<input type="search" value={search} placeholder="Name or mobile number" onChange={e=>setSearch(e.target.value)}/></label>
      {matches.length>0 && <div className="actions">{matches.map(c=><button key={c.id} type="button" onClick={()=>{onChange({name:c.name,phone:c.phone,address:c.address,email:c.email});setSearch('');}}>{c.name} · {c.phone}</button>)}</div>}</div>}
    <div className="grid"><Field label="Customer name" required maxLength={240} value={value.name} onChange={e=>change('name',e.target.value)}/>
      <Field label="Mobile number" required type="tel" value={value.phone} onChange={e=>change('phone',e.target.value)}/>
      <Field label="Address" value={value.address} onChange={e=>change('address',e.target.value)}/>
      <Field label="Email" type="email" value={value.email} onChange={e=>change('email',e.target.value)}/></div>
  </>;
}
function DataTable({columns,rows,empty}) {
  return rows.length?<div className="table-wrap"><table><thead><tr>{columns.map(c=><th key={c}>{c}</th>)}</tr></thead>
    <tbody>{rows.map(({id,cells})=><tr key={id}>{cells.map((cell,i)=><td key={columns[i]} data-label={columns[i]}>{cell}</td>)}</tr>)}</tbody></table></div>:<Empty>{empty}</Empty>;
}

function jobReceipt(job,settings,invoice){
  const win=window.open('','_blank','width=760,height=820');if(!win)throw Error('Allow a print window to open the job card.');
  const doc=win.document;doc.title='Repair job '+job.number;
  const style=doc.createElement('style');style.textContent='@page{size:A4;margin:18mm}body{max-width:165mm;margin:16mm auto;font:12pt/1.5 system-ui,sans-serif;color:#182b3c}h1{border-bottom:2px solid #173d62}dl{margin:0}dt{color:#526779;font-size:10pt}dd{margin:0 0 10px;white-space:pre-wrap}p{white-space:pre-wrap}';doc.head.append(style);
  const add=(tag,text)=>{const el=doc.createElement(tag);el.textContent=text;doc.body.append(el);};
  add('h2',settings.name);add('p',[settings.address,settings.phone,settings.phone2].filter(Boolean).join(' · '));
  add('h1','Repair job #'+job.number);
  const entries=[['Received',dateText(job.data?.receivedDate||job.createdAt)],['Customer',job.customer.name+' · '+job.customer.phone],
    ['Device',job.brand+' '+job.model],['IMEI 1',job.imei],['IMEI 2',job.imei2],['Reported problem',job.problem],['Condition',job.data?.condition],
    ['Status',job.status],['Expected delivery',job.data?.expectedDate],['Delivered',job.data?.deliveryDate],['Estimate',money(job.estimate)],
    ['Final repair charge',job.finalCost==null?'':money(job.finalCost)],['Invoice total',invoice?money(invoice.total):''],
    ['Collected',money(invoice?.paid??totalPaid(job.payments))],['Balance due',money(invoice?.balance??repairDue(job))],
    ['Parts used',(job.parts||[]).map(p=>p.name+' × '+p.quantity).join(', ')],['Notes',job.data?.notes]];
  const dl=doc.createElement('dl');for(const [name,value] of entries){if(!value)continue;const k=doc.createElement('dt'),v=doc.createElement('dd');k.textContent=name;v.textContent=value;dl.append(k,v);}doc.body.append(dl);
  win.focus();win.print();
}
function ScanHistory({history,device}){
  if(!history)return null;
  return <section className="card"><h3>Device history</h3>
    <p>{device ? [device.brand,device.model,device.status].filter(Boolean).join(' · ') : 'No matching inventory device.'}</p>
    {history.purchases?.map(i=><p key={i.id}>{printLink(i)} · {i.customerInfo?.name} · {dateText(i.date)} · {i.status}</p>)}
    {history.repairs?.map(r=><p key={r.id}>Job #{r.number} · {r.problem} · {r.status}</p>)}
    {!history.purchases?.length&&!history.repairs?.length&&<p>No earlier purchases or repairs found.</p>}</section>;
}
function CreateRepair({data,scan,refresh,notify,onClose}){
  const [requestId]=useState(()=>crypto.randomUUID());
  const [form,setForm]=useState({brand:'',model:'',imei:'',imei2:'',problem:'',condition:'',notes:'',estimate:'',advance:'',receivedDate:day(),expectedDate:'',method:'Cash',customer:{...customerBlank}});
  const [match,setMatch]=useState(null),[message,setMessage]=useState(''),[looking,setLooking]=useState(false);
  const {busy,error,save}=useSave(refresh,notify);
  const set=(key,value)=>setForm(f=>({...f,[key]:value}));
  const lookup=async(camera)=>{
    if(looking)return;
    setLooking(true);setMessage('');
    try{
      const result=camera?await scan('repair'):await resolveScan('repair',{imei1:form.imei,imei2:form.imei2},identifiers=>api('/devices/lookup',{identifiers}));
      if(!result)return;
      const {device,history}=result;setMatch(result);
      const previous=history?.repairs?.[0];const previousSale=history?.purchases?.find(p=>p.status==='finalized');
      const buyer=previousSale?.customerInfo||previous?.customer;
      setForm(f=>({...f,imei:device?.imei1||result.imeis.imei1||'',imei2:device?.imei2||result.imeis.imei2||'',
        brand:device?.brand||previous?.brand||f.brand,model:device?.model||previous?.model||f.model,
        customer:buyer?{name:buyer.name||'',phone:buyer.phone||'',address:buyer.address||'',email:buyer.email||''}:f.customer}));
    }catch(e){setMessage(e.message);}finally{setLooking(false);}
  };
  return <Modal title="New repair job" onClose={onClose}><form onSubmit={e=>{e.preventDefault();save(()=>api('/repairs',{...form,estimate:paise(form.estimate||'0'),advance:paise(form.advance||'0'),requestId}),onClose,'Repair job created.');}}>
    <div className="grid"><Field label="IMEI 1" inputMode="numeric" value={form.imei} onChange={e=>{setMatch(null);set('imei',e.target.value);}}/>
      <Field label="IMEI 2" inputMode="numeric" value={form.imei2} onChange={e=>{setMatch(null);set('imei2',e.target.value);}}/></div>
    <div className="actions"><button type="button" className="primary" disabled={looking} onClick={()=>lookup(true)}>Scan IMEI</button>
      <button type="button" disabled={looking||!(form.imei||form.imei2)} onClick={()=>lookup(false)}>Look up IMEI</button></div>
    {message&&<p role="alert">{message}</p>}<ScanHistory history={match?.history} device={match?.device}/>
    <h3>Customer</h3><CustomerFields value={form.customer} customers={data.customers} onChange={v=>set('customer',v)}/>
    <h3>Device and service</h3><div className="grid">
      {['brand','model'].map(key=><Field key={key} label={key==='brand'?'Brand':'Model'} maxLength={240} required value={form[key]} onChange={e=>set(key,e.target.value)}/>)}
      <Field label="Received date" type="date" required value={form.receivedDate} onChange={e=>set('receivedDate',e.target.value)}/>
      <Field label="Expected delivery" type="date" min={form.receivedDate} value={form.expectedDate} onChange={e=>set('expectedDate',e.target.value)}/></div>
    <Field label="Reported problem" required maxLength={240} value={form.problem} onChange={e=>set('problem',e.target.value)}/>
    <Textarea label="Device condition" value={form.condition} onChange={v=>set('condition',v)}/>
    <Textarea label="Technician notes" value={form.notes} onChange={v=>set('notes',v)}/>
    <div className="grid"><MoneyField label="Estimate (₹)" value={form.estimate} onChange={v=>set('estimate',v)}/>
      <MoneyField label="Advance received (₹)" value={form.advance} onChange={v=>set('advance',v)}/>
      <Select label="Payment method" value={form.method} options={methods} onChange={v=>set('method',v)}/></div>
    {error&&<p role="alert">{error}</p>}<div className="actions"><button className="primary" disabled={busy||looking}>Create job card</button></div>
  </form></Modal>;
}

function JobEditor({job,data,onClose,refresh,notify,navigate,setDraft}){
  const [stage,setStage]=useState(job.status),[final,setFinal]=useState(rupees(job.finalCost)),[notes,setNotes]=useState(job.data?.notes||'');
  const [delivery,setDelivery]=useState(job.data?.deliveryDate||''),[parts,setParts]=useState((job.parts||[]).map(p=>({name:p.name,quantity:String(p.quantity),cost:rupees(p.cost)})));
  const [refund,setRefund]=useState(false),[reason,setReason]=useState(''),[paying,setPaying]=useState(false);
  const {busy,error,save}=useSave(refresh,notify);const billed=activeInvoice(job);
  const invoiced=data.invoices.find(i=>i.id===billed?.id);
  const due=invoiced?.balance??repairDue(job);
  const unallocated=totalPaid(job.payments.filter(p=>!p.invoiceId));
  const setPart=(i,key,value)=>setParts(all=>all.map((p,j)=>j===i?{...p,[key]:value}:p));
  if(paying)return <PaymentForm data={data} initial={billed?'i:'+billed.id:'r:'+job.id} refresh={refresh} notify={notify} onClose={()=>setPaying(false)}/>;
  return <Modal title={'Repair job #'+job.number} onClose={onClose}>
    <p><strong>{job.brand} {job.model}</strong> · {job.customer.name} · {job.customer.phone}</p><p>{job.problem}</p>
    {(job.imei||job.imei2)&&<p>{[job.imei&&'IMEI 1 '+job.imei,job.imei2&&'IMEI 2 '+job.imei2].filter(Boolean).join(' · ')}</p>}
    <p>Received {dateText(job.data?.receivedDate||job.createdAt)}{job.data?.expectedDate?' · Expected '+dateText(job.data.expectedDate):''}</p>
    {job.data?.condition&&<p>Condition · {job.data.condition}</p>}
    <p>Estimate {money(job.estimate)} · Collected {money(invoiced?.paid??totalPaid(job.payments))} · Balance {money(due)}</p>
    <div className="actions"><button type="button" onClick={()=>{try{jobReceipt(job,data.settings,invoiced);}catch(e){notify(e.message);}}}>Print job card</button>
      {billed?printLink(billed,'Open invoice '+billed.number):job.status!=='Cancelled'&&<button type="button" onClick={()=>{setDraft({repair:job});navigate('New Invoice');}}>Create repair invoice</button>}
      {due>0&&job.status!=='Cancelled'&&<button type="button" onClick={()=>setPaying(true)}>Record payment</button>}
      {!billed&&unallocated>0&&<button type="button" onClick={()=>setRefund(!refund)}>Refund advance</button>}</div>
    {refund&&<form className="card" onSubmit={e=>{e.preventDefault();save(()=>api('/repairs/'+job.id+'/refund',{reason}),()=>setRefund(false),'Repair advance refunded.');}}>
      <Field label="Reason for refund" required maxLength={240} value={reason} onChange={e=>setReason(e.target.value)}/>
      <button disabled={busy}>Confirm refund of {money(unallocated)}</button></form>}
    <form onSubmit={e=>{e.preventDefault();save(()=>api('/repairs/'+job.id,{status:stage,notes,deliveryDate:delivery,finalCost:final===''?null:paise(final),parts:parts.map(p=>({name:p.name,quantity:Number(p.quantity),cost:paise(p.cost)}))}),onClose,'Repair job updated.');}}>
      <div className="grid"><Select label="Repair status" value={stage} options={stages} onChange={v=>{setStage(v);if(v==='Delivered'&&!delivery)setDelivery(day());}}/>
        <Field label="Delivery date" type="date" required={stage==='Delivered'} value={delivery} onChange={e=>setDelivery(e.target.value)}/>
        <MoneyField label="Final repair charge (₹)" value={final} onChange={setFinal} disabled={!!billed}/></div>
      <Textarea label="Technician notes" value={notes} onChange={setNotes}/><h3>Parts used</h3>
      {parts.map((p,i)=><div className="grid" key={i}>
        <Field label="Part name" required disabled={!!billed} value={p.name} onChange={e=>setPart(i,'name',e.target.value)}/>
        <Field label="Quantity" type="number" min="1" max="10000" required disabled={!!billed} value={p.quantity} onChange={e=>setPart(i,'quantity',e.target.value)}/>
        <MoneyField label="Unit cost (₹)" required disabled={!!billed} value={p.cost} onChange={v=>setPart(i,'cost',v)}/>
        {!billed&&<button type="button" onClick={()=>setParts(all=>all.filter((_,j)=>j!==i))}>Remove part</button>}</div>)}
      {!billed&&<button type="button" onClick={()=>setParts(all=>[...all,{name:'',quantity:'1',cost:'0'}])}>Add part</button>}
      {error&&<p role="alert">{error}</p>}<div className="actions"><button className="primary" disabled={busy}>Save job changes</button></div></form>
  </Modal>;
}
export function Repairs(props){
  const [search,setSearch]=useState(''),[status,setStatus]=useState('All statuses'),[opened,setOpened]=useState(null);
  const jobs=props.data.repairs.filter(j=>(status==='All statuses'||j.status===status)&&includes(search,j.number,j.customer.name,j.customer.phone,j.brand,j.model,j.imei,j.imei2,j.problem));
  const job=props.data.repairs.find(j=>j.id===opened);
  return <><PageHead title="Repairs"><button className="primary" onClick={()=>setOpened('new')}>New repair job</button></PageHead>
    <section className="card"><div className="toolbar"><Search value={search} onChange={setSearch} label="Search job, customer, device or IMEI"/><Select label="Status" options={['All statuses',...stages]} value={status} onChange={setStatus}/></div>
      <DataTable columns={['Job','Customer','Device','Status','Estimate','']} rows={jobs.map(j=>({id:j.id,cells:['#'+j.number,j.customer.name,j.brand+' '+j.model,j.status,money(j.estimate),<button onClick={()=>setOpened(j.id)}>Open job</button>]}))} empty="No matching repair jobs."/></section>
    {opened==='new'&&<CreateRepair {...props} onClose={()=>setOpened(null)}/>}
    {job&&<JobEditor key={job.id} {...props} job={job} onClose={()=>setOpened(null)}/>}</>;
}

function customerFacts(customer){
  const sales=(customer.invoices||[]).filter(i=>i.status==='finalized');
  const sorted=[...sales].sort((a,b)=>b.date.localeCompare(a.date));
  return {total:sales.reduce((n,i)=>n+i.totals.total,0),balance:sales.reduce((n,i)=>n+Math.max(0,i.totals.total-totalPaid(i.payments)),0),
    last:sorted[0]?.date};
}
function CustomerForm({initial,refresh,notify,onClose}){
  const [value,setValue]=useState(initial?{name:initial.name,phone:initial.phone,address:initial.address,email:initial.email}:{...customerBlank});
  const {busy,error,save}=useSave(refresh,notify);
  return <Modal title="Add customer" onClose={onClose}><form onSubmit={e=>{e.preventDefault();save(()=>api('/customers',value),onClose,'Customer saved.');}}>
    <CustomerFields value={value} onChange={setValue}/>{error&&<p role="alert">{error}</p>}<button className="primary" disabled={busy}>Save customer</button>
  </form></Modal>;
}
export function Customers(props){
  const [search,setSearch]=useState(''),[opened,setOpened]=useState(null);
  const list=props.data.customers.filter(c=>includes(search,c.name,c.phone,c.email,c.address,
    c.invoices.map(i=>[i.number,i.items?.map(l=>[l.snapshot?.imei1,l.snapshot?.imei2])]),c.repairs.map(j=>[j.imei,j.imei2])));
  const c=props.data.customers.find(c=>c.id===opened),facts=c?customerFacts(c):null;
  return <><PageHead title="Customers"><button className="primary" onClick={()=>setOpened('new')}>Add customer</button></PageHead>
    <section className="card"><div className="toolbar"><Search value={search} onChange={setSearch} label="Search name, mobile, invoice or IMEI"/></div>
      <DataTable columns={['Name','Mobile','Total spending','Balance due','Last purchase','']} rows={list.map(c=>{
        const f=customerFacts(c);return {id:c.id,cells:[c.name,c.phone,money(f.total),money(f.balance),dateText(f.last),<button onClick={()=>setOpened(c.id)}>View history</button>]};
      })} empty="No matching customers."/></section>
    {opened==='new'&&<CustomerForm {...props} onClose={()=>setOpened(null)}/>}
    {c&&<Modal title={c.name} onClose={()=>setOpened(null)}><p>{[c.phone,c.email,c.address].filter(Boolean).join(' · ')}</p>
      <p>Total spending {money(facts.total)} · Balance due {money(facts.balance)}</p>
      <h3>Purchases</h3><DataTable columns={['Invoice','Date','Status','Amount','Balance']} rows={c.invoices.map(i=>({id:i.id,cells:[printLink(i),dateText(i.date),i.status,money(i.totals.total),money(i.status==='cancelled'?0:Math.max(0,i.totals.total-totalPaid(i.payments)))]}))} empty="No purchases recorded."/>
      <h3>Repair history</h3><DataTable columns={['Job','Device','IMEI','Status']} rows={c.repairs.map(r=>({id:r.id,cells:['#'+r.number,r.model,[r.imei,r.imei2].filter(Boolean).join(' · '),r.status]}))} empty="No repair jobs recorded."/>
    </Modal>}</>;
}

function paymentTargets(data){
  const invoices=data.invoices.filter(i=>i.status==='finalized'&&i.balance>0).map(i=>({value:'i:'+i.id,label:i.number+' · '+i.customer.name+' · '+money(i.balance),due:i.balance}));
  const jobs=data.repairs.filter(j=>!activeInvoice(j)&&j.status!=='Cancelled'&&repairDue(j)>0).map(j=>({value:'r:'+j.id,label:'Job #'+j.number+' · '+j.customer.name+' · '+money(repairDue(j)),due:repairDue(j)}));
  return [...invoices,...jobs];
}
function PaymentForm({data,initial='',refresh,notify,onClose}){
  const targets=paymentTargets(data);
  const [target,setTarget]=useState(initial),[amount,setAmount]=useState(''),[method,setMethod]=useState('Cash');
  const [requestId]=useState(()=>crypto.randomUUID());
  const selected=targets.find(t=>t.value===target);
  const {busy,error,save}=useSave(refresh,notify);
  return <Modal title="Record payment" onClose={onClose}>
    {!targets.length?<Empty>No outstanding invoices or repair balances.</Empty>:<form onSubmit={e=>{e.preventDefault();save(()=>{
      if(!selected)throw Error('Choose an invoice or repair.');
      const value=paise(amount);if(value>selected.due)throw Error('Payment exceeds the remaining balance.');
      return api('/payments',{requestId,amount:value,method,[target[0]==='i'?'invoiceId':'repairId']:target.slice(2)});
    },onClose,'Payment recorded.');}}>
      <Select label="Invoice or repair job" required value={target} onChange={setTarget} options={[{label:'Choose a balance',value:''},...targets]}/>
      {selected&&<p>Balance due {money(selected.due)}</p>}<div className="grid"><MoneyField label="Amount received (₹)" value={amount} min=".01" required onChange={setAmount}/>
        <Select label="Payment method" value={method} options={methods} onChange={setMethod}/></div>
      {error&&<p role="alert">{error}</p>}<button className="primary" disabled={busy||!target}>Record payment</button>
    </form>}</Modal>;
}
export function Payments(props){
  const [search,setSearch]=useState(''),[method,setMethod]=useState('All methods'),[opened,setOpened]=useState(false);
  const list=props.data.payments.filter(p=>(method==='All methods'||p.method===method)&&includes(search,p.invoice?.number,p.repair?.number,p.invoice?.customerInfo?.name,p.repair?.customer?.name,p.method,p.amount<0?'Refund':'Payment'));
  return <><PageHead title="Payments"><button className="primary" onClick={()=>setOpened(true)}>Record payment</button></PageHead>
    <section className="card"><div className="toolbar"><Search value={search} onChange={setSearch} label="Search invoice, repair or customer"/>
      <Select label="Payment method" value={method} onChange={setMethod} options={['All methods',...methods]}/></div>
      <DataTable columns={['Date','Customer','Reference','Method','Entry','Amount']} rows={list.map(p=>({id:p.id,cells:[dateText(p.date),p.invoice?.customerInfo?.name||p.repair?.customer?.name,
        p.invoice?printLink({id:p.invoiceId,number:p.invoice.number}):'Job #'+p.repair?.number,p.method,p.amount<0?'Refund':'Payment',money(p.amount)]}))} empty="No matching payments."/></section>
    {opened&&<PaymentForm {...props} onClose={()=>setOpened(false)}/>}</>;
}

function ExpenseForm({refresh,notify,onClose}){
  const [form,setForm]=useState({description:'',category:'',amount:'',date:day()});
  const set=(key,v)=>setForm(prior=>({...prior,[key]:v}));
  const {busy,error,save}=useSave(refresh,notify);
  return <Modal title="Record expense" onClose={onClose}><form onSubmit={e=>{e.preventDefault();save(()=>api('/expenses',{...form,amount:paise(form.amount)}),onClose,'Expense recorded.');}}>
    <Field label="Description" required maxLength={240} value={form.description} onChange={e=>set('description',e.target.value)}/>
    <div className="grid"><Field label="Category" required list="jm-expense-types" maxLength={240} value={form.category} onChange={e=>set('category',e.target.value)}/>
      <datalist id="jm-expense-types">{['Rent','Utilities','Transport','Supplies','Professional fees','Other'].map(c=><option key={c}>{c}</option>)}</datalist>
      <MoneyField label="Amount (₹)" min=".01" required value={form.amount} onChange={v=>set('amount',v)}/>
      <Field label="Expense date" type="date" required value={form.date} onChange={e=>set('date',e.target.value)}/></div>
    {error&&<p role="alert">{error}</p>}<button className="primary" disabled={busy}>Save expense</button>
  </form></Modal>;
}
export function Expenses(props){
  const [search,setSearch]=useState(''),[opened,setOpened]=useState(false);
  const list=props.data.expenses.filter(e=>includes(search,e.description,e.category));
  return <><PageHead title="Expenses"><button className="primary" onClick={()=>setOpened(true)}>Record expense</button></PageHead>
    <div className="card"><div className="toolbar"><Search value={search} onChange={setSearch} label="Search expense or category"/></div>
      <DataTable columns={['Date','Category','Description','Amount']} rows={list.map(e=>({id:e.id,cells:[dateText(e.date),e.category,e.description,money(e.amount)]}))} empty="No matching expenses."/></div>
    {opened&&<ExpenseForm {...props} onClose={()=>setOpened(false)}/>}</>;
}

export function MobileSales({data,navigate}){
  const [search,setSearch]=useState(''),[status,setStatus]=useState('All sales');
  const lines=data.invoices.flatMap(i=>i.items.filter(l=>l.kind==='device').map(line=>({i,line}))).filter(({i,line})=>
    (status==='All sales'||i.status===status)&&includes(search,i.number,i.customer.name,i.customer.phone,line.description,values(line.snapshot)));
  return <><PageHead title="Mobile sales"><button className="primary" onClick={()=>navigate('New Invoice')}>Create invoice</button></PageHead>
    <section className="card"><div className="toolbar"><Search value={search} onChange={setSearch} label="Search phone, IMEI, customer or invoice"/>
      <Select label="Sale status" value={status} onChange={setStatus} options={['All sales',{label:'Finalized',value:'finalized'},{label:'Cancelled',value:'cancelled'}]}/></div>
      <DataTable columns={['Device','IMEI','Customer','Invoice','Date','Billed','Cost','Gross profit','Status']} rows={lines.map(({i,line})=>({
        id:line.id,cells:[line.description,[line.snapshot?.imei1,line.snapshot?.imei2].filter(Boolean).join(' · '),i.customer.name,printLink(i),dateText(i.date),money(line.total),money(line.cost),money(i.status==='cancelled'?0:line.total-line.tax-line.cost),i.status]
      }))} empty="No matching mobile sales."/></section></>;
}
