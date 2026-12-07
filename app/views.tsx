'use client';
import { useEffect,useState,type ReactNode } from 'react';
import Link from 'next/link';
import { Activity, ArrowLeft, ArrowRight, Building2, ChevronRight, ClipboardList, Globe2, Headphones, Layers3, Plus, ReceiptText, RefreshCw, Server, ShieldCheck, Upload, Webhook } from 'lucide-react';
import { actions as actionFactory } from './actions';
import { api, Avatar, Badge, Control, Country, currency, date, download, Empty, Export, flag, Go, moduleOptions, SearchField, Table, title, type Item, type ModalData } from './components';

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
function amountGroups(rows:Item[],field='amount') {
  const totals:Record<string,number>={};
  for(const row of rows)totals[row.currency]=(totals[row.currency]||0)+Number(row[field]||0);
  return Object.entries(totals).sort(([a],[b])=>a.localeCompare(b));
}

export function Countries({data,actions}:{data:Item;actions:Actions}) {
  return <><Heading name="Countries" sub="Manage signup, local billing rules, and dedicated SMS deployments.">{data.actor.owner&&<button className="button primary" onClick={()=>actions.market()}><Plus size={17}/>Add country</button>}</Heading>
    <div className="market-grid">{data.countries.map((item:Item)=>{
      const deployment=data.deployments.find((row:Item)=>row.country===item.code);
      const total=data.tenants.filter((row:Item)=>row.country===item.code).length;
      return <section className="card country-card" key={item.code}><div className="country-card-top"><span className="market-flag">{flag(item.code)}</span><div><h2>{item.name}</h2><p>{item.code} · {item.config.timezone}</p></div><Badge value={item.state}/></div>
        <div className="country-details"><Name label="Schools">{total}</Name><Name label="Default currency">{item.config.defaultCurrency}</Name>
          <Name label="Supported currencies">{item.config.currencies.join(', ')}</Name><Name label="Invoice issuer">{item.config.issuer||'Awaiting configuration'}</Name></div>
        <div className="country-deployment"><Server size={18}/><span><strong>{deployment?.label||'Unassigned SMS deployment'}</strong><small>{deployment?.region||'Select an approved hosting region'}</small></span></div>
        {data.actor.owner&&<button className="button secondary" onClick={()=>actions.market(item)}>Configure country<ArrowRight size={16}/></button>}
      </section>;
    })}</div>
    {!data.countries.length&&<Empty text="No countries have been configured."/>}
    {data.actor.owner&&<div className="stack-section"><Card name="Payment routes" sub="Each route applies to a specific country, currency, merchant, and payment method." tools={<button className="button secondary" onClick={()=>actions.route()}><Plus size={16}/>Add route</button>}>
      {data.routes.length?<Table head={['Country','Currency','Provider','Merchant','Method','Priority','Status','']}>{data.routes.map((row:Item)=><tr key={row.id}>
        <td><Country code={row.country}/></td><td>{row.currency}</td><td>{title(row.provider)}</td><td>{row.merchant}</td><td>{title(row.method)}</td><td>{row.priority}</td><td><Badge value={row.enabled?'active':'disabled'}/></td>
        <td><Go label={'Edit '+row.provider+' payment route'} onClick={()=>actions.route(row)}/></td>
      </tr>)}</Table>:<Empty text="No payment routes configured. Add a route for a verified merchant account."/>}
    </Card></div>}
  </>;
}

export function SchoolDetails({tenant,data,actions,countryName}:{tenant:Item;data:Item;actions:Actions;countryName:MarketName}) {
  const [tab,setTab]=useState('Profile');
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
  const checks=[['School application approved',Boolean(tenant.application_id)],['Primary contact invited',Boolean(tenant.email)],['Campus details recorded',campuses.length>0],['Agreement accepted',agreements.some((a:Item)=>a.state==='accepted')],['Module provisioned',grants.some((g:Item)=>g.readiness==='ready')]] as const;
  return <><Link className="back" href="/schools"><ArrowLeft size={17}/>Schools</Link>
    <Heading name={tenant.name} sub={countryName(tenant.country)+' · '+(tenant.profile?.type||'School account')}><Badge value={tenant.effectiveStatus}/>
      {canEdit&&data.actor.operator&&<button className="button secondary" onClick={()=>actions.approval(tenant)}><ShieldCheck size={16}/>Access actions</button>}</Heading>
    {exportError&&<p className="error">{exportError}</p>}
    {tenant.hold&&<div className="notice">Access suspended · {tenant.hold}</div>}
    <div className="tabs" aria-label="School details">{['Profile','Modules','Agreements','Student counts'].map(item=><button key={item} className={tab===item?'tab selected':'tab'} onClick={()=>setTab(item)}>{item}</button>)}</div>
    {tab==='Profile'&&<div className="overview-grid">
      <Card name="School details" tools={canEdit?<button className="button secondary small" onClick={()=>actions.schoolProfile(tenant)}>Edit profile</button>:undefined}>
        <div className="detail-grid padded"><Name label="Contact">{tenant.profile?.contactName||'—'}</Name><Name label="Email">{tenant.email||'—'}</Name>
          <Name label="Address">{tenant.profile?.address||'—'}</Name><Name label="Country">{countryName(tenant.country)}</Name>
          <Name label="Group">{group?.name||'—'}</Name><Name label="Access through">{date(tenant.access_until)}</Name></div>
        <div className="card-footer">{(schoolOwner||data.actor.operator&&canEdit)&&<button className="button secondary" onClick={()=>void api('/v1/tenants/'+tenant.id+'/export',{}).then(report=>{
          const url=URL.createObjectURL(new Blob([JSON.stringify(report,null,2)],{type:'application/json'}));
          const link=document.createElement('a');link.href=url;link.download=tenant.id+'-export.json';link.click();setTimeout(()=>URL.revokeObjectURL(url),500);
        }).catch(e=>setExportError(e.message))}>Export school account</button>}{(schoolOwner||data.actor.operator&&canEdit)&&<button className="button secondary" onClick={()=>actions.invite(tenant)}><Plus size={15}/>Invite administrator</button>}</div>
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
        <td>v{row.version}</td><td>{title(row.terms.model)}</td><td>{currency(row.terms.amount,row.terms.currency)}</td><td>{date(row.effective_on)}</td><td><Badge value={row.state}/></td>
        <td>{row.state==='offered'&&(schoolOwner||data.actor.demo&&data.actor.owner)&&<button className="button secondary small" onClick={()=>actions.accept(tenant,row)}>Review and accept</button>}</td>
      </tr>)}</Table>:<Empty text="No agreements have been offered for this school."/>}
    </Card>}
    {tab==='Student counts'&&<Card name="Billable student counts" sub="Counts are recorded separately for each billing period." tools={<button className="button secondary small" onClick={()=>actions.count(tenant)}><Plus size={16}/>Record count</button>}>
      {counts.length?<Table head={['Period','Count','Source','Revision','Status','']}>{counts.map((row:Item)=><tr key={String(row.period)+row.revision}><td>{date(row.period)}</td><td>{row.count}</td><td>{title(row.source)}</td><td>{row.revision}</td><td><Badge value={row.approved?'approved':'pending'}/></td><td>{canFinance&&!row.approved&&<button className="button secondary small" onClick={()=>actions.count(tenant,row)}>Review count</button>}</td></tr>)}</Table>:<Empty text="This school has no student counts yet."/>}
    </Card>}
  </>;
}

export function Billing({data,countryName,actions,run,show}:{data:Item;countryName:MarketName;actions:Actions;run:Run;show:Show}) {
  const [tab,setTab]=useState('Invoices');
  const [search,setSearch]=useState('');
  const operator=data.actor.operator;
  const tabs=operator?['Invoices','Payments','Approvals']:['Invoices'];
  const totals=amountGroups(data.invoices.map((row:Item)=>({...row,balance:Number(row.amount)-Number(row.allocated)})),'balance');
  const school=(key:string)=>data.tenants.find((row:Item)=>row.id===key);
  const rows=data.invoices.filter((row:Item)=>(row.number+' '+(school(row.tenant_id)?.name||'')).toLowerCase().includes(search.toLowerCase()));
  function viewInvoice(row:Item) {
    show({title:row.number,description:(school(row.tenant_id)?.name||'School')+' · '+countryName(row.country),
      detail:<div className="detail-grid">
        <Name label="Invoice issuer">{row.snapshot.issuer||'—'}</Name><Name label="Due date">{date(row.due_on)}</Name>
        {row.snapshot.lines?.map((line:Item,index:number)=><Name key={index} label={line.label}>{currency(line.amount,row.currency)}</Name>)}
        <Name label="Tax">{currency(row.snapshot.tax||0,row.currency)}</Name><Name label="Total">{currency(row.amount,row.currency)}</Name>
        <Name label="Paid">{currency(row.allocated,row.currency)}</Name><Name label="Balance">{currency(Number(row.amount)-Number(row.allocated),row.currency)}</Name>
      </div>,cancel:'Close'});
  }
  return <><Heading name="Billing" sub="Manage agreements, invoices, and collections in their original currencies.">
    <Export onClick={()=>download('school-invoices.csv',[['Invoice','School','Country','Currency','Total minor units','Paid minor units','Status'],...rows.map((row:Item)=>[row.number,school(row.tenant_id)?.name||'',row.country,row.currency,row.amount,row.allocated,row.state])])}/>
  </Heading><div className="currency-grid">{totals.map(([code,amount])=><div key={code} className="card money-card"><span className="metric-icon mint"><ReceiptText size={18}/></span><span><small>{code} receivables</small><strong>{currency(amount,code)}</strong></span></div>)}</div>
    <div className="tabs">{tabs.map(name=><button key={name} className={'tab '+(tab===name?'selected':'')} onClick={()=>setTab(name)}>{name}</button>)}</div>
    {tab==='Invoices'&&<section className="card"><div className="table-tools"><SearchField value={search} onChange={setSearch} placeholder="Search invoices…"/></div>
      {rows.length?<Table head={['Invoice','Country','Due','Amount','Status','']}>{rows.map((row:Item)=><tr key={row.id}>
        <td><button className="record" onClick={()=>viewInvoice(row)}><span className="metric-icon mint"><ReceiptText size={16}/></span><span><strong>{row.number}</strong><small>{school(row.tenant_id)?.name||'School'}</small></span></button></td>
        <td><Country code={row.country} name={countryName(row.country)}/></td><td>{date(row.due_on)}</td><td className="numeric">{currency(row.amount,row.currency)} <small>{row.currency}</small></td><td><Badge value={row.state}/></td>
        <td><div className="inline-tools">{operator?<button className="button secondary small" disabled={!school(row.tenant_id)} onClick={()=>actions.approval(school(row.tenant_id),row)}>Finance action</button>:
          row.state!=='paid'&&<><button className="button secondary small" onClick={()=>actions.transfer(row)}>Report transfer</button><button className="button primary small" onClick={()=>actions.pay(row)}>Pay</button></>}
          <Go label={'Open invoice '+row.number} onClick={()=>viewInvoice(row)}/></div></td>
      </tr>)}</Table>:<Empty text="No invoices match this view."/>}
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

export function Support({data,countryName,actions,ticketId,run,show}:{data:Item;countryName:MarketName;actions:Actions;ticketId?:string;run:Run;show:Show}) {
  const [search,setSearch]=useState('');
  const [ticketState,setTicketState]=useState('all');
  const [detail,setDetail]=useState<Item>();
  const [error,setError]=useState('');
  const refresh=()=>api('/v1/tickets/'+ticketId).then(setDetail).catch(e=>setError(e.message));
  useEffect(()=>{
    if(!ticketId)return;
    let current=true;
    api('/v1/tickets/'+ticketId).then(value=>{if(current){setDetail(value);setError('');}}).catch(e=>{if(current)setError(e.message);});
    return ()=>{current=false;};
  },[ticketId]);
  const item=data.tickets.find((row:Item)=>row.id===ticketId);
  const operator=data.actor.operator;
  if(ticketId) return <><Link href="/support" className="back"><ArrowLeft size={16}/>Support</Link>
    {!item?<Empty text="This ticket is outside the selected account."/>:<>
      <Heading name={item.title} sub={countryName(item.country)+' · Opened '+date(item.created_at)}>
        <Badge value={item.state}/>{operator&&<button className="button secondary" onClick={()=>show({
          title:'Update support ticket',fields:[{name:'state',label:'Status',value:item.state,options:['open','in_progress','resolved'].map(value=>({value,label:title(value)}))},
            {name:'owner',label:'Assigned staff member',value:item.owner||data.actor.email},
            {name:'priority',label:'Priority',value:item.priority,options:['normal','high','urgent'].map(value=>({value,label:title(value)}))}],
          onSubmit:async values=>{await run('/v1/tickets/'+item.id+'/update',values,'Support ticket updated.');await refresh();},
        })}>Update ticket</button>}</Heading>
      <Card name="Conversation" tools={<Badge value={item.priority}/>}>
        {error&&<p className="error padded">{error}</p>}{detail && detail.ticket.id===item.id&&<div className="thread">{detail.messages.map((message:Item)=><article key={message.id} className={message.internal?'private-note':''}>
          <div><strong>{message.author}</strong><small>{date(message.created_at)}{message.internal?' · Internal note':''}</small></div><p className="preserve">{message.body}</p>
        </article>)}{detail.attachments.map((file:Item)=><a href={'/api/v1/attachments/'+file.id} key={file.id}>{file.filename}</a>)}</div>}
        <div className="card-footer"><button className="button primary" onClick={()=>show({title:'Reply to ticket',fields:[
          {name:'body',label:'Message',type:'textarea',full:true,required:true},...(operator?[{name:'internal',label:'Internal note',type:'checkbox'}]:[])],
          onSubmit:async values=>{await run('/v1/tickets/'+item.id+'/reply',values,'Reply added.');await refresh();},
        })}>Reply</button>
        <label className="button secondary upload"><Upload size={15}/>Attach file<input type="file" accept=".pdf,.png,.jpg,.jpeg" onChange={async event=>{
          const file=event.target.files?.[0]; if(!file)return;
          setError('');
          if(file.size>2*1024*1024){setError('Files must be 2 MB or smaller.');return;}
          try{
            const encoded=await new Promise<string>((resolve,reject)=>{const reader=new FileReader();reader.onload=()=>resolve(String(reader.result).split(',')[1]);reader.onerror=reject;reader.readAsDataURL(file);});
            await run('/v1/tickets/'+item.id+'/attachment',{filename:file.name,type:file.type,data:encoded},'Attachment uploaded.');
            await refresh();
          }catch(e){setError((e as Error).message);}
        }}/></label></div>
      </Card>
    </>}
  </>;
  const rows=data.tickets.filter((item:Item)=>(ticketState==='all'||ticketState===item.state)&&item.title.toLowerCase().includes(search.toLowerCase()));
  return <><Heading name="Support" sub="Track school requests, assignments, and response deadlines."><button className="button primary" disabled={!data.tenants.length} onClick={actions.createTicket}><Plus size={17}/>New ticket</button></Heading>
    <section className="card"><div className="table-tools"><SearchField value={search} onChange={setSearch} placeholder="Search tickets…"/><select aria-label="Ticket status" value={ticketState} onChange={e=>setTicketState(e.target.value)}><option value="all">All statuses</option>{['open','in_progress','resolved'].map(value=><option key={value} value={value}>{title(value)}</option>)}</select></div>
    {rows.length?<Table head={['Ticket','Country','Priority','Owner','Response due','Status','']}>{rows.map((item:Item)=><tr key={item.id}><td>
      <Link className="record" href={'/support/'+item.id}><span className="metric-icon mint"><Headphones size={16}/></span><span><strong>{item.title}</strong><small>{data.tenants.find((row:Item)=>row.id===item.tenant_id)?.name||'School support'}</small></span></Link></td>
      <td><Country code={item.country} name={countryName(item.country)}/></td><td><Badge value={item.priority}/></td><td>{item.owner||'Unassigned'}</td><td>{date(item.due_at)}</td><td><Badge value={item.state}/></td><td><Link href={'/support/'+item.id} className="icon-button" aria-label={'Open '+item.title}><ChevronRight size={17}/></Link></td>
    </tr>)}</Table>:<Empty text="No tickets match these filters."/>}</section>
  </>;
}

export function Integrations({data,countryName,run}:{data:Item;countryName:MarketName;run:Run}) {
  const [error,setError]=useState('');
  return <><Heading name="Integrations" sub="Track the dedicated SMS deployment and delivery queue for each country."/>
    <div className="market-grid">{data.deployments.map((item:Item)=>{
      const schoolIds=new Set(data.tenants.filter((school:Item)=>school.country===item.country).map((school:Item)=>school.id));
      const modules=data.grants.filter((grant:Item)=>schoolIds.has(grant.tenant_id)&&grant.enabled);
      return <section className="card country-card" key={item.id}><div className="country-card-top"><span className="metric-icon mint"><Server size={21}/></span><div><h2>{item.label}</h2><p>{countryName(item.country)} · {item.region}</p></div></div>
        <div className="country-details"><Name label="Deployment ID">{item.id}</Name><Name label="Tenant assignments">{schoolIds.size}</Name>
          <Name label="Module grants">{modules.length}</Name><Name label="Provisioning failures">{modules.filter((row:Item)=>row.readiness==='failed').length}</Name></div></section>;
    })}</div>
    <div className="stack-section"><Card name="Delivery and exceptions" sub="Review failed deliveries and requeue them after the issue is resolved.">
      {error&&<p className="error padded">{error}</p>}{data.jobs.some((j:Item)=>j.state!=='delivered')?<Table head={['Job','Country','Topic','Attempts','State','']}>
        {data.jobs.filter((j:Item)=>j.state!=='delivered').map((j:Item)=><tr key={j.id}><td>{title(j.kind)}</td><td><Country code={j.country} name={countryName(j.country)}/></td><td>{j.topic}</td><td>{j.attempts}</td><td><Badge value={j.state}/></td><td>{j.state==='failed'&&<button className="button secondary small" onClick={()=>{setError('');void run('/v1/jobs/'+j.id,{},'Delivery requeued.').catch(e=>setError(e.message));}}><RefreshCw size={14}/>Replay</button>}</td></tr>)}
      </Table>:<Empty text="No failed deliveries or unresolved background tasks."/>}
    </Card></div>
  </>;
}

export function Reports({country,countryName}:{country:string;countryName:MarketName}) {
  const [report,setReport]=useState<Item>();
  const [error,setError]=useState('');
  useEffect(()=>{
    let current=true;
    api('/v1/reports'+(country?'?country='+country:'')).then(value=>{if(current){setReport(value);setError('');}}).catch(e=>{if(current)setError(e.message);});
    return ()=>{current=false;};
  },[country]);
  const finance:Item[]=report?.finance||[];
  const operations:Item[]=report?.operations||[];
  const adjustments:Item[]=report?.adjustments||[];
  const totals=amountGroups(finance.map(row=>({...row,amount:row.receivables})));
  return <><Heading name="Reports" sub="See country performance and consolidated financial totals by currency.">
    <Export onClick={()=>download('financial-report.csv',[['Country','Currency','Invoiced minor units','Applied minor units','Receivables minor units','Overdue invoices'],...finance.map(row=>[row.country,row.currency,row.billed,row.applied,row.receivables,row.overdue])])}/>
  </Heading>
    {error&&<p className="error">{error}</p>}
    <div className="currency-grid">{totals.map(([code,amount])=><div className="card money-card" key={code}><span className="metric-icon mint"><Activity size={19}/></span><span><small>{code} total receivables</small><strong>{currency(amount,code)}</strong></span></div>)}</div>
    <Card name="Operations by country"><Table head={['Country','Schools','Active','Applications to review','Open tickets','Overdue tickets','Modules ready']}>
      {operations.map(row=><tr key={row.country}><td><Country code={row.country} name={countryName(row.country)}/></td><td>{row.schools}</td><td>{row.active}</td><td>{row.review}</td><td>{row.tickets}</td><td>{row.overdue}</td><td>{row.ready}</td></tr>)}
    </Table></Card><div className="stack-section"><Card name="Financial totals" sub="Amounts are reported in the original invoice currency.">
      {finance.length?<Table head={['Country','Currency','Invoiced','Applied to invoices','Receivables','Overdue']}>{finance.map(row=><tr key={row.country+row.currency}><td><Country code={row.country} name={countryName(row.country)}/></td><td>{row.currency}</td><td>{currency(row.billed,row.currency)}</td><td>{currency(row.applied,row.currency)}</td><td>{currency(row.receivables,row.currency)}</td><td>{row.overdue}</td></tr>)}</Table>:<Empty text="No financial records in this view."/>}
    </Card></div>
    {!!adjustments.length&&<div className="stack-section"><Card name="Credits, refunds, and reversals"><Table head={['Country','Currency','Type','Total']}>
      {adjustments.map(row=><tr key={row.country+row.currency+row.kind}><td><Country code={row.country} name={countryName(row.country)}/></td><td>{row.currency}</td><td>{title(row.kind)}</td><td>{currency(row.amount,row.currency)}</td></tr>)}
    </Table></Card></div>}
  </>;
}

export function Settings({data,run,actions}:{data:Item;run:Run;actions:Actions}) {
  const [error,setError]=useState('');
  return <><Heading name="Settings" sub="Configure operating policies and staff access.">
    {data.actor.owner&&<button className="button primary" onClick={actions.staff}><Plus size={17}/>Grant staff access</button>}
  </Heading><div className="overview-grid"><Card name="Approval policy" sub="Choose who can complete sensitive finance and access actions.">
    <form className="padded settings-form" onSubmit={event=>{event.preventDefault();setError('');void run('/v1/controls',{key:'approvals',value:new FormData(event.currentTarget).get('value')},'Approval policy updated.').catch(e=>setError(e.message));}}>
      <Control field={{name:'value',label:'Approval mode',value:data.controls.approvals,options:[{value:'two_person',label:'Two-person approval'},{value:'direct',label:'Authorized staff act directly'},{value:'owner',label:'Owner-only approval'}]}}/>
      {data.actor.owner&&<button className="button primary">Save approval policy</button>}
    </form>
  </Card><Card name="SMS outage policy" sub="Set how long existing sessions can use a cached access decision.">
    <form className="padded settings-form" onSubmit={event=>{event.preventDefault();setError('');void run('/v1/controls',{key:'outage',value:new FormData(event.currentTarget).get('value')},'Outage policy updated.').catch(e=>setError(e.message));}}>
      <Control field={{name:'value',label:'Verification mode',value:data.controls.outage,options:[{value:'live',label:'Live verification only'},{value:'short',label:'Cache up to 60 seconds'},{value:'long',label:'Cache up to 15 minutes'}]}}/>
      {data.actor.owner&&<button className="button primary">Save outage policy</button>}
    </form>
  </Card></div>{error&&<p className="error">{error}</p>}</>;
}
