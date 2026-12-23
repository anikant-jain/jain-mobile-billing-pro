import React,{useEffect,useRef} from 'react';
import {X} from 'lucide-react';
export async function api(path,body){
 const res=await fetch('/api'+path,{method:body===undefined?'GET':'POST',credentials:'same-origin',headers:body===undefined?{}:{'Content-Type':'application/json'},body:body===undefined?undefined:JSON.stringify(body)});
 const v=await res.json();if(!res.ok){if(res.status===401&&!path.startsWith('/auth/'))window.dispatchEvent(new Event('jm-expired'));throw Error(v.error||'Request failed.');}return v.data;
}
export const money=value=>new Intl.NumberFormat('en-IN',{style:'currency',currency:'INR'}).format(Number(value||0)/100);
export function paise(value){const v=String(value??'').trim();if(!v)return 0;if(!/^\d+(\.\d{0,2})?$/.test(v))throw Error('Enter a positive amount with up to two decimal places.');const [w,f='']=v.split('.');const n=Number(w)*100+Number(f.padEnd(2,'0'));if(!Number.isSafeInteger(n)||n>2000000000)throw Error('Amount is too large.');return n;}
export const day=(value=new Date())=>new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Kolkata',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date(value));
export function Field({label,children,...props}){return <label className="field"><span>{label}</span>{children||<input {...props}/>}</label>}
export function PageHead({title,children}){return <header className="page-head"><h1>{title}</h1><div className="actions">{children}</div></header>}
export function Empty({children}){return <div className="empty">{children||'No records yet.'}</div>}
export function Modal({title,children,onClose}){const ref=useRef(null);useEffect(()=>{const el=ref.current;el.showModal();return()=>el.close();},[]);return <dialog ref={ref} className="app-dialog" onCancel={e=>{e.preventDefault();onClose?.();}}><header><h2>{title}</h2><button type="button" className="icon-btn" aria-label="Close" onClick={onClose}><X size={20}/></button></header><div className="dialog-body">{children}</div></dialog>;}
export function Fields({spec,values,set}){return <div className="grid">{spec.map(([key,label,type='text',required=false])=><Field key={key} label={label}>{Array.isArray(type)?<select value={values[key]??type[0]} onChange={e=>set(key,e.target.value)}>{type.map(v=><option key={v}>{v}</option>)}</select>:<input type={type} required={required} value={values[key]??''} onChange={e=>set(key,e.target.value)} {...(type==='number'?{min:0,step:'0.01'}:{})}/>}</Field>)}</div>}
