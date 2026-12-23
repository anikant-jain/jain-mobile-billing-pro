import React,{useEffect,useState} from 'react';
import {LockKeyhole,Store} from 'lucide-react';
import {api,Field} from './ui.jsx';
export function Login({onLogin}){
 const [setup,setSetup]=useState(null),[error,setError]=useState(''),[busy,setBusy]=useState(false);
 useEffect(()=>{api('/auth/status').then(r=>setSetup(r.setup)).catch(e=>setError(e.message))},[]);
 async function submit(e){e.preventDefault();setBusy(true);setError('');try{await api('/auth/'+(setup?'setup':'login'),Object.fromEntries(new FormData(e.target)));await onLogin();}catch(e){setError(e.message)}finally{setBusy(false)}}
 return <main className="login-shell"><section className="login-card"><div className="login-brand"><img src="/original-jm.jpg" alt="JM"/><div>Jain Mobile<strong>Billing Pro</strong></div></div><h1>{setup?'Set up your owner account':'Owner sign in'}</h1><p>{setup?'Choose the credentials you will use to manage the shop.':'Sign in to manage sales, stock and repairs.'}</p><form onSubmit={submit}>{setup&&<><Field label="Server setup key" name="token" required autoComplete="off" type="password"/><small>Use the key in the project’s .local/owner-setup.key file.</small></>}<Field label="Username or email" name="username" required autoComplete="username"/><Field label="Password" type="password" name="password" required minLength={setup?12:1} autoComplete={setup?'new-password':'current-password'}/>{setup&&<small>Use at least 12 characters.</small>}{error&&<p role="alert" className="error">{error}</p>}<button className="primary" disabled={busy||setup===null}><LockKeyhole size={16}/>{busy?'Opening…':setup?'Create owner account':'Sign in'}</button></form><footer><Store size={15}/>Jain Mobile Pachore</footer></section></main>;
}
