import React, { useCallback, useEffect, useState } from 'react';
import { api, day, Field, PageHead } from './ui.jsx';

const dateTime = value => value ? new Intl.DateTimeFormat('en-IN', {
  day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit', timeZone: 'Asia/Kolkata'
}).format(new Date(value)) : '—';

function useResource(path, initial) {
  const [data, setData] = useState(initial);
  const [error, setError] = useState('');
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let active = true;
    setError('');
    api(path).then(result => { if (active) setData(result); }).catch(err => { if (active) setError(err.message); });
    return () => { active = false; };
  }, [path, attempt]);
  const reload = useCallback(() => setAttempt(n => n + 1), []);
  return { data, error, reload };
}

function ErrorLine({ children }) {
  return children ? <p role="alert" className="error">{children}</p> : null;
}

function SettingInput({ label, name, values, change, multiline = false, ...props }) {
  const control = { ...props, name, value: values[name] ?? '', onChange: e => change(name, e.target.value) };
  return <Field label={label}>{multiline ? <textarea rows="2" {...control}/> : <input {...control}/>}</Field>;
}

async function readLogo(file) {
  if (file.size > 550000 || !['image/jpeg', 'image/png'].includes(file.type)) throw new Error('Choose a JPEG or PNG logo up to 550 KB.');
  const header = new Uint8Array(await file.slice(0, 8).arrayBuffer());
  const signature = file.type === 'image/png' ? [137,80,78,71,13,10,26,10] : [255,216,255];
  if (!signature.every((v, i) => header[i] === v)) throw new Error('The file contents do not match its image type.');
  const src = await new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = () => reject(new Error('The logo could not be read.'));
    reader.readAsDataURL(file);
  });
  const image = new Image();
  image.src = src;
  await image.decode().catch(() => { throw new Error('Choose an image that opens as a valid JPEG or PNG.'); });
  return src;
}

function ShopForm({ settings, afterSave, notify }) {
  const [form, setForm] = useState(() => ({ ...settings, rate: String(settings.defaultTax / 100) }));
  const [working, setWorking] = useState('');
  const [error, setError] = useState('');
  const change = (name, value) => setForm(prev => ({ ...prev, [name]: value }));
  const common = { values: form, change };

  async function save(event) {
    event.preventDefault();
    setWorking('save'); setError('');
    try {
      if (!form.gstin && form.taxMode !== 'none') throw new Error('Enter the registered GSTIN before selecting a GST mode.');
      const { rate, ...updates } = form;
      const [whole, decimal = ''] = rate.split('.');
      if (!/^\d{1,3}(\.\d{1,2})?$/.test(rate)) throw new Error('Enter a tax rate from 0 to 100 with up to two decimal places.');
      updates.defaultTax = Number(whole) * 100 + Number(decimal.padEnd(2, '0'));
      const saved = await api('/settings', updates);
      setForm({ ...saved, rate: String(saved.defaultTax / 100) });
      notify?.('Shop settings saved.');
      await afterSave?.();
    } catch (err) { setError(err.message); }
    finally { setWorking(''); }
  }
  async function chooseLogo(event) {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    setWorking('logo'); setError('');
    try { change('logo', await readLogo(file)); }
    catch (err) { setError(err.message); }
    finally { setWorking(''); }
  }
  return <form onSubmit={save}>
    <section className="card"><h2>Shop details</h2><div className="grid">
      <SettingInput {...common} name="name" label="Business name" required maxLength={240}/>
      <SettingInput {...common} name="address" label="Shop address" required multiline maxLength={240}/>
      <SettingInput {...common} name="phone" label="Primary phone" type="tel" required maxLength={40}/>
      <SettingInput {...common} name="phone2" label="Second phone" type="tel" maxLength={40}/>
    </div></section>
    <section className="card"><h2>Invoice settings</h2><div className="grid">
      <SettingInput {...common} name="prefix" label="Invoice number prefix" maxLength={16}/>
      <label className="field">Default print format<select value={form.format} onChange={e => change('format', e.target.value)}>
        <option value="a4">A4 portrait</option><option value="thermal">80 mm receipt</option>
      </select></label>
      <SettingInput {...common} name="gstin" label="GSTIN (if registered)" maxLength={15} autoCapitalize="characters"/>
      <label className="field">Default tax mode<select value={form.taxMode} onChange={e => change('taxMode', e.target.value)}>
        <option value="none">No GST</option><option value="split">CGST and SGST</option><option value="igst">IGST</option>
      </select></label>
      <SettingInput {...common} name="rate" label="Default tax rate (%)" type="number" min="0" max="100" step="0.01" required/>
      <label className="field">Price entry<select value={form.inclusive ? 'inclusive' : 'exclusive'} onChange={e => change('inclusive', e.target.value === 'inclusive')}>
        <option value="exclusive">Prices exclude tax</option><option value="inclusive">Prices include tax</option>
      </select></label>
      <SettingInput {...common} name="footer" label="Invoice footer" maxLength={2000}/>
    </div>
    <div className="actions">
      <img src={form.logo} alt="Current invoice logo" width="76" height="64" style={{ objectFit: 'contain' }}/>
      <label className="field">Invoice logo · PNG or JPEG, up to 550 KB
        <input type="file" accept="image/png,image/jpeg" onChange={chooseLogo} disabled={Boolean(working)}/>
      </label>
      {form.logo !== '/original-jm.jpg' && <button type="button" className="secondary" disabled={Boolean(working)}
        onClick={() => change('logo', '/original-jm.jpg')}>Use original JM logo</button>}
    </div></section>
    <section className="card"><h2>Payment details</h2><div className="grid">
      <SettingInput {...common} name="upi" label="UPI ID" maxLength={2000}/>
      <SettingInput {...common} name="bank" label="Bank details" multiline maxLength={2000}/>
      <SettingInput {...common} name="paymentInfo" label="Payment instructions on invoices" multiline maxLength={2000}/>
    </div><ErrorLine>{error}</ErrorLine><div className="actions">
      <button className="primary" disabled={Boolean(working)}>{working === 'save' ? 'Saving…' : 'Save settings'}</button>
    </div></section>
  </form>;
}

function Account({ notify, reload }) {
  const [working, setWorking] = useState(false);
  const [error, setError] = useState('');
  async function changePassword(event) {
    event.preventDefault();
    const form = event.currentTarget;
    const { current, password, confirm } = Object.fromEntries(new FormData(form));
    setError('');
    if (password !== confirm) { setError('The new passwords must match.'); return; }
    if (new TextEncoder().encode(password).length > 72) { setError('Use a password of at most 72 UTF-8 bytes.'); return; }
    setWorking(true);
    try {
      await api('/auth/password', { current, password });
      form.reset();
      notify?.('Password changed. Other sessions have been signed out.');
      reload();
    } catch (err) { setError(err.message); }
    finally { setWorking(false); }
  }
  return <section className="card"><h2>Owner password</h2><form onSubmit={changePassword}><div className="grid">
    <label className="field">Current password<input type="password" name="current" autoComplete="current-password" required/></label>
    <label className="field">New password · at least 12 characters<input type="password" name="password" autoComplete="new-password" minLength={12} required/></label>
    <label className="field">Confirm new password<input type="password" name="confirm" autoComplete="new-password" required/></label>
  </div><ErrorLine>{error}</ErrorLine><button className="secondary" disabled={working}>{working ? 'Updating…' : 'Change password'}</button></form></section>;
}

function Backup() {
  const [busy, setBusy] = useState(false), [error, setError] = useState('');
  async function download() {
    setBusy(true); setError('');
    try {
      const records = await api('/backup');
      const url = URL.createObjectURL(new Blob([JSON.stringify(records)], { type: 'application/json' }));
      const link = document.createElement('a');
      link.href = url;
      link.download = 'JM-business-records-' + day() + '.json';
      document.body.append(link); link.click(); link.remove();
      setTimeout(() => URL.revokeObjectURL(url), 30000);
    } catch (err) { setError(err.message); }
    finally { setBusy(false); }
  }
  return <section className="card"><h2>Business records backup</h2>
    <p>Download a private JSON export of shop settings, customers, stock, invoices, payments and activity.</p>
    <ErrorLine>{error}</ErrorLine><button className="secondary" disabled={busy} onClick={download}>{busy ? 'Preparing export…' : 'Download backup'}</button>
  </section>;
}

export function Settings({ data, refresh, notify }) {
  const settings = useResource('/settings', data?.settings);
  const audit = useResource('/audit');
  return <><PageHead title="Settings"/>
    <ErrorLine>{settings.error}</ErrorLine>
    {settings.data ? <ShopForm settings={settings.data} notify={notify} afterSave={async () => { audit.reload(); await refresh?.(); }}/>
      : <section className="card"><p>{settings.error ? 'Settings could not be loaded.' : 'Loading settings…'}</p>
        {settings.error && <button className="secondary" onClick={settings.reload}>Retry</button>}</section>}
    <Account notify={notify} reload={audit.reload}/><Backup/>
    <section className="card"><h2>Owner activity</h2><ErrorLine>{audit.error}</ErrorLine>
      {audit.error && <button className="secondary" onClick={audit.reload}>Retry activity</button>}
      {audit.data?.length ? <div className="table-wrap"><table><thead><tr><th>Time (IST)</th><th>Activity</th><th>Record</th></tr></thead><tbody>
        {audit.data.map(item => <tr key={item.id}><td>{dateTime(item.createdAt)}</td><td>{item.action}</td><td>{item.detail || item.entity}</td></tr>)}
      </tbody></table></div> : !audit.error && <p>{audit.data ? 'No owner activity recorded.' : 'Loading activity…'}</p>}
    </section></>;
}

const labels = { pending: 'Queued', running: 'Syncing', processing: 'Syncing', done: 'Complete', retry: 'Retry scheduled', failed: 'Failed' };

export function GoogleSync({ data, notify }) {
  const sync = useResource('/sync', data?.sync);
  const [busy, setBusy] = useState(false), [error, setError] = useState('');
  const state = sync.data;
  const active = state?.jobs?.some(job => ['pending', 'running', 'processing', 'retry'].includes(job.status));
  useEffect(() => {
    if (!state?.configured || !active) return;
    const handle = setTimeout(sync.reload, 5000);
    return () => clearTimeout(handle);
  }, [state, active, sync.reload]);
  async function enqueue() {
    setBusy(true); setError('');
    try { await api('/sync', {}); notify?.('Synchronization queued.'); sync.reload(); }
    catch (err) { setError(err.message); }
    finally { setBusy(false); }
  }
  return <><PageHead title="Google Sync"/>
    <section className="card"><h2>Connect My Drive</h2><p>Configure <code>GOOGLE_PERSONAL_EMAIL</code> on the server to save shop records in the selected account’s private Jain Mobile Billing folder.</p>
    <ol><li>Enable Drive, Sheets and Docs APIs in your Google Cloud project. For an External app in Testing, add your Gmail address under Audience → Test users.</li>
    <li>Create a Web application client with the authorized redirect URI <code>{location.origin}/google/callback</code>. Download its JSON. <a href="https://console.cloud.google.com/auth/clients" target="_blank" rel="noreferrer">Open Google Auth Platform</a></li>
    <li>Select the JSON below, then approve the connection on Google.</li></ol>
    <label className="field">Google OAuth client JSON<input type="file" accept=".json,application/json" onChange={async e=>{const file=e.target.files[0];e.target.value='';if(!file)return;try{if(file.size>20000)throw Error('Choose the downloaded OAuth client JSON.');location.assign(await api('/my-drive/connect',JSON.parse(await file.text())));}catch(err){setError(err.message);notify?.(err.message);}}}/></label></section>
    <section className="card"><h2>Google Workspace connection</h2><ErrorLine>{sync.error || error}</ErrorLine>
      <p><strong>{!state ? 'Checking configuration…' : state.configured ? 'Server credentials configured' : 'Disconnected'}</strong></p>
      {state && <p>Last successful synchronization · {state.lastSuccess ? dateTime(state.lastSuccess) + ' IST' : 'No successful sync recorded'}</p>}
      <div className="actions">{state?.configured && <button className="primary" disabled={busy} onClick={enqueue}>{busy ? 'Queuing…' : 'Sync now'}</button>}
        <button className="secondary" onClick={sync.reload}>Refresh status</button>
      </div>
    </section>
    {state && <details className="card"><summary><strong>Workspace shared drive setup</strong></summary>
      <ol><li>Enable the Drive, Sheets and Docs APIs for a dedicated Google Cloud service account.</li>
        <li>Give the service account Content manager access to the shop’s private Workspace shared drive. Create a destination folder with restricted sharing.</li>
        <li>Create a Google Docs invoice template containing <code>{'{{INVOICE_NUMBER}}'}</code>, <code>{'{{CUSTOMER_NAME}}'}</code>, <code>{'{{ITEMS}}'}</code> and <code>{'{{TOTAL}}'}</code>.</li>
        <li>Mount the service account JSON on the billing server. Set <code>GOOGLE_APPLICATION_CREDENTIALS</code> to its path,
          <code> GOOGLE_DRIVE_FOLDER_ID</code> to the destination folder ID and <code>GOOGLE_DOC_TEMPLATE_ID</code> to the template ID.</li>
        <li>Restart the billing server, refresh the status and select Sync now.</li></ol>
      <p>The server creates the reporting spreadsheet. To use a dedicated existing sheet in the same shared drive, set <code>GOOGLE_SPREADSHEET_ID</code>.</p>
    </details>}
    <section className="card"><h2>Sync history</h2>
      {state?.jobs?.length ? <div className="table-wrap"><table><thead><tr><th>Updated (IST)</th><th>Status</th><th>Attempts</th><th>Details</th></tr></thead>
        <tbody>{state.jobs.map(job => <tr key={job.id}><td>{dateTime(job.updatedAt)}</td><td>{labels[job.status] || job.status}</td><td>{job.attempts}</td>
          <td>{job.error}{job.status === 'retry' && <div>Next attempt · {dateTime(job.runAfter)}</div>}{!job.error && job.status !== 'retry' && '—'}</td></tr>)}</tbody>
      </table></div> : <p>{state ? 'No synchronization jobs recorded.' : 'Loading history…'}</p>}
    </section></>;
}
