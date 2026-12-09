'use client';
import {useRegistrationLanguage,LanguagePicker} from './registration-language';
import {Skeleton} from './skeleton';
import {useLoad} from './management-ui';
import {RegistrationMetrics} from './registration-metrics';
import Link from './workspace-link';
import {SchoolField} from '@schoolops/ui/forms';
import {RecordTable,StatusBadge} from '@schoolops/ui/records';
import {useSearchParams} from 'next/navigation';
import {queueQuery} from './admission-navigation';
import {useEffect,useState,type FormEvent} from 'react';
import {api,Table,type Item} from './components';
import {admissionCharges,admissionModes,admissionPrice,freeAdmission,type AdmissionPolicy} from '../shared/admission';

export function AdmissionSettings({marketScope=''}:{marketScope?:string}){
  const [desk,setDesk]=useState<Item>(),[scope,setScope]=useState(marketScope||'global'),[error,setError]=useState(''),[notice,setNotice]=useState('');
  const [amountText,setAmountText]=useState('');
  const [policy,setPolicy]=useState<AdmissionPolicy>(freeAdmission),[emails,setEmails]=useState(''),[busy,setBusy]=useState(false);
  async function load(){setDesk(await api('/v1/admissions/policy'));}
  useEffect(()=>{load().catch(e=>setError(e.message));},[]);
  const own=desk?.policies.find((p:Item)=>p.scope===scope),country=desk?.countries.find((c:Item)=>c.code===scope);
  useEffect(()=>{const value=own?.policy||desk?.policies.find((p:Item)=>p.scope==='global')?.policy||country?.configuredPolicy||desk?.defaultPolicy||freeAdmission;
    setPolicy(value);setAmountText(value.currency&&value.amount?String(value.amount/10**precision(value.currency)):'');setEmails((country?.emails||[]).join('\n'));},[desk,scope]);
  function precision(code:string){return /^[A-Z]{3}$/.test(code)?new Intl.NumberFormat('en',{style:'currency',currency:code}).resolvedOptions().maximumFractionDigits??2:2;}
  const scale=10**precision(policy.currency);
  const validAmount=new RegExp('^\\d+(?:\\.\\d{1,'+Math.max(1,precision(policy.currency))+'})?$').test(amountText)&&(scale!==1||!amountText.includes('.'));
  const amount=Math.round(Number(amountText)*scale);
  function field<K extends keyof AdmissionPolicy>(key:K,value:AdmissionPolicy[K]){setPolicy(p=>({...p,[key]:value}));}
  async function save(reset:boolean){
    setError('');setNotice('');setBusy(true);
    try{if(!reset&&policy.charge!=='none'&&(!validAmount||!Number.isSafeInteger(amount)||amount<=0))throw Error('Enter a valid positive amount in the selected currency.');
      await api('/v1/admissions/policy',{scope,revision:own?.revision||0,policy:reset?null:{...policy,amount:policy.charge==='none'?0:amount},...(country?{emails:emails.split(/[,;\n]/).map(e=>e.trim()).filter(Boolean)}:{})});
      await load();setNotice('Admission policy saved.');}catch(e){setError((e as Error).message);}finally{setBusy(false);}
  }
  return <div className="admin-stack"><div className="page-head"><div><h1>Admission policy</h1><p>Choose how schools start registration and whether payment is required. Existing admissions keep their agreed terms.</p></div><Link className="button secondary" href="/applications/admissions">Registration requests</Link></div>
    {error&&<p className="error" role="alert">{error}</p>}{notice&&<p className="notice" role="status">{notice}</p>}
    {!desk&&!error&&<Skeleton kind="form" label="Loading admission policy…"/>}{desk&&<><section className="card"><div className="card-head"><h2>Admission settings</h2></div>
      <form className="padded admin-stack" onSubmit={e=>{e.preventDefault();void save(false);}}>
        <div className="form-grid"><label className="field">Policy scope<select value={scope} onChange={e=>{setScope(e.target.value);setNotice('');}}>{!marketScope&&<option value="global">Company default</option>}{desk.countries.filter((c:Item)=>!marketScope||c.code===marketScope).map((c:Item)=><option key={c.code} value={c.code}>{c.name}</option>)}</select></label>
        <label className="field">Admission mode<select value={policy.mode} onChange={e=>field('mode',e.target.value as AdmissionPolicy['mode'])}>{Object.entries(admissionModes).map(([k,v])=><option key={k} value={k}>{v}</option>)}</select></label>
        <label className="field">Registration charge<select aria-label="Registration charge" value={policy.charge} onChange={e=>field('charge',e.target.value as AdmissionPolicy['charge'])}>{Object.entries(admissionCharges).map(([k,v])=><option key={k} value={k}>{v}</option>)}</select></label>
        {policy.charge!=='none'&&<><label className="field">Currency<input aria-label="Currency" list="admission-currencies" value={policy.currency} required pattern="[A-Z]{3}" onChange={e=>field('currency',e.target.value.toUpperCase())}/><datalist id="admission-currencies">{[...new Set<string>(country?.currencies||desk.countries.flatMap((c:Item)=>c.currencies))].map(c=><option key={c}>{c}</option>)}</datalist></label>
          <label className="field">Registration charge amount {policy.currency}<input required inputMode="decimal" value={amountText} onChange={e=>setAmountText(e.target.value)}/></label>
          {validAmount&&amount>0&&/^[A-Z]{3}$/.test(policy.currency)&&<p role="status">{country?.name||'Company default'} · {admissionPrice({...policy,amount})}</p>}<label className="field">Payment and refund terms<textarea value={policy.terms} required maxLength={2000} onChange={e=>field('terms',e.target.value)}/></label></>}
        {country&&<label className="field">Approved email addresses<textarea rows={4} value={emails} onChange={e=>setEmails(e.target.value)} placeholder="One work email per line"/></label>}</div>
        <p>{own?.policy?'Saved '+new Date(own.changed_at).toLocaleString()+' by '+own.changed_by:scope==='global'?'The built-in default requires a reviewed access request and has no registration charge.':'This market currently inherits its admission policy.'}</p>
        <div className="inline-tools"><button className="button primary" disabled={busy}>Save admission policy</button>{own?.policy&&<button type="button" className="button secondary" disabled={busy} onClick={()=>void save(true)}>{country?'Use company default':'Restore built-in default'}</button>}</div>
      </form></section><section className="card"><div className="card-head"><h2>Effective policy by country</h2></div><div className="table-wrap"><Table head={['Country','Admission mode','Registration charge','Source','Last changed']}>{desk.countries.map((c:Item)=>{
        const current=desk.policies.find((p:Item)=>p.scope===c.source);
        return <tr key={c.code}><td>{c.name}</td><td>{admissionModes[c.policy.mode as AdmissionPolicy['mode']]}</td><td>{admissionCharges[c.policy.charge as AdmissionPolicy['charge']]}{c.policy.charge!=='none'&&' · '+admissionPrice(c.policy)}</td><td>{c.closed?'Country intake closed':c.source==='global'?'Company default':c.source===c.code?'Country override':c.source==='built-in default'?'Built-in default':'Pilot allowlist'}</td><td>{current?current.changed_by+' · '+new Date(current.changed_at).toLocaleDateString() : '—'}</td></tr>;
      })}</Table></div></section>{desk.changes.length>0&&<section className="card"><div className="card-head"><h2>Recent policy changes</h2></div><div className="table-wrap"><Table head={['When','Changed by','Policy change']}>{desk.changes.map((change:Item,index:number)=><tr key={index}><td>{new Date(change.created_at).toLocaleString()}</td><td>{change.actor}</td><td>{change.detail}</td></tr>)}</Table></div></section>}</>}
  </div>;
}

function waitingAge(since:string,locale:string){
  const hours=Math.max(0,(Date.now()-Date.parse(since))/3600000);
  const unit=hours<24?'hour':'day';
  return new Intl.NumberFormat(locale,{style:'unit',unit,unitDisplay:'short'}).format(Math.floor(unit==='hour'?hours:hours/24));
}
function decisionLabel(action:string){return ({approve:'Approve access request',reject:'Reject access request',reissue:'Reissue invitation',revoke:'Revoke invitation',refund:'Record refund'} as Record<string,string>)[action]||action;}
export function AdmissionQueue({countries,memberships,owner,scope}:{scope:string;countries:Item[];memberships:Item[];owner:boolean}){
  const {t,lang}=useRegistrationLanguage();
  const can=(role:string,country?:string)=>owner||memberships.some(m=>!m.tenant_id&&m.role===role&&(!country||!m.country||m.country===country));
  const params=useSearchParams();
  const country=scope||params.get('queueCountry')||'',term=params.get('q')||'',state=params.get('state')||'',view=params.get('view')||'';
  const offset=Math.min(1000000,Math.max(0,parseInt(params.get('offset')||'0',10)||0));
  const [search,setSearch]=useState(term);
  useEffect(()=>setSearch(term),[term]);
  function filter(changes:Record<string,string>){
    const url=new URL(window.location.href);
    url.searchParams.delete('offset');
    for(const [key,value] of Object.entries(changes)){if(value)url.searchParams.set(key,value);else url.searchParams.delete(key);}
    window.history.pushState(null,'',url.pathname+url.search);
  }
  const [invitationCountry,setInvitationCountry]=useState(scope),[error,setError]=useState(''),[message,setMessage]=useState(''),[busy,setBusy]=useState(false),[version,refresh]=useState(0);
  const [viewName,setViewName]=useState('');
  const {value:personalViews}=useLoad<Item[]>('/v1/admissions/views',version);
  const [decision,setDecision]=useState<{row:Item;action:string}>();
  const {value:rows,error:queueError}=useLoad<Item[]>('/v1/admissions/queue?'+new URLSearchParams({...country&&{country},...term&&{q:term},...state&&{state},...view&&{view},offset:String(offset)}),version);
  async function perform(path:string,body:Item){
    setBusy(true);setError('');setMessage('');
    try{const r=await api(path,body);setMessage(r.code?'Invitation emailed. Registration code · '+r.code:r.state?'Payment status · '+r.state:'Saved.');setDecision(undefined);refresh(v=>v+1);}
    catch(e){setError((e as Error).message);}finally{setBusy(false);}
  }
  function invite(e:FormEvent<HTMLFormElement>){e.preventDefault();void perform('/v1/admissions/invite',Object.fromEntries(new FormData(e.currentTarget)));}
  return <div className="admin-stack admission-desk"><div className="page-head"><div><h1>{t("Registration requests")}</h1><p>{t("Review enquiries, issue invitations and reconcile registration charges.")}</p></div><LanguagePicker/>{owner&&<Link className="button secondary" href="/settings/admission">{t("Admission policy")}</Link>}</div>
    {error&&<p role="alert" className="error">{error}</p>}{message&&<p role="status" className="notice">{message}</p>}
    <section className="card admission-records"><div className="card-head"><div><h2>{t("Admissions")}</h2><p aria-live="polite">{rows ? (rows[0]?.matched||0)+' matching registrations' : 'Loading registrations…'} · {country||'All assigned countries'}{state&&' · '+state}</p></div></div>
      <nav className="queue-views" aria-label={t("Reviewer views")}>{Object.entries({'':'All requests',mine:'Assigned to me',overdue:'Overdue',replied:'School has replied',waiting:'Waiting on school'}).map(([key,label])=><button type="button" key={key} aria-pressed={key===view} className="button secondary small" onClick={()=>filter({view:key})}>{t(label)}</button>)}</nav>
      <details className="padded reviewer-views"><summary>{t('Saved views')}</summary>
        {(personalViews||[]).filter(v=>!scope||!v.filters.country||v.filters.country===scope).map(v=><div className="inline-tools" key={v.name}>
          <button className="entry-link" onClick={()=>filter({queueCountry:v.filters.country||'',state:v.filters.state||'',q:v.filters.q||'',view:v.filters.view||''})}>{v.name}</button>
          <button className="button secondary small" onClick={()=>void perform('/v1/admissions/views',{action:'remove',name:v.name})}>{t('Remove')} · {v.name}</button></div>)}
        <form className="inline-tools" onSubmit={e=>{e.preventDefault();void perform('/v1/admissions/views',{action:'save',name:viewName,filters:{country:country||undefined,q:term||undefined,state:state||undefined,view:view||undefined}});}}>
          <label className="field">{t('View name')}<input required maxLength={60} value={viewName} onChange={e=>setViewName(e.target.value)}/></label>
          <button className="button secondary" disabled={busy}>{t('Save current filters')}</button></form></details>
      <form className="admission-filters" onSubmit={e=>{e.preventDefault();filter({q:search.trim()});}}>
        <SchoolField label={t("Search registrations")} type="search" maxLength={150} value={search} onChange={setSearch}/>
        <label className="field">{t("Country")}<select aria-label={t("Filter country")} value={country} disabled={!!scope} onChange={e=>filter({queueCountry:e.target.value})}>{!scope&&<option value="">{t("All assigned countries")}</option>}{countries.filter(c=>(!scope||scope===c.code)&&(can('ops',c.code)||can('finance',c.code))).map(c=><option key={c.code} value={c.code}>{c.name}</option>)}</select></label>
        <label className="field">{t("Registration status")}<select aria-label={t("Registration status")} value={state} onChange={e=>filter({state:e.target.value})}><option value="">{t("All statuses")}</option>{['requested','invited','started','submitted','rejected','revoked'].map(v=><option value={v} key={v}>{t(v[0].toUpperCase()+v.slice(1))}</option>)}</select></label>
        <button className="button secondary">{t("Search")}</button>{(term||state||view||!scope&&country)&&<button type="button" className="entry-link" onClick={()=>{setSearch('');filter({q:'',state:'',view:'',queueCountry:''});}}>{t("Clear filters")}</button>}
      </form>
      {!rows?<Skeleton label="Loading registration requests…" error={queueError}/>:<div className="admission-table"><RecordTable label={t("Registration requests")} columns={['Institution','Country','Status','Reviewer','Payment','Actions'].map(t)}>{rows.slice(0,50).map(row=><tr key={row.id}><td data-label={t("Institution")}>{row.dossier&&can('ops',row.country)?<Link href={'/applications/admissions/'+row.id+queueQuery(params)}>{row.institution}</Link>:<strong>{row.institution}</strong>}<small className="block">{row.email}</small></td><td data-label={t("Country")}>{row.country}</td><td data-label={t("Status")}><StatusBadge tone={['rejected','revoked'].includes(row.state)?'error':row.state==='requested'?'warning':'neutral'}>{row.state}</StatusBadge><small className="block">{t('Waiting since')} <time dateTime={row.waiting_since}>{new Date(row.waiting_since).toLocaleDateString(lang)}</time> · {waitingAge(row.waiting_since,lang)}</small>{row.note&&<small> · {row.note}</small>}</td><td data-label={t("Reviewer")}>{row.assignee||t('Unassigned')}{row.due_at&&<small className="block">Due {new Date(row.due_at).toISOString().slice(0,10)}</small>}</td><td data-label={t("Payment")}>{row.reference?<>{row.payment_state} · {admissionPrice(row.policy)}<br/>{row.reference}<br/>Credited {admissionPrice({...row.policy,amount:row.credited})} · Refunded {admissionPrice({...row.policy,amount:row.refunded})}{row.payment_state==='exception'&&<p>Gateway reported {admissionPrice({...row.policy,currency:row.reported_currency,amount:row.reported_amount})}. Reconcile this reference with the gateway.</p>}</>:'—'}</td><td data-label={t("Actions")}><div className="inline-tools">
        {row.dossier&&can('ops',row.country)&&<Link className="button primary small" href={'/applications/admissions/'+row.id+queueQuery(params)}>{t("Review request")}</Link>}
        {can('ops',row.country)&&(row.state==='requested'?['approve','reject']:row.state==='invited'?['reissue','revoke']:[]).map(action=><button type="button" className="button secondary small" disabled={busy} key={action} onClick={()=>setDecision({row,action})}>{t(decisionLabel(action))}</button>)}
        {can('finance',row.country)&&['pending','exception'].includes(row.payment_state)&&<button className="button secondary small" disabled={busy} onClick={()=>void perform('/v1/admissions/payments/'+row.reference+'/verify',{})}>{t("Verify payment")}</button>}
        {can('finance',row.country)&&(row.payment_state==='exception'||row.payment_state==='paid'&&!Number(row.refunded)&&Number(row.amount)>Number(row.credited))&&<button className="button secondary small" onClick={()=>setDecision({row,action:'refund'})}>{t("Record refund")}</button>}</div></td></tr>)}</RecordTable></div>}
      {rows?.length===0&&<p className="padded">{t("No registrations in this view.")}</p>}<div className="padded inline-tools"><button className="button secondary" disabled={!offset} onClick={()=>filter({offset:String(Math.max(0,offset-50))})}>{t("Previous")}</button><button className="button secondary" disabled={!rows||rows.length<=50} onClick={()=>filter({offset:String(offset+50)})}>{t("Next")}</button></div></section>
    {can('ops')&&<RegistrationMetrics country={country}/>}
    {can('ops')&&<section className="card"><div className="card-head"><h2>{t("Invite an institution")}</h2></div><form className="padded admin-stack" onSubmit={invite}><div className="form-grid">
      <label className="field">Institution name<input name="institution" required maxLength={150}/></label><label className="field">Work email<input name="email" required type="email"/></label>
      <label className="field">{t("Invitation country")}<select name="country" required value={invitationCountry} onChange={e=>setInvitationCountry(e.target.value)}>{!scope&&<option value="">Choose a country</option>}{countries.filter(c=>!scope||c.code===scope).filter(c=>can('ops',c.code)).map(c=><option key={c.code} value={c.code}>{c.name}</option>)}</select></label></div>
      <button className="button primary" disabled={busy||!invitationCountry}>Issue invitation{invitationCountry&&' · '+(countries.find(c=>c.code===invitationCountry)?.name||invitationCountry)}</button></form></section>}
    {decision&&<section className="card padded"><h2>{t(decisionLabel(decision.action))} · {decision.row.institution}</h2><form key={decision.action+decision.row.id} className="admin-stack" onSubmit={e=>{e.preventDefault();const body=Object.fromEntries(new FormData(e.currentTarget));
      void perform(decision.action==='refund'?'/v1/admissions/payments/'+decision.row.reference+'/refund':'/v1/admissions/cases/'+decision.row.id,{action:decision.action,...body});}}>
      {decision.action==='refund'?<label className="field">{decision.row.payment_state==='exception'?'Gateway reference for the full refund of the reported payment':'Completed gateway refund reference for the full unallocated balance'}<input name="receipt" required/></label>:['reject','revoke'].includes(decision.action)?<label className="field">Reason shared with institution<textarea name="reason" required/></label>:<p>This sends a new single-use invitation to {decision.row.email}.</p>}
      <div className="inline-tools"><button className="button primary" disabled={busy}>{t("Confirm")} {t(decisionLabel(decision.action)).toLowerCase()}</button><button type="button" className="button secondary" onClick={()=>setDecision(undefined)}>Cancel</button></div></form></section>}
  </div>;
}
