'use client';
import Link,{useFilter} from './workspace-link';
import {useState} from 'react';
import {api,loadingDialog,Badge,currency,date,Empty,Table,title,today,toMinor,type Item} from './components';
import {base,btn,choices,edit,editDialog,linkSchool,metric,Panel,staffChoices,State,suffix,useLoad,type Context} from './management-ui';

export function WorkQueue(ctx:Context){
 const [state,setState]=useFilter('status','open'),[search,setSearch]=useState(''),[filter,setFilter]=useState(''),[offset,setOffset]=useState(0);
 const params=new URLSearchParams({status:state,q:filter,offset:String(offset)});if(ctx.country)params.set('country',ctx.country);
 const result=useLoad<Item>(base+'work?'+params,ctx.version),data=result.value;
 if(!data)return <State error={result.error}/>;
 const rows=data.records;
 function assign(r:Item){
   ctx.show(loadingDialog('Manage task',async()=>{
     const d=await api(base+'work/'+r.id);
     const people=[{value:'',label:'Unassigned'},...staffChoices(d.staff)];
     return editDialog(ctx,'Manage task',base+'work/'+r.id,[{name:'assignee',label:'Assigned to',value:r.assignee||'',options:people},{name:'dueOn',label:'Due date (UTC)',type:'date',required:true,value:r.due_on},
       {name:'escalatesTo',label:'Email on escalation',value:r.escalates_to||'',options:[{value:'',label:'Flag in queue only'},...staffChoices(d.staff)]}],v=>({...v,assignee:v.assignee||null,escalatesTo:v.escalatesTo||null}),r.title);
   }));
 }
 return <><div className="stats">{metric('Unassigned',data.metrics.unassigned,'Open tasks without an owner')}{metric('Overdue',data.metrics.overdue,'Past the assigned due date')}{metric('Average resolution',data.metrics.resolution_hours==null?'—':data.metrics.resolution_hours+' h','From task creation to source resolution')}</div>
 <Panel title="Tasks"><div className="management-toolbar"><label className="field">Status<select value={state} onChange={e=>{setOffset(0);setState(e.target.value);}}>{choices(['open','overdue','closed','all']).map(o=><option key={o.value} value={o.value}>{title(o.value)}</option>)}</select></label>
 <form className="management-toolbar" onSubmit={e=>{e.preventDefault();setOffset(0);setFilter(search);}}><label className="field">Find task<input value={search} onChange={e=>setSearch(e.target.value)} maxLength={160} placeholder="School, task or assignee"/></label><button className={btn}>Search</button></form></div>
 {rows.length?<Table head={['Task','Market','Owner','Due','State','']}>{rows.map((r:Item)=><tr key={r.id}><td><Link href={r.href}>{r.title}</Link></td><td>{r.country||'Company'}</td><td>{r.owner_email||'Unassigned'}</td><td>{date(r.due_on)}</td><td><Badge value={r.closed_at?'resolved':r.escalated_at?'escalated':'open'}/></td><td>{!r.closed_at&&<button className={btn} onClick={()=>void assign(r)}>Manage</button>}{!r.closed_at&&r.source==='delivery'&&<button className={btn} onClick={()=>edit(ctx,'Retry failed delivery','/v1/jobs/'+r.source_key,[],()=>({}),r.title)}>Retry delivery</button>}</td></tr>)}</Table>:<Empty text="No matching tasks."/>}
 {(offset>0||data.hasMore)&&<div className="management-toolbar"><button className={btn} disabled={!offset} onClick={()=>setOffset(offset-50)}>Previous</button><span>Page {offset/50+1}</span><button className={btn} disabled={!data.hasMore} onClick={()=>setOffset(offset+50)}>Next</button></div>}</Panel></>;
}
export function Renewals(ctx:Context){
 const result=useLoad<Item>(base+'renewals'+suffix(ctx.country),ctx.version),data=result.value;
 if(!data)return <State error={result.error}/>;
 const filter=(r:Item)=>!ctx.school||(r.tenant_id||r.id)===ctx.school;
 const calendar=data.renewals.filter(filter),invoices=data.invoices.filter(filter),history=data.history.filter(filter),approvals=data.approvals.filter(filter);
 const forecast:Record<string,number>={};const until=new Date();until.setUTCDate(until.getUTCDate()+90);
 for(const t of calendar)if(t.forecast!=null&&t.next_invoice_on&&t.next_invoice_on>=today()&&t.next_invoice_on<=until.toISOString().slice(0,10))forecast[t.currency]=(forecast[t.currency]||0)+Number(t.forecast);
 return <>{ctx.school&&<button className={btn} onClick={()=>ctx.chooseSchool('')}>Show all schools</button>}<div className="stats">{Object.entries(forecast).map(([code,value])=>metric(code+' forecast',currency(value,code),'Next bills due within 90 days, estimated from the last invoice'))}</div>
 <Panel title="Renewal calendar">{calendar.length?<Table head={['School','Access until','Next billing date','Last invoice value','Grace through','']}>{calendar.map((t:Item)=><tr key={t.id}><td>{linkSchool(t)}</td><td>{date(t.access_until)}</td><td>{date(t.next_invoice_on)}</td><td>{t.forecast==null?'—':t.currency+' '+currency(t.forecast,t.currency)}</td><td>{t.grace_until?date(new Date(new Date(t.grace_until).getTime()-1)):'—'}</td>
 <td>{t.access_until&&<button className={btn} onClick={()=>edit(ctx,'Request grace extension','/v1/tenants/'+t.id+'/approvals',[{name:'until',label:'Last day of grace (UTC)',type:'date',required:true},{name:'reason',label:'Reason',type:'textarea',required:true}],v=>({...v,kind:'extend_grace'}),t.name)}>Extend grace</button>}</td></tr>)}</Table>:<Empty text="No renewals in this scope."/>}</Panel>
 <Panel title="Outstanding invoices">{invoices.length?<Table head={['School','Invoice','Due','Balance','']}>{invoices.map((i:Item)=><tr key={i.id}><td>{linkSchool(i)}</td><td>{i.number}</td><td>{date(i.due_on)}</td><td>{i.currency} {currency(i.balance,i.currency)}</td><td><button className={btn} onClick={()=>edit(ctx,'Record payment recovery',base+'renewals',[
 {name:'kind',label:'Action',options:choices(['follow-up','promise','dispute'])},{name:'amount',label:'Promised amount ('+i.currency+')',type:'number'},
 {name:'dueOn',label:'Follow-up date',type:'date',required:true,value:today()},{name:'note',label:'Details',type:'textarea',required:true}],v=>({...v,invoice:i.id,amount:v.kind==='promise'?toMinor(v.amount,i.currency):undefined}),i.number)}>Record action</button></td></tr>)}</Table>:<Empty text="No outstanding invoices."/>}</Panel>
 <Panel title="Recovery follow-ups">{history.length?<Table head={['Invoice','Action','Details','Due','Amount','Status']}>{history.map((r:Item)=><tr key={r.id}><td>{r.number}</td><td>{title(r.kind)}</td><td>{r.note}</td><td>{date(r.due_on)}</td><td>{r.amount?currency(r.amount,r.currency):'—'}</td><td>{r.completed_at?'Completed':r.settled?'Invoice settled':<button className={btn} onClick={()=>edit(ctx,'Complete recovery follow-up',base+'renewals/'+r.id+'/close',[],()=>({}),r.note)}>Complete</button>}</td></tr>)}</Table>:<Empty text="No recovery actions recorded."/>}</Panel>
 <Panel title="Grace approvals">{approvals.length?<Table head={['School','Reason','Requested through','Decision','']}>{approvals.map((a:Item)=><tr key={a.id}><td>{a.name}</td><td>{a.reason}</td><td>{a.until}</td><td>{title(a.state)}</td><td>{a.state==='pending'&&<button className={btn} onClick={()=>edit(ctx,'Decide grace extension','/v1/approvals/'+a.id,[{name:'action',label:'Decision',options:choices(['approve','reject'])},{name:'overrideReason',label:'Owner override reason, if applicable'}],v=>v)}>Review</button>}</td></tr>)}</Table>:<Empty text="No grace requests."/>}</Panel></>;
}
export function Launch(ctx:Context){
 const [selected,setSelected]=useState('');
 const country=ctx.country||selected||ctx.data.countries[0]?.code;
 const path=country?base+'launch/'+country:'';
 const result=useLoad<Item>(path,ctx.version),d=result.value;
 return <>{!ctx.country&&<label className="field management-selector">Country<select value={country||''} onChange={e=>setSelected(e.target.value)}>{ctx.data.countries.map((m:Item)=><option key={m.code} value={m.code}>{m.name}</option>)}</select></label>}
 {country?(d?<Panel title={d.name+' launch readiness'} action={<><Badge value={d.state}/>{ctx.data.actor.owner&&<button className={btn} onClick={()=>edit(ctx,'Education systems offered',path+'/scope',
 [{name:'k12',label:'K–12',type:'checkbox',value:d.sectors.includes('k12')},{name:'higher',label:'Higher education',type:'checkbox',value:d.sectors.includes('higher')}],
 v=>({sectors:['k12','higher'].filter(s=>v[s])}),'Applies to new registrations and offers in this country.')}>Manage launch scope</button>}</>}>
 <Table head={['Requirement','Configuration','Verification','']}>{d.items.map((r:Item)=><tr key={r.item}><td>{r.label}</td><td>{r.detail}</td><td>{r.review?<>{r.review.verified_by}<small className="block">{date(r.review.verified_at)}</small></>:r.ready?'Awaiting verification':'Setup needed'}</td><td>{r.ready&&!r.review&&<button className={btn} onClick={()=>edit(ctx,'Verify '+r.label,path+'/verify',[],()=>({item:r.item}),r.detail)}>Verify</button>}{r.item.startsWith('rehearsal-')?<><button className={btn} onClick={()=>edit(ctx,'Record staging rehearsal',path+'/rehearsal',[
 {name:'stagingHost',label:'HTTPS staging origin',required:true},{name:'release',label:'Git commit SHA',required:true},
 {name:'emailReceipt',label:'Delivered email receipt ID',required:true},{name:'smsReceipt',label:'Delivered SMS receipt ID',required:true},
 {name:'sandboxAccount',label:'Sandbox merchant account ID',required:true},{name:'paymentReceipt',label:'Successful sandbox payment reference',required:true},
 {name:'sisSignIn',label:'First SIS sign-in event ID',required:true}],v=>({...v,sector:r.item.slice(10),fingerprint:r.fingerprint}),
 'Complete the run using the controlled staging mailbox, phone and merchant account. Enter receipt identifiers only.')}>Record staging rehearsal</button>{r.review&&<details><summary>View receipts</summary>{Object.entries(r.review.evidence).map(([k,v])=><p key={k}>{k} · {String(v)}</p>)}</details>}</>:!r.ready&&<Link href={r.item.startsWith('intake-')?'/countries/'+country+'/intake/'+r.item.slice(6):r.item==='payment'?'/payment-routing?country='+country:['k12','higher'].includes(r.item)?'/hosting':['text','email'].includes(r.item)?'/settings?tab=providers':r.item==='tax'?'/settings?tab=invoices':'/countries/'+country}>Configure</Link>}</td></tr>)}</Table>
 {d.state!=='open'&&ctx.data.actor.owner&&<div className="padded"><button className="button primary" disabled={!d.ready} onClick={()=>edit(ctx,'Open registration in '+d.name,path+'/open',[],()=>({}),'Schools in this country will be able to apply.')}>Open registration</button></div>}</Panel>:<State error={result.error}/>):<Empty text="Add a country to begin launch preparation."/>}</>;
}
