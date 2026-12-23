import React,{useState,useEffect,useRef} from 'react';
import {createRoot} from 'react-dom/client';
import {LayoutDashboard,FilePlus2,Files,Smartphone,Headphones,Wrench,Boxes,Users,Wallet,Receipt,ChartNoAxesColumn,Cloud,Settings as Gear,LogOut,Search,PanelLeftOpen,ChevronRight,Store,X,ScanBarcode} from 'lucide-react';
import {api} from './ui.jsx';
import {Login} from './Login.jsx';
import {Inventory,DeviceDetails,DeviceForm,Accessories} from './Inventory.jsx';
import {Dashboard,Reports} from './Reports.jsx';
import {Settings,GoogleSync} from './Admin.jsx';
import {NewInvoice,AllInvoices} from './Invoice.jsx';
import {Repairs,Customers,Payments,Expenses,MobileSales} from './Operations.jsx';
import {scanImei} from '../imei-scanner/src/scanner.js';
import {resolveScan} from '../imei-scanner/src/workflows.js';
import {confirmImeis} from '../imei-scanner/src/imei.js';
import './style.css';
const groups=[
 ['Workspace',[['Dashboard',LayoutDashboard],['New Invoice',FilePlus2],['All Invoices',Files],['Mobile Sales',Smartphone]]],
 ['Shop management',[['Inventory',Boxes],['Device Search',Search],['Accessories',Headphones],['Repairs',Wrench],['Customers',Users]]],
 ['Finance',[['Payments',Wallet],['Expenses',Receipt],['Sales Reports',ChartNoAxesColumn]]],
 ['Administration',[['Google Sync',Cloud],['Settings',Gear]]]
];
const all=groups.flatMap(([,links])=>links);
const pages={Dashboard,Reports,'Sales Reports':Reports,Settings,'Google Sync':GoogleSync,Repairs,Customers,Payments,Expenses,'Mobile Sales':MobileSales,Accessories,'New Invoice':NewInvoice,'All Invoices':AllInvoices,Inventory,'Device Search':Inventory};
function current(){try{const s=decodeURIComponent(location.hash.slice(1));return Object.hasOwn(pages,s)?s:'Dashboard';}catch{return 'Dashboard'}}
function App(){
 const [auth,setAuth]=useState(undefined),[data,setData]=useState(null),[page,setPage]=useState(current),[mobile,setMobile]=useState(false),[notice,notify]=useState(''),[fault,setFault]=useState(''),[deviceForm,setDeviceForm]=useState(null),[record,setRecord]=useState(null),[draft,setDraft]=useState(null);
 const pending=useRef(),session=useRef(0);
 const refresh=async()=>{const seq=session.current;const keys=['settings','customers','products','devices','repairs','invoices','payments','expenses'];const values=await Promise.all(keys.map(k=>api('/'+k)));const d=Object.fromEntries(keys.map((k,i)=>[k,values[i]]));if(seq===session.current)setData(d);return d;};
 async function load(){setFault('');try{const u=await api('/auth/me');setAuth(u);await refresh();}catch(e){if(e.message==='Sign in to continue.')setAuth(null);else setFault(e.message);}}
 useEffect(()=>{load();const h=()=>{setPage(current());setMobile(false);};const expired=()=>{session.current++;setData(null);setDraft(null);setRecord(null);setDeviceForm(null);setAuth(null);};window.addEventListener('hashchange',h);window.addEventListener('jm-expired',expired);return()=>{window.removeEventListener('hashchange',h);window.removeEventListener('jm-expired',expired);}},[]);
 useEffect(()=>{if(!notice)return;const t=setTimeout(()=>notify(''),7000);return()=>clearTimeout(t);},[notice]);
 function navigate(name){location.hash=encodeURIComponent(name);setPage(name);setMobile(false);window.scrollTo(0,0);}
 async function logout(){try{await api('/auth/logout',{});window.dispatchEvent(new Event('jm-expired'));location.hash='';}catch(e){notify(e.message)}}
 function addDevice(prefill){return new Promise(resolve=>{pending.current=resolve;setDeviceForm(prefill);});}
 async function finishDevice(d){setDeviceForm(null);if(d)await refresh();pending.current?.(d);pending.current=null;}
 const dbLookup=identifiers=>api('/devices/lookup',{identifiers});
 async function dispatch(context,ids){
  let r=await resolveScan(context,ids,dbLookup);
  if(r.action==='openAddDevice'){
   const d=await addDevice(r.imeis);if(!d)return null;
   r=await resolveScan(context,r.imeis,dbLookup);
  }
  if(r.action==='showDevice'){setRecord(r);return null;}return r;
 }
 async function scan(context){try{const ids=await scanImei();return ids?await dispatch(context,ids):null;}catch(e){notify(e.message);return null;}}
 async function lookup(value){try{await dispatch('search',confirmImeis(value,''));}catch(e){notify(e.message)}}
 async function inspect(d){try{await dispatch('search',{imei1:d.imei1,imei2:d.imei2});}catch(e){notify(e.message)}}
 if(fault)return <main className="login-shell"><section className="card"><h1>Could not load the shop</h1><p role="alert">{fault}</p><button onClick={load}>Retry</button></section></main>;
 if(auth===null)return <Login onLogin={load}/>;
 if(!auth||!data)return <main className="login-shell"><p role="status">Opening Jain Mobile Billing Pro…</p></main>;
 const Page=pages[page]||Dashboard;
 return <div className="shell"><a className="skip" href="#content" onClick={e=>{e.preventDefault();document.querySelector('#content').focus();}}>Skip to content</a>{mobile&&<button aria-label="Close navigation" className="scrim" onClick={()=>setMobile(false)}/>}
 <aside className={'sidebar '+(mobile?'open':'')} aria-label="Main navigation"><div className="brand"><img src="/original-jm.jpg" alt=""/><div>Jain Mobile<small>Billing Pro</small></div><button className="mobile-close icon-btn" aria-label="Close menu" onClick={()=>setMobile(false)}><X/></button></div><nav>{groups.map(([group,links])=><div className="nav-group" key={group}><p>{group}</p>{links.map(([name,Icon])=><button key={name} aria-current={page===name?'page':undefined} className={page===name?'selected':''} onClick={()=>navigate(name)}><Icon size={18}/>{name}</button>)}</div>)}</nav><button className="logout" onClick={logout}><LogOut size={17}/>Sign out</button></aside>
 <div className="workspace"><header className="topbar"><button className="menu icon-btn" aria-label="Open navigation" onClick={()=>setMobile(true)}><PanelLeftOpen/></button><div className="crumb"><Store size={16}/><span>Shop workspace</span><ChevronRight size={14}/><b>{page}</b></div><button className="global-search" onClick={()=>navigate('Device Search')}><Search size={16}/><span>Find a device</span></button><span className="owner" title={auth.username}>{auth.username.slice(0,1).toUpperCase()}</span></header>
 <main id="content" tabIndex="-1" className="content"><Page key={page} {...{data,page,refresh,navigate,notify,scan,lookup,inspect,addDevice,draft,setDraft}}/></main></div>
 <nav className="bottom">{[['Dashboard',LayoutDashboard],['New Invoice',FilePlus2],['Inventory',Boxes],['Repairs',Wrench]].map(([n,I])=><button key={n} onClick={()=>navigate(n)} aria-current={page===n?'page':undefined}><I size={19}/>{n==='New Invoice'?'Bill':n}</button>)}</nav>
 {record&&<DeviceDetails record={record} onClose={()=>setRecord(null)}/>}
 {deviceForm&&<DeviceForm prefill={deviceForm} onClose={()=>finishDevice(null)} onComplete={finishDevice}/>}
 {notice&&<div role="status" className="toast">{String(notice)}<button type="button" aria-label="Dismiss message" onClick={()=>notify('')}><X size={15}/></button></div>}</div>;
}
createRoot(document.getElementById('root')).render(<App/>);
