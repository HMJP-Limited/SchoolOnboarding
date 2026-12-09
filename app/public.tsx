'use client';
import {Skeleton} from './skeleton';
import {useRegistrationLanguage} from './registration-language';
import { useEffect, useState } from 'react';
import Link from 'next/link';
import { useBrand } from './branding';
import { ArrowRight } from 'lucide-react';
import { api, Badge, type Item } from './components';

import { AuthLayout } from './auth-layout';
import { PublicShell } from './public-shell';
export { PublicShell } from './public-shell';
export { Apply } from './application';

export function ApplicationStatus({token}:{token:string}) {
  const {t}=useRegistrationLanguage();
  const [application,setApplication]=useState<Item>(),[error,setError]=useState('');
  useEffect(()=>{
    let live=true;setApplication(undefined);setError('');
    api('/v1/apply/status',{token}).then(r=>{if(live)setApplication(r);}).catch(e=>{if(live)setError(e.message);});
    return ()=>{live=false;};
  },[token]);
  const guidance:Record<string,string>={
    unverified:'Open your applicant workspace to finish email and mobile verification.',
    submitted:'Your application is with the review team.',
    needs_info:'Check your email for the request and the link to send additional details.',
    approved:application?.owner_joined?'Your school owner has joined. Sign in to continue setup.':'Check your email for your school owner invitation.',
    rejected:'The review team sent the decision to your application email.',
    withdrawn:'This application was withdrawn.',
  };
  return <PublicShell title="Application tracking"><section className="apply-box compact">
    <h1>{t('Track your application')}</h1>
    {!application&&!error&&<Skeleton kind="detail" label={t('Loading application status…')}/>}
    {error&&<p className="error" role="alert">{t(error)}</p>}
    {application&&<div className="notice"><strong>{application.name}</strong> <Badge value={application.status} translate={t}/><p>{t(guidance[application.status])}</p>{application.school_code&&<p>{t('School ID')} · {application.school_code}</p>}</div>}
    <Link className="button primary" href={application?.owner_joined?'/sign-in':'/onboarding'}>{t(application?.owner_joined?'School portal sign-in':'Continue my registration')}</Link>
  </section></PublicShell>;
}

export function SignIn({continuation='/',problem=''}:{continuation?:string;problem?:string}) {
  const {t}=useRegistrationLanguage();
  const {brand}=useBrand();
  const [sessionPending,setSessionPending]=useState(true);
  const [demoMode,setDemoMode]=useState(false);
  const [signedOut,setSignedOut]=useState(false);
  const [providers,setProviders]=useState<{alias:string;label:string;provider:'google'|'microsoft'}[]>([]);
  const [needsMembership,setNeedsMembership]=useState(false);
  const [demoError,setDemoError]=useState('');
  useEffect(()=>{api('/auth/session').then(result=>{setDemoMode(result.demo&&!result.identityConfigured);setSignedOut(!result.signedIn);setProviders(result.providers||[]);setNeedsMembership(result.signedIn&&!result.hasPortalAccess&&!result.onboardingOnly);}).catch(()=>{}).finally(()=>setSessionPending(false));},[]);
  return <AuthLayout><h1>{t("Welcome back")}</h1>
    {problem&&<p className="error" role="alert">{t("Sign-in could not be completed. Use the invited email and your organization’s sign-in method.")}</p>}
    <p>{t('Use your work email to sign in.')} · {brand.name}</p>
    {needsMembership&&<p role="status">{t("Open your school or staff invitation, or sign in with the account and connection approved by your organization.")}</p>}
    {sessionPending?<Skeleton kind="field" label="Loading sign-in options…"/>:demoMode?<><p>{t("The preview uses demo accounts.")}</p><button className="button primary" onClick={async()=>{try{if(signedOut)await api('/auth/demo',{role:'owner'});window.location.assign('/');}catch(e){setDemoError((e as Error).message);}}}>{t("Open demo portal")}<ArrowRight size={16}/></button>{demoError&&<p className="error" role="alert">{demoError}</p>}</>:
      <a href={'/api/auth/login?'+new URLSearchParams({return:continuation,...(needsMembership?{switch:'1'}:{})})} className="button primary">{t(needsMembership?'Switch sign-in account':'Sign in with institutional account')}<ArrowRight size={16}/></a>}
    {!!providers.length&&<div className="identity-options">{providers.map(provider=>
      <a className="button secondary" aria-label={'Continue with '+provider.label} key={provider.alias} href={'/api/auth/login?'+new URLSearchParams({provider:provider.alias,return:continuation})}>
        <img src={'/identity/'+provider.provider+'.svg'} width="18" height="18" alt=""/><span>{provider.label}</span></a>)}
      </div>}
    <section className="auth-links"><h2>{t("School applications")}</h2><Link className="button secondary" href="/onboarding">{t("Continue my application")}</Link><p>{t("New school?")} <Link href="/apply">{t("Register your school")}</Link></p></section>
    {!!providers.length&&<details className="signin-help"><summary>{t("Sign-in help")}</summary><p>{t("Already use a portal password?")} <a href="/api/auth/account">{t("Sign in and link your existing account")}</a>.</p></details>}
  </AuthLayout>;
}

export function Confirm({kind,token,resume}:{kind:'verify'|'invite'|'checkout-return';token:string;resume?:{route:string;reference:string;transaction?:string}}) {
  const [busy,setBusy]=useState(false);
  const [message,setMessage]=useState('');
  const [success,setSuccess]=useState(false);
  const {t}=useRegistrationLanguage();
  const [updateUrl,setUpdateUrl]=useState('');
  const [switchAccount,setSwitchAccount]=useState(false);
  const [invitation,setInvitation]=useState<Item>();
  useEffect(()=>{let live=true;if(kind==='invite'&&token)api('/v1/invite/preview',{token}).then(r=>{if(live)setInvitation(r.invitation);}).catch(()=>{});return ()=>{live=false;};},[kind,token]);
  const staffInvite=invitation&&!invitation.school;
  const inviteText=staffInvite?'Accept staff invitation':invitation?'Accept school invitation':'Accept invitation';
  async function complete() {
    setBusy(true);setMessage('');
    try {
      const reply=await api(kind==='verify'?'/v1/apply/verify':kind==='invite'?'/v1/invite':'/v1/payments/reconcile',
        kind==='checkout-return'?resume:{token});
      setMessage(kind==='verify'?'Your email is verified. Open your application to verify your mobile number.':kind==='invite'?(staffInvite?'Your operations access is ready.':'Your account access is ready.'):'Payment status: '+reply.state+'.');
      setSuccess(true);
      if(reply.updateUrl)setUpdateUrl(reply.updateUrl);
    } catch(e) {
      if ((e as Item).status===401 && kind!=='verify') {window.location.assign('/api/auth/login?return='+encodeURIComponent(location.pathname+location.search));return;}
      if(kind==='invite'&&(e as Item).status===403)setSwitchAccount(true);
      setMessage((e as Error).message);
    } finally {setBusy(false);}
  }
  const text=kind==='verify'?'Verify school email':kind==='invite'?inviteText:'Check payment status';
  const guidance=kind==='verify'?'Confirm the email address on your school application so our team can begin its review.':kind==='invite'?'Use the email address on your invitation to join '+(staffInvite?'the operations workspace':invitation?.school||'your workspace')+'.':'Confirm your transaction with the payment provider.';
  const content=<><h1>{t(text)}</h1><p>{kind==='invite'?t(staffInvite?'Use your invited email to join the operations workspace.':'Use your invited email to join your school workspace.'):t(guidance)}</p>{kind==='invite'&&invitation&&<p>{t("Access level")} · {t(({owner:'Company owner',ops:'Operations',finance:'Finance',support:'Support',school_owner:'School owner',school_admin:'School administrator',school_billing:'Billing contact',school_support:'Support contact'} as Record<string,string>)[invitation.role])} · {invitation.school||''} {invitation.country||t('Company-wide')}</p>}
    {message&&<p className={success?'subtle':'error'} role="status">{t(message)}</p>}
    {success?<Link href={updateUrl||'/'} className="button primary">{t(updateUrl?'Open my application':'Go to portal')}<ArrowRight size={16}/></Link>:<button className="button primary" onClick={complete} disabled={busy}>{t(busy?'Checking…':text)}</button>}
    {switchAccount&&<a className="button secondary" href={'/api/auth/login?switch=1&return='+encodeURIComponent('/invite?token='+token)}>{t("Sign in with another email")}</a>}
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
