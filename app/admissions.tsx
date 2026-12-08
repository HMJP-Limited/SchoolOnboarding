'use client';
import {Skeleton} from './skeleton';
import {useLoad} from './management-ui';
import {RegistrationMetrics} from './registration-case';
import Link from 'next/link';
import {useEffect,useState,type FormEvent} from 'react';
import {api,Table,type Item} from './components';
import {admissionCharges,admissionModes,admissionPrice,freeAdmission,type AdmissionPolicy} from '../shared/admission';

export function AdmissionSettings(){
  const [desk,setDesk]=useState<Item>(),[scope,setScope]=useState('global'),[error,setError]=useState(''),[notice,setNotice]=useState('');
  const [policy,setPolicy]=useState<AdmissionPolicy>(freeAdmission),[emails,setEmails]=useState(''),[busy,setBusy]=useState(false);
  async function load(){setDesk(await api('/v1/admissions/policy'));}
  useEffect(()=>{load().catch(e=>setError(e.message));},[]);
  const own=desk?.policies.find((p:Item)=>p.scope===scope),country=desk?.countries.find((c:Item)=>c.code===scope);
  useEffect(()=>{setPolicy(own?.policy||desk?.policies.find((p:Item)=>p.scope==='global')?.policy||country?.configuredPolicy||desk?.defaultPolicy||freeAdmission);setEmails((country?.emails||[]).join('\n'));},[desk,scope]);
  function field<K extends keyof AdmissionPolicy>(key:K,value:AdmissionPolicy[K]){setPolicy(p=>({...p,[key]:value}));}
  async function save(reset:boolean){
    setError('');setNotice('');setBusy(true);
    try{await api('/v1/admissions/policy',{scope,revision:own?.revision||0,policy:reset?null:policy,...(country?{emails:emails.split(/[,;\n]/).map(e=>e.trim()).filter(Boolean)}:{})});
      await load();setNotice('Admission policy saved.');}catch(e){setError((e as Error).message);}finally{setBusy(false);}
  }
  return <div className="admin-stack"><div className="page-head"><div><h1>Admission policy</h1><p>Choose how schools start registration and whether payment is required. Existing admissions keep their agreed terms.</p></div><Link className="button secondary" href="/applications/admissions">Registration requests</Link></div>
    {error&&<p className="error" role="alert">{error}</p>}{notice&&<p className="notice" role="status">{notice}</p>}
    {!desk&&!error&&<Skeleton kind="form" label="Loading admission policy…"/>}{desk&&<><section className="card"><div className="card-head"><h2>Admission settings</h2></div>
      <form className="padded admin-stack" onSubmit={e=>{e.preventDefault();void save(false);}}>
        <div className="form-grid"><label className="field">Policy scope<select value={scope} onChange={e=>{setScope(e.target.value);setNotice('');}}><option value="global">Company default</option>{desk.countries.map((c:Item)=><option key={c.code} value={c.code}>{c.name}</option>)}</select></label>
        <label className="field">Admission mode<select value={policy.mode} onChange={e=>field('mode',e.target.value as AdmissionPolicy['mode'])}>{Object.entries(admissionModes).map(([k,v])=><option key={k} value={k}>{v}</option>)}</select></label>
        <label className="field">Registration charge<select value={policy.charge} onChange={e=>field('charge',e.target.value as AdmissionPolicy['charge'])}>{Object.entries(admissionCharges).map(([k,v])=><option key={k} value={k}>{v}</option>)}</select></label>
        {policy.charge!=='none'&&<><label className="field">Currency<input list="admission-currencies" value={policy.currency} required pattern="[A-Z]{3}" onChange={e=>field('currency',e.target.value.toUpperCase())}/><datalist id="admission-currencies">{[...new Set<string>(country?.currencies||desk.countries.flatMap((c:Item)=>c.currencies))].map(c=><option key={c}>{c}</option>)}</datalist></label>
          <label className="field">Amount in minor units<input required type="number" min={1} step={1} value={policy.amount||''} onChange={e=>field('amount',Number(e.target.value))}/></label>
          <label className="field">Payment and refund terms<textarea value={policy.terms} required maxLength={2000} onChange={e=>field('terms',e.target.value)}/></label></>}
        {country&&<label className="field">Approved email addresses<textarea rows={4} value={emails} onChange={e=>setEmails(e.target.value)} placeholder="One work email per line"/></label>}</div>
        <p>{own?.policy?'Saved '+new Date(own.changed_at).toLocaleString()+' by '+own.changed_by:scope==='global'?'The built-in default requires a reviewed access request and has no registration charge.':'This market currently inherits its admission policy.'}</p>
        <div className="inline-tools"><button className="button primary" disabled={busy}>Save admission policy</button>{own?.policy&&<button type="button" className="button secondary" disabled={busy} onClick={()=>void save(true)}>{country?'Use company default':'Restore built-in default'}</button>}</div>
      </form></section><section className="card"><div className="card-head"><h2>Effective policy by country</h2></div><div className="table-wrap"><Table head={['Country','Admission mode','Registration charge','Source','Last changed']}>{desk.countries.map((c:Item)=>{
        const current=desk.policies.find((p:Item)=>p.scope===c.source);
        return <tr key={c.code}><td>{c.name}</td><td>{admissionModes[c.policy.mode as AdmissionPolicy['mode']]}</td><td>{admissionCharges[c.policy.charge as AdmissionPolicy['charge']]}{c.policy.charge!=='none'&&' · '+admissionPrice(c.policy)}</td><td>{c.closed?'Country intake closed':c.source==='global'?'Company default':c.source===c.code?'Country override':c.source==='built-in default'?'Built-in default':'Pilot allowlist'}</td><td>{current?current.changed_by+' · '+new Date(current.changed_at).toLocaleDateString() : '—'}</td></tr>;
      })}</Table></div></section>{desk.changes.length>0&&<section className="card"><div className="card-head"><h2>Recent policy changes</h2></div><div className="table-wrap"><Table head={['When','Changed by','Policy change']}>{desk.changes.map((change:Item,index:number)=><tr key={index}><td>{new Date(change.created_at).toLocaleString()}</td><td>{change.actor}</td><td>{change.detail}</td></tr>)}</Table></div></section>}</>}
  </div>;
}

export function AdmissionQueue({countries,memberships,owner}:{countries:Item[];memberships:Item[];owner:boolean}){
  const can=(role:string,country?:string)=>owner||memberships.some(m=>!m.tenant_id&&m.role===role&&(!country||!m.country||m.country===country));
  const [country,select]=useState(''),[offset,page]=useState(0),[error,setError]=useState(''),[message,setMessage]=useState(''),[busy,setBusy]=useState(false),[version,refresh]=useState(0);
  const [decision,setDecision]=useState<{row:Item;action:string}>();
  const {value:rows,error:queueError}=useLoad<Item[]>('/v1/admissions/queue?'+new URLSearchParams({...country&&{country},offset:String(offset)}),version);
  async function perform(path:string,body:Item){
    setBusy(true);setError('');setMessage('');
    try{const r=await api(path,body);setMessage(r.code?'Invitation emailed. Registration code · '+r.code:r.state?'Payment status · '+r.state:'Saved.');setDecision(undefined);refresh(v=>v+1);}
    catch(e){setError((e as Error).message);}finally{setBusy(false);}
  }
  function invite(e:FormEvent<HTMLFormElement>){e.preventDefault();void perform('/v1/admissions/invite',Object.fromEntries(new FormData(e.currentTarget)));}
  return <div className="admin-stack"><div className="page-head"><div><h1>Registration requests</h1><p>Review enquiries, issue invitations and reconcile registration charges.</p></div>{owner&&<Link className="button secondary" href="/settings/admission">Admission policy</Link>}</div>
    {error&&<p role="alert" className="error">{error}</p>}{message&&<p role="status" className="notice">{message}</p>}
    {can('ops')&&<RegistrationMetrics/>}
    {can('ops')&&<section className="card"><div className="card-head"><h2>Invite an institution</h2></div><form className="padded admin-stack" onSubmit={invite}><div className="form-grid">
      <label className="field">Institution name<input name="institution" required maxLength={150}/></label><label className="field">Work email<input name="email" required type="email"/></label>
      <label className="field">Invitation country<select name="country" required>{countries.filter(c=>can('ops',c.code)).map(c=><option key={c.code} value={c.code}>{c.name}</option>)}</select></label></div>
      <button className="button primary" disabled={busy}>Issue invitation</button></form></section>}
    <section className="card"><div className="card-head"><h2>Admissions</h2><label className="field">Filter country<select value={country} onChange={e=>{select(e.target.value);page(0);}}><option value="">All assigned countries</option>{countries.filter(c=>can('ops',c.code)||can('finance',c.code)).map(c=><option key={c.code} value={c.code}>{c.name}</option>)}</select></label></div>
      {!rows?<Skeleton label="Loading registration requests…" error={queueError}/>:<div className="table-wrap"><Table head={['Institution','Country','Status','Payment','Actions']}>{rows.slice(0,50).map(row=><tr key={row.id}><td>{row.dossier&&can('ops',row.country)?<Link href={'/applications/admissions/'+row.id}>{row.institution}</Link>:<strong>{row.institution}</strong>}<br/>{row.email}</td><td>{row.country}</td><td>{row.state}{row.note&&<small> · {row.note}</small>}</td><td>{row.reference?<>{row.payment_state} · {admissionPrice(row.policy)}<br/>{row.reference}<br/>Credited {row.credited} · Refunded {row.refunded} (minor units){row.payment_state==='exception'&&<p>Gateway reported {row.reported_currency} {row.reported_amount} minor units. Reconcile this reference with the gateway.</p>}</>:'—'}</td><td><div className="inline-tools">
        {can('ops',row.country)&&(row.state==='requested'?['approve','reject']:row.state==='invited'?['reissue','revoke']:[]).map(action=><button type="button" className="button secondary small" disabled={busy} key={action} onClick={()=>setDecision({row,action})}>{action}</button>)}
        {can('finance',row.country)&&['pending','exception'].includes(row.payment_state)&&<button className="button secondary small" disabled={busy} onClick={()=>void perform('/v1/admissions/payments/'+row.reference+'/verify',{})}>Verify payment</button>}
        {can('finance',row.country)&&(row.payment_state==='exception'||row.payment_state==='paid'&&!Number(row.refunded)&&Number(row.amount)>Number(row.credited))&&<button className="button secondary small" onClick={()=>setDecision({row,action:'refund'})}>Record refund</button>}</div></td></tr>)}</Table></div>}
      {rows?.length===0&&<p className="padded">No registrations in this view.</p>}<div className="padded inline-tools"><button className="button secondary" disabled={!offset} onClick={()=>page(offset-50)}>Previous</button><button className="button secondary" disabled={!rows||rows.length<=50} onClick={()=>page(offset+50)}>Next</button></div></section>
    {decision&&<section className="card padded"><h2>{decision.action} · {decision.row.institution}</h2><form key={decision.action+decision.row.id} className="admin-stack" onSubmit={e=>{e.preventDefault();const body=Object.fromEntries(new FormData(e.currentTarget));
      void perform(decision.action==='refund'?'/v1/admissions/payments/'+decision.row.reference+'/refund':'/v1/admissions/cases/'+decision.row.id,{action:decision.action,...body});}}>
      {decision.action==='refund'?<label className="field">{decision.row.payment_state==='exception'?'Gateway reference for the full refund of the reported payment':'Completed gateway refund reference for the full unallocated balance'}<input name="receipt" required/></label>:['reject','revoke'].includes(decision.action)?<label className="field">Reason shared with institution<textarea name="reason" required/></label>:<p>This sends a new single-use invitation to {decision.row.email}.</p>}
      <div className="inline-tools"><button className="button primary" disabled={busy}>Confirm {decision.action}</button><button type="button" className="button secondary" onClick={()=>setDecision(undefined)}>Cancel</button></div></form></section>}
  </div>;
}
