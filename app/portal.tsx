'use client';
import { useCallback, useEffect, useState, type ReactNode } from 'react';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import Link from 'next/link';
import { Activity, ArrowRight, ArrowUpRight, Bell, Building2, Check, ChevronDown, ChevronRight, CircleCheck, ClipboardList, CreditCard, Globe2, Headphones, LayoutDashboard, Menu, Plus, ReceiptText, Server, Settings2, ShieldCheck, SquareChartGantt, Users, Webhook, X } from 'lucide-react';
import { actions } from './actions';
import { useBrand } from './branding';
import { api, Avatar, Badge, Brand, Country, date, download, Empty, Export, flag, Go, LinkButton, Modal, SearchField, Table, title, type Item, type ModalData } from './components';
import { ApplicantWorkspace } from './applicant-workspace';
import { Apply, ApplicationStatus, Confirm, InterswitchCheckout, PublicShell, SignIn } from './public';
import { Billing, Reports, SchoolDetails, Settings, Support } from './views';
import { CountriesPage,HostingPage,IntegrationsPage,PaymentRoutingPage } from './admin-pages';
import { ProviderEditor } from './provider-editor';
import { HealthCard,Settlements,SupportRouting } from './pilot-operations';
import { TeamPage } from './team-page';

const navigation=[
  {label:'Overview',href:'/',icon:LayoutDashboard},
  {label:'Applications',href:'/applications',icon:ClipboardList},
  {label:'Schools',href:'/schools',icon:Building2},
  {label:'Billing',href:'/billing',icon:ReceiptText},
  {label:'Support',href:'/support',icon:Headphones},
  {label:'Countries',href:'/countries',icon:Globe2},
  {label:'Payment routing',href:'/payment-routing',icon:CreditCard},
  {label:'Hosting',href:'/hosting',icon:Server},
  {label:'Integrations',href:'/integrations',icon:Webhook},
  {label:'Reports',href:'/reports',icon:SquareChartGantt},
  {label:'Company staff',href:'/staff',icon:Users},
  {label:'Settings',href:'/settings',icon:Settings2},
];
const names:Record<string,string>={
  '/settlements':'Settlements','/':'Overview','/applications':'Applications','/schools':'Schools','/billing':'Billing','/support':'Support',
  '/countries':'Countries','/payment-routing':'Payment routing','/hosting':'Hosting','/integrations':'Integrations','/reports':'Reports','/staff':'Company staff','/settings':'Settings',
};
function PageHead({heading,body,children}:{heading:string;body:string;children?:ReactNode}) {
  return <div className="page-head"><div><h1>{heading}</h1><p>{body}</p></div>{children&&<div className="page-actions">{children}</div>}</div>;
}
function CardHead({title,description,children}:{title:string;description?:string;children?:ReactNode}) {
  return <div className="card-head"><div><h2>{title}</h2>{description&&<p>{description}</p>}</div>{children}</div>;
}
function brandName(email:string) {
  return email==='operator@example.test'?'Operations admin':email==='nigeria@example.test'?'Nigeria operator':email==='school1@example.test'?'School administrator':email.split('@')[0];
}
function relative(value:string) {
  const hours=Math.max(0,Math.floor((Date.now()-new Date(value).getTime())/3600000));
  return hours===0?'Just now':hours<24?hours+'h ago':Math.floor(hours/24)+'d ago';
}
type Actions=ReturnType<typeof actions>;

export default function Portal() {
  const pathname=usePathname();
  const query=useSearchParams();
  const router=useRouter();
  const [country,setCountry]=useState('');
  const [allCountries,setAllCountries]=useState<Item[]>([]);
  const [data,setData]=useState<Item>();
  const [error,setError]=useState('');
  const [status,setStatus]=useState(0);
  const [modal,setModal]=useState<ModalData>();
  const [toast,setToast]=useState('');
  const [mobile,setMobile]=useState(false);
  const [profile,setProfile]=useState(false);
  const [notifications,setNotifications]=useState(false);
  const {setScope}=useBrand();
  useEffect(()=>{setScope(country||'global');},[country,setScope]);
  const publicRoute=['/onboarding','/apply','/application-status','/sign-in','/verify','/invite','/checkout-return','/application-update','/checkout-interswitch'].includes(pathname);
  const reload=useCallback(async (market?:string)=>{
    const result=await api('/v1/dashboard'+(market?'?country='+market:''));
    if(!market)setAllCountries(result.countries);
    setData(result);setError('');
  },[]);
  useEffect(()=>{
    if(publicRoute){setData(undefined);setError('');setStatus(0);setProfile(false);setModal(undefined);return;}
    reload(country).catch(e=>{if(e.status===403&&e.message==='Applicant workspace only.'){router.replace('/onboarding');return;}setError(e.message);setStatus(e.status||0);});
  },[country,publicRoute,reload]);
  useEffect(()=>{
    if(!toast)return;
    const timeout=setTimeout(()=>setToast(''),4300);
    return ()=>clearTimeout(timeout);
  },[toast]);
  async function run(path:string,body:unknown,message?:string) {
    const result=await api(path,body);
    try{await reload(country);}catch(e){setToast('Saved. Refresh to see the updated records.');return result;}
    if(message)setToast(message);
    return result;
  }
  async function role(role:string) {
    try {await api('/auth/demo',{role});setCountry('');await reload('');setProfile(false);router.push('/');}
    catch(e){setToast((e as Error).message);}
  }
  if(pathname==='/apply')return <Apply key={query.get('draft')||''} draftToken={query.get('draft')||''}/>;
  if(pathname==='/application-status')return <ApplicationStatus token={query.get('token')||''}/>;
  if(pathname==='/sign-in')return <SignIn continuation={query.get('return')||'/'} problem={query.get('problem')||''}/>;
  if(pathname==='/checkout-interswitch')return <InterswitchCheckout route={query.get('route')||''} reference={query.get('reference')||''}/>;
  if(pathname==='/onboarding'||pathname==='/application-update')return <ApplicantWorkspace key={query.toString()} access={query.get('access')||''} initial={query.get('application')||''}/>;
  if(pathname==='/verify'||pathname==='/invite'||pathname==='/checkout-return')return <Confirm kind={pathname.slice(1) as 'verify'|'invite'|'checkout-return'} token={query.get('token')||''}
    resume={{route:query.get('route')||'',reference:query.get('reference')||'',transaction:query.get('transaction_id')||undefined}}/>;
  if(!data && !error)return <main className="loading"><span className="spinner"/>Loading SchoolOps…</main>;
  if(!data && status===401)return <SignIn continuation={pathname+location.search}/>;
  if(!data)return <PublicShell><section className="apply-box compact"><Empty text={error}/><button className="button secondary" onClick={()=>window.location.reload()}>Try again</button></section></PublicShell>;
  const controls=actions(data,run,setModal);
  const section='/'+(pathname.split('/')[1]||'');
  const operator=data.actor.operator;
  const currentTenant=data.tenants.find((school:Item)=>school.id===pathname.split('/')[2]);
  const labels:Item[]=allCountries.length?allCountries:data.countries;
  const menu=operator?navigation.filter(item=>!['/payment-routing','/staff'].includes(item.href)||data.actor.owner):navigation.filter(item=>['/','/schools','/billing','/support'].includes(item.href));
  const pending=data.applications.filter((r:Item)=>['submitted','needs_info'].includes(r.status));
  const active=data.tenants.filter((t:Item)=>t.effectiveStatus==='active');
  const openTickets=data.tickets.filter((r:Item)=>r.state!=='resolved');
  const countryName=(code:string)=>labels.find(m=>m.code===code)?.name||code;
  const exports=()=>download('schools'+(country?'-'+country.toLowerCase():'')+'.csv',[
    ['School','Country','Status','City','Created'],...data.tenants.map((t:Item)=>[t.name,t.country,t.effectiveStatus,t.profile?.city||'',date(t.created_at)]),
  ]);
  let view:ReactNode;
  if(section==='/')view=operator?<Overview {...{data,pending,active,openTickets,countryName,controls,exports,router}} selectCountry={setCountry}/>:
    <><PageHead heading="School overview" body="Manage your school account, invoices, and support."/><div className="card"><CardHead title="Your schools"/>{!data.tenants.length?<Empty text="Accept a school invitation to see your account here."/>:data.tenants.map((school:Item)=><Link className="school-link" key={school.id} href={'/schools/'+school.id}><Avatar name={school.name} country={school.country}/><span><strong>{school.name}</strong><small>{countryName(school.country)}</small></span><Badge value={school.effectiveStatus}/><ChevronRight size={18}/></Link>)}</div></>;
  else if(section==='/applications'&&operator)view=<><PageHead heading="Applications" body="Review and track school applications across your countries."><Link className="button primary" href="/apply"><Plus size={17}/>New application</Link></PageHead><Applications data={data.applications} countryName={countryName} onOpen={controls.application}/></>;
  else if(section==='/schools'&&pathname.split('/')[3]==='team')view=<TeamPage key={pathname} data={data} tenant={pathname.split('/')[2]} run={run} show={setModal}/>;
  else if(section==='/schools')view=pathname.split('/')[2]?(currentTenant?<SchoolDetails tenant={currentTenant} data={data} actions={controls} countryName={countryName}/>:<Empty text="No school found in the selected country."/>):
    <><PageHead heading={operator?'Schools':'My schools'} body={operator?'Manage school accounts, campuses, and activation.':'Manage your school profile and contacts.'}><Export onClick={exports}/>{data.actor.owner&&<button className="button primary" onClick={controls.group}><Plus size={17}/>Link school group</button>}</PageHead>
      <Schools schools={data.tenants} countryName={countryName} groups={data.groups}/></>;
  else if(section==='/settlements'&&operator)view=<Settlements data={data} show={setModal}/>;
  else if(pathname==='/support/routing'&&operator)view=<SupportRouting data={data} show={setModal}/>;
  else if(section==='/billing')view=<Billing {...{data,countryName,run}} actions={controls} show={setModal}/>;
  else if(section==='/support')view=<Support {...{data,country,countryName,run}} actions={controls} ticketId={pathname.split('/')[2]} show={setModal}/>;
  else if(section==='/countries'&&operator)view=<CountriesPage data={data} code={pathname.split('/')[2]} run={run}/>;
  else if(section==='/integrations'&&operator)view=<>{data.actor.owner&&<HealthCard/>}<IntegrationsPage {...{data,country,run}} path={pathname.split('/').slice(2)}/></>;
  else if(section==='/hosting'&&operator)view=<HostingPage {...{data,country,run}} path={pathname.split('/').slice(2)}/>;
  else if(section==='/payment-routing'&&data.actor.owner)view=<PaymentRoutingPage data={{...data,countries:labels}} country={query.get('country')||country} run={run} initialTab={query.get('tab')||undefined} preferredAccount={query.get('account')||undefined} path={pathname.split('/').slice(2)}/>;
  else if(section==='/reports'&&operator)view=<Reports {...{country,countryName}}/>;
  else if(section==='/staff'&&data.actor.owner)view=<TeamPage data={{...data,countries:labels}} run={run} show={setModal}/>;
  else if(section==='/settings'&&operator&&pathname.split('/')[2]==='providers'&&pathname.split('/')[3])view=<ProviderEditor data={{...data,countries:labels}} identifier={pathname.split('/')[3]} channel={pathname.split('/')[4]} run={run}/>;
  else if(section==='/settings'&&operator)view=<Settings {...{data,run}} show={setModal} initialTab={query.get('tab')||undefined}/>;
  else view=<Empty text="This page is outside your account scope."/>;
  return <div className="shell">
    {mobile&&<button className="mobile-scrim" aria-label="Close navigation" onClick={()=>setMobile(false)}/>}
    <aside className={'sidebar '+(mobile?'mobile-visible':'')}><Link href="/" className="logo-link" onClick={()=>setMobile(false)}><Brand/></Link>
      <div className="workspace-label">{operator?'OPERATIONS WORKSPACE':'SCHOOL WORKSPACE'}</div>
      <nav aria-label="Main navigation">{menu.map((item,index)=><Link key={item.href} href={item.href} className={'nav-link '+(section===item.href?'selected ':'')+(index===5?'nav-break':'')} onClick={()=>setMobile(false)}>
        <item.icon size={18} strokeWidth={1.85}/><span>{item.label}</span>{item.href==='/applications'&&pending.length>0&&<span className="nav-count">{pending.length}</span>}
      </Link>)}</nav>
      <div className="sidebar-foot"><Link href={operator?'/support':'/support'} className="help"><Headphones size={17}/><span>Support desk</span><ArrowUpRight size={14}/></Link>
        <div className="user-wrap">
          {profile&&<div className="profile-menu">{data.actor.demo?<><p>Demo access</p>
            <button onClick={()=>void role('owner')}>Operations admin</button><button onClick={()=>void role('nigeria')}>Nigeria operator</button><button onClick={()=>void role('school')}>School administrator</button></>:<button onClick={()=>void api('/auth/logout',{}).then(result=>window.location.assign(result.logoutUrl||'/'))}>Sign out</button>}</div>}
          <button className="user-button" aria-expanded={profile} onClick={()=>setProfile(!profile)}><span className="user-avatar">{brandName(data.actor.email).slice(0,2).toUpperCase()}</span><span><strong>{brandName(data.actor.email)}</strong><small>{operator?'Company portal':'School portal'}</small></span><ChevronDown size={14}/></button>
        </div></div>
    </aside>
    <div className="workspace"><header className="topbar"><div className="crumb"><button className="icon-button mobile-toggle" aria-label="Open navigation" onClick={()=>setMobile(true)}><Menu size={21}/></button><span>Workspace</span><ChevronRight size={14}/><strong>{names[section]||'Portal'}</strong></div>
      <div className="top-actions"><label className="market-select"><Globe2 size={15}/><select aria-label="Filter by country" value={country} onChange={event=>setCountry(event.target.value)}><option value="">All countries</option>{labels.map(c=><option key={c.code} value={c.code}>{flag(c.code)} {c.name}</option>)}</select><ChevronDown size={14}/></label>
        <div className="notification-wrap"><button className="icon-button bell" aria-label="Notifications" aria-expanded={notifications} onClick={()=>setNotifications(!notifications)}><Bell size={19}/>{Boolean(pending.length)&&<span/>}</button>
          {notifications&&<div className="notifications"><h3>Notifications</h3>{pending.length?<Link onClick={()=>setNotifications(false)} href="/applications">{pending.length} applications need review <ArrowRight size={15}/></Link>:<p>You’re all caught up.</p>}</div>}
        </div></div></header>
    <main className="content">{error&&<p className="error">{error}</p>}{view}</main></div>
    {modal&&<Modal data={modal} onClose={()=>setModal(undefined)}/>}
    {toast&&<div className="toast" role="status"><CircleCheck size={21}/>{toast}<button className="icon-button" aria-label="Dismiss notification" onClick={()=>setToast('')}><X size={17}/></button></div>}
  </div>;
}

function Overview({data,pending,active,openTickets,countryName,controls,exports,router,selectCountry}:{
  data:Item;pending:Item[];active:Item[];openTickets:Item[];countryName:(code:string)=>string;controls:Actions;exports:()=>void;router:ReturnType<typeof useRouter>;selectCountry:(code:string)=>void;
}) {
  const statistics=[
    {title:'Total schools',count:data.tenants.length,caption:'Across your selected markets',icon:Building2,tone:'mint',href:'/schools'},
    {title:'Applications to review',count:pending.length,caption:'Waiting for a decision',icon:ClipboardList,tone:'gold',href:'/applications'},
    {title:'Active schools',count:active.length,caption:'With active subscriptions',icon:CircleCheck,tone:'violet',href:'/schools'},
    {title:'Open support tickets',count:openTickets.length,caption:openTickets.filter(t=>t.priority!=='normal').length+' high priority',icon:Headphones,tone:'blue',href:'/support'},
  ];
  const statuses=[{id:'active',name:'Active',tone:'active'},{id:'trialing',name:'Trial',tone:'trial'},{id:'grace',name:'Grace period',tone:'grace'},{id:'suspended',name:'Suspended',tone:'suspended'},{id:'pending',name:'Pending',tone:'pending'},{id:'expired',name:'Expired',tone:'suspended'},{id:'archived',name:'Archived',tone:'pending'}]
    .map(x=>({...x,count:data.tenants.filter((t:Item)=>t.effectiveStatus===x.id).length}));
  return <>
    <PageHead heading="Operations overview" body="Manage school onboarding, billing, and support across your markets."><Export onClick={exports}/><Link className="button primary" href="/apply"><Plus size={17}/>New application</Link></PageHead>
    <div className="stats">{statistics.map(item=><Link className="stat card" href={item.href} key={item.title}><div className="stat-top"><span className={'metric-icon '+item.tone}><item.icon size={19}/></span><ArrowUpRight className="stat-arrow" size={16}/></div><p>{item.title}</p><strong>{item.count.toLocaleString()}</strong><small>{item.caption}</small></Link>)}</div>
    <div className="overview-grid">
      <section className="card market-card"><CardHead title="Markets" description="Country onboarding and SMS deployments"><LinkButton onClick={()=>router.push('/countries')}>Manage countries</LinkButton></CardHead>
        {!data.countries.length?<Empty/>:data.countries.map((market:Item)=>{
          const placement=data.deployments.find((x:Item)=>x.country===market.code);
          const total=data.tenants.filter((school:Item)=>school.country===market.code).length;
          return <button key={market.code} className="market-row" onClick={()=>selectCountry(market.code)}><span className="market-flag" aria-hidden="true">{flag(market.code)}</span><span className="market-name"><strong>{market.name}</strong><small>{placement?.label||'Deployment unassigned'}</small></span><span className="market-count"><strong>{total}</strong><small>{total===1?'school':'schools'}</small></span><Badge value={market.state}/><ChevronRight size={16}/></button>;
        })}
      </section>
      <section className="card distribution"><CardHead title="School status" description="Access across your selected markets"><span className="status-icon"><Activity size={18}/></span></CardHead>
        <div className="bar" aria-label="School status distribution">{statuses.filter(s=>s.count>0).map(s=><div key={s.id} style={{flex:s.count}} className={s.tone} title={s.name+': '+s.count}/>)}</div>
        <div className="legend">{(statuses.filter(s=>s.count>0).length?statuses.filter(s=>s.count>0):statuses.slice(0,4)).map(s=><div key={s.id}><span className={'legend-dot '+s.tone}/><span>{s.name}</span><strong>{s.count}</strong></div>)}</div>
      </section>
    </div>
    <div className="overview-bottom">
      <section className="card"><CardHead title="Applications to review" description="Schools waiting for your team"><LinkButton onClick={()=>router.push('/applications')}>View all</LinkButton></CardHead>
        {!pending.length?<Empty text="No applications waiting for review."/>:<ApplicationRows rows={pending.slice(0,5)} countryName={countryName} onOpen={controls.application} compact/>}
      </section>
      <section className="card activity-card"><CardHead title="Recent activity" description="Updates across your markets"/>
        {!data.activity.length?<Empty/>:<ul className="timeline">{data.activity.slice(0,5).map((event:Item)=><li key={event.id}><span className={'timeline-icon '+(event.kind.includes('application')?'gold':'mint')}>{event.kind.includes('application')?<ClipboardList size={15}/>:event.kind.includes('support')?<Headphones size={15}/>:<Check size={15}/>}</span>
          <span><strong>{event.detail}</strong><small>{event.country?countryName(event.country)+' · ':''}{relative(event.created_at)}</small></span>
        </li>)}</ul>}
      </section>
    </div>
  </>;
}
function ApplicationRows({rows,countryName,onOpen,compact=false}:{rows:Item[];countryName:(code:string)=>string;onOpen:(row:Item)=>void;compact?:boolean}) {
  return <Table head={compact?['School','Country','Status','']:['School','Country','Status','Received','Assigned to','']}>{rows.map(row=><tr key={row.id}>
    <td><button className="record" onClick={()=>onOpen(row)}><Avatar name={row.name} country={row.country}/><span><strong>{row.name}</strong><small>{row.profile.city||row.email}</small></span></button></td>
    <td><Country code={row.country} name={countryName(row.country)}/></td><td><Badge value={row.status}/></td>
    {!compact&&<><td>{date(row.created_at)}</td><td>{row.owner||'Unassigned'}</td></>}<td><Go label={'Review '+row.name} onClick={()=>onOpen(row)}/></td>
  </tr>)}</Table>;
}
function Applications({data,countryName,onOpen}:{data:Item[];countryName:(code:string)=>string;onOpen:(row:Item)=>void}) {
  const [filter,setFilter]=useState('all');
  const [search,setSearch]=useState('');
  const rows=data.filter(row=>(filter==='all'||row.status===filter) && (row.name+' '+row.email).toLowerCase().includes(search.toLowerCase()));
  return <section className="card"><div className="table-tools"><SearchField value={search} onChange={setSearch} placeholder="Search applications…"/><select aria-label="Application status" value={filter} onChange={event=>setFilter(event.target.value)}><option value="all">All statuses</option>{['submitted','needs_info','unverified','approved','rejected','withdrawn'].map(state=><option key={state} value={state}>{title(state)}</option>)}</select></div>
    {rows.length?<ApplicationRows rows={rows} countryName={countryName} onOpen={onOpen}/>:<Empty text="No applications match these filters."/>}</section>;
}
function Schools({schools,countryName,groups}:{schools:Item[];countryName:(code:string)=>string;groups:Item[]}) {
  const [search,setSearch]=useState('');
  const [filter,setFilter]=useState('all');
  const rows=schools.filter(row=>(filter==='all'||row.effectiveStatus===filter) && (row.name+' '+(row.profile?.city||'')).toLowerCase().includes(search.toLowerCase()));
  return <section className="card"><div className="table-tools"><SearchField value={search} onChange={setSearch} placeholder="Search schools…"/><select aria-label="School status" value={filter} onChange={event=>setFilter(event.target.value)}><option value="all">All statuses</option>{['active','trialing','pending','grace','suspended','expired','archived'].map(state=><option key={state} value={state}>{title(state)}</option>)}</select></div>
    {rows.length?<Table head={['School','Country','Status','School group','Created','']}>{rows.map(row=><tr key={row.id}><td><Link href={'/schools/'+row.id} className="record"><Avatar name={row.name} country={row.country}/><span><strong>{row.name}</strong><small>{row.profile?.city||'School account'}</small></span></Link></td><td><Country code={row.country} name={countryName(row.country)}/></td><td><Badge value={row.effectiveStatus}/></td><td>{groups.find(g=>g.id===row.group_id)?.name||'—'}</td><td>{date(row.created_at)}</td><td><Link href={'/schools/'+row.id} className="icon-button" aria-label={'Open '+row.name}><ChevronRight size={17}/></Link></td></tr>)}</Table>:<Empty text="No schools match these filters."/>}</section>;
}
