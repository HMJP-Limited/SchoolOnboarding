'use client';
import {RouteSkeleton,Skeleton} from './skeleton';
import {useRegistrationLanguage,LanguagePicker} from './registration-language';
import {useSecurityCheck} from './captcha';
import {useBrand} from './branding';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import {AcceptanceReceipt,LaunchStatus} from './registration-case';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { ArrowRight, ArrowUpRight, BookOpen, Building2, ChevronDown, CircleUserRound, FilePenLine, FileText, FolderOpen, Globe2, LayoutDashboard, LogOut, MessageSquare, ShieldCheck, Smartphone } from 'lucide-react';
import { api, Badge, Control, flag, moduleOptions, type Item } from './components';
import { PortalGuide } from './portal-guide';
import { AuthLayout } from './auth-layout';
import { WorkspaceShell } from './workspace-shell';
import {PackageModules} from './package-modules';
import {LocationFields} from './location-fields';
import { InstitutionFields } from './institution-fields';
import { sectorName,knownSector } from '../shared/education';
import { Apply, schoolFields } from './application';
import { IntakeQuestions,intakeAnswers } from './intake-fields';
import { encodeDocument } from './document-upload';

const pages=[
  {key:'',label:'Overview',icon:LayoutDashboard},
  {key:'details',label:'School details',icon:Building2},
  {key:'verification',label:'Contact verification',icon:Smartphone},
  {key:'documents',label:'Documents',icon:FolderOpen},
  {key:'messages',label:'Reviewer messages',icon:MessageSquare},
  {key:'drafts',label:'Saved drafts',icon:FilePenLine,divider:true},
  {key:'account',label:'My profile',icon:CircleUserRound,divider:true},
  {key:'security',label:'Sign-in & security',icon:ShieldCheck},
  {key:'guide',label:'Onboarding guide',icon:BookOpen},
];
const hints:Record<string,string>={
  unverified:'Verify your contact details to send this application for review.',
  submitted:'Your application is with the review team. You can still update your details and documents.',
  needs_info:'Your reviewer has requested more information. Read their message and send a reply.',
  approved:'Your school has been approved. Use the owner invitation sent to your verified email to access the school portal.',
  rejected:'The review is complete. Check your email for the decision.',
  withdrawn:'This application was withdrawn.',
};

export function ApplicantWorkspace({access,initial,page}:{access:string;initial:string;page:string}){
  const {lang,t}=useRegistrationLanguage();
  const router=useRouter();
  const query=useSearchParams();
  const accountId=query.get('account')||'';
  const [data,setData]=useState<Item>();
  const [detail,setDetail]=useState<Item>();
  const [login,setLogin]=useState(false);
  const [busy,setBusy]=useState(false);
  const [menu,setMenu]=useState(false);
  const accountMenu=useRef<HTMLDivElement>(null);
  useEffect(()=>{
    if(!menu)return;
    const outside=(e:PointerEvent)=>{if(!accountMenu.current?.contains(e.target as Node))setMenu(false);};
    const close=(e:KeyboardEvent)=>{if(e.key==='Escape'){setMenu(false);accountMenu.current?.querySelector('button')?.focus();}};
    document.addEventListener('pointerdown',outside);document.addEventListener('keydown',close);
    return ()=>{document.removeEventListener('pointerdown',outside);document.removeEventListener('keydown',close);};
  },[menu]);
  const [error,setError]=useState('');
  const [notice,setNotice]=useState('');
  const [confirmEnd,setConfirmEnd]=useState(false);
  const {onboardingGuideEnabled}=useBrand();
  const availablePages=pages.filter(p=>p.key!=='guide'||onboardingGuideEnabled);
  const current=page==='register'?{key:page,label:'School registration'}:availablePages.find(p=>p.key===page);
  async function fetchWorkspace(){
    const result=await api('/v1/applicant');
    const accounts:Item[]=result.accounts;
    const selectedAccount=accounts.find(c=>c.id===accountId);
    if(accountId&&!selectedAccount)throw Error('This account is unavailable.');
    const apps:Item[]=result.applications.filter((a:Item)=>!selectedAccount||a.country===selectedAccount.country);
    if(initial&&!apps.some(a=>a.id===initial))throw Error('This application is unavailable.');
    const selected=apps.find(a=>a.id===initial)||apps[0];
    const needsDetails=['','details','documents','messages','verification'].includes(page);
    const app=selected&&needsDetails?await api('/v1/applicant/'+encodeURIComponent(selected.id)):selected;
    const account=selectedAccount||accounts.find(c=>c.country===selected?.country)||accounts[0];
    return {app,data:{...result,account,apps:apps.filter(a=>!account||a.country===account.country),drafts:result.drafts.filter((d:Item)=>!account||d.country===account.country)}};
  }
  useEffect(()=>{
    if(access)return;
    let current=true;
    fetchWorkspace().then(result=>{if(current){setData(result.data);setDetail(result.app);}}).catch(e=>{if(current){if(e.status===401)setLogin(true);else setError(e.message);}});
    return ()=>{current=false;};
  },[initial,accountId,access,page]);
  async function refresh(){
    const result=await fetchWorkspace();setData(result.data);setDetail(result.app);
  }
  async function act(action:()=>Promise<void>){
    if(busy)return;
    setBusy(true);setError('');setNotice('');
    try{await action();}catch(e){setError((e as Error).message);if((e as Item).status===401&&!access)setLogin(true);}finally{setBusy(false);}
  }
  const feedback=<><LanguagePicker/>{error&&<p role="alert" className="error">{t(error)}</p>}{notice&&<p role="status" className="notice">{t(notice)}</p>}</>;
  if(access||login)return <ApplicantSignIn access={access} busy={busy} run={act} feedback={feedback} notify={setNotice}/>;
  if(!data&&!error)return <RouteSkeleton pathname={'/onboarding/'+page} label={t('Loading your workspace…')}/>;
  if(!data)return <AuthLayout picker={false}>
    {feedback}<a className="button secondary" href="/onboarding">{t("Return to overview")}</a>
  </AuthLayout>;
  const account=data.account;
  const params=new URLSearchParams();
  if(detail)params.set('application',detail.id);
  if(data.accounts.length>1&&account)params.set('account',account.id);
  const href=(key:string)=>'/onboarding'+(key?'/'+key:'')+(params.size?'?'+params:'');
  const links=availablePages.map(p=>({...p,label:t(p.label),href:href(p.key),count:p.key==='messages'&&detail?.status==='needs_info'?1:undefined}));
  const logout=()=>act(async()=>{const result=await api('/auth/logout',{});window.location.assign(result.logoutUrl||'/onboarding');});
  const name=account?.display_name||account?.email||'Applicant';
  const required:string[]=detail?.profile.intake?.rules.documents.map((d:Item)=>d.label)||[];
  const missing=required.filter(label=>!detail?.files.some((f:Item)=>f.document_label===label));
  const replacements:Item[]=detail?.files.filter((f:Item)=>f.decision==='replace')||[];
  const replacement=replacements[0];
  const editable=detail&&['unverified','needs_info','submitted'].includes(detail.status);
  let nextPage='details',nextLabel='View school details',nextText=t(hints[detail?.status]||'');
  let anchor='';
  if(detail?.status==='approved'){nextLabel='School portal sign-in';}
  else if(editable){
    if(!detail.emailVerified||!detail.mobileVerified){nextPage='verification';nextLabel=detail.emailVerified?'Verify mobile number':'Verify email address';}
    else if(replacement||missing.length){
      nextPage='documents';nextLabel=replacement?'Replace document':'Upload document';anchor='#application-file';
      nextText=(replacement?.document_label||missing[0])+(replacement?.reason?' · '+replacement.reason:'');
    }else if(detail.status==='needs_info'){nextPage='messages';nextLabel='Respond to reviewer';nextText=detail.messages.filter((m:Item)=>m.sender==='reviewer').at(-1)?.body||nextText;}
    else if(detail.status==='submitted'){nextText=t('Under review by')+' '+(detail.reviewer||t('Admissions team'))+(detail.reviewDue?' · '+t('Review target')+' '+new Date(detail.reviewDue).toLocaleDateString(lang):'');}
  }
  const documentStatus=replacements.length?replacements.length+' '+t('awaiting replacement'):missing.length?missing.length+' '+t('documents needed'):detail?.files.length?detail.files.length+' '+t('received'):t(required.length?'Awaiting documents':'No documents required');
  const noApp=<section className="card applicant-card"><h2>{t("No submitted application")}</h2><p>{t(data.drafts.length?'Resume a saved draft to finish registration.':'Start a registration to add a school to this workspace.')}</p><Link className="button primary" href={data.drafts.length?href('drafts'):href('register')}>{t(data.drafts.length?'View saved drafts':'Register a school')} <ArrowRight size={15}/></Link></section>;
  let view;
  if(!current)view=<Link href={href('')} className="button secondary">{t("Return to overview")}</Link>;
  else if(!page)view=<>{!detail&&data.cases?.map((c:Item)=><Link className="button primary" key={c.id} href={'/registration?case='+c.id}>{t('Open registration case')} · {c.institution}</Link>)}{detail?.registrationCase&&<Link className="button secondary" href={'/registration?case='+detail.registrationCase}>{t("Registration case and collaborators")}</Link>}{detail?.handoff&&<LaunchStatus record={detail.handoff} fr={lang==='fr'}/>} {detail?.receipt&&<AcceptanceReceipt record={detail.receipt} label={t("Download acceptance receipt")}/>} {detail?<section className="app-summary card"><div><Badge value={detail.status} translate={t}/><h2>{detail.name}</h2><p>{nextText}</p>{detail.status==='needs_info'&&<p>{detail.reviewer||t('Admissions team')}{detail.reviewDue&&<> · {t('Review target')} {new Date(detail.reviewDue).toLocaleDateString(lang)}</>}</p>}
          <Link className="button primary" href={detail.status==='approved'?'/sign-in':href(nextPage)+anchor}>{t(nextLabel)} <ArrowRight size={15}/></Link></div><div className="app-summary-image" aria-hidden="true"/></section>:noApp}
          <div className="app-shortcuts">{[{key:'documents',icon:FolderOpen,label:'Documents',value:detail?documentStatus:t('No application selected')},{key:'messages',icon:MessageSquare,label:'Reviewer messages',value:detail?.status==='needs_info'?t('Reply requested'):detail?.messages.length?t('View correspondence'):t('No messages')},{key:'drafts',icon:FilePenLine,label:'Saved drafts',value:data.drafts.length||t('No saved drafts')}].map(s=><Link href={href(s.key)} key={s.key} className="stat card"><div className="stat-top"><span className="metric-icon mint"><s.icon size={18}/></span><ArrowUpRight size={15}/></div><p>{t(s.label)}</p><strong>{s.value}</strong></Link>)}</div></>;
  else if(page==='guide'&&lang==='fr')view=<a className="button primary" href="/registration/guide?lang=fr">Consulter le guide d’inscription</a>;
  else if(page==='guide')view=<PortalGuide audience="applicant" applicantHref={href}/>;
  else if(page==='register')view=<Apply embedded draftToken={query.get('draft')||''} account={account}/>;
  else if(page==='drafts')view=<section className="card applicant-card"><h2>{t("Registrations in progress")}</h2>{data.drafts.length?data.drafts.map((d:Item)=><div className="applicant-check" key={d.id}><div><strong>{d.name||t('School registration')}</strong><p>{t("Available until")} {new Date(d.expires_at).toLocaleDateString(lang==='fr'?'fr':'en-GB',{day:'numeric',month:'long',year:'numeric'})}</p></div><button className="button secondary" disabled={busy} onClick={()=>act(async()=>{const r=await api('/v1/applicant/drafts/'+d.id,{});router.push(href('register')+(params.size?'&':'?')+'draft='+encodeURIComponent(new URL(r.url,location.origin).searchParams.get('draft')!));})}>{t("Resume draft")}</button></div>):<><p>{t("You have no saved drafts in this country.")}</p><Link href={href('register')} className="button secondary">{t("Start registration")}</Link></>}</section>;
  else if((page==='account'||page==='security')&&!account)view=<p>{t("No applicant account is associated with this sign-in.")}</p>;
  else if(page==='account')view=<section className="card applicant-card"><h2>{t("Account profile")}</h2>
          <form key={account.id} className="form-grid" onSubmit={e=>{e.preventDefault();const fields=Object.fromEntries(new FormData(e.currentTarget));void act(async()=>{await api('/v1/applicant/accounts/'+account.id+'/profile',fields);await refresh();setNotice('Profile saved.');});}}>
            <Control field={{name:'displayName',label:t('Display name'),value:account.display_name,required:true}}/><Control field={{name:'jobTitle',label:t('Job title'),value:account.job_title}}/>
            <div className="full"><button className="button primary" disabled={busy}>{t("Save profile")}</button></div>
          </form><dl className="application-facts"><div><dt>{t("Verified sign-in email")}</dt><dd>{account.email}</dd></div><div><dt>{t("Registered country")}</dt><dd>{flag(account.country)} {account.country}</dd></div></dl></section>;
  else if(page==='security')view=<section className="card applicant-card"><h2>{t("Account access")}</h2><p>{t("Sign-in links are sent to")} <strong>{account.email}</strong>{t(". Each link can be used once and expires after 15 minutes.")}</p>
            <div className="applicant-security"><button className="button secondary" disabled={busy} onClick={logout}><LogOut size={15}/> {t("Sign out on this device")}</button></div>
            <h2>{t("Sign out all applicant sessions")}</h2><p>{t('This will end active sessions and cancel unused sign-in links.')} · {account.country}</p>
            {confirmEnd?<div className="applicant-security"><button className="button primary" disabled={busy} onClick={()=>act(async()=>{const r=await api('/v1/applicant/accounts/'+account.id+'/end-sessions',{});if(r.endedCurrent)window.location.assign('/onboarding');else{setConfirmEnd(false);setNotice('All applicant email-link sessions ended.');}})}>{t("Confirm sign-out")}</button><button className="button secondary" onClick={()=>setConfirmEnd(false)}>{t("Cancel")}</button></div>:<button className="button secondary" onClick={()=>setConfirmEnd(true)}>{t("Sign out all sessions")}</button>}</section>;
  else view=detail?<ApplicationPanel key={detail.id} page={page} app={detail} busy={busy} run={act} refresh={refresh} notify={setNotice}/>:noApp;
  return <WorkspaceShell home={href('')} label={t("School onboarding")} links={links} current={href(page)} title={t(current?.label||'Page unavailable')}
    actions={<>{data.accounts.length>1?<label className="market-select"><Globe2 size={15}/><select aria-label="Applicant country" value={account?.id} onChange={e=>router.push('/onboarding'+(page?'/'+page:'')+'?account='+encodeURIComponent(e.target.value))}>{data.accounts.map((c:Item)=><option key={c.id} value={c.id}>{flag(c.country)} {c.country}</option>)}</select></label>:account&&<span className="app-market">{flag(account.country)} {account.country}</span>}
      {detail&&<select className="app-switcher" aria-label="Choose application" value={detail?.id} onChange={e=>{if(e.target.value==='new'){router.push(href('register'));return;}params.set('application',e.target.value);router.push('/onboarding'+(page?'/'+page:'')+'?'+params);}}>{data.apps.map((a:Item)=><option key={a.id} value={a.id}>{a.name}</option>)}<option value="new">{t("Register another school")}</option></select>}
      <div className="account-pop" ref={accountMenu} onBlur={e=>{if(!e.currentTarget.contains(e.relatedTarget))setMenu(false);}}><button className="account-trigger" aria-label={t("Account menu")} aria-expanded={menu} onClick={()=>setMenu(!menu)}><span className="user-avatar">{name.slice(0,2).toUpperCase()}</span><ChevronDown size={14}/></button>
        {menu&&<div className="account-panel"><strong>{name}</strong><small>{account?.email}</small><Link href={href('account')}>{t("Manage profile")}</Link><Link href={href('security')}>{t("Sign-in & security")}</Link><button onClick={logout}>{t("Sign out")}</button></div>}</div></>}>
    <div className="app-work">
      <div className="page-head"><div><h1>{t(current?(page===''?'Application overview':current.label):'Page unavailable')}</h1>{page&&detail&&<p>{detail.name}</p>}</div></div>
      {feedback}
      {view}
    </div>
  </WorkspaceShell>;
}
type PanelProps={app:Item;page:string;busy:boolean;run:(fn:()=>Promise<void>)=>Promise<void>;refresh:()=>Promise<void>;notify:(text:string)=>void};
function ApplicationPanel({app,page,busy,run,refresh,notify}:PanelProps){
  const {lang,t}=useRegistrationLanguage();
  const [challenge,setChallenge]=useState('');
  const [demoCode,setDemoCode]=useState('');
  const [changePhone,setChangePhone]=useState(false);
  const base='/v1/applicant/'+app.id;
  const open=['unverified','submitted','needs_info'].includes(app.status);
  const query=app.messages.filter((message:Item)=>message.sender==='reviewer').at(-1);
  function submit(event:FormEvent<HTMLFormElement>,handle:(data:FormData)=>Promise<void>){
    event.preventDefault();
    const data=new FormData(event.currentTarget);
    void run(()=>handle(data));
  }
  if(page==='verification')return (
    <section className="applicant-card"><h2><Smartphone size={19}/> {t("Email and mobile number")}</h2>
      <div className="applicant-check"><span>{t("Email ·")} {app.email}</span><strong>{t(app.emailVerified?'Verified':'Pending')}</strong></div>
      <div className="applicant-check"><span>{t("Mobile ·")} {app.profile.phone||'Add number'}</span><strong>{t(app.mobileVerified?'Verified':'Pending')}</strong></div>
      {open&&app.mobileVerified&&<button type="button" className="entry-link" onClick={()=>setChangePhone(!changePhone)}>{t(changePhone?'Cancel change':'Change mobile number')}</button>}
      {open&&app.emailVerified&&(!app.mobileVerified||changePhone)&&<>
        <form className="applicant-inline" onSubmit={e=>submit(e,async d=>{
          const phone=String(d.get('phone'));const result=await api(base+'/mobile',{phone});
          setChallenge(phone);setDemoCode(result.demoCode||'');notify('Code requested. Enter it within 10 minutes.');
        })}><label className="field"><span>{t("Mobile number with country code")}</span><input name="phone" type="tel" autoComplete="tel" defaultValue={app.profile.phone||''} pattern={'\\+[1-9][0-9]{6,14}'} placeholder="+233201234567" required/></label><button className="button secondary" disabled={busy}>{t(challenge?'Resend code':'Send SMS code')}</button></form>
        <form className="applicant-inline" onSubmit={e=>submit(e,async d=>{
          await api(base+'/verify-mobile',{code:d.get('code')});setChallenge('');setDemoCode('');setChangePhone(false);await refresh();notify('Mobile number verified.');
        })}><label className="field"><span>{challenge?t('Code for')+' '+challenge:t('SMS verification code')}</span><input name="code" inputMode="numeric" autoComplete="one-time-code" pattern="[0-9]{6}" maxLength={6} required placeholder="6-digit code"/></label>
          <button className="button primary" disabled={busy}>{t("Verify number")}</button></form>{demoCode&&<p className="notice">Demo SMS code · {demoCode}</p>}
      </>}
    </section>);
  if(page==='messages')return <section className="applicant-card"><h2><MessageSquare size={19}/> {t("Review correspondence")}</h2>
      {!app.messages.length&&<p>{t("Questions from your reviewer will appear here.")}</p>}
      {app.messages.map((message:Item)=><article className="applicant-message" key={message.id}><strong>{t(message.sender==='reviewer'?'Review team':'Your school')}</strong><small>{new Date(message.created_at).toLocaleDateString(lang==='fr'?'fr':'en-GB',{day:'numeric',month:'long',year:'numeric'})}</small><p className="preserve">{message.body}</p></article>)}
      {app.status==='needs_info'&&query&&<form onSubmit={e=>submit(e,async d=>{await api(base+'/reply',{body:d.get('body'),queryId:query.id});await refresh();notify('Reply sent. Your application is back in review.');})}>
        <Control field={{name:'body',label:t('Reply to the reviewer'),type:'textarea',required:true}}/><button disabled={busy} className="button primary">{t("Send reply for review")}</button></form>}
    </section>;
  if(page==='documents')return <section className="applicant-card"><h2><FileText size={19}/> {t("Application files")}</h2>
      {app.files.length?app.files.map((f:Item)=><div className="applicant-check" key={f.id}><span>{f.document_label||t('Supporting document')} · {t(f.decision==='replace'?'Replacement requested':f.decision||'Awaiting review')}{f.received_at&&<small>{t("Received")} · <time dateTime={f.received_at}>{new Date(f.received_at).toLocaleString(lang)}</time></small>}{f.reason&&<small>{f.reason}</small>}{f.expires_on&&<small>{t("Expires")} {f.expires_on}</small>}</span><a href={base.replace('/v1','/api/v1')+'/documents/'+f.id}>{f.filename}</a></div>):<p>{t("No documents uploaded yet.")}</p>}
      {app.status==='needs_info'&&query&&<section className="notice"><strong>{t("Reviewer request")}</strong><p>{query.body}</p>{!app.files.some((f:Item)=>f.decision==='replace')&&<form onSubmit={e=>submit(e,async d=>{await api(base+'/reply',{body:String(d.get('body')||t('Requested documents supplied.')),queryId:query.id});await refresh();notify('Your application is back in review.');})}><label className="field">{t("Explanation (optional)")}<textarea name="body" maxLength={4000}/></label><button className="button primary" disabled={busy}>{t("Send correction for review")}</button></form>}</section>}
      {open&&<DocumentForm query={app.status==='needs_info'?query:undefined} files={app.files} missing={(app.profile.intake?.rules.documents||[]).map((d:Item)=>d.label).filter((label:string)=>!app.files.some((f:Item)=>f.document_label===label))} busy={busy} send={async(data,replace)=>{const file=data.get('file') as File;if(file.size>2*1024*1024)throw Error('Choose a file of up to 2 MB.');
        const submitting=data.get('submitReview')==='yes';
        await api(base+'/documents',{queryId:submitting?query?.id:undefined,explanation:submitting?data.get('explanation'):undefined,label:replace?'Replacement':data.get('label'),replace:replace||undefined,filename:file.name,type:file.type,data:await encodeDocument(file)});await refresh();notify(submitting?'Your application is back in review.':query&&app.status==='needs_info'?'File saved. Send the correction to return your application to review.':'Document received.');}} run={run}/>}
    </section>;
  if(open)return <section className="applicant-card"><h2>{t("Registration details")}</h2><CorrectionForm key={app.revision} app={app} busy={busy} save={async(fields)=>{await api(base+'/details',fields);await refresh();notify('School details saved.');}} run={run}/></section>;
  return <section className="applicant-card"><h2>{t("Submitted details")}</h2><dl className="application-facts">
    {app.schoolCode&&<div><dt>{t("School ID")}</dt><dd>{app.schoolCode}</dd></div>}
    <div><dt>{t("Education system")}</dt><dd>{sectorName(app.profile.educationSector||knownSector(app.profile.type||''))}</dd></div>{schoolFields.map(f=><div key={f.name}><dt>{t(f.label)}</dt><dd>{(f.name==='name'?app.name:f.name==='email'?app.email:app.profile[f.name])||'—'}</dd></div>)}
    <div><dt>{t("Registered location")}</dt><dd>{[app.profile.regionName,app.profile.districtName].filter(Boolean).join(', ')||'Unrecorded'}</dd></div><div><dt>{t("Estimated enrolment")}</dt><dd>{app.profile.enrolment}</dd></div><div><dt>{t("Modules")}</dt><dd>{app.profile.modules?.join(', ')}</dd></div>
    {app.profile.campuses?.map((c:Item,i:number)=><div key={i}><dt>Campus {i+1}</dt><dd>{c.name} · {c.address}</dd></div>)}</dl></section>;
}
function DocumentForm({files,missing,busy,send,run,query}:{query?:Item;files:Item[];missing:string[];busy:boolean;send:(d:FormData,replace:string)=>Promise<void>;run:PanelProps['run']}){
  const {lang,t}=useRegistrationLanguage();
  const [replace,setReplace]=useState(files.find(f=>f.decision==='replace')?.id||'');
  const formRef=useRef<HTMLFormElement>(null);
  useEffect(()=>{
    if(location.hash==='#application-file'){
      formRef.current?.focus({preventScroll:true});
      formRef.current?.scrollIntoView({block:'start'});
    }
  },[]);
  return <form ref={formRef} id="application-file" tabIndex={-1} className="form-grid" onSubmit={e=>{e.preventDefault();const form=e.currentTarget;const d=new FormData(form);const button=(e.nativeEvent as SubmitEvent).submitter as HTMLButtonElement|null;if(button?.value==='yes')d.set('submitReview','yes');void run(async()=>{await send(d,replace);form.reset();setReplace('');});}}>
    <label className="field"><span>{t("Upload action")}</span><select value={replace} onChange={e=>setReplace(e.target.value)}><option value="">{t("Add another document")}</option>{files.map(f=><option key={f.id} value={f.id}>{t("Replace")} {f.filename}</option>)}</select></label>
    {!!missing.length&&<p className="notice full">{t("Still required:")} {missing.join(', ')}</p>}
    {!replace&&<label className="field"><span>{t("Document description")}</span><input name="label" list="missing-documents" defaultValue={missing[0]} maxLength={100} required/><datalist id="missing-documents">{missing.map(label=><option key={label}>{label}</option>)}</datalist></label>}
    <label className="field full"><span>{t("PDF, PNG, or JPG up to 2 MB")}</span><input name="file" type="file" accept=".pdf,.png,.jpg,.jpeg" required/></label>
    {query&&replace&&!files.some(f=>f.decision==='replace'&&f.id!==replace)&&<><label className="field full">{t("Explanation (optional)")}<textarea name="explanation" maxLength={4000}/></label><button type="submit" value="yes" className="button primary" disabled={busy}>{t("Send correction for review")}</button></>}<button className="button secondary" disabled={busy}>{t(query?'Save file for later':replace?'Submit replacement':'Upload document')}</button>
  </form>;
}
function CorrectionForm({app,busy,save,run}:{app:Item;busy:boolean;save:(fields:Item)=>Promise<void>;run:PanelProps['run']}){
  const {lang,t}=useRegistrationLanguage();
  const p=app.profile;
  const [sector,setSector]=useState(p.educationSector||knownSector(p.type||'')||'');
  const changed=sector!==(p.educationSector||knownSector(p.type||'')||'');
  const intake=changed?app.intakes?.[sector]:p.intake;
  const [count,setCount]=useState(Math.max(1,p.campuses?.length||1));
  return <form className="form-grid" onSubmit={e=>{e.preventDefault();const d=new FormData(e.currentTarget);void run(async()=>{
    const modules=d.getAll('modules');if(!modules.length)throw Error('Select at least one module.');
    await save({...Object.fromEntries(d),modules,answers:intakeAnswers(d,intake),intakeTicket:changed?intake?.ticket:undefined,confirmSector:d.has('confirmSector'),enrolment:Number(d.get('enrolment')),revision:app.revision,
      campuses:Array.from({length:count},(_,i)=>({name:d.get('campusName'+i),address:d.get('campusAddress'+i)}))});
  });}}>
    {schoolFields.filter(f=>!['phone','email'].includes(f.name)).map(f=>f.name==='type'?<InstitutionFields preserveHistorical types={app.types} initialCode={p.typeCode} key={f.name} onSector={setSector} initialSector={p.educationSector} initialType={p.type}/>:<Control key={f.name} field={{...f,label:t(f.label),value:f.name==='name'?app.name:p[f.name]}}/>)}
    <LocationFields key={app.id} country={app.country} initialRegion={p.regionCode} initialDistrict={p.districtCode}/>
    <Control field={{name:'enrolment',label:'Estimated enrolment',type:'number',required:true,value:p.enrolment}}/>
    <IntakeQuestions key={sector} intake={intake} answers={changed?[]:p.answers}/>
    {changed&&intake&&<div className="full"><p>Required documents for {sectorName(sector)}: {intake.rules.documents.map((d:Item)=>d.label).join(', ')||'None'}</p><label><input type="checkbox" name="confirmSector" required/> I have reviewed the requirements for this education system.</label></div>}
    <fieldset className="full"><legend>Modules</legend><PackageModules key={sector} packages={app.packages||[]} sector={sector} initial={p.modules||[]}/></fieldset>
    {Array.from({length:count},(_,i)=><fieldset className="full form-grid" key={i}><legend>Campus {i+1}</legend>
      <Control field={{name:'campusName'+i,label:'Campus name',required:true,value:p.campuses?.[i]?.name}}/><Control field={{name:'campusAddress'+i,label:'Campus address',required:true,value:p.campuses?.[i]?.address}}/></fieldset>)}
    <div className="full campus-actions"><button className="button secondary" type="button" disabled={count>=30} onClick={()=>setCount(count+1)}>{t("Add campus")}</button>{count>1&&<button type="button" className="entry-link" onClick={()=>setCount(count-1)}>{t("Remove last campus")}</button>}</div>
    <button className="button primary" disabled={busy}>{t("Save corrections")}</button>
  </form>;
}

function ApplicantSignIn({access,busy,run,feedback,notify}:{access:string;busy:boolean;run:PanelProps['run'];feedback:React.ReactNode;notify:PanelProps['notify']}){
  const {lang,t}=useRegistrationLanguage();
  const security=useSecurityCheck();
  const router=useRouter();
  const [countries,setCountries]=useState<Item[]>();
  const [demoLink,setDemoLink]=useState('');
  const [country,setCountry]=useState('');
  const query=useSearchParams();
  useEffect(()=>{api<Item[]>('/v1/markets').then(setCountries).catch(()=>setCountries([]));},[]);
  function request(event:FormEvent<HTMLFormElement>){
    event.preventDefault();
    const fields=new FormData(event.currentTarget);
    const next=(query.has('draft')?'/onboarding/drafts':location.pathname.startsWith('/onboarding')?location.pathname:'/onboarding')+(query.get('application')?'?application='+encodeURIComponent(query.get('application')!):'');
    void run(async()=>{
      setDemoLink('');
      const result=await api('/v1/applicant/access',{locale:lang,captchaToken:security.token,country:country==='other'||!countries?.length?String(fields.get('code')).trim().toUpperCase():country,email:fields.get('email'),next}).finally(security.reset);
      setDemoLink(result.demoLink||'');notify('Check your work inbox for a private link to your registration.');
    });
  }
  return <AuthLayout picker={false}>
      <h1>{t(access?'Open your workspace':'Continue my registration')}</h1><p>{t(access?'Continue to use this one-time email link.':'Use your registered country and email address to manage your school’s application.')}</p>
      {access?<><button className="button primary" disabled={busy} onClick={()=>run(async()=>{
        const result=await api('/v1/applicant/access/redeem',{token:access});
        const next=query.get('next')||'';
        router.replace(/^\/onboarding(?:\/[a-z-]+)?(?:\?application=[\w-]+)?$/.test(next)?next:result.destination||'/onboarding');
      })}>{t("Continue")} <ArrowRight size={15}/></button><p><Link href="/onboarding">{t("Request another link")}</Link></p></>:
        !countries?<Skeleton kind="form" label={t('Loading available countries…')}/>:<form onSubmit={request}>{security.widget}{!!countries.length&&<label className="field"><span>{t("School country")}</span><select value={country} onChange={e=>setCountry(e.target.value)} required><option value="">{t("Select a country")}</option>{countries.map(c=><option key={c.code} value={c.code}>{lang==='fr'?new Intl.DisplayNames([lang],{type:'region'}).of(c.code):c.name}</option>)}<option value="other">{t("Another country")}</option></select></label>}
          {(!countries.length||country==='other')&&<label className="field"><span>{t("School country code")}</span><input name="code" maxLength={2} pattern="[A-Za-z]{2}" required placeholder="GH"/></label>}
          <Control field={{name:'email',label:t('Application email'),type:'email',required:true}}/><button className="button primary" disabled={busy}>{t("Email sign-in link")} <ArrowRight size={15}/></button>
        </form>}{feedback}{demoLink&&<Link className="button secondary" href={demoLink}>Open demo sign-in email</Link>}<div className="auth-links">
      <p>{t("New school?")} <Link href="/apply">{t("Start registration")}</Link></p>

      <p>{t("Already approved?")} <Link href="/sign-in">{t("School portal sign-in")}</Link></p>
    </div>
  </AuthLayout>;
}
