'use client';
import { useEffect, useState, type FormEvent } from 'react';
import Link from 'next/link';
import { useBrand } from './branding';
import { ArrowLeft, ArrowRight, CheckCircle2, CircleAlert, ClipboardCheck } from 'lucide-react';
import { api, Brand, Control, Empty, flag, moduleOptions, type Field, type Item } from './components';

const draftKey='schoolops-application-draft';
export function PublicShell({children}:{children:React.ReactNode}) {
  return <main className="public-shell"><header><Link href="/"><Brand/></Link><Link href="/" className="button secondary"><ArrowLeft size={15}/>Portal</Link></header>{children}</main>;
}
export function Apply() {
  const {setScope,brand}=useBrand();
  const [markets,setMarkets]=useState<Item[]>([]);
  const [draft,setDraft]=useState<Item>({});
  const [country,setCountry]=useState('');
  const [ready,setReady]=useState(false);
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState('');
  const [result,setResult]=useState<Item>();
  const [saved,setSaved]=useState('');
  const [campusCount,setCampusCount]=useState(1);
  useEffect(()=>{
    api<Item[]>('/v1/markets').then(value=>{
      let saved:Item={};try{saved=JSON.parse(localStorage.getItem(draftKey)||'{}');}catch{}
      setDraft(saved);setMarkets(value);setCountry(saved.country||value.find(m=>m.code==='NG')?.code||value[0]?.code||'');
      setCampusCount(Math.max(1,Number(saved.campusCount)||1));
      setReady(true);
    }).catch(e=>{setError(e.message);setReady(true);});
  },[]);
  useEffect(()=>{setScope(country||'global');return ()=>setScope('global');},[country,setScope]);
  const market=markets.find(m=>m.code===country);
  const fields:Field[]=[
    {name:'name',label:'School display name',required:true},{name:'legalName',label:'Registered school name',required:true},
    {name:'type',label:'Institution type',required:true,options:['K–12 school','Primary school','Secondary school','International school','Vocational institution','Other'].map(value=>({value,label:value}))},
    {name:'city',label:'City',required:true},{name:'address',label:'School address',required:true,full:true},
    {name:'contactName',label:'Authorized contact',required:true},{name:'email',label:'Work email',type:'email',required:true},
    {name:'phone',label:'Phone number',type:'tel'},{name:'website',label:'School website',type:'url'},
    {name:'enrolment',label:'Estimated enrolment',type:'number',required:true},
  ];
  function persist(form:HTMLFormElement) {
    const entries=new FormData(form);
    const formatted={...Object.fromEntries(entries),modules:entries.getAll('modules'),country,campusCount};
    localStorage.setItem(draftKey,JSON.stringify(formatted));
    setSaved('Draft saved on this device.');
  }
  async function send(event:FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const values=new FormData(event.currentTarget);
    const {accepted,...data}=Object.fromEntries(values);
    setBusy(true);setError('');
    try {
      const campuses=Array.from({length:campusCount},(_,i)=>({name:String(values.get('campusName'+i)||'Main campus'),address:String(values.get('campusAddress'+i)||data.address)}));
      const response=await api('/v1/apply',{...data,country,enrolment:Number(data.enrolment),modules:values.getAll('modules'),campuses,termsVersion:market?.termsVersion,accepted:accepted==='on'});
      localStorage.removeItem(draftKey);setResult(response);
    } catch(e) {setError((e as Error).message);}
    finally{setBusy(false);}
  }
  return <PublicShell><section className="apply-box">
    {result?<div className="success-state"><CheckCircle2 size={42}/><h1>Check your email</h1><p>Verify your email address to send your application to the review team.</p>{result.verificationUrl&&<Link className="button primary" href={result.verificationUrl}>Verify demo application<ArrowRight size={16}/></Link>}</div>:<>
    <div className="apply-heading"><span className="feature-icon"><ClipboardCheck size={23}/></span><h1>Apply to {brand.name}</h1><p>Tell us about your institution. Our team will review your application and help set up your school.</p></div>
    {!ready?<p className="loading"><span className="spinner"/>Loading available countries…</p>:!markets.length?<Empty text={error||'School applications are currently closed.'}/>:<form onSubmit={send}>
      <section className="form-section"><h2>School and contact details</h2><div className="form-grid">
        <label className="field full"><span>Country <span className="required">*</span></span><select value={country} onChange={event=>setCountry(event.target.value)}>{markets.map(item=><option key={item.code} value={item.code}>{flag(item.code)} {item.name}{item.state==='pilot'?' (invited schools)':''}</option>)}</select></label>
        {fields.map(field=><Control key={field.name} field={{...field,value:draft[field.name]}}/>)}
      </div></section>
      <section className="form-section"><div className="section-heading"><h2>Campuses</h2><button type="button" className="button secondary small" onClick={()=>setCampusCount(count=>count+1)} disabled={campusCount>=30}>Add campus</button></div>
        {Array.from({length:campusCount},(_,i)=><div className="form-grid campus-fields" key={i}>
          <Control field={{name:'campusName'+i,label:'Campus name',value:draft['campusName'+i]||(i===0?'Main campus':''),required:i>0}}/>
          <Control field={{name:'campusAddress'+i,label:'Campus address',value:draft['campusAddress'+i],required:i>0,hint:i===0?'Leave blank to use the school address.':undefined}}/>
        </div>)}
      </section>
      <section className="form-section"><h2>Modules of interest</h2><div className="check-list">{moduleOptions.map(option=><label key={option}><input type="checkbox" name="modules" value={option} defaultChecked={draft.modules?.includes(option)}/>{option}</label>)}</div></section>
      <section className="form-section">{market?.verificationRequirements&&<p>{market.verificationRequirements}</p>}{market?.termsText&&<details><summary>Review country terms</summary><p className="preserve">{market.termsText}</p></details>}
        <Control field={{type:'checkbox',name:'accepted',label:'I am authorized to apply for this school and accept the application terms.',required:true}}/>
      </section>
      {error&&<p className="error" role="alert"><CircleAlert size={16}/>{error}</p>}{saved&&<p className="subtle" role="status">{saved}</p>}
      <div className="dialog-actions"><button type="button" className="button secondary" onClick={event=>{if(event.currentTarget.form)persist(event.currentTarget.form);}}>Save draft</button><button className="button primary" disabled={busy}>{busy?'Submitting…':'Submit application'}<ArrowRight size={16}/></button></div>
    </form>}
    </>}
  </section></PublicShell>;
}

export function Confirm({kind,token,resume}:{kind:'verify'|'invite'|'checkout-return';token:string;resume?:{route:string;reference:string;transaction?:string}}) {
  const [busy,setBusy]=useState(false);
  const [message,setMessage]=useState('');
  const [success,setSuccess]=useState(false);
  const [updateUrl,setUpdateUrl]=useState('');
  async function complete() {
    setBusy(true);setMessage('');
    try {
      const reply=await api(kind==='verify'?'/v1/apply/verify':kind==='invite'?'/v1/invite':'/v1/payments/reconcile',
        kind==='checkout-return'?resume:{token});
      setMessage(kind==='verify'?'Your application is ready for review.':kind==='invite'?'Your school access is ready.':'Payment status: '+reply.state+'.');
      setSuccess(true);
      if(reply.updateUrl)setUpdateUrl(reply.updateUrl);
    } catch(e) {
      if ((e as Item).status===401 && kind!=='verify') {window.location.assign('/api/auth/login?return='+encodeURIComponent(location.pathname+location.search));return;}
      setMessage((e as Error).message);
    } finally {setBusy(false);}
  }
  const text=kind==='verify'?'Verify school email':kind==='invite'?'Accept school invitation':'Check payment status';
  return <PublicShell><section className="apply-box compact"><div className="success-state"><ClipboardCheck size={34}/><h1>{text}</h1>
    {message&&<p className={success?'subtle':'error'} role="status">{message}</p>}
    {success?<Link href={updateUrl||'/'} className="button primary">{updateUrl?'Add application details':'Go to portal'}<ArrowRight size={16}/></Link>:<button className="button primary" onClick={complete} disabled={busy}>{busy?'Checking…':text}</button>}
  </div></section></PublicShell>;
}


export function ApplicationUpdate({token}:{token:string}) {
  const [details,setDetails]=useState<Item>();
  const [busy,setBusy]=useState(false);
  const [notice,setNotice]=useState('');
  const [error,setError]=useState('');
  useEffect(()=>{api('/v1/apply/details',{token}).then(setDetails).catch(e=>setError(e.message));},[token]);
  async function submit(event:FormEvent<HTMLFormElement>) {
    event.preventDefault();setBusy(true);setError('');
    try {
      const data=new FormData(event.currentTarget);
      const file=data.get('file') as File;
      if(file.size>2*1024*1024) throw new Error('The file must be 2 MB or smaller.');
      const encoded=file.size?await new Promise<string>((resolve,reject)=>{
        const reader=new FileReader();reader.onload=()=>resolve(String(reader.result).split(',')[1]);reader.onerror=reject;reader.readAsDataURL(file);
      }):'';
      await api('/v1/apply/update',{token,contactName:data.get('contactName'),address:data.get('address'),phone:data.get('phone'),detail:data.get('detail'),
        file:encoded?{filename:file.name,type:file.type,data:encoded}:undefined});
      setDetails(await api('/v1/apply/details',{token}));setNotice('Your updates were sent for review.');
    }catch(e){setError((e as Error).message);}finally{setBusy(false);}
  }
  return <PublicShell><section className="apply-box"><div className="apply-heading"><h1>Update school application</h1><p>{details?.name}</p></div>
    {error&&<p className="error" role="alert">{error}</p>}{notice&&<p className="notice" role="status">{notice}</p>}
    {details&&<form onSubmit={submit}>
      {details.note&&<p className="notice">{details.note}</p>}<div className="form-grid">
        <Control field={{name:'contactName',label:'Authorized contact',required:true,value:details.contactName}}/>
        <Control field={{name:'phone',label:'Phone',value:details.phone,type:'tel'}}/>
        <Control field={{name:'address',label:'School address',required:true,value:details.address,full:true}}/>
        <Control field={{name:'detail',label:'Additional information',type:'textarea',full:true}}/>
        <label className="field full"><span>Verification document (optional)</span><input name="file" type="file" accept=".pdf,.png,.jpg,.jpeg"/><small>PDF, PNG, or JPG up to 2 MB.</small></label>
      </div>{!!details.files?.length&&<p className="subtle">Uploaded: {details.files.map((item:Item)=>item.filename).join(', ')}</p>}
      <div className="dialog-actions"><button className="button primary" disabled={busy}>{busy?'Saving…':'Send update'}</button></div>
    </form>}
  </section></PublicShell>;
}

export function InterswitchCheckout({route,reference}:{route:string;reference:string}) {
  const [form,setForm]=useState<Item>();
  const [error,setError]=useState('');
  useEffect(()=>{
    api('/v1/payments/interswitch-form',{route,reference}).then(setForm).catch(e=>setError(e.message));
  },[route,reference]);
  return <PublicShell><section className="apply-box compact"><div className="success-state">
    <h1>Continue to Interswitch</h1><p>Complete the payment on Interswitch’s secure checkout page.</p>
    {error&&<p className="error" role="alert">{error}</p>}
    {form&&<form action={form.action} method="post">
      {Object.entries(form.fields).map(([name,value])=><input type="hidden" key={name} name={name} value={String(value)}/>)}
      <button className="button primary">Continue to checkout<ArrowRight size={16}/></button>
    </form>}
  </div></section></PublicShell>;
}
