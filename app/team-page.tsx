'use client';
import {Skeleton} from './skeleton';
import { useContext,useEffect,useState,type FormEvent } from 'react';
import {AccessGroups} from './access-groups';
import Link,{MarketContext} from './workspace-link';
import { ArrowLeft,KeyRound,Mail,Plus,ShieldCheck,Users } from 'lucide-react';
import { api,Avatar,Badge,Control,Country,date,Empty,SearchField,Table,type Item,type ModalData } from './components';

const roles:Record<string,[string,string]>={
  owner:['Company owner','Administers settings, staff, and all countries.'],
  ops:['Operations','Reviews onboarding, manages schools and hosting visibility, and handles operations requests.'],
  finance:['Finance','Works with billing, payment reconciliation, and financial approvals.'],
  support:['Support agent','Works with school tickets, replies, and support content.'],
  school_owner:['School owner','Manages school settings, agreements, and team access.'],
  school_admin:['School administrator','Manages school information, campuses, billing views, and support.'],
  school_billing:['Billing contact','Manages school invoices, payments, and billing information.'],
  school_support:['Support contact','Manages school support requests and replies.'],
};
type Run=(path:string,body:unknown,message?:string)=>Promise<Item>;
export function TeamPage({data,tenant,run,show}:{data:Item;tenant?:string;run:Run;show:(value:ModalData)=>void}){
  const market=useContext(MarketContext);
  const [result,setResult]=useState<Item>();
  const [department,setDepartment]=useState(''),[roleFilter,setRoleFilter]=useState('');
  const [search,setSearch]=useState(''),[status,setStatus]=useState('all');
  const [error,setError]=useState(''),[notice,setNotice]=useState('');
  const [inviting,setInviting]=useState(false),[busy,setBusy]=useState(false);
  const [revision,refresh]=useState(0);
  const [role,setRole]=useState(tenant?'school_admin':'ops');
  const [links,setLinks]=useState<{email:string;invitationUrl:string}[]>([]);
  const root='/v1/team'+(tenant?'/schools/'+encodeURIComponent(tenant):'');
  const roleList=Object.entries(roles).filter(([key])=>key.startsWith('school_')===Boolean(tenant)&&(!market||key!=='owner'));
  useEffect(()=>{
    let alive=true;
    api(root).then(value=>{if(alive){setResult(value);setError('');}}).catch(e=>{if(alive)setError(e.message);});
    return ()=>{alive=false;};
  },[root,revision]);
  const available=(result?.members||[]).filter((m:Item)=>(tenant||!market||m.country===market)&&(status==='all'||m.status===status)&&(!department||m.department===department)&&(!roleFilter||m.role===roleFilter)&&[m.email,m.display_name,m.employee_code,m.department].some(v=>v?.toLowerCase().includes(search.toLowerCase())));
  async function invite(e:FormEvent<HTMLFormElement>){
    e.preventDefault();const form=new FormData(e.currentTarget);
    setBusy(true);setError('');setNotice('');setLinks([]);
    try{
      const result=await run(root+'/invite',{emails:String(form.get('emails')||'').split(/[\s,;]+/).filter(Boolean),role,
        country:role==='owner'||tenant?null:String(form.get('country')||'')||null});
      setNotice(result.queued.length+' invitation'+(result.queued.length===1?'':'s')+' queued'+(result.existing.length?' · '+result.existing.length+' existing entries skipped':'')+'.');
      setLinks(result.queued.filter((r:Item)=>r.invitationUrl));setInviting(false);refresh(x=>x+1);
    }catch(e){setError((e as Error).message);}finally{setBusy(false);}
  }
  function edit(m:Item){
    show({title:'Change team access',description:m.email,submit:'Save access',
      fields:[{name:'role',label:'Access level',value:m.role,options:roleList.map(([value,[label]])=>({value,label}))},
        ...(!tenant?[{name:'country',label:'Country scope',value:m.country||'',options:[{value:'',label:'Company-wide'},...data.countries.map((c:Item)=>({value:c.code,label:c.name}))]}]:[])],
      onSubmit:async values=>{
        await run(root+'/members/'+m.id,{action:'change_role',role:values.role,country:values.role==='owner'||tenant?null:values.country||null},'Team access updated.');
        refresh(x=>x+1);
      }});
  }
  function revoke(m:Item){
    show({title:m.status==='invited'?'Cancel invitation':'Revoke access',description:m.email,submit:m.status==='invited'?'Cancel invitation':'Revoke access',cancel:'Keep access',
      detail:<p className="subtle">This ends the permissions from this team entry. Other grants for the same person continue to apply.</p>,
      onSubmit:async()=>{await run(root+'/members/'+m.id,{action:'revoke'},'Team access revoked.');refresh(x=>x+1);}});
  }
  async function resend(m:Item){
    setBusy(true);setError('');setNotice('');setLinks([]);
    try{const value=await run(root+'/members/'+m.id,{action:'resend'});setNotice('A new invitation was queued.');
      if(value.invitationUrl)setLinks([{email:m.email,invitationUrl:value.invitationUrl}]);
      refresh(x=>x+1);}catch(e){setError((e as Error).message);}finally{setBusy(false);}
  }
  return <>
    {tenant&&<Link href={'/schools/'+encodeURIComponent(tenant)} className="back"><ArrowLeft size={16}/>School details</Link>}
    <div className="page-head"><div><h1>{tenant?(result?.team?.name?result.team.name+' team':'School team'):'Company staff'}</h1>
      <p>{tenant?'Invite school users and manage their roles.':'Invite operations staff and assign company-wide or country-specific access.'}</p></div>
      {result&&<div className="page-actions"><button className="button primary" onClick={()=>setInviting(v=>!v)}><Plus size={16}/>Invite {tenant?'school users':'staff'}</button></div>}
    </div>
    {error&&<p className="error" role="alert">{error}</p>}
    {notice&&<p className="settings-success" role="status"><Mail size={16}/>{notice}</p>}
    {links.length>0&&<div className="notice"><strong>Demo invitation links</strong>{links.map(item=><div key={item.email}><a className="link-button" href={item.invitationUrl}>{item.email}</a></div>)}</div>}
    {result&&!tenant&&<div className="ops-metrics">{[['Active staff',result.members.filter((m:Item)=>m.status==='active')],['Pending invitations',result.members.filter((m:Item)=>m.status==='invited')],['Awaiting induction',result.members.filter((m:Item)=>m.status==='active'&&!m.induction_at)]].map(([label,list])=><div className="card" key={label as string}><span>{label as string}</span><strong>{new Set((list as Item[]).map(m=>m.email)).size}</strong></div>)}</div>}
    {result&&<div className="admin-editor">
      <div className="admin-stack">
        <AccessGroups root={root} tenant={tenant} roles={roleList} members={result.members} countries={data.countries}/>
        {inviting&&<section className="card admin-panel"><div className="card-head"><div><h2>Send invitations</h2><p>Invite up to 30 people at once. They accept using the invited email address.</p></div></div>
          <form className="padded" onSubmit={invite}>
            <div className="form-grid">
              <Control field={{name:'emails',label:'Email addresses',type:'textarea',required:true,full:true,hint:'Separate addresses with commas or new lines.'}}/>
              <label className="field"><span>Access level</span><select aria-label="Access level" value={role} onChange={e=>setRole(e.target.value)}>{roleList.map(([value,[label]])=><option key={value} value={value}>{label}</option>)}</select></label>
              {!tenant&&role!=='owner'&&<Control field={{name:'country',label:'Country scope',value:market,options:[...(!market?[{value:'',label:'Company-wide'}]:[]),...data.countries.map((c:Item)=>({value:c.code,label:c.name}))]}}/>}
            </div>
            <div className="dialog-actions"><button type="button" className="button secondary" onClick={()=>setInviting(false)}>Cancel</button><button className="button primary" disabled={busy}><Mail size={15}/>Send invitations</button></div>
          </form></section>}
        <section className="card admin-panel"><div className="card-head"><div><h2>{tenant?'School users':'Team members'}</h2><p>Manage active access and pending invitations.</p></div><span className="metric-icon mint"><Users size={18}/></span></div>
          <div className="table-tools admin-filters"><SearchField value={search} onChange={setSearch} placeholder="Search people…"/>
            <select aria-label="Filter access level" value={roleFilter} onChange={e=>setRoleFilter(e.target.value)}><option value="">All access levels</option>{roleList.map(([key,[label]])=><option key={key} value={key}>{label}</option>)}</select>
            {!tenant&&<select aria-label="Filter department" value={department} onChange={e=>setDepartment(e.target.value)}><option value="">All departments</option>{Array.from(new Set<string>(result.members.map((m:Item)=>m.department).filter(Boolean))).sort().map(d=><option key={d}>{d}</option>)}</select>}
            <select aria-label="Team member status"  value={status} onChange={e=>setStatus(e.target.value)}>
              <option value="all">All statuses</option><option value="active">Active</option><option value="invited">Invited</option><option value="expired">Expired</option><option value="revoked">Revoked</option>
            </select></div>
          {available.length?<Table head={['Member','Access level',...(!tenant?['Scope']:[]),'Status','Actions']}>{available.map((m:Item)=><tr key={m.id}>
            <td><div className="record"><Avatar name={m.display_name||m.email}/><span><strong>{tenant?(m.display_name||m.email):<Link href={'/staff/'+m.id}>{m.display_name||m.email}</Link>}</strong>{m.display_name&&<small>{m.email}</small>}{m.department&&<small>{m.department} {m.employee_code&&' · '+m.employee_code}</small>}<small>{m.me?'You':m.status==='invited'?'Expires '+date(m.invite_expires):'Added '+date(m.created_at)}</small></span></div></td>
            <td>{roles[m.role]?.[0]||m.role}</td>{!tenant&&<td>{m.country?<Country code={m.country}/>: 'Company-wide'}</td>}
            <td><Badge value={m.status}/></td><td><div className="inline-tools">
              {m.status!=='active'&&<button type="button" className="button secondary small" disabled={busy} onClick={()=>void resend(m)}>{m.status==='revoked'?'Reinvite':'Resend'}</button>}
              {m.status!=='revoked'&&<><button type="button" className="button secondary small" onClick={()=>edit(m)}>Edit access</button>
                <button type="button" className="button secondary small" onClick={()=>revoke(m)}>{m.status==='invited'?'Cancel invite':'Revoke'}</button></>}
            </div></td>
          </tr>)}</Table>:<Empty text="No team members match this view."/>}
        </section>
      </div>
      <aside className="card admin-panel"><div className="card-head"><h2>Access levels</h2><span className="metric-icon mint"><ShieldCheck size={18}/></span></div>
        <div className="team-role-list">{roleList.map(([key,[name,description]])=><div key={key}><KeyRound size={15}/><div><strong>{name}</strong><p>{description}</p></div></div>)}</div>
      </aside>
    </div>}
    {!result&&!error&&<Skeleton label="Loading team…"/>}
  </>;
}
