import React, { useEffect, useId, useState } from 'react';
import './reports.css';

const rupee = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 2, minimumFractionDigits: 0 });
const compact = new Intl.NumberFormat('en-IN', { notation: 'compact', maximumFractionDigits: 1 });
const currency = paise => rupee.format(paise / 100);
const shortMoney = paise => '₹' + compact.format(paise / 100);
const shopDay = () => new Date(Date.now() + 19_800_000).toISOString().slice(0, 10);
const prettyDay = (date, options = { day: 'numeric', month: 'short', year: 'numeric' }) =>
  new Intl.DateTimeFormat('en-IN', { ...options, timeZone: 'Asia/Kolkata' }).format(new Date(date.length === 7 ? date + '-01' : date));
const shiftDay = (day, offset) => new Date(Date.parse(day + 'T00:00:00Z') + offset * 86_400_000).toISOString().slice(0,10);

function presetRange(preset) {
  const today = shopDay();
  const [year, month] = today.split('-').map(Number);
  const monthStart = today.slice(0, 7) + '-01';
  switch (preset) {
    case 'Today': return [today,today];
    case 'Yesterday': return [shiftDay(today,-1),shiftDay(today,-1)];
    case 'This week': return [shiftDay(today,-((new Date(today).getUTCDay()+6)%7)),today];
    case 'Last month': {
      const end = shiftDay(monthStart,-1);
      return [end.slice(0,7)+'-01',end];
    }
    case 'Financial year': return [String(month < 4 ? year-1 : year) + '-04-01', today];
    default: return [monthStart,today];
  }
}

function useData(path) {
  const [attempt, setAttempt] = useState(0);
  const [state, setState] = useState({ key: '', loading: true });
  useEffect(() => {
    const controller = new AbortController();
    setState({ key:path, loading:true });
    (async () => {
      try {
        const res = await fetch(path, { credentials:'same-origin', signal:controller.signal });
        const json = await res.json();
        if (!res.ok) throw new Error(json.error?.message || json.message || (typeof json.error === 'string' ? json.error : 'Could not load the report.'));
        if (!controller.signal.aborted) setState({ key:path, result:json.data ?? json });
      } catch (error) {
        if (!controller.signal.aborted) setState({ key:path,error:error.message });
      }
    })();
    return () => controller.abort();
  }, [path, attempt]);
  return { ...(state.key === path ? state : {loading:true}), retry:() => setAttempt(v => v+1) };
}

function LoadState({state}) {
  return <div className="jm-r-panel jm-r-load" role="status">{state.error
    ? <><strong>{state.error}</strong><button type="button" onClick={state.retry}>Retry</button></>
    : 'Loading shop records…'}</div>;
}

function Metric({label,value,note,primary=false}) {
  return <div className={'jm-r-metric' + (primary ? ' primary' : '')}>
    <div className="jm-r-label">{label}</div><strong>{value}</strong>{note && <small>{note}</small>}
  </div>;
}

function Chart({title,subtitle,rows,keys,bar=false,monthly=false}) {
  const id = useId().replace(/:/g,'');
  const [active, setActive] = useState(null);
  const w = 700, h = 196, left=58, right=14, top=18, bottom=32;
  const values = rows.flatMap(row => keys.map(k => row[k.key]));
  const max = Math.max(0,...values), min = Math.min(0,...values);
  const span = max-min || 1;
  const x = i => left + ((bar ? i+0.5 : i) / Math.max(1,bar ? rows.length : rows.length-1)) * (w-left-right);
  const y = val => top + (max-val) / span * (h-top-bottom);
  const base = max === min ? h-bottom : y(0);
  const stamp = row => prettyDay(row.date, monthly ? {month:'short',year:'2-digit'} : {day:'numeric',month:'short'});
  const activeRow = active === null ? null : rows[active];
  return <section className="jm-r-panel jm-r-chart"><header><div><h3>{title}</h3><p>{subtitle}</p></div>
    <div className="jm-r-legend">{keys.map(k => <span key={k.key}><i style={{background:k.color}}/>{k.label}</span>)}</div></header>
    {values.some(v => v !== 0) ? <><svg role="img" aria-label={title} viewBox={'0 0 '+w+' '+h} onMouseLeave={() => setActive(null)}>
      <defs><linearGradient id={'fill'+id} x1="0" x2="0" y1="0" y2="1"><stop stopColor={keys[0].color} stopOpacity=".18"/><stop offset="1" stopColor={keys[0].color} stopOpacity=".01"/></linearGradient></defs>
      {[0,1,2,3].map(i => {
        const yy = top + i*(h-top-bottom)/3;
        return <g key={i}><line x1={left} x2={w-right} y1={yy} y2={yy} stroke="#dde5ed" strokeDasharray="4 5"/>
          <text x={left-8} y={yy+4} textAnchor="end">{shortMoney(Math.round(max-i*span/3))}</text></g>;
      })}
      {keys.map((k,j) => {
        const points = rows.map((r,i) => x(i)+','+y(r[k.key]));
        return bar ? <g key={k.key}>{rows.map((r,i) => <rect key={r.date} x={x(i)-15+j*15} y={Math.min(y(r[k.key]),base)} width="14" height={Math.abs(base-y(r[k.key]))} fill={k.color} rx="3"/>)}</g>
        : <g key={k.key}>{j===0 && <polygon points={x(0)+','+base+' '+points.join(' ')+' '+x(rows.length-1)+','+base} fill={'url(#fill'+id+')'}/>}
          <polyline points={points.join(' ')} fill="none" stroke={k.color} strokeWidth="3" strokeLinejoin="round"/>
          {rows.length===1 && <circle cx={x(0)} cy={y(rows[0][k.key])} r="4" fill={k.color}/>}</g>;
      })}
      {rows.map((r,i) => <g key={r.date}>
        {(i===rows.length-1 || (i % Math.max(1,Math.ceil(rows.length/6))===0 && rows.length-1-i > rows.length/12)) &&
          <text x={x(i)} y={h-8} textAnchor={i===rows.length-1 && !bar ? 'end':'middle'}>{stamp(r)}</text>}
        <rect x={Math.max(left,x(i)-(w-left-right)/Math.max(1,rows.length)/2)} width={Math.max(7,(w-left-right)/Math.max(1,rows.length))} y={top} height={h-top-bottom} fill="transparent" onMouseOver={() => setActive(i)} onClick={() => setActive(i)}><title>{stamp(r)} · {keys.map(k => k.label+' '+currency(r[k.key])).join(', ')}</title></rect>
      </g>)}
    </svg><div className="jm-r-chartnote">{activeRow ? stamp(activeRow)+' · '+keys.map(k => k.label+' '+currency(activeRow[k.key])).join('   ') : ''}</div></>
    : <div className="jm-r-blank-chart"><span>No activity in this period</span></div>}
    {values.some(v=>v!==0) && <details className="jm-r-data"><summary>View chart data</summary>
      <div className="jm-r-scroll"><table><thead><tr><th>Date</th>{keys.map(k=><th key={k.key}>{k.label}</th>)}</tr></thead>
      <tbody>{rows.map(row=><tr key={row.date}><td>{stamp(row)}</td>{keys.map(k=><td key={k.key}>{currency(row[k.key])}</td>)}</tr>)}</tbody></table></div></details>}
  </section>;
}

const salesKey = [{ key:'sales', label:'Sales', color:'#2866c4' }];
const profitKeys = [{ key:'revenue', label:'Revenue', color:'#366fc3' }, { key:'netProfit',label:'Net profit',color:'#168375' }];

function AmountList({title,rows,empty}) {
  const max = Math.max(1,...rows.map(r => Math.abs(r.amount)));
  return <section className="jm-r-panel"><h3>{title}</h3>{rows.some(r=>r.amount!==0) ? <ul className="jm-r-amounts">
    {rows.map(r => <li key={r.name}><div><span>{r.name}</span><strong>{currency(r.amount)}</strong></div><div className="jm-r-track"><i style={{width:(Math.abs(r.amount)/max*100)+'%'}}/></div></li>)}
  </ul> : <p className="jm-r-empty">{empty}</p>}</section>;
}

function MovementTable({rows,empty='No invoice activity in this period.'}) {
  return rows.length ? <div className="jm-r-scroll"><table><thead><tr><th>Invoice</th><th>Customer</th><th>Date</th><th>Entry</th><th>Amount</th></tr></thead>
    <tbody>{rows.map(row => <tr key={row.id+row.type}><td data-title="Invoice">{row.number}</td><td data-title="Customer">{row.customer}</td>
      <td data-title="Date">{prettyDay(row.date)}</td><td data-title="Entry">{row.type}</td><td data-title="Amount">{currency(row.amount)}</td></tr>)}</tbody></table></div>
    : <p className="jm-r-empty">{empty}</p>;
}

export function Dashboard({navigate}) {
  const state = useData('/api/dashboard');
  const d = state.result;
  return <div className="jm-reports"><div className="jm-r-heading"><div><p>{prettyDay(shopDay(),{weekday:'long',day:'numeric',month:'long',year:'numeric'})}</p>
    <h1>Shop overview</h1></div><button type="button" className="jm-r-action" onClick={()=>navigate('New Invoice')}>Create invoice</button></div>
    {!d ? <LoadState state={state}/> : <>
      <section className="jm-r-metrics" aria-label="Sales at a glance">
        <Metric primary label="Today's sales" value={currency(d.day.sales)} note={d.day.invoiceCount+' invoices issued'}/>
        <Metric label="Collected today" value={currency(d.day.received)} note="Payments received"/>
        <Metric label="Monthly sales" value={currency(d.month.sales)} note={prettyDay(d.today,{month:'long',year:'numeric'})}/>
        <Metric label="Monthly net profit" value={currency(d.month.netProfit)} note="After costs and expenses"/>
      </section>
      <div className="jm-r-overview"><Chart title="Daily sales" subtitle="Current month · billed amount" rows={d.daily} keys={salesKey}/>
        <section className="jm-r-panel"><h3>Shop balances</h3><dl className="jm-r-lines">
          <div><dt>Customer balance due</dt><dd>{currency(d.month.outstanding)}</dd></div>
          <div><dt>Inventory at cost</dt><dd>{currency(d.inventoryValue)}</dd></div>
          <div><dt>Active repairs</dt><dd>{d.activeRepairs}</dd></div>
          <div><dt>Delivered repairs</dt><dd>{d.completedRepairs}</dd></div>
        </dl></section></div>
      <div className="jm-r-double"><Chart title="Revenue and profit" subtitle="Monthly comparison · net of tax" rows={d.monthly} keys={profitKeys} monthly bar/>
        <AmountList title="Sales by category" rows={d.categories} empty="No sales recorded this month."/></div>
      <section className="jm-r-panel"><header><h3>Recent invoices</h3><button type="button" onClick={()=>navigate('All Invoices')}>All invoices</button></header>
        <MovementTable rows={d.recent} empty="No invoices recorded."/></section>
      <div className="jm-r-triple"><AmountList title="Payment methods" rows={d.methods} empty="No payments received this month."/>
        <section className="jm-r-panel"><h3>Top-selling items</h3>{d.topProducts.length ? <dl className="jm-r-lines">{d.topProducts.map(p=><div key={p.name}><dt>{p.name}</dt><dd>{p.quantity} sold</dd></div>)}</dl> : <p className="jm-r-empty">No items sold this month.</p>}</section>
        <section className="jm-r-panel"><h3>Low stock</h3>{d.lowStock.length ? <dl className="jm-r-lines">{d.lowStock.map(p=><div key={p.id || p.name}><dt>{p.name}</dt><dd>{p.stock} left</dd></div>)}</dl> : <p className="jm-r-empty">No products below their stock threshold.</p>}</section></div>
    </>}
  </div>;
}

const fields = [
  ['sales','Sales including tax'],['revenue','Revenue excluding tax'],['tax','Tax'],['discounts','Discounts'],
  ['received','Payments received'],['refunds','Refunds paid'],['cashNet','Net collections'],['reversedSales','Cancelled sales'],
  ['cost','Cost of goods sold'],['grossProfit','Gross profit'],['expenses','Operating expenses'],['netProfit','Net profit'],
  ['outstanding','Customer balance at period end'],['mobileSales','Mobile sales excluding tax'],['accessorySales','Accessories excluding tax'],['repairRevenue','Repair revenue excluding tax']
];

function exportRows(report) {
  const rupees = val => (val/100).toFixed(2);
  return [['Sales report', report.from,report.to], ['Metric','Value'], ['Invoices issued',report.totals.invoiceCount], ['Cancellations',report.totals.cancellations],
    ...fields.map(([key,name])=>[name+' (INR)',rupees(report.totals[key])]),[],
    ['Date','Sales (INR)','Revenue (INR)','Gross profit (INR)','Net profit (INR)'],
    ...report.series.map(r=>[r.date,rupees(r.sales),rupees(r.revenue),rupees(r.grossProfit),rupees(r.netProfit)]),[],
    ['Invoice','Customer','Date','Entry','Amount (INR)'],...report.movements.map(r=>[r.number,r.customer,r.date,r.type,rupees(r.amount)])];
}
function csv(report) {
  const escape = val => {
    let text = String(val);
    if (/^[\s]*[=+@-]/.test(text) && !/^-?\d+\.\d{2}$/.test(text)) text = "'"+text;
    return '"'+text.replaceAll('"','""')+'"';
  };
  const content = '\uFEFF'+exportRows(report).map(row=>row.map(escape).join(',')).join('\r\n');
  const url = URL.createObjectURL(new Blob([content],{type:'text/csv;charset=utf-8;'}));
  const a = document.createElement('a'); a.href=url; a.download='sales-'+report.from+'-to-'+report.to+'.csv'; a.click();
  setTimeout(()=>URL.revokeObjectURL(url),1000);
}

function printReport(report) {
  const win = window.open('', '_blank', 'width=900,height=700');
  if (!win) throw new Error('Allow a print window to save the report as PDF.');
  const doc=win.document; doc.title='Sales report '+report.from+' to '+report.to;
  const style = doc.createElement('style');
  style.textContent='@page{size:A4;margin:15mm}body{font:11pt system-ui;color:#142738}h1{font-size:24pt}table{width:100%;border-collapse:collapse;margin:16px 0 24px}td,th{text-align:left;padding:6px 8px;border-bottom:1px solid #ccd4da}tr{break-inside:avoid}thead{display:table-header-group}h2{break-after:avoid;font-size:14pt}';
  doc.head.append(style);
  function heading(tag,text) { const el=doc.createElement(tag); el.textContent=text; doc.body.append(el); }
  function table(columns, data) {
    const t=doc.createElement('table'), head=t.createTHead().insertRow();
    columns.forEach(c=>{const th=doc.createElement('th');th.textContent=c;head.append(th);});
    const tbody=t.createTBody(); data.forEach(row=>{const tr=tbody.insertRow();row.forEach(c=>{tr.insertCell().textContent=c;});}); doc.body.append(t);
  }
  heading('h1','Sales report'); heading('p',prettyDay(report.from)+' – '+prettyDay(report.to)+' · INR');
  table(['Metric','Value'],[['Invoices issued',report.totals.invoiceCount],['Cancellations',report.totals.cancellations],...fields.map(([k,n])=>[n,currency(report.totals[k])])]);
  heading('h2','Invoice activity'); table(['Invoice','Date','Customer','Entry','Amount'],report.movements.map(r=>[r.number,prettyDay(r.date),r.customer,r.type,currency(r.amount)]));
  win.focus(); win.print();
}

export function Reports() {
  const [preset,setPreset]=useState('This month');
  const [dates,setDates]=useState(()=>presetRange('This month'));
  const [draft,setDraft]=useState(dates);
  const [error,setError]=useState('');
  const state=useData('/api/reports?'+new URLSearchParams({from:dates[0],to:dates[1]}));
  const report=state.result;
  return <div className="jm-reports"><div className="jm-r-heading"><div><p>Billing and accounts</p><h1>Sales reports</h1></div>
    {report && <div className="jm-r-buttons"><button type="button" onClick={()=>csv(report)}>Export CSV</button><button type="button" onClick={()=>{try {printReport(report);} catch(e){setError(e.message);}}}>Print / PDF</button></div>}</div>
    <form className="jm-r-filters" onSubmit={e=>{e.preventDefault();if(draft[0]>draft[1]){setError('Choose an end date on or after the start date.');return;}setError('');setDates(draft);}}>
      <label>Period<select value={preset} onChange={e=>{
        const next=e.target.value;setPreset(next);setError('');
        if(next!=='Custom'){const value=presetRange(next);setDraft(value);setDates(value);}
      }}>{['Today','Yesterday','This week','This month','Last month','Financial year','Custom'].map(p=><option key={p}>{p}</option>)}</select></label>
      {preset==='Custom' ? <><label>From<input required type="date" value={draft[0]} onChange={e=>setDraft([e.target.value,draft[1]])}/></label>
        <label>To<input required type="date" min={draft[0]} value={draft[1]} onChange={e=>setDraft([draft[0],e.target.value])}/></label><button>Apply dates</button></>
        : <span>{prettyDay(dates[0])} – {prettyDay(dates[1])}</span>}
    </form>
    {error && <p role="alert">{error}</p>}
    {!report ? <LoadState state={state}/> : <>
      <div className="jm-r-metrics"><Metric primary label="Sales including tax" value={currency(report.totals.sales)} note={report.totals.invoiceCount+' invoices issued'}/>
        <Metric label="Payments received" value={currency(report.totals.received)} note={currency(report.totals.refunds)+' refunded'}/>
        <Metric label="Gross profit" value={currency(report.totals.grossProfit)} note="Revenue less cost of goods"/>
        <Metric label="Net profit" value={currency(report.totals.netProfit)} note="After operating expenses"/></div>
      <Chart title="Revenue and profit" subtitle={report.interval==='month'?'By month':'By day'} rows={report.series} keys={profitKeys} monthly={report.interval==='month'}/>
      <div className="jm-r-double"><section className="jm-r-panel"><h3>Financial summary</h3><dl className="jm-r-lines">
        {fields.map(([key,name])=><div key={key}><dt>{name}</dt><dd>{currency(report.totals[key])}</dd></div>)}
      </dl></section><div className="jm-r-stack"><AmountList title="Sales by category" rows={report.categories} empty="No sales in this period."/>
        <AmountList title="Payment methods" rows={report.methods} empty="No payments in this period."/></div></div>
      <section className="jm-r-panel"><h3>Invoice activity</h3><MovementTable rows={report.movements}/></section>
    </>}
  </div>;
}
