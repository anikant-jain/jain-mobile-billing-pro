import React, { useEffect, useMemo, useRef, useState } from 'react';
import { api, money, paise, Modal, Field, PageHead, Empty } from './ui.jsx';
import './invoice.css';

const methods = ['Cash', 'UPI', 'Card', 'Bank'];
const emptyCustomer = { name:'', phone:'', address:'', email:'' };
const dateLabel = d => new Intl.DateTimeFormat('en-IN', {timeZone:'Asia/Kolkata', day:'numeric', month:'short', year:'numeric'}).format(new Date(d));
const rupees = value => ((value || 0) / 100).toFixed(2);
const makeKey = () => crypto.randomUUID();
const newLine = (kind, settings, input = {}) => ({
  key:makeKey(), kind, description:'', quantity:1, price:'0.00', discount:'0', rate:rupees(settings.defaultTax),
  notes:'', ...input
});

function initialize(seed, data) {
  if (seed?.editor) return seed.editor;
  const settings = data.settings;
  const cart = { requestId:makeKey(), customer:{...emptyCustomer}, lines:[], discount:'0', received:'0',
    method:'Cash', taxMode:settings.taxMode || 'none', inclusive:!!settings.inclusive, repair:null, notice:'' };
  if (seed?.repair) {
    const job = seed.repair;
    cart.customer = {...emptyCustomer,...job.customer};
    cart.repair = job;
    cart.lines.push(newLine('repair', settings, {description:'Repair #' + job.number + ' · ' + job.brand + ' ' + job.model,
      price:rupees(job.finalCost ?? job.estimate), details:job.problem}));
  }
  if (seed?.duplicate) {
    const source = seed.duplicate;
    cart.customer = {...emptyCustomer,...source.customer};
    cart.taxMode = settings.gstin ? source.taxMode : 'none';
    cart.inclusive = !!source.inclusive;
    cart.discount = rupees(source.invoiceDiscount);
    const omitted = [];
    for (const item of source.items) {
      const device = item.deviceId && data.devices.find(d => d.id===item.deviceId && d.status==='available');
      const product = item.productId && data.products.find(p => p.id===item.productId && p.stock>=item.quantity);
      if ((item.kind==='device' && !device) || (item.kind==='product' && !product) || item.kind==='repair') {
        omitted.push(item.description);
        continue;
      }
      cart.lines.push(newLine(item.kind, settings, {ref:device?.id || product?.id, description:item.description,
        quantity:item.quantity, price:rupees(item.unitPrice), discount:rupees(item.itemDiscount ?? item.discount),
        rate:rupees(item.rateBps), notes:item.kind==='custom' ? item.details || '' : '',
        details: device ? deviceDetails(device) : ''}));
    }
    if (omitted.length) cart.notice = 'Select available stock or a new repair for: ' + omitted.join(', ');
  }
  return cart;
}

function deviceDetails(d) {
  return [d.ram,d.storage,d.color,d.imei1 && 'IMEI 1: ' + d.imei1,d.imei2 && 'IMEI 2: ' + d.imei2,
    d.warranty && 'Warranty: ' + d.warranty].filter(Boolean).join(' · ');
}

function requestFor(cart) {
  const currency = v => {
    const s = String(v).trim();
    if (!/^\d+(\.\d{0,2})?$/.test(s)) throw new Error('Amounts and tax rates need a positive number or zero, with up to two decimal places.');
    return paise(s);
  };
  return { requestId:cart.requestId, customer:cart.customer, discount:currency(cart.discount || 0),
    method:cart.method, received:currency(cart.received || 0), inclusive:cart.inclusive, taxMode:cart.taxMode,
    ...(cart.repair ? {repairId:cart.repair.id} : {}),
    items:cart.lines.map(l => ({kind:l.kind,ref:l.ref,description:l.description,notes:l.notes,quantity:Number(l.quantity),
      unitPrice:currency(l.price),discount:currency(l.discount || 0),rateBps:currency(l.rate || 0)})) };
}

function InvoicePaper({html, src, thermal=false, frameRef, onLoad}) {
  const wrapper = useRef(null);
  const [width, setWidth] = useState(0);
  useEffect(() => {
    const observer = new ResizeObserver(entries => setWidth(entries[0].contentRect.width));
    observer.observe(wrapper.current);
    return () => observer.disconnect();
  }, []);
  const paper = thermal ? 306 : 804;
  const scale = Math.min(1, (width || paper) / paper);
  return <div ref={wrapper} className="inv-paper"><div style={{width:paper*scale,height:Math.min(680,window.innerHeight*.6)}}>
    <iframe title="Invoice print preview" ref={frameRef} src={src} srcDoc={html} onLoad={onLoad} style={{width:paper,height:'100%',zoom:scale,minHeight:Math.min(680,window.innerHeight*.6)/scale}} />
  </div></div>;
}

function Totals({totals, received, advance}) {
  const collected = (received || 0) + advance;
  return <dl className="inv-totals">
    {[['Subtotal',totals.subtotal],['Discount',totals.discount],['Taxable amount',totals.total-totals.tax],
      ['GST',totals.tax],['Grand total',totals.total],...(advance ? [['Repair advance',advance]] : []),
      ['Balance due',Math.max(0,totals.total-collected)],...(collected>totals.total ? [['Change to return',collected-totals.total]] : [])]
      .map(([label,value])=><div key={label} className={label==='Grand total'?'inv-grand':''}><dt>{label}</dt><dd>{money(value)}</dd></div>)}
  </dl>;
}

export function NewInvoice({data,refresh,navigate,notify,scan,draft,setDraft}) {
  const [cart,setCart] = useState(()=>initialize(draft,data));
  const [query,setQuery] = useState('');
  const [customers,setCustomers] = useState('');
  const [modal,setModal] = useState('');
  const [busy,setBusy] = useState(false);
  const [error,setError] = useState('');
  const [calc,setCalc] = useState(null);
  const [retry,setRetry] = useState(0);
  const [saved,setSaved] = useState(null);
  const [format,setFormat] = useState(data.settings.format || 'a4');
  const form = useRef(null);
  const pending = useRef(false);
  useEffect(()=>{ if(!saved) setDraft({editor:cart}); },[cart,saved,setDraft]);
  const patch = fields => setCart(c=>({...c,...fields}));
  const linePatch = (key,fields) => setCart(c=>({...c,lines:c.lines.map(l=>l.key===key?{...l,...fields}:l)}));
  const customerPatch = (key,value) => setCart(c=>({...c,customer:{...c.customer,[key]:value}}));
  const body = useMemo(()=>{try{return requestFor(cart);}catch{return null;}},[cart]);
  const ready = !!(body && cart.lines.length && cart.lines.every(l=>l.description.trim() && Number(l.quantity)>0) &&
    cart.customer.name.trim() && /^\+?[\d ()-]{7,20}$/.test(cart.customer.phone.trim()));
  useEffect(()=>{
    if(!ready || saved) return;
    let active = true;
    const timer = setTimeout(async()=>{
      try {
        const preview = await api('/invoice-preview?format='+format,body);
        if(active) setCalc({body,format,...preview});
      } catch(e) { if(active) setCalc({body,format,error:e.message}); }
    },300);
    return ()=>{active=false;clearTimeout(timer);};
  },[body,ready,format,retry,saved]);
  const current = calc?.body===body && calc.format===format ? calc : null;
  const advance = cart.repair?.payments.filter(p=>!p.invoiceId).reduce((sum,p)=>sum+p.amount,0) || 0;
  const q = query.toLowerCase().trim();
  const matches = q ? [
    ...data.devices.filter(d=>d.status==='available' && [d.brand,d.model,d.imei1,d.imei2].join(' ').toLowerCase().includes(q)).map(item=>({kind:'device',item})),
    ...data.products.filter(p=>p.stock>0 && [p.name,p.sku].join(' ').toLowerCase().includes(q)).map(item=>({kind:'product',item}))
  ].slice(0,18) : [];
  const customerMatches = customers ? data.customers.filter(c=>[c.name,c.phone].join(' ').toLowerCase().includes(customers.toLowerCase())).slice(0,12) : [];
  function add(kind,item) {
    if(cart.lines.some(l=>l.kind===kind && l.ref===item.id)) {setError('This stock item is already in the invoice.');return;}
    const device = kind==='device';
    setCart(c=>({...c,lines:[...c.lines,newLine(kind,data.settings,{ref:item.id,
      description:device ? [item.brand,item.model].join(' ') : item.name, price:rupees(item.sellingPrice),
      details:device ? deviceDetails(item) : item.sku})]}));
    setError('');setQuery('');
  }
  async function scanned() {
    try {
      const result = await scan('invoice');
      if(result?.action==='addInvoiceLine') add('device',result.device);
      else if(result?.warning) setError(result.warning);
    } catch(e) {setError(e.message);}
  }
  function review(action) {
    if(!form.current?.reportValidity()) return;
    if(!cart.lines.length){setError('Add at least one item.');return;}
    if(!current?.totals) {setError(current?.error || 'Wait for invoice totals, then try again.');return;}
    setError('');setModal(action);
  }
  async function save() {
    if(pending.current) return;
    pending.current=true;setBusy(true);setError('');
    try {
      const result = await api('/invoices',body);
      setSaved(result);setModal('');setDraft(null);notify('Invoice '+result.number+' saved.');
      await refresh();
    } catch(e) {setError(e.message);setModal('');} finally {pending.current=false;setBusy(false);}
  }
  if(saved) return <div className="inv-work"><PageHead title={'Invoice '+saved.number}><button onClick={()=>navigate('All Invoices')}>All invoices</button></PageHead>
    <InvoiceDetail invoice={data.invoices.find(i=>i.id===saved.id)||saved} {...{data,refresh,navigate,notify,setDraft}} onNew={seed=>{setSaved(null);setCalc(null);setError('');setCart(initialize(seed,data));}} /></div>;
  return <div className="inv-work"><PageHead title="Create invoice"><span>{dateLabel(new Date())}</span></PageHead>
    {cart.notice && <p className="inv-alert">{cart.notice}</p>}
    <form ref={form} onSubmit={e=>{e.preventDefault();review('confirm');}} className="inv-editor">
      <div className="inv-sections"><section className="inv-panel"><h2>Customer</h2>
        {!cart.repair && <><Field label="Find existing customer" type="search" value={customers} onChange={e=>setCustomers(e.target.value)} placeholder="Name or mobile number"/>
        {customers && <div className="inv-matches">{customerMatches.length ? customerMatches.map(c=><button key={c.id} type="button" onClick={()=>{patch({customer:{name:c.name,phone:c.phone,address:c.address||'',email:c.email||''}});setCustomers('');}}><strong>{c.name}</strong><span>{c.phone}</span></button>):<span>No matching customer.</span>}</div>}</>}
        <div className="inv-grid">{[['name','Customer name','text'],['phone','Mobile number','tel'],['address','Address','text'],['email','Email (optional)','email']].map(([key,title,type])=>
          <Field key={key} label={title} type={type} value={cart.customer[key]||''} required={['name','phone'].includes(key)} readOnly={!!cart.repair}
            onChange={e=>customerPatch(key,e.target.value)} />)}</div></section>
      <section className="inv-panel"><div className="inv-bar"><h2>Invoice items</h2>{!cart.repair && <button type="button" onClick={scanned}>Scan IMEI</button>}</div>
        {!cart.repair && <><Field label="Find stock by IMEI, brand, model or SKU" type="search" value={query} onChange={e=>setQuery(e.target.value)} placeholder="Search available stock"/>
          {query && <div className="inv-matches">{matches.length?matches.map(({kind,item})=><button type="button" key={kind+item.id} onClick={()=>add(kind,item)}>
            <strong>{item.name||[item.brand,item.model].join(' ')}</strong><span>{item.imei1||item.imei2||item.sku} · {money(item.sellingPrice)}</span></button>):<span>No available stock matches.</span>}</div>}</>}
        {cart.lines.map((l,index)=><div className="inv-line" key={l.key}><div className="inv-bar">
          <strong>{l.kind==='custom'?'Custom item '+(index+1):l.description}</strong>
          {!cart.repair && <button className="inv-link" type="button" aria-label={'Remove '+(l.description||'item '+(index+1))} onClick={()=>patch({lines:cart.lines.filter(x=>x.key!==l.key)})}>Remove</button>}</div>
          {l.details && <p className="inv-muted">{l.details}</p>}
          {l.kind==='custom' && <Field required label="Description" value={l.description} onChange={e=>linePatch(l.key,{description:e.target.value})}/>}
          <div className="inv-numbers">
            <Field required label="Qty" type="number" min="1" max="10000" step="1" readOnly={['device','repair'].includes(l.kind)} value={l.quantity} onChange={e=>linePatch(l.key,{quantity:e.target.value})}/>
            {[['price','Unit price (₹)'],['discount','Discount (₹)'],['rate','GST (%)']].map(([key,label])=><Field key={key} required={key==='price'} label={label} type="number" min="0" max={key==='rate'?100:undefined} step="0.01" disabled={key==='rate'&&cart.taxMode==='none'} value={l[key]} onChange={e=>linePatch(l.key,{[key]:e.target.value})}/>)}
          </div><Field label="Item notes" value={l.notes} onChange={e=>linePatch(l.key,{notes:e.target.value})}/>
          {current?.totals?.items[index] && <p className="inv-line-total">Item total <b>{money(current.totals.items[index].total)}</b></p>}
        </div>)}
        {!cart.repair && <button type="button" onClick={()=>patch({lines:[...cart.lines,newLine('custom',data.settings)]})}>Add custom item</button>}
      </section></div>
      <section className="inv-panel inv-summary"><h2>Payment &amp; totals</h2>
        <label>Tax treatment<select value={cart.taxMode} onChange={e=>patch({taxMode:e.target.value})}><option value="none">No GST</option>
          <option value="split" disabled={!data.settings.gstin}>CGST + SGST</option><option value="igst" disabled={!data.settings.gstin}>IGST</option></select></label>
        {cart.taxMode!=='none' && <label className="inv-check"><input type="checkbox" checked={cart.inclusive} onChange={e=>patch({inclusive:e.target.checked})}/>Prices include GST</label>}
        <Field label="Invoice discount (₹)" type="number" min="0" step="0.01" value={cart.discount} onChange={e=>patch({discount:e.target.value})}/>
        <Field label="Received now (₹)" type="number" min="0" step="0.01" value={cart.received} onChange={e=>patch({received:e.target.value})}/>
        <label>Payment method<select value={cart.method} onChange={e=>patch({method:e.target.value})}>{methods.map(m=><option key={m}>{m}</option>)}</select></label>
        {current?.totals ? <Totals totals={current.totals} received={body.received} advance={advance}/> :
          <p className="inv-muted" role="status">{current?.error || (ready?'Calculating invoice…':'Enter customer details and add an item to see totals.')}</p>}
        {current?.error && <button type="button" onClick={()=>setRetry(n=>n+1)}>Recalculate</button>}
        {error && <p role="alert" className="inv-alert">{error}</p>}
        <div className="inv-buttons"><button type="button" onClick={()=>review('preview')}>Preview</button><button className="primary" type="submit" disabled={!current?.totals || busy}>Save invoice</button></div>
      </section></form>
    {modal && <Modal title={modal==='preview'?'Invoice preview':'Finalize invoice'} onClose={()=>{if(!busy)setModal('');}}>
      {modal==='preview'?<><label>Print format<select value={format} onChange={e=>setFormat(e.target.value)}><option value="a4">A4</option><option value="thermal">80 mm</option></select></label>
        {current?.html ? <InvoicePaper html={current.html} thermal={format==='thermal'}/> : <p>{current?.error || 'Updating preview…'}</p>}</>:
        <><p>Save this sale for <b>{cart.customer.name}</b> and update stock for its items?</p>
        {current?.totals && <Totals totals={current.totals} received={body.received} advance={advance}/>}
        <div className="inv-buttons"><button disabled={busy} onClick={()=>setModal('')}>Keep editing</button><button className="primary" disabled={busy} onClick={save}>{busy?'Saving…':'Finalize sale'}</button></div></>}
    </Modal>}
  </div>;
}

function InvoiceDetail({invoice,refresh,navigate,notify,setDraft,onNew}) {
  const [format,setFormat]=useState(invoice.shop?.format || 'a4');
  const [action,setAction]=useState('');
  const [amount,setAmount]=useState('');
  const [method,setMethod]=useState('Cash');
  const [reason,setReason]=useState('');
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState('');
  const [loaded,setLoaded]=useState(false);
  const frame=useRef(null);
  const requestId=useRef('');
  const inFlight=useRef(false);
  const src='/api/invoices/'+encodeURIComponent(invoice.id)+'/print?format='+format;
  const cancelled=invoice.status==='cancelled';
  useEffect(()=>{setLoaded(false);},[src]);
  function begin(value) {
    setError('');setAction(value);setReason('');setAmount(rupees(invoice.balance));requestId.current=makeKey();
  }
  async function submit(e) {
    e.preventDefault();
    if(inFlight.current) return;
    inFlight.current=true;setBusy(true);setError('');
    try {
      if(action==='payment') {
        const paid=paise(amount);
        if(!(paid>0 && paid<=invoice.balance)) throw new Error('Enter an amount within the outstanding balance.');
        await api('/payments',{requestId:requestId.current,invoiceId:invoice.id,amount:paid,method});
      } else {
        await api('/invoices/'+invoice.id+'/cancel',{reason:reason.trim()});
      }
      const message=action==='payment'?'Payment recorded.':'Invoice cancelled and stock returned.';
      setAction('');await refresh();notify(message);
      if(frame.current) frame.current.src=src;
    } catch(e) {setError(e.message);} finally {inFlight.current=false;setBusy(false);}
  }
  const phone=String(invoice.customer.phone || '').replace(/\D/g,'');
  const whatsappPhone=phone.length===10?'91'+phone:phone;
  const message=[invoice.shop?.name,'Invoice '+invoice.number,dateLabel(invoice.date),'Total '+money(invoice.total),
    'Paid '+money(invoice.paid),'Balance '+money(invoice.balance),cancelled?'Cancelled':''].filter(Boolean).join('\n');
  async function share() {
    setError('');
    try {
      if(!navigator.canShare || !navigator.share) {
        window.open('https://wa.me/'+whatsappPhone+'?text='+encodeURIComponent(message),'_blank','noopener,noreferrer');return;
      }
      const response=await fetch(src+'&pdf=1');
      if(!response.ok || !response.headers.get('content-type')?.includes('pdf')) throw new Error('The invoice PDF could not be prepared.');
      const file=new File([await response.blob()],invoice.number.replace(/[^\w-]/g,'_')+'.pdf',{type:'application/pdf'});
      if(navigator.canShare({files:[file]})) await navigator.share({title:invoice.number,files:[file]});
      else await navigator.share({text:message});
    } catch(e) {if(e.name!=='AbortError') setError('Sharing was unavailable. Download the PDF or use the WhatsApp link.');}
  }
  return <div className="inv-work inv-detail"><section className="inv-panel">
    <div className="inv-bar"><div><h2>{invoice.customer.name}</h2><p className="inv-muted">{invoice.number} · {dateLabel(invoice.date)} · {cancelled?'Cancelled':invoice.balance?'Balance due':'Paid'}</p></div><strong>{money(invoice.total)}</strong></div>
    <div className="inv-buttons"><label>Format<select value={format} onChange={e=>setFormat(e.target.value)}><option value="a4">A4</option><option value="thermal">80 mm receipt</option></select></label>
      <a className="inv-btn" href={src+'&pdf=1'} download>Download PDF</a>
      <button type="button" disabled={!loaded} onClick={()=>{frame.current?.contentWindow?.focus();frame.current?.contentWindow?.print();}}>Print</button>
      <button type="button" onClick={share}>Share invoice</button>
      <a className="inv-btn" href={'https://wa.me/'+whatsappPhone+'?text='+encodeURIComponent(message)} target="_blank" rel="noreferrer">WhatsApp</a>
    </div>
    <InvoicePaper src={src} thermal={format==='thermal'} frameRef={frame} onLoad={()=>setLoaded(true)}/>
    </section>
    <section className="inv-panel"><div className="inv-bar"><h2>Payment history</h2>
      {!cancelled && invoice.balance>0 && <button onClick={()=>begin('payment')}>Record payment</button>}</div>
      <p>Paid <b>{money(invoice.paid)}</b> · Balance <b>{money(invoice.balance)}</b></p>
      {invoice.payments?.length ? <ul className="inv-payments">{invoice.payments.map(p=><li key={p.id}><span>{dateLabel(p.date)} · {p.method}</span><b>{money(p.amount)}</b></li>)}</ul>:<p className="inv-muted">No payments recorded.</p>}
    </section>
    <div className="inv-buttons">{onNew && <button onClick={()=>onNew(null)}>New invoice</button>}
      <button onClick={()=>{setDraft({duplicate:invoice});if(onNew)onNew({duplicate:invoice});else navigate('New Invoice');}}>Duplicate as new</button>
      {!cancelled && <button onClick={()=>begin('cancel')}>Cancel invoice</button>}
      {invoice.docUrl && <a className="inv-btn" href={invoice.docUrl} target="_blank" rel="noreferrer">Editable Google Doc</a>}</div>
    {error && !action && <p className="inv-alert" role="alert">{error}</p>}
    {action && <Modal title={action==='payment'?'Record payment':'Cancel '+invoice.number} onClose={()=>{if(!busy)setAction('');}}>
      <form className="inv-fields" onSubmit={submit}>{action==='payment'?<>
        <p>Outstanding balance <strong>{money(invoice.balance)}</strong></p>
        <Field required label="Payment amount (₹)" type="number" step="0.01" min="0.01" max={rupees(invoice.balance)} value={amount} onChange={e=>setAmount(e.target.value)}/>
        <label>Method<select value={method} onChange={e=>setMethod(e.target.value)}>{methods.map(m=><option key={m}>{m}</option>)}</select></label>
      </>:<><p>Cancellation returns the stock, records refunds for collected payments, and saves your reason in the audit log.</p>
        <Field required label="Reason for cancellation" value={reason} maxLength={240} onChange={e=>setReason(e.target.value)} /></>}
        {error && <p className="inv-alert" role="alert">{error}</p>}
        <div className="inv-buttons"><button type="button" disabled={busy} onClick={()=>setAction('')}>Back</button>
          <button type="submit" className="primary" disabled={busy}>{busy?'Saving…':action==='payment'?'Record payment':'Confirm cancellation'}</button></div>
      </form></Modal>}
  </div>;
}

export function AllInvoices({data,refresh,navigate,notify,setDraft}) {
  const [query,setQuery]=useState('');
  const [filter,setFilter]=useState('all');
  const [selected,setSelected]=useState(null);
  const term=query.trim().toLowerCase();
  const invoices=data.invoices.filter(i=>{
    const state=i.status==='cancelled'?'cancelled':i.balance?'outstanding':'paid';
    if(filter!=='all' && filter!==state) return false;
    return [i.number,i.customer?.name,i.customer?.phone,...i.items.flatMap(l=>[l.description,l.imei1,l.imei2,l.details])].join(' ').toLowerCase().includes(term);
  });
  const invoice=data.invoices.find(i=>i.id===selected);
  if(invoice) return <div className="inv-work"><PageHead title={invoice.number}><button onClick={()=>setSelected(null)}>Back to invoices</button></PageHead>
    <InvoiceDetail invoice={invoice} {...{refresh,navigate,notify,setDraft}}/></div>;
  return <div className="inv-work"><PageHead title="All invoices"><button className="primary" onClick={()=>navigate('New Invoice')}>New invoice</button></PageHead>
    <section className="inv-panel"><div className="inv-filters"><Field label="Find invoice" placeholder="Invoice number, customer, phone or IMEI" type="search" value={query} onChange={e=>setQuery(e.target.value)}/>
      <label>Status<select value={filter} onChange={e=>setFilter(e.target.value)}><option value="all">All statuses</option><option value="paid">Paid</option><option value="outstanding">Outstanding</option><option value="cancelled">Cancelled</option></select></label></div>
      {invoices.length ? <div className="inv-list">{invoices.map(i=><button key={i.id} onClick={()=>setSelected(i.id)}>
        <span><strong>{i.number}</strong><small>{dateLabel(i.date)}</small></span>
        <span>{i.customer.name}<small>{i.customer.phone}</small></span>
        <span><strong>{money(i.total)}</strong><small>{i.status==='cancelled'?'Cancelled':i.balance?money(i.balance)+' due':'Paid'}</small></span>
      </button>)}</div>:<Empty>{query||filter!=='all'?'No invoices match your search.':'Your finalized invoices will appear here.'}</Empty>}
    </section></div>;
}
