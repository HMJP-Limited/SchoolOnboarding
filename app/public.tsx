'use client';
import {Skeleton} from './skeleton';
import {useSecurityCheck} from './captcha';
import { useEffect, useState, type FormEvent } from 'react';
import Link from 'next/link';
import { useBrand } from './branding';
import { ArrowRight, MailSearch } from 'lucide-react';
import { api, Badge, Control, type Item } from './components';

import { AuthLayout } from './auth-layout';
import { PublicShell } from './public-shell';
export { PublicShell } from './public-shell';
export { Apply } from './application';

export function ApplicationStatus({token}:{token:string}) {
  const security=useSecurityCheck();
  const [application,setApplication]=useState<Item>();
  const [countries,setCountries]=useState<Item[]>();
  const [country,setCountry]=useState('');
  const [error,setError]=useState('');
  const [busy,setBusy]=useState(false);
  const [sent,setSent]=useState(false);
  useEffect(()=>{
    let current=true;
    setApplication(undefined);setError('');setCountry('');setSent(false);
    api<Item[]>('/v1/markets').then(result=>{if(current)setCountries(result);}).catch(()=>{if(current)setCountries([]);});
    if(token)api('/v1/apply/status',{token}).then(value=>{if(current){setApplication(value);setCountry(value.country);}}).catch(e=>{if(current)setError(e.message);});
    return()=>{current=false;};
  },[token]);
  async function recover(event:FormEvent<HTMLFormElement>){
    event.preventDefault();setBusy(true);setError('');
    const data=new FormData(event.currentTarget);
    try{
      await api('/v1/apply/recover',{captchaToken:security.token,country:String(country==='other'?data.get('countryCode'):country).trim().toUpperCase(),email:data.get('email')});
      setSent(true);
    }
    catch(e){setError((e as Error).message);}finally{security.reset();setBusy(false);}
  }
  const guidance:Record<string,string>={
    unverified:'Open your applicant workspace to finish email and mobile verification.',
    submitted:'Your application is with the review team.',
    needs_info:'Check your email for the request and the link to send additional details.',
    approved:application?.owner_joined?'Your school owner has joined. Sign in to continue setup.':'Check your email for your school owner invitation.',
    rejected:'The review team sent the decision to your application email.',
    withdrawn:'This application was withdrawn.',
  };
  return <PublicShell title="Application tracking" description="Follow your school’s progress from submission to approval."><section className="apply-box compact"><div className="apply-heading"><MailSearch className="entry-icon"/><h1>Track your application</h1><p>Enter the country and work email from your application to receive a private tracking link.</p></div>
    {token&&!application&&!error&&<Skeleton kind="detail" label="Loading application status…"/>}{application&&<div className="notice"><strong>{application.name}</strong> <Badge value={application.status}/><p>{guidance[application.status]}</p>
      {application.school_code&&<p>School ID <strong>{application.school_code}</strong></p>}{application.status==='approved'&&application.owner_joined&&<Link href="/sign-in">Sign in to SchoolOps</Link>}</div>}
    {error&&<p className="error" role="alert">{error}</p>}
    {!countries?<Skeleton kind="form" label="Loading countries…"/>:sent?<p className="notice" role="status">If an application matches, we’ll email a fresh link.</p>:
      <form onSubmit={recover} className="form-grid">{security.widget}
        <label className="field"><span>School country</span><select value={country} onChange={event=>setCountry(event.target.value)} required>
          <option value="">Select a country</option>{countries.map(c=><option key={c.code} value={c.code}>{c.name}</option>)}
          {application?.country&&!countries.some(c=>c.code===application.country)&&<option value={application.country}>{application.country}</option>}
          <option value="other">Another country</option></select></label>
        {country==='other'&&<label className="field"><span>Two-letter country code</span><input name="countryCode" maxLength={2} pattern="[A-Za-z]{2}" required/></label>}
        <Control field={{name:'email',label:'Application email',type:'email',required:true}}/>
        <button className="button primary" disabled={busy}>{busy?'Sending…':'Email a new link'}</button>
      </form>}
    <p className="entry-foot"><Link href="/onboarding">Manage your application</Link></p><p className="entry-foot">Starting a new application? <Link href="/apply">Register your school</Link></p>
  </section></PublicShell>;
}

export function SignIn({continuation='/',problem=''}:{continuation?:string;problem?:string}) {
  const {brand}=useBrand();
  const [sessionPending,setSessionPending]=useState(true);
  const [demoMode,setDemoMode]=useState(false);
  const [signedOut,setSignedOut]=useState(false);
  const [providers,setProviders]=useState<{alias:string;label:string;provider:'google'|'microsoft'}[]>([]);
  const [needsMembership,setNeedsMembership]=useState(false);
  const [demoError,setDemoError]=useState('');
  useEffect(()=>{api('/auth/session').then(result=>{setDemoMode(result.demo&&!result.identityConfigured);setSignedOut(!result.signedIn);setProviders(result.providers||[]);setNeedsMembership(result.signedIn&&!result.hasPortalAccess&&!result.onboardingOnly);}).catch(()=>{}).finally(()=>setSessionPending(false));},[]);
  return <AuthLayout><h1>Welcome back</h1>
    {problem&&<p className="error" role="alert">Sign-in could not be completed. Use the invited email and your organization’s sign-in method.</p>}
    <p>Use your work email to access your {brand.name} school account.</p>
    {needsMembership&&<p role="status">Open your school or staff invitation, or sign in with the account and connection approved by your organization.</p>}
    {sessionPending?<Skeleton kind="field" label="Loading sign-in options…"/>:demoMode?<><p>The preview uses demo accounts.</p><button className="button primary" onClick={async()=>{try{if(signedOut)await api('/auth/demo',{role:'owner'});window.location.assign('/');}catch(e){setDemoError((e as Error).message);}}}>Open demo portal<ArrowRight size={16}/></button>{demoError&&<p className="error" role="alert">{demoError}</p>}</>:
      <a href={'/api/auth/login?'+new URLSearchParams({return:continuation,...(needsMembership?{switch:'1'}:{})})} className="button primary">{needsMembership?'Switch sign-in account':'Continue to sign in'}<ArrowRight size={16}/></a>}
    {!!providers.length&&<div className="identity-options">{providers.map(provider=>
      <a className="button secondary" aria-label={'Continue with '+provider.label} key={provider.alias} href={'/api/auth/login?'+new URLSearchParams({provider:provider.alias,return:continuation})}>
        <img src={'/identity/'+provider.provider+'.svg'} width="18" height="18" alt=""/><span>{provider.label}</span></a>)}
      <p>Already use a portal password? <a href="/api/auth/account">Sign in and link your existing account</a>.</p></div>}
    <div className="auth-links"><p>Still applying? <Link href="/onboarding">Applicant sign-in</Link></p><p>New school? <Link href="/apply">Register your school</Link></p></div>
  </AuthLayout>;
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
      setMessage(kind==='verify'?'Your email is verified. Open your application to verify your mobile number.':kind==='invite'?'Your school access is ready.':'Payment status: '+reply.state+'.');
      setSuccess(true);
      if(reply.updateUrl)setUpdateUrl(reply.updateUrl);
    } catch(e) {
      if ((e as Item).status===401 && kind!=='verify') {window.location.assign('/api/auth/login?return='+encodeURIComponent(location.pathname+location.search));return;}
      if(kind==='invite'&&(e as Item).status===403)setSwitchAccount(true);
      setMessage((e as Error).message);
    } finally {setBusy(false);}
  }
  const text=kind==='verify'?'Verify school email':kind==='invite'?'Accept school invitation':'Check payment status';
  const guidance=kind==='verify'?'Confirm the email address on your school application so our team can begin its review.':kind==='invite'?'Use the email address on your invitation to join your school’s workspace.':'Confirm your transaction with the payment provider.';
  const content=<><h1>{text}</h1><p>{guidance}</p>
    {message&&<p className={success?'subtle':'error'} role="status">{message}</p>}
    {success?<Link href={updateUrl||'/'} className="button primary">{updateUrl?'Open my application':'Go to portal'}<ArrowRight size={16}/></Link>:<button className="button primary" onClick={complete} disabled={busy}>{busy?'Checking…':text}</button>}
    {switchAccount&&<a className="button secondary" href={'/api/auth/login?switch=1&return='+encodeURIComponent('/invite?token='+token)}>Sign in with another email</a>}
  </>;
  if(kind==='checkout-return')return <PublicShell title="School billing"><section className="apply-box compact"><div className="success-state">{content}</div></section></PublicShell>;
  return <AuthLayout>{content}</AuthLayout>;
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
    {!form&&!error&&<Skeleton kind="field" label="Loading checkout…"/>}{form&&<form action={form.action} method="post">
      {Object.entries(form.fields).map(([name,value])=><input type="hidden" key={name} name={name} value={String(value)}/>)}
      <button className="button primary">Continue to checkout<ArrowRight size={16}/></button>
    </form>}
  </div></section></PublicShell>;
}
