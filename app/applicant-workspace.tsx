'use client';
import { useEffect, useState, type FormEvent } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { ArrowRight, CheckCircle2, FileText, Mail, MessageSquare, Smartphone } from 'lucide-react';
import { api, Badge, Brand, Control, moduleOptions, type Item } from './components';
import { PublicShell } from './public-shell';
import { schoolFields } from './application';
import { encodeDocument } from './document-upload';

export function ApplicantWorkspace({access,initial}:{access:string;initial:string}){
  const router=useRouter();
  const [list,setList]=useState<Item[]>();
  const [drafts,setDrafts]=useState<Item[]>([]);
  const [detail,setDetail]=useState<Item>();
  const [countries,setCountries]=useState<Item[]>([]);
  const [demoLink,setDemoLink]=useState('');
  const [login,setLogin]=useState(false);
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState('');
  const [notice,setNotice]=useState('');
  async function load(key:string){
    const {applications:apps,drafts}=await api('/v1/applicant');setDrafts(drafts);
    const selected=key||apps[0]?.id;
    setDetail(selected?await api('/v1/applicant/'+encodeURIComponent(selected)):undefined);
    setList(apps);setLogin(false);
  }
  useEffect(()=>{
    if(access)return;
    let current=true;
    api('/v1/applicant').then(async ({applications:apps,drafts})=>{
      const key=initial||apps[0]?.id;
      const app=key?await api('/v1/applicant/'+encodeURIComponent(key)):undefined;
      if(current){setDetail(app);setList(apps);setDrafts(drafts);}
    }).catch(e=>{if(current){if(e.status===401)setLogin(true);else setError(e.message);}});
    return ()=>{current=false;};
  },[initial,access]);
  useEffect(()=>{if(login)api<Item[]>('/v1/markets').then(setCountries).catch(()=>{});},[login]);
  async function act(action:()=>Promise<void>){
    if(busy)return;
    setBusy(true);setError('');setNotice('');
    try{await action();}catch(e){setError((e as Error).message);if((e as Item).status===401&&!access)setLogin(true);}finally{setBusy(false);}
  }
  async function request(event:FormEvent<HTMLFormElement>){
    event.preventDefault();
    const fields=Object.fromEntries(new FormData(event.currentTarget));
    await act(async()=>{
      setDemoLink('');const result=await api('/v1/applicant/access',{...fields,country:String(fields.country).trim().toUpperCase()});
      setDemoLink(result.demoLink||'');setNotice('If these details match an applicant account, a single-use sign-in link will arrive by email. It is valid for 15 minutes.');
    });
  }
  const feedback=<>{error&&<p role="alert" className="error">{error}</p>}{notice&&<p role="status" className="notice">{notice}</p>}</>;
  if(login||access)return <PublicShell title="Applicant workspace" description="Manage your registration and stay in touch with your reviewer."><section className="apply-box">
    <div className="apply-heading"><Mail className="entry-icon"/><h1>{access?'Open your workspace':'Sign in to your application'}</h1><p>{access?'Continue to use this one-time email link.':'Use the country and work email you registered with. We’ll email you a sign-in link.'}</p></div>
    {access?<><button className="button primary" disabled={busy} onClick={()=>act(async()=>{await api('/v1/applicant/access/redeem',{token:access});router.replace('/onboarding');})}>Continue <ArrowRight size={16}/></button><p className="entry-foot"><Link href="/onboarding">Request another link</Link></p></>:
      <form onSubmit={request} className="form-grid">
        <label className="field"><span>School country code</span><input list="workspace-markets" name="country" placeholder="GH" pattern="[A-Za-z]{2}" maxLength={2} required/><datalist id="workspace-markets">{countries.map(c=><option value={c.code} key={c.code}>{c.name}</option>)}</datalist></label>
        <Control field={{name:'email',label:'Application email',type:'email',required:true}}/><button className="button primary" disabled={busy}>Email sign-in link</button>
      </form>}{feedback}{demoLink&&<Link className="button secondary" href={demoLink}>Open demo sign-in email</Link>}<p className="entry-foot">New school? <Link href="/apply">Start registration</Link></p>
    </section></PublicShell>;
  if(!list)return <PublicShell title="Applicant workspace"><section className="apply-box">{error?<>{feedback}<Link className="button secondary" href="/onboarding">My applications</Link></>:<p role="status">Loading your applications…</p>}</section></PublicShell>;
  const logout=()=>act(async()=>{await api('/auth/logout',{});window.location.assign('/onboarding');});
  return <main className="entry applicant-page"><header className="entry-header"><Brand/><button className="entry-signin entry-link" onClick={logout}>Sign out</button></header>
    <section className="applicant-heading"><div><p>Applicant workspace</p><h1>{detail?.name||'My applications'}</h1></div>{detail&&<Badge value={detail.status}/>}</section>
    {list.length>1&&<label className="field"><span>Choose application</span><select value={detail?.id||''} onChange={e=>router.push('/onboarding?application='+encodeURIComponent(e.target.value))}>{list.map(a=><option key={a.id} value={a.id}>{a.name} · {a.country}</option>)}</select></label>}
    {!!drafts.length&&<section className="applicant-card"><h2>Saved drafts</h2>{drafts.map(d=><div className="applicant-check" key={d.id}><strong>{d.name||'School registration'} · {d.country}</strong><button className="button secondary" disabled={busy} onClick={()=>act(async()=>{const r=await api('/v1/applicant/drafts/'+d.id,{});router.push(r.url);})}>Resume draft</button></div>)}</section>}
    {detail?<ApplicationPanel key={detail.id} app={detail} busy={busy} run={act} refresh={()=>load(detail.id)} notify={setNotice} feedback={feedback}/>:
      <>{feedback}<p>{drafts.length?'Submit your draft to start verification and review.':'No applications are associated with this account.'}</p><Link href="/apply" className="button primary">Start registration</Link></>}
  </main>;
}

type PanelProps={app:Item;busy:boolean;run:(fn:()=>Promise<void>)=>Promise<void>;refresh:()=>Promise<void>;notify:(text:string)=>void;feedback:React.ReactNode};
function ApplicationPanel({app,busy,run,refresh,notify,feedback}:PanelProps){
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
  const hints:Record<string,string>={unverified:'Complete both contact checks to send your application for review.',submitted:'Your application is with the review team. You can still correct details and upload documents.',needs_info:'Your reviewer has a question. Update your details or files as needed, then reply below.',approved:'Your application was approved. Use the owner invitation sent to your verified email to enter the school portal.',rejected:'The review is complete. Check your email for the decision.',withdrawn:'This application was withdrawn.'};
  return <><p className="applicant-status">{hints[app.status]}</p>{feedback}
    <section className="applicant-card"><h2><Smartphone size={19}/> Contact verification</h2>
      <div className="applicant-check"><span>Email · {app.email}</span><strong>{app.emailVerified?'Verified':'Pending'}</strong></div>
      <div className="applicant-check"><span>Mobile · {app.profile.phone||'Add number'}</span><strong>{app.mobileVerified?'Verified':'Pending'}</strong></div>
      {open&&app.mobileVerified&&<button type="button" className="entry-link" onClick={()=>setChangePhone(!changePhone)}>{changePhone?'Cancel change':'Change mobile number'}</button>}
      {open&&app.emailVerified&&(!app.mobileVerified||changePhone)&&<>
        <form className="applicant-inline" onSubmit={e=>submit(e,async d=>{
          const phone=String(d.get('phone'));const result=await api(base+'/mobile',{phone});
          setChallenge(phone);setDemoCode(result.demoCode||'');notify('Code requested. Enter it within 10 minutes.');
        })}><label className="field"><span>Mobile number with country code</span><input name="phone" type="tel" autoComplete="tel" defaultValue={app.profile.phone||''} pattern={'\\+[1-9][0-9]{6,14}'} placeholder="+233201234567" required/></label><button className="button secondary" disabled={busy}>{challenge?'Resend code':'Send SMS code'}</button></form>
        <form className="applicant-inline" onSubmit={e=>submit(e,async d=>{
          await api(base+'/verify-mobile',{code:d.get('code')});setChallenge('');setDemoCode('');setChangePhone(false);await refresh();notify('Mobile number verified.');
        })}><label className="field"><span>{challenge?'Code for '+challenge:'SMS verification code'}</span><input name="code" inputMode="numeric" autoComplete="one-time-code" pattern="[0-9]{6}" maxLength={6} required placeholder="6-digit code"/></label>
          <button className="button primary" disabled={busy}>Verify number</button></form>{demoCode&&<p className="notice">Demo SMS code · {demoCode}</p>}
      </>}
    </section>
    <section className="applicant-card"><h2><MessageSquare size={19}/> Review correspondence</h2>
      {!app.messages.length&&<p>Questions from your reviewer will appear here.</p>}
      {app.messages.map((message:Item)=><article className="applicant-message" key={message.id}><strong>{message.sender==='reviewer'?'Review team':'Your school'}</strong><small>{new Date(message.created_at).toLocaleDateString()}</small><p className="preserve">{message.body}</p></article>)}
      {app.status==='needs_info'&&query&&<form onSubmit={e=>submit(e,async d=>{await api(base+'/reply',{body:d.get('body'),queryId:query.id});await refresh();notify('Reply sent. Your application is back in review.');})}>
        <Control field={{name:'body',label:'Reply to the reviewer',type:'textarea',required:true}}/><button disabled={busy} className="button primary">Send reply for review</button></form>}
    </section>
    <section className="applicant-card"><h2><FileText size={19}/> Documents</h2>
      {app.files.length?app.files.map((f:Item)=><div className="applicant-check" key={f.id}><span>{f.document_label||'Supporting document'}</span><a href={base.replace('/v1','/api/v1')+'/documents/'+f.id}>{f.filename}</a></div>):<p>No documents uploaded yet.</p>}
      {open&&<DocumentForm files={app.files} busy={busy} send={async(data,replace)=>{const file=data.get('file') as File;if(file.size>2*1024*1024)throw Error('Choose a file of up to 2 MB.');
        await api(base+'/documents',{label:replace?'Replacement':data.get('label'),replace:replace||undefined,filename:file.name,type:file.type,data:await encodeDocument(file)});await refresh();notify('Document received.');}} run={run}/>}
    </section>
    {open&&<details className="applicant-card"><summary>Correct school details</summary><CorrectionForm key={app.revision} app={app} busy={busy} save={async(fields)=>{await api(base+'/details',fields);await refresh();notify('School details saved.');}} run={run}/></details>}
    {app.status==='approved'&&<a className="button primary" href="/sign-in"><CheckCircle2 size={16}/> School portal sign-in</a>}
  </>;
}
function DocumentForm({files,busy,send,run}:{files:Item[];busy:boolean;send:(d:FormData,replace:string)=>Promise<void>;run:PanelProps['run']}){
  const [replace,setReplace]=useState('');
  return <form className="form-grid" onSubmit={e=>{e.preventDefault();const form=e.currentTarget;const d=new FormData(form);void run(async()=>{await send(d,replace);form.reset();setReplace('');});}}>
    <label className="field"><span>Upload action</span><select value={replace} onChange={e=>setReplace(e.target.value)}><option value="">Add another document</option>{files.map(f=><option key={f.id} value={f.id}>Replace {f.filename}</option>)}</select></label>
    {!replace&&<Control field={{name:'label',label:'Document description',required:true}}/>}
    <label className="field full"><span>PDF, PNG, or JPG up to 2 MB</span><input name="file" type="file" accept=".pdf,.png,.jpg,.jpeg" required/></label>
    <button className="button secondary" disabled={busy}>{replace?'Submit replacement':'Upload document'}</button>
  </form>;
}
function CorrectionForm({app,busy,save,run}:{app:Item;busy:boolean;save:(fields:Item)=>Promise<void>;run:PanelProps['run']}){
  const p=app.profile;
  const [count,setCount]=useState(Math.max(1,p.campuses?.length||1));
  return <form className="form-grid" onSubmit={e=>{e.preventDefault();const d=new FormData(e.currentTarget);void run(async()=>{
    const modules=d.getAll('modules');if(!modules.length)throw Error('Select at least one module.');
    await save({...Object.fromEntries(d),modules,enrolment:Number(d.get('enrolment')),revision:app.revision,
      campuses:Array.from({length:count},(_,i)=>({name:d.get('campusName'+i),address:d.get('campusAddress'+i)}))});
  });}}>
    {schoolFields.filter(f=>!['phone','email'].includes(f.name)).map(f=><Control key={f.name} field={{...f,value:f.name==='name'?app.name:p[f.name]}}/>)}
    <Control field={{name:'enrolment',label:'Estimated enrolment',type:'number',required:true,value:p.enrolment}}/>
    <fieldset className="full"><legend>Modules</legend><div className="module-choices">{moduleOptions.map(m=><label key={m}><input name="modules" type="checkbox" defaultChecked={p.modules?.includes(m)} value={m}/>{m}</label>)}</div></fieldset>
    {Array.from({length:count},(_,i)=><fieldset className="full form-grid" key={i}><legend>Campus {i+1}</legend>
      <Control field={{name:'campusName'+i,label:'Campus name',required:true,value:p.campuses?.[i]?.name}}/><Control field={{name:'campusAddress'+i,label:'Campus address',required:true,value:p.campuses?.[i]?.address}}/></fieldset>)}
    <div className="full campus-actions"><button className="button secondary" type="button" disabled={count>=30} onClick={()=>setCount(count+1)}>Add campus</button>{count>1&&<button type="button" className="entry-link" onClick={()=>setCount(count-1)}>Remove last campus</button>}</div>
    <button className="button primary" disabled={busy}>Save corrections</button>
  </form>;
}
