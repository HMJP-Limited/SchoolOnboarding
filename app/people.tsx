'use client';
import {Skeleton} from './skeleton';
import Link from './workspace-link';
import {useEffect,useRef,useState,type FormEvent} from 'react';
import {ChevronDown,UserRound,ShieldCheck,LogOut,BookOpen,Settings2} from 'lucide-react';
import {api,Avatar,Badge,Table,title,type Item} from './components';
import './operations-tools.css';

export function ProfileMenu({actor,changeRole}:{actor:Item;changeRole:(role:string)=>Promise<void>}){
  const [open,set]=useState(false),[error,setError]=useState('');
  const root=useRef<HTMLDivElement>(null),trigger=useRef<HTMLButtonElement>(null);
  useEffect(()=>{
    if(!open)return;
    const outside=(e:PointerEvent)=>{if(!root.current?.contains(e.target as Node))set(false);};
    const key=(e:KeyboardEvent)=>{if(e.key==='Escape'){set(false);trigger.current?.focus();}};
    document.addEventListener('pointerdown',outside);document.addEventListener('keydown',key);
    return ()=>{document.removeEventListener('pointerdown',outside);document.removeEventListener('keydown',key);};
  },[open]);
  const name=actor.displayName||actor.email.split('@')[0];
  return <div className="account-pop" ref={root} onBlur={e=>{if(!e.currentTarget.contains(e.relatedTarget))set(false);}}>
    <button type="button" className="account-trigger user-button" aria-label="Account menu" aria-expanded={open} aria-controls="account-panel" ref={trigger} onClick={()=>set(!open)}><Avatar name={name}/><ChevronDown size={14}/></button>
    {open&&<div id="account-panel" className="account-panel"><strong>{name}</strong><small>{actor.email}</small>
      <Link href="/profile" onClick={()=>set(false)}><UserRound size={16}/>My profile</Link><Link href="/profile/access" onClick={()=>set(false)}><ShieldCheck size={16}/>My access and security</Link>
      <Link href="/help" onClick={()=>set(false)}><BookOpen size={16}/>Portal guides</Link>
      {actor.demo?<details><summary>Demo access</summary>{[['owner','Operations admin'],['nigeria','Nigeria operator'],['school','School administrator']].map(([key,label])=><button key={key} onClick={()=>{void changeRole(key);set(false);}}>{label}</button>)}</details>:<a href="/api/auth/account"><Settings2 size={16}/>Sign-in methods</a>}
      <button onClick={()=>void api('/auth/logout',{}).then(r=>location.assign(r.logoutUrl||'/sign-in')).catch(e=>setError(e.message))}><LogOut size={16}/>Sign out</button>{error&&<p role="alert">{error}</p>}
    </div>}</div>;
}
function Field({name,label,value='',type='text',required=false}:{name:string;label:string;value?:string;type?:string;required?:boolean}){
  return <label className="field">{label}<input name={name} type={type} defaultValue={value||''} required={required}/></label>;
}
export function PersonalProfile({access,actor,onSave}:{access:boolean;actor:Item;onSave:()=>Promise<void>}){
  const [p,set]=useState<Item>(),[error,fail]=useState(''),[notice,note]=useState(''),[busy,wait]=useState(false);
  useEffect(()=>{api('/v1/profile').then(set).catch(e=>fail(e.message));},[actor.email]);
  async function save(e:FormEvent<HTMLFormElement>){
    e.preventDefault();const f=new FormData(e.currentTarget);wait(true);fail('');note('');
    try{set(await api('/v1/profile',{displayName:f.get('displayName'),jobTitle:f.get('jobTitle'),timezone:f.get('timezone'),ticketUpdates:actor.operator?f.has('ticketUpdates'):p!.ticketUpdates,revision:p!.revision}));await onSave();note('Profile saved.');}catch(e){fail((e as Error).message);}finally{wait(false);}
  }
  return <div className="admin-stack"><div className="page-head"><div><h1>My profile</h1><p>{actor.email}</p></div><Avatar name={p?.displayName||actor.email}/></div>
    <div className="tabs"><Link className={'tab '+(!access?'selected':'')} href="/profile">Profile and preferences</Link><Link className={'tab '+(access?'selected':'')} href="/profile/access">Access and security</Link></div>
    {error&&<p className="error" role="alert">{error}</p>}{notice&&<p className="notice" role="status">{notice}</p>}
    {!p&&!error&&<Skeleton kind={access?'table':'form'} label="Loading profile…"/>}{p&&(access?<section className="card"><div className="card-head"><div><h2>Current access</h2><p>Signed in as {p.email}{p.broker?' through '+p.broker:''}.</p></div>{!actor.demo&&<a className="button secondary" href="/api/auth/account">Manage sign-in methods</a>}</div><Table head={['Access level','Country','Workspace']}>{p.memberships.map((m:Item,i:number)=><tr key={i}><td>{title(m.role)}</td><td>{m.country||'All countries'}</td><td>{m.tenant||'Operations company'}</td></tr>)}</Table></section>:<form key={p.revision} className="card padded admin-stack" onSubmit={save}><h2>Personal details</h2><div className="form-grid"><Field name="displayName" label="Display name" value={p.displayName} required/><Field name="jobTitle" label="Job title" value={p.jobTitle}/><label className="field">Time zone<select name="timezone" defaultValue={p.timezone}>{Array.from(new Set([p.timezone,'UTC',...Intl.supportedValuesOf('timeZone')])).map(t=><option key={t}>{t}</option>)}</select></label></div>
    {actor.operator&&<><h2>Notifications</h2><label className="check-list"><input type="checkbox" name="ticketUpdates" defaultChecked={p.ticketUpdates}/>Email me about tickets I own or collaborate on</label></>}<div><button className="button primary" disabled={busy}>Save profile</button></div></form>)}</div>;
}
export function StaffRecord({memberId,self}:{memberId:string;self:string}){
  const [r,set]=useState<Item>(),[error,fail]=useState(''),[notice,note]=useState(''),[busy,wait]=useState(false),[offboard,open]=useState(false);
  const path='/v1/staff-records/'+encodeURIComponent(memberId);
  async function load(){set(await api(path));}
  useEffect(()=>{load().catch(e=>fail(e.message));},[path]);
  async function execute(action:string,body:Item,message:string){wait(true);fail('');note('');try{await api(path+action,body);await load();open(false);note(message);}catch(e){fail((e as Error).message);}finally{wait(false);}}
  const record=r?.record||{},active=r?.access.some((a:Item)=>a.accepted&&!a.revoked_at);
  return <div className="admin-stack"><Link className="back" href="/staff">← Company staff</Link><div className="page-head"><div><h1>{r?.profile?.display_name||r?.email||'Staff record'}</h1><p>{r?.email} {r?.profile?.job_title&&' · '+r.profile.job_title}</p></div>{r&&<Avatar name={r.profile?.display_name||r.email}/>}</div>
    {error&&<p className="error" role="alert">{error}</p>}{notice&&<p className="notice" role="status">{notice}</p>}
    {!r&&!error&&<Skeleton kind="detail" label="Loading staff record…"/>}{r&&<><div className="ops-columns"><section className="card padded"><h2>Employment record</h2><form key={record.revision||0} className="admin-stack" onSubmit={e=>{e.preventDefault();const f=new FormData(e.currentTarget);void execute('',{...Object.fromEntries(f),inducted:f.has('inducted'),revision:record.revision||0},'Staff record saved.');}}>
    <div className="form-grid"><Field name="employeeCode" label="Staff number" value={record.employee_code}/><Field name="department" label="Department" value={record.department}/><Field name="startDate" type="date" label="Start date" value={record.start_date}/><label className="field">Line manager<select name="manager" defaultValue={record.manager_email||''}><option value="">Unassigned</option>{r.managers.map((m:string)=><option key={m}>{m}</option>)}</select></label></div>
    <label className="check-list"><input name="inducted" type="checkbox" defaultChecked={!!record.induction_at}/>Staff induction completed</label><div><button className="button primary" disabled={busy}>Save staff record</button></div></form></section>
    <section className="card padded admin-stack"><h2>Onboarding and access review</h2><p>Invitation <strong>{active?'Accepted':'Awaiting active access'}</strong></p><p>Personal profile <strong>{r.profile?.display_name?'Completed':'Pending'}</strong></p><p>Induction <strong>{record.induction_at?'Completed':'Pending'}</strong></p><p>Last access review <strong>{record.reviewed_at?new Date(record.reviewed_at).toLocaleDateString()+' · '+record.reviewed_by:'Awaiting review'}</strong></p><button className="button secondary" disabled={busy||!active} onClick={()=>void execute('/review',{},'Access review recorded.')}>Mark access reviewed</button></section></div>
    <section className="card"><div className="card-head"><h2>Access grants</h2></div><Table head={['Role','Scope','Source','Status']}>{r.access.map((a:Item,i:number)=><tr key={i}><td>{title(a.role)}</td><td>{a.country||'Company-wide'}</td><td>{a.source}</td><td><Badge value={a.revoked_at?'revoked':a.accepted?'active':a.invite_expires&&Date.parse(a.invite_expires)<Date.now()?'expired':'invited'}/></td></tr>)}</Table></section>
    <section className="card padded"><h2>Open support work</h2>{r.work.length?r.work.map((t:Item)=><div className="ops-row" key={t.id}><Link href={'/support/'+t.id}>{t.title}</Link><span>{t.country} · {title(t.state)}</span></div>):<p>No open tickets.</p>}</section>
    {self!==r.email&&r.access.some((m:Item)=>!m.revoked_at)&&<section className="card padded"><h2>Offboarding</h2>{!offboard?<button type="button" className="button secondary" onClick={()=>open(true)}>Offboard staff member</button>:<form className="admin-stack" onSubmit={e=>{e.preventDefault();void execute('/offboard',Object.fromEntries(new FormData(e.currentTarget)),'Company access revoked and open assignments processed.');}}><p>Revoke all company grants, clear support routing rules and hand over open tickets.</p><label className="field">Successor<select name="successor"><option value="">Return tickets to their queues</option>{r.managers.map((m:string)=><option key={m}>{m}</option>)}</select></label><Field name="reason" label="Offboarding reason" required/><Field name="confirmEmail" type="email" label={'Confirm '+r.email} required/><div className="inline-tools"><button className="button primary" disabled={busy}>Confirm offboarding</button><button type="button" className="button secondary" onClick={()=>open(false)}>Cancel</button></div></form>}</section>}</>}
    </div>;
}
