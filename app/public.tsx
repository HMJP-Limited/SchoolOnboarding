'use client';
import { useEffect, useState, type FormEvent } from 'react';
import Link from 'next/link';
import { useBrand } from './branding';
import { ArrowRight, FilePenLine, LogIn, MailCheck, MailSearch, ReceiptText, UserRoundPlus } from 'lucide-react';
import { api, Badge, Control, type Item } from './components';

import { PublicShell } from './public-shell';
import { encodeDocument } from './document-upload';
export { PublicShell } from './public-shell';
export { Apply } from './application';

export function ApplicationStatus({token}:{token:string}) {
  const [application,setApplication]=useState<Item>();
  const [countries,setCountries]=useState<Item[]>([]);
  const [country,setCountry]=useState('');
  const [error,setError]=useState('');
  const [busy,setBusy]=useState(false);
  const [sent,setSent]=useState(false);
  useEffect(()=>{
    let current=true;
    setApplication(undefined);setError('');setCountry('');setSent(false);
    api<Item[]>('/v1/markets').then(result=>{if(current)setCountries(result);}).catch(()=>{});
    if(token)api('/v1/apply/status',{token}).then(value=>{if(current){setApplication(value);setCountry(value.country);}}).catch(e=>{if(current)setError(e.message);});
    return()=>{current=false;};
  },[token]);
  async function recover(event:FormEvent<HTMLFormElement>){
    event.preventDefault();setBusy(true);setError('');
    const data=new FormData(event.currentTarget);
    try{
      await api('/v1/apply/recover',{country:String(country==='other'?data.get('countryCode'):country).trim().toUpperCase(),email:data.get('email')});
      setSent(true);
    }
    catch(e){setError((e as Error).message);}finally{setBusy(false);}
  }
  const guidance:Record<string,string>={
    unverified:'Verify the address you used on the application to send it for review.',
    submitted:'Your application is with the review team.',
    needs_info:'Check your email for the request and the link to send additional details.',
    approved:application?.owner_joined?'Your school owner has joined. Sign in to continue setup.':'Check your email for your school owner invitation.',
    rejected:'The review team sent the decision to your application email.',
    withdrawn:'This application was withdrawn.',
  };
  return <PublicShell title="Application tracking" description="Follow your school’s progress from submission to approval."><section className="apply-box compact"><div className="apply-heading"><MailSearch className="entry-icon"/><h1>Track your application</h1><p>Enter the country and work email from your application to receive a private tracking link.</p></div>
    {application&&<div className="notice"><strong>{application.name}</strong> <Badge value={application.status}/><p>{guidance[application.status]}</p>
      {application.status==='approved'&&application.owner_joined&&<Link href="/sign-in">Sign in to SchoolOps</Link>}</div>}
    {error&&<p className="error" role="alert">{error}</p>}
    {sent?<p className="notice" role="status">If an application matches, we’ll email a fresh link.</p>:
      <form onSubmit={recover} className="form-grid">
        <label className="field"><span>School country</span><select value={country} onChange={event=>setCountry(event.target.value)} required>
          <option value="">Select a country</option>{countries.map(c=><option key={c.code} value={c.code}>{c.name}</option>)}
          {application?.country&&!countries.some(c=>c.code===application.country)&&<option value={application.country}>{application.country}</option>}
          <option value="other">Another country</option></select></label>
        {country==='other'&&<label className="field"><span>Two-letter country code</span><input name="countryCode" maxLength={2} pattern="[A-Za-z]{2}" required/></label>}
        <Control field={{name:'email',label:'Application email',type:'email',required:true}}/>
        <button className="button primary" disabled={busy}>{busy?'Sending…':'Email a new link'}</button>
      </form>}
    <p className="entry-foot">Starting a new application? <Link href="/apply">Register your school</Link></p>
  </section></PublicShell>;
}

export function SignIn({continuation='/',problem=''}:{continuation?:string;problem?:string}) {
  const {brand}=useBrand();
  const [demoMode,setDemoMode]=useState(false);
  useEffect(()=>{api('/auth/session').then(result=>setDemoMode(result.demo&&!result.identityConfigured)).catch(()=>{});},[]);
  return <PublicShell title="School workspace" description="Access your school’s account, billing, and support."><section className="apply-box compact"><div className="success-state"><LogIn className="entry-icon"/><h1>Sign in to {brand.name}</h1>
    {problem&&<p className="error" role="alert">Sign-in could not be completed. Try again using your verified email address.</p>}
    <p>Use your work email. New school users can follow their invitation to create an account.</p>
    {demoMode?<><p>The preview uses demo accounts.</p><Link href="/" className="button primary">Open demo portal<ArrowRight size={16}/></Link></>:
      <a href={'/api/auth/login?return='+encodeURIComponent(continuation)} className="button primary">Continue to sign in<ArrowRight size={16}/></a>}
    <p className="entry-foot">New to {brand.name}? <Link href="/apply">Register your school</Link></p>
  </div></section></PublicShell>;
}

export function Confirm({kind,token,resume}:{kind:'verify'|'invite'|'checkout-return';token:string;resume?:{route:string;reference:string;transaction?:string}}) {
  const [busy,setBusy]=useState(false);
  const [message,setMessage]=useState('');
  const [success,setSuccess]=useState(false);
  const [updateUrl,setUpdateUrl]=useState('');
  const [switchAccount,setSwitchAccount]=useState(false);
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
      if(kind==='invite'&&(e as Item).status===403)setSwitchAccount(true);
      setMessage((e as Error).message);
    } finally {setBusy(false);}
  }
  const text=kind==='verify'?'Verify school email':kind==='invite'?'Accept school invitation':'Check payment status';
  const Icon=kind==='verify'?MailCheck:kind==='invite'?UserRoundPlus:ReceiptText;
  const guidance=kind==='verify'?'Confirm the email address on your school application so our team can begin its review.':kind==='invite'?'Use the email address on your invitation to join your school’s workspace.':'Confirm your transaction with the payment provider.';
  return <PublicShell title={kind==='invite'?'School workspace':kind==='verify'?'School registration':'School billing'}><section className="apply-box compact"><div className="success-state"><Icon className="entry-icon"/><h1>{text}</h1><p>{guidance}</p>
    {message&&<p className={success?'subtle':'error'} role="status">{message}</p>}
    {success?<Link href={updateUrl||'/'} className="button primary">{updateUrl?'Add application details':'Go to portal'}<ArrowRight size={16}/></Link>:<button className="button primary" onClick={complete} disabled={busy}>{busy?'Checking…':text}</button>}
    {switchAccount&&<a className="button secondary" href={'/api/auth/login?switch=1&return='+encodeURIComponent('/invite?token='+token)}>Sign in with another email</a>}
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
      const encoded=file.size?await encodeDocument(file):'';
      await api('/v1/apply/update',{token,contactName:data.get('contactName'),address:data.get('address'),phone:data.get('phone'),detail:data.get('detail'),
        file:encoded?{filename:file.name,type:file.type,data:encoded}:undefined});
      setDetails(await api('/v1/apply/details',{token}));setNotice('Your updates were sent for review.');
    }catch(e){setError((e as Error).message);}finally{setBusy(false);}
  }
  return <PublicShell title="Application review" description="Send the details your reviewer needs to continue."><section className="apply-box"><div className="apply-heading"><FilePenLine className="entry-icon"/><h1>Update school application</h1><p>{details?.name}</p></div>
    {error&&<p className="error" role="alert">{error}</p>}{notice&&<p className="notice" role="status">{notice}</p>}
    {!details&&!error&&<p role="status">Loading your application…</p>}{details&&<form onSubmit={submit}>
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
