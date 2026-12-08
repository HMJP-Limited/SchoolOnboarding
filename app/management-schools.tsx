'use client';
import {useState} from 'react';
import {api,Badge,date,Empty,Table,title,type Item} from './components';
import {base,btn,choices,edit,Panel,useSchoolChoices,staffChoices,State,useLoad,type Context} from './management-ui';
import {sectorName} from '../shared/education';

export function Implementation(ctx:Context){
 const {selected,selector}=useSchoolChoices(ctx,'implementation');
 const path=selected?base+'implementation/'+selected.id:'';
 const result=useLoad<Item>(path,ctx.version);
 const [failure,setFailure]=useState('');
 const country=selected?.country||ctx.country||ctx.data.countries[0]?.code;
 const manage=ctx.data.actor.memberships.some((m:Item)=>['ops','owner'].includes(m.role)&&(!m.country||m.country===country));
 async function template(){
   if(!country)return;
   ctx.show({title:'Choose implementation template',fields:[{name:'country',label:'Country',options:ctx.data.countries.map((c:Item)=>({value:c.code,label:c.name})),value:country},
     {name:'sector',label:'Education system',options:[{value:'k12',label:sectorName('k12')},{value:'higher',label:sectorName('higher')}],value:selected?.education_sector||'k12'}],
     submit:'Edit steps',onSubmit:async v=>{
       const config=await api(base+'templates/'+v.country+'?sector='+v.sector);
       setTimeout(()=>edit(ctx,'Implementation template · '+v.country,base+'templates',[{name:'steps',label:'Steps, one per line',value:config.steps.join('\n'),type:'textarea',required:true}],
        data=>({...v,steps:data.steps.split('\n').map((s:string)=>s.trim()).filter(Boolean)}),'New school plans use these steps followed by school sign-off.'),0);
     }});
 }
 const data=result.value;
 return <>{selector}{manage&&<button className={btn} onClick={()=>void template().catch(e=>setFailure(e.message))}>Manage country templates</button>}{failure&&<p role="alert">{failure}</p>}
 {selected&&(data?<Panel title={sectorName(data.sector)+' implementation plan'}><p className="padded">{data.adoption.joined} of {data.adoption.invitations} invited users have joined · {data.adoption.ready} of {data.adoption.enabled} enabled modules are ready. {data.adoption.first_activity?'First reported module activity on '+date(data.adoption.first_activity)+'.':'Awaiting first reported module activity.'}</p><Table head={['Step','Status','Completed by','Note','']}>{data.steps.map((s:Item)=><tr key={s.id}><td>{s.label}</td><td><Badge value={s.completed_at?'completed':'pending'}/></td><td>{s.completed_by||'—'}<small className="block">{s.completed_at&&date(s.completed_at)}</small></td><td>{s.note||'—'}</td><td>{!s.completed_at&&(s.signoff?data.canSign:data.canManage)&&<button className={btn} onClick={()=>edit(ctx,s.signoff?'Sign off go-live':'Complete implementation step',path+'/'+s.id,[{name:'note',label:s.signoff?'School sign-off note':'Completion evidence',type:'textarea',required:true}])}>{s.signoff?'Sign off':'Complete'}</button>}</td></tr>)}</Table></Panel>:<State error={result.error}/>)}</>;
}
export function Success(ctx:Context){
 const {selected,selector}=useSchoolChoices(ctx,'success');
 const path=selected?base+'success/'+selected.id:'';
 const result=useLoad<Item>(path,ctx.version),data=result.value;
 return <>{selector}{selected&&(data?<><div className="stats">
   <div className="stat card"><p>Account manager</p><h3>{data.manager?.email||'Unassigned'}</h3><button className={btn} onClick={()=>edit(ctx,'Assign account manager',path+'/manager',[
     {name:'member',label:'Manager',options:[{value:'',label:'Unassigned'},...staffChoices(data.staff)],value:data.manager?.manager_id}],v=>({member:v.member||null}))}>Assign</button></div>
   <div className="stat card"><p>Priority tickets</p><strong>{data.evidence.urgent}</strong></div>
   <div className="stat card"><p>Adoption signal</p><h3>{data.evidence.dormant?'No staff sign-in after 14 days':'No overdue first sign-in'}</h3></div>
 </div><Panel title="Account timeline" action={<button className={btn} onClick={()=>edit(ctx,'Record school activity',path+'/entry',[{name:'kind',label:'Activity',options:choices(['milestone','training','escalation','follow-up'])},
 {name:'note',label:'Details',type:'textarea',required:true},{name:'dueOn',label:'Follow-up date',type:'date'}],v=>({...v,dueOn:v.dueOn||undefined}))}>Add activity</button>}>
 {data.timeline.length?<Table head={['Date','Activity','Details','Recorded by','Follow-up']}>{data.timeline.map((e:Item)=><tr key={e.id}><td>{date(e.created_at)}</td><td>{title(e.kind)}</td><td>{e.note}</td><td>{e.author}</td><td>{e.due_on&&<>{date(e.due_on)} {e.completed_at?'Completed':<button className={btn} onClick={()=>edit(ctx,'Complete follow-up',path+'/complete',[],()=>({entry:e.id}),e.note)}>Complete</button>}</>}</td></tr>)}</Table>:<Empty text="No school activity recorded yet."/>}</Panel></>:<State error={result.error}/>)}</>;
}
export function SupportAccess(ctx:Context){
 const {selected,selector}=useSchoolChoices(ctx,'access');
 const path=selected?base+'access/'+selected.id:'';
 const result=useLoad<Item>(path,ctx.version),data=result.value;
 const [error,setError]=useState('');
 async function inspect(p:Item){
   setError('');
   try{const d=await api(path+'/inspect',{permission:p.id});ctx.reload();
    ctx.show({title:d.name+' diagnostics',description:'Read at '+new Date().toLocaleString()+' · '+(p.module||'School scope'),detail:<><p>School status <Badge value={d.status}/></p>
     <Table head={['Module','Entitlement','Provisioning']}>{d.modules.map((m:Item)=><tr key={m.module}><td>{m.module}</td><td>{m.enabled?'Enabled':'Disabled'}</td><td>{m.readiness}</td></tr>)}</Table>
     <h3>Recent module events</h3>{d.events.length?d.events.map((e:Item,i:number)=><p key={i}>{e.module} · {e.summary}</p>):<Empty text="No recent events."/>}</>});
   }catch(e){setError((e as Error).message);}
 }
 return <>{selector}{error&&<p className="error" role="alert">{error}</p>}{selected&&(data?<><Panel title="Support authorizations" action={data.admin&&<button className={btn} disabled={!data.staff.length} onClick={()=>edit(ctx,'Authorize support inspection',path+'/grant',[
   {name:'member',label:'Support operator',options:staffChoices(data.staff),required:true},{name:'module',label:'Inspection scope',options:[{value:'',label:'Whole school'},...choices(data.modules)]},
   {name:'hours',label:'Duration in hours (1–168)',type:'number',value:4,required:true},{name:'reason',label:'Reason for access',type:'textarea',required:true}],v=>({...v,module:v.module||null}),'Authorize read-only status, provisioning and module events for '+selected.name+'.')}>Authorize access</button>}>
 {data.admin&&!data.staff.length&&<Empty text="An active support staff member in this market is required to grant access."/>}
 {data.grants.length?<Table head={['Operator','Scope','Reason','Granted by','Expires','Status','']}>{data.grants.map((p:Item)=><tr key={p.id}><td>{p.email}</td><td>{p.module||'Whole school'}</td><td>{p.reason}</td><td>{p.granted_by}{p.revoked_by&&<small className="block">Revoked by {p.revoked_by} · {date(p.revoked_at)}</small>}</td><td>{new Date(p.expires_at).toLocaleString()}</td><td><Badge value={p.revoked_at?'revoked':p.active?'active':'expired'}/></td>
 <td>{p.active&&(data.admin?<button className={btn} onClick={()=>edit(ctx,'Revoke support access',path+'/revoke',[],()=>({permission:p.id}),p.email)}>Revoke</button>:<button className={btn} onClick={()=>void inspect(p)}>Inspect</button>)}</td></tr>)}</Table>:<Empty text="No support authorizations."/>}</Panel>
 <Panel title="Inspection history">{data.history.length?<Table head={['When','Operator','Action']}>{data.history.map((l:Item)=><tr key={l.id}><td>{new Date(l.created_at).toLocaleString()}</td><td>{l.actor}</td><td>{l.action}</td></tr>)}</Table>:<Empty text="No inspections have been recorded."/>}</Panel></>:<State error={result.error}/>)}</>;
}
