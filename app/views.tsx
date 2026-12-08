'use client';
import {useLoad} from './management-ui';
import {Skeleton} from './skeleton';
import { useEffect,useRef,useState,type ReactNode } from 'react';
import Link,{useFilter} from './workspace-link';
import {useSearchParams} from 'next/navigation';
import { ArrowLeft, ArrowRight, ChevronRight, Plus, ReceiptText, ShieldCheck } from 'lucide-react';
import { actions as actionFactory } from './actions';
import { exportRows,useDirectory } from './directory';
import {geographyLabels} from '../shared/school-registry';
import { sectorName } from '../shared/education';
import { api, Badge, Country, currency, date, download, Empty, Export, Go, moduleOptions, SearchField, Table, title, type Item, type ModalData } from './components';

type MarketName=(code:string)=>string;
type Actions=ReturnType<typeof actionFactory>;
type Run=(path:string,body:unknown,message?:string)=>Promise<Item>;
type Show=(modal:ModalData)=>void;
function Heading({name,sub,children}:{name:string;sub:string;children?:ReactNode}) {
  return <div className="page-head"><div><h1>{name}</h1><p>{sub}</p></div><div className="page-actions">{children}</div></div>;
}
function Card({name,sub,tools,children}:{name:string;sub?:string;tools?:ReactNode;children:ReactNode}) {
  return <section className="card"><div className="card-head"><div><h2>{name}</h2>{sub&&<p>{sub}</p>}</div>{tools}</div>{children}</section>;
}
function Name({label,children}:{label:string;children:ReactNode}) {
  return <div className="attribute"><small>{label}</small><strong>{children}</strong></div>;
}
export function SchoolDetails({tenant,data,actions,countryName}:{tenant:Item;data:Item;actions:Actions;countryName:MarketName}) {
  const initial=useSearchParams().get('tab');
  const [tab,setTab]=useState(initial==='agreements'?'Agreements':initial==='modules'?'Modules':'Profile');
  const [exportError,setExportError]=useState('');
  const agreements=data.agreements.filter((row:Item)=>row.tenant_id===tenant.id);
  const campuses=data.campuses.filter((row:Item)=>row.tenant_id===tenant.id);
  const grants=data.grants.filter((row:Item)=>row.tenant_id===tenant.id);
  const counts=data.counts.filter((row:Item)=>row.tenant_id===tenant.id);
  const group=data.groups.find((row:Item)=>row.id===tenant.group_id);
  const canEdit=data.actor.owner||data.actor.memberships.some((m:Item)=>['ops','school_admin','school_owner'].includes(m.role)&&(m.tenant_id===tenant.id||!m.tenant_id&&(!m.country||m.country===tenant.country)));
  const canFinance=data.actor.owner||data.actor.memberships.some((m:Item)=>m.role==='finance'&&(!m.country||m.country===tenant.country));
  const schoolOwner=data.actor.memberships.some((m:Item)=>m.role==='school_owner'&&m.tenant_id===tenant.id);
  const placement=data.deployments.find((m:Item)=>m.id===tenant.deployment_id);
  const onboarding=tenant.onboarding||{};
  const checks:[string,boolean][]=[
    ['School application approved',Boolean(tenant.application_id)],
    [onboarding.ownerJoined?'School owner joined':onboarding.invitationPending?'Waiting for the school owner to accept':'School owner invitation pending',Boolean(onboarding.ownerJoined)],
    ['Campus details recorded',campuses.length>0],
    ['Agreement accepted',Boolean(onboarding.agreementAccepted)],
    ...(onboarding.paymentRequired?[['First payment cleared',Boolean(onboarding.firstPaymentCleared)] as [string,boolean]]:[]),
    ['Modules ready',grants.some((g:Item)=>g.enabled)&&grants.filter((g:Item)=>g.enabled).every((g:Item)=>g.readiness==='ready')],
  ];
  return <><Link className="back" href="/schools"><ArrowLeft size={17}/>Schools</Link>
    <Heading name={tenant.name} sub={countryName(tenant.country)+' · '+(tenant.profile?.type||'School account')}><Badge value={tenant.effectiveStatus}/>
      {canEdit&&data.actor.operator&&<button className="button secondary" onClick={()=>actions.approval(tenant)}><ShieldCheck size={16}/>Access actions</button>}</Heading>
    {exportError&&<p className="error">{exportError}</p>}
    <div className="management-nav">
      {canEdit&&<Link href={'/schools/'+tenant.id+'/identity'}>School branding and contact information</Link>}
      {canEdit&&<Link href={'/management/implementation?school='+tenant.id}>Implementation plan</Link>}
      {data.actor.memberships.some((m:Item)=>['owner','ops','support'].includes(m.role)&&(!m.country||m.country===tenant.country))&&<Link href={'/management/success?school='+tenant.id}>School success</Link>}
      {data.actor.memberships.some((m:Item)=>['school_admin','school_owner'].includes(m.role)&&m.tenant_id===tenant.id||m.role==='support'&&(!m.country||m.country===tenant.country))&&<Link href={'/management/access?school='+tenant.id}>Support access</Link>}
    </div>
    {tenant.hold&&<div className="notice">Access suspended · {tenant.hold}</div>}
    <div className="tabs" aria-label="School details">{['Profile','Modules','Agreements','Student counts'].map(item=><button key={item} className={tab===item?'tab selected':'tab'} onClick={()=>setTab(item)}>{item}</button>)}</div>
    {tab==='Profile'&&<div className="overview-grid">
      <Card name="School details" tools={canEdit?<button className="button secondary small" onClick={()=>actions.schoolProfile(tenant)}>Edit profile</button>:undefined}>
        <div className="detail-grid padded"><Name label="Contact">{tenant.profile?.contactName||'—'}</Name><Name label="Email">{tenant.email||'—'}</Name>
          <Name label="School ID">{tenant.school_code}</Name><Name label="Registered location">{[tenant.profile?.regionName,tenant.profile?.districtName].filter(Boolean).join(', ')||'Unrecorded'}</Name>{canEdit&&geographyLabels[tenant.country]&&tenant.status!=='archived'&&<button className="button secondary small" onClick={()=>actions.location(tenant)}>Edit registered location</button>}<Name label="Address">{tenant.profile?.address||'—'}</Name><Name label="Country">{countryName(tenant.country)}</Name>
          <Name label="Education system">{sectorName(tenant.education_sector)}</Name><Name label="Assigned integration">{placement?.label||'Awaiting assignment'}</Name>
          {canEdit&&data.actor.operator&&<button className="button secondary small" onClick={()=>actions.classification(tenant)}>Manage education system</button>}<Name label="Group">{group?.name||'—'}</Name><Name label="Access through">{date(tenant.access_until)}</Name></div>
        <div className="card-footer">{(schoolOwner||data.actor.operator&&canEdit)&&<button className="button secondary" onClick={()=>void api('/v1/tenants/'+tenant.id+'/export',{}).then(report=>{
          const url=URL.createObjectURL(new Blob([JSON.stringify(report,null,2)],{type:'application/json'}));
          const link=document.createElement('a');link.href=url;link.download=tenant.id+'-export.json';link.click();setTimeout(()=>URL.revokeObjectURL(url),500);
        }).catch(e=>setExportError(e.message))}>Export school account</button>}{canEdit&&tenant.application_id&&<Link className="button secondary" href={'/schools/'+tenant.id+'/documents'}>Registration documents</Link>}{(schoolOwner||data.actor.owner)&&<Link className="button secondary" href={'/schools/'+tenant.id+'/team'}>Manage school team<ChevronRight size={15}/></Link>}</div>
      </Card><Card name="Onboarding checklist"><ul className="check-status">{checks.map(([item,done])=><li key={item}><span className={done?'complete':'incomplete'}>{done?'✓':'○'}</span>{item}</li>)}</ul></Card>
      <Card name="Campuses" tools={canEdit?<button className="button secondary small" onClick={()=>actions.campus(tenant)}><Plus size={15}/>Add campus</button>:undefined}>
        {campuses.length?<Table head={['Campus','Address']}>{campuses.map((row:Item)=><tr key={row.id}><td>{row.name}</td><td>{row.address}</td></tr>)}</Table>:<Empty text="No campuses recorded."/>}
      </Card>
    </div>}
    {tab==='Modules'&&<Card name="Enabled modules" sub={placement?.label||'SMS deployment unassigned'}>
      <Table head={['Module','Entitlement','Availability']}>{moduleOptions.map(name=>{
        const grant=grants.find((g:Item)=>g.module===name);
        return <tr key={name}><td>{name}</td><td><Badge value={grant?.enabled?'active':'disabled'}/></td><td><Badge value={grant?.readiness||'unassigned'}/></td></tr>;
      })}</Table>
      {placement?.portal_url&&grants.some((g:Item)=>g.enabled&&g.readiness==='ready')&&['active','trialing','grace'].includes(tenant.effectiveStatus)&&<div className="card-footer"><a className="button primary" href={placement.portal_url}>Open school management system<ArrowRight size={16}/></a></div>}
    </Card>}
    {tab==='Agreements'&&<Card name="Commercial agreements" tools={canFinance?<button className="button primary small" onClick={()=>actions.offer(tenant)}><Plus size={16}/>Offer agreement</button>:undefined}>
      {agreements.length?<Table head={['Version','Price model','Amount','Effective','Status','']}>{agreements.map((row:Item)=><tr key={row.id}>
        <td>v{row.version}{row.terms.packageName&&<small className="block">{row.terms.packageName} · v{row.terms.packageVersion}</small>}</td><td>{title(row.terms.model)}</td><td>{currency(row.terms.amount,row.terms.currency)}</td><td>{date(row.effective_on)}</td><td><Badge value={row.state}/></td>
        <td>{row.state==='offered'&&(schoolOwner||data.actor.demo&&data.actor.owner)&&<button className="button secondary small" onClick={()=>actions.accept(tenant,row)}>Review and accept</button>}</td>
      </tr>)}</Table>:<Empty text="No agreements have been offered for this school."/>}
    </Card>}
    {tab==='Student counts'&&<Card name="Billable student counts" sub="Counts are recorded separately for each billing period." tools={<button className="button secondary small" onClick={()=>actions.count(tenant)}><Plus size={16}/>Record count</button>}>
      {counts.length?<Table head={['Period','Count','Source','Revision','Status','']}>{counts.map((row:Item)=><tr key={String(row.period)+row.revision}><td>{date(row.period)}</td><td>{row.count}</td><td>{title(row.source)}</td><td>{row.revision}</td><td><Badge value={row.approved?'approved':'pending'}/></td><td>{canFinance&&!row.approved&&<button className="button secondary small" onClick={()=>actions.count(tenant,row)}>Review count</button>}</td></tr>)}</Table>:<Empty text="This school has no student counts yet."/>}
    </Card>}
  </>;
}

function InvoiceDocuments({row}:{row:Item}){
  const {value:documents,error}=useLoad<Item>('/v1/invoices/'+row.id+'/documents');
  if(!documents)return <Skeleton kind="field" label="Loading invoice documents…" error={error}/>;
  return <>
        {documents.receipts.map((doc:Item)=><a className="button secondary small" key={doc.id} href={'/api/v1/invoices/'+row.id+'/pdf?kind=receipt&reference='+doc.id}>Receipt {doc.document?.number||currency(doc.amount,row.currency)}</a>)}
        {documents.credits.map((doc:Item)=><a className="button secondary small" key={doc.id} href={'/api/v1/invoices/'+row.id+'/pdf?kind=credit&reference='+doc.id}>Credit note {doc.document?.number||currency(doc.amount,row.currency)}</a>)}
  </>;
}

export function Billing({data,country,countryName,actions,run,show}:{data:Item;country:string;countryName:MarketName;actions:Actions;run:Run;show:Show}) {
  const params=useSearchParams();
  const [tab,setTab]=useState(data.actor.operator&&params.get('tab')==='approvals'?'Approvals':'Invoices');
  const [search,setSearch]=useState('');
  const operator=data.actor.operator;
  const tabs=operator?['Invoices','Payments','Approvals']:['Invoices'];
  const [status,setStatus]=useFilter('status','');
  const {rows,pager,error,loading}=useDirectory('invoices',{country,search,status},data);
  const [exportError,setExportError]=useState('');
  const school=(key:string)=>data.tenants.find((row:Item)=>row.id===key)||rows.filter(r=>r.tenant_id===key).map(r=>({name:r.school_name,id:key,country:r.country}))[0];
  async function exportInvoices(){
    try{
      const invoices=await exportRows('invoices',{country,search,status});
      download('school-invoices.csv',[['Invoice','School','Country','Currency','Total minor units','Paid minor units','Status'],...invoices.map(r=>[r.number,r.school_name,r.country,r.currency,r.amount,r.allocated,r.state])]);
      setExportError('');
    }catch(e){setExportError((e as Error).message);}
  }
  function viewInvoice(row:Item) {
    show({title:row.number,description:(school(row.tenant_id)?.name||'School')+' · '+countryName(row.country),
      detail:<div className="detail-grid">
        <Name label="Invoice issuer">{row.snapshot.issuer||'—'}</Name><Name label="Due date">{date(row.due_on)}</Name>
        {row.snapshot.lines?.map((line:Item,index:number)=><Name key={index} label={line.label}>{currency(line.amount,row.currency)}</Name>)}
        <Name label="Tax">{currency(row.snapshot.tax||0,row.currency)}</Name><Name label="Total">{currency(row.amount,row.currency)}</Name>
        <Name label="Paid">{currency(row.allocated,row.currency)}</Name><Name label="Balance">{currency(Number(row.amount)-Number(row.allocated),row.currency)}</Name>
        <div className="inline-tools full"><a className="button secondary small" href={'/api/v1/invoices/'+row.id+'/pdf'}>Invoice PDF</a>
        <InvoiceDocuments row={row}/></div>
      </div>,cancel:'Close'});
  }
  const requested=params.get('invoice');
  const opened=useRef('');
  useEffect(()=>{
    const row=rows.find(r=>r.id===requested);
    if(row&&opened.current!==row.id){opened.current=row.id;viewInvoice(row);}
    if(!requested)opened.current='';
  },[requested,rows]);
  return <><Heading name="Billing" sub="Manage agreements, invoices, and collections in their original currencies.">
    {operator&&data.actor.memberships.some((m:Item)=>!m.tenant_id&&['owner','finance'].includes(m.role))&&<Link className="button secondary" href="/settlements">Reconcile settlements</Link>}
    <Export onClick={exportInvoices}/>
  </Heading>{exportError&&<p role="alert">{exportError}</p>}<div className="currency-grid">{data.totals.balances.map(({currency:code,balance:amount}:Item)=><div key={code} className="card money-card"><span className="metric-icon mint"><ReceiptText size={18}/></span><span><small>{code} receivables</small><strong>{currency(amount,code)}</strong></span></div>)}</div>
    <div className="tabs">{tabs.map(name=><button key={name} className={'tab '+(tab===name?'selected':'')} onClick={()=>setTab(name)}>{name}</button>)}</div>
    {tab==='Invoices'&&<section className="card"><div className="table-tools"><SearchField value={search} onChange={setSearch} placeholder="Search invoices…"/><select aria-label="Invoice status" value={status} onChange={e=>setStatus(e.target.value)}><option value="">All invoices</option><option value="overdue">Overdue with a balance</option></select></div>
      {rows.length?<Table compact="invoices" head={['Invoice','Country','Due','Amount','Status','']}>{rows.map((row:Item)=><tr key={row.id}>
        <td><button className="record" onClick={()=>viewInvoice(row)}><span className="metric-icon mint"><ReceiptText size={16}/></span><span><strong>{row.number}</strong><small>{school(row.tenant_id)?.name||'School'}</small></span></button></td>
        <td><Country code={row.country} name={countryName(row.country)}/></td><td>{date(row.due_on)}</td><td className="numeric">{currency(row.amount,row.currency)} <small>{row.currency}</small><small className="mobile-balance">Balance {currency(Number(row.amount)-Number(row.allocated),row.currency)}</small></td><td><Badge value={row.state}/></td>
        <td><div className="inline-tools">{operator?<button className="button secondary small" disabled={!school(row.tenant_id)} onClick={()=>actions.approval(school(row.tenant_id),row)}>Finance action</button>:
          row.state!=='paid'&&<><button className="button secondary small" onClick={()=>actions.transfer(row)}>Report transfer</button><button className="button primary small" onClick={()=>actions.pay(row)}>Pay</button></>}
          <Go label={'Open invoice '+row.number} onClick={()=>viewInvoice(row)}/></div></td>
      </tr>)}</Table>:loading?<Skeleton label="Loading invoices…"/>:<Empty text={error||'No invoices match this view.'}/>} {pager}
    </section>}
    {tab==='Payments'&&<Card name="Payment activity" sub="Review transfer reports, merchant attempts, and allocation exceptions.">
      {data.payments.length?<Table head={['Invoice','Provider','Reference','Amount','State','']}>{data.payments.map((row:Item)=><tr key={row.id}><td>{row.number}</td><td>{title(row.provider)}</td><td className="wrap">{row.reference}</td><td>{currency(row.amount,row.currency)}</td><td><Badge value={row.state}/></td>
        <td>{row.state==='pending'&&row.route_id?<button className="button secondary small" onClick={()=>show({title:'Reconcile merchant payment',description:row.reference,submit:'Verify with provider',
          onSubmit:async()=>{const result=await run('/v1/payments/reconcile',{route:row.route_id,reference:row.reference});if(result.state==='pending')throw new Error('The merchant still reports a pending payment.');}})}>Reconcile</button>:
          ['reported','allocated'].includes(row.state)&&school(row.tenant_id)&&data.invoices.some((i:Item)=>i.id===row.invoice_id)&&<button className="button secondary small" onClick={()=>actions.approval(school(row.tenant_id),data.invoices.find((i:Item)=>i.id===row.invoice_id),row)}>Review</button>}</td>
      </tr>)}</Table>:<Empty text="No payment activity in this view."/>}
    </Card>}
    {tab==='Approvals'&&<Card name="Approval queue" sub="Review financial and tenant access requests.">
      {data.approvals.length?<Table head={['School','Action','Reason','Mode','Status','']}>{data.approvals.map((row:Item)=><tr key={row.id}><td>{school(row.tenant_id)?.name||'—'}</td><td>{title(row.kind)}</td><td className="wrap">{row.reason}</td><td>{title(row.mode)}</td><td><Badge value={row.state}/></td><td>{row.state==='pending'&&<button className="button secondary small" onClick={()=>actions.decide(row)}>Review</button>}</td></tr>)}</Table>:<Empty text="There are no approval requests."/>}
    </Card>}
  </>;
}

export {Reports} from './report-view';
export {Support} from './support-view';
export {Settings} from './settings';
