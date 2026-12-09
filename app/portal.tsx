'use client';
import {LanguagePicker,useRegistrationLanguage} from './registration-language';
import {Skeleton,RouteSkeleton,routeShape} from './skeleton';
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import Link,{MarketContext,marketHref,useFilter} from './workspace-link';
import { Activity, ArrowRight, ArrowUpRight, Bell, BookOpen, Building2, Check, ChevronDown, ChevronRight, CircleCheck, ClipboardList, CreditCard, Globe2, Headphones, LayoutDashboard, Plus, ReceiptText, Server, Settings2, ShieldCheck, SquareChartGantt, Users, Webhook, X } from 'lucide-react';
import {useLoad} from './management-ui';
import {actions} from './actions';
import {useBrand} from './branding';
import {api,Avatar,Badge,Brand,Country,currency,date,download,Empty,Export,flag,Go,LinkButton,Modal,SearchField,Table,title,type Item,type ModalData} from './components';
import {exportRows,useDirectory} from './directory';
import { educationSectors,sectorName } from '../shared/education';
import {WorkspaceShell} from './workspace-shell';
import {PersonalProfile,ProfileMenu,StaffRecord} from './people';

import {PublicShell, LaunchStatus, PortalGuide, ManagementPage, ApplicantWorkspace, Apply, ApplicationStatus, Confirm, InterswitchCheckout, SignIn, Billing, SchoolDetails, Reports, Support, Settings, DocumentDesk, RequirementsPage, CountriesPage, HostingPage, IntegrationsPage, PaymentRoutingPage, McpAccessPage, SchoolIdentityPage, RegistrationGuide, RegistrationReview, RegistrationWorkspace, AdmissionSettings, AdmissionQueue, SchoolRegistrySettings, GeographicReport, ProviderEditor, HealthCard, Settlements, SupportRouting, TeamPage, WebhooksPage} from './portal-pages';

const navigation=[
  {label:'Overview',href:'/',icon:LayoutDashboard},
  {label:'Management',href:'/management',icon:ClipboardList},
  {label:'Applications',href:'/applications',icon:ClipboardList},
  {label:'Schools',href:'/schools',icon:Building2},
  {label:'Billing',href:'/billing',icon:ReceiptText},
  {label:'Support',href:'/support',icon:Headphones},
  {label:'Countries',href:'/countries',icon:Globe2},
  {label:'Payment routing',href:'/payment-routing',icon:CreditCard},
  {label:'Hosting',href:'/hosting',icon:Server},
  {label:'Integrations',href:'/integrations',icon:Webhook},
  {label:'Webhooks',href:'/webhooks',icon:Webhook},
  {label:'Reports',href:'/reports',icon:SquareChartGantt},
  {label:'Company staff',href:'/staff',icon:Users},
  {label:'Settings',href:'/settings',icon:Settings2},
  {label:'Portal guides',href:'/help',icon:BookOpen},
];
const names:Record<string,string>={
  '/management':'Management','/settlements':'Settlements','/':'Overview','/applications':'Applications','/schools':'Schools','/billing':'Billing','/support':'Support',
  '/profile':'My profile','/webhooks':'Webhooks','/countries':'Countries','/payment-routing':'Payment routing','/hosting':'Hosting','/integrations':'Integrations','/reports':'Reports','/help':'Portal guides','/staff':'Company staff','/settings':'Settings',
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
  const [country,setCountry]=useFilter('market','');
  const [allCountries,setAllCountries]=useState<Item[]>([]);
  const [data,setData]=useState<Item>();
  const [loadedScope,setLoadedScope]=useState('');
  const requestId=useRef(0);
  const [error,setError]=useState('');
  const [status,setStatus]=useState(0);
  const [modal,setModal]=useState<ModalData>();
  const [toast,setToast]=useState('');
  const [notifications,setNotifications]=useState(false);
  const {setScope,setSchool}=useBrand();
  useEffect(()=>{setScope(country||'global');},[country,setScope]);
  const onboarding=pathname==='/onboarding'||pathname.startsWith('/onboarding/');
  const publicRoute=onboarding||pathname.split('/')[1]==='registration'||['/apply','/application-status','/sign-in','/verify','/invite','/checkout-return','/application-update','/checkout-interswitch'].includes(pathname);
  const focusedSchool=pathname.startsWith('/schools/')?pathname.split('/')[2]:'';
  useEffect(()=>{
    const schools:Item[]=data?.tenants||[];
    const active=!publicRoute&&!data?.actor.operator&&loadedScope===JSON.stringify([country,focusedSchool])&&(focusedSchool?schools.find(t=>t.id===focusedSchool):schools.length===1?schools[0]:undefined);
    if(!active){setSchool(undefined);return;}
    const logos=active.brand_logos||{};
    setSchool({name:active.name,country:active.country,...active.appearance,light:logos.horizontalLight||logos.logoLight||logos.wordmark,dark:logos.horizontalDark||logos.logoDark||logos.wordmark,favicon:logos.favicon});
    return ()=>setSchool(undefined);
  },[data?.tenants,data?.actor.operator,publicRoute,country,focusedSchool,loadedScope,setSchool]);
  const reload=useCallback(async (market?:string)=>{
    const params=new URLSearchParams();if(market)params.set('country',market);if(focusedSchool)params.set('school',focusedSchool);
    const request=++requestId.current;
    const result=await api('/v1/dashboard?'+params).catch(e=>{if(request===requestId.current)throw e;});
    if(request!==requestId.current||!result)return;
    setLoadedScope(JSON.stringify([market||'',focusedSchool]));
    setAllCountries(result.marketOptions||result.countries);
    setData(result);setError('');
  },[focusedSchool]);
  useEffect(()=>{
    if(publicRoute){requestId.current++;setData(undefined);setError('');setStatus(0);setModal(undefined);return;}
    setError('');
    reload(country).catch(e=>{if(e.status===403&&e.message==='Applicant workspace only.'){router.replace('/onboarding');return;}setError(e.message);setStatus(e.status||0);});
    return ()=>{requestId.current++;};
  },[country,publicRoute,reload]);
  useEffect(()=>{
    if(!toast)return;
    const timeout=setTimeout(()=>setToast(''),4300);
    return ()=>clearTimeout(timeout);
  },[toast]);
  useEffect(()=>{
    if(pathname!=='/'||!data?.actor.operator)return;
    let active=true;
    const refresh=()=>{
      if(document.visibilityState!=='visible')return;
      api('/v1/operations-overview'+(country?'?country='+encodeURIComponent(country):''))
        .then(totals=>{if(active)setData(previous=>previous?{...previous,totals}:previous);}).catch(()=>{});
    };
    const timer=setInterval(refresh,30000);
    window.addEventListener('focus',refresh);
    return ()=>{active=false;clearInterval(timer);window.removeEventListener('focus',refresh);};
  },[pathname,country,data?.actor.operator]);
  async function run(path:string,body:unknown,message?:string) {
    const result=await api(path,body);
    try{await reload(country);}catch(e){setToast('Saved. Refresh to see the updated records.');return result;}
    if(message)setToast(message);
    return result;
  }
  async function role(role:string) {
    try {await api('/auth/demo',{role});setCountry('');await reload('');router.push('/');}
    catch(e){setToast((e as Error).message);}
  }
  if(pathname==='/registration/guide')return <RegistrationGuide/>;
  if(pathname.split('/')[1]==='registration')return <RegistrationWorkspace page={pathname.split('/')[2]||''}/>;
  if(pathname==='/apply')return <Apply key={query.get('draft')||''} draftToken={query.get('draft')||''}/>;
  if(pathname==='/application-status'&&!query.get('token'))return <ApplicantWorkspace access="" initial="" page=""/>;
  if(pathname==='/application-status')return <ApplicationStatus token={query.get('token')||''}/>;
  if(pathname==='/sign-in')return <SignIn continuation={query.get('return')||'/'} problem={query.get('problem')||''}/>;
  if(pathname==='/checkout-interswitch')return <InterswitchCheckout route={query.get('route')||''} reference={query.get('reference')||''}/>;
  if(onboarding||pathname==='/application-update')return <ApplicantWorkspace key={pathname+query.toString()} page={onboarding?pathname.slice('/onboarding/'.length):''} access={query.get('access')||''} initial={query.get('application')||''}/>;
  if(pathname==='/verify'||pathname==='/invite'||pathname==='/checkout-return')return <Confirm kind={pathname.slice(1) as 'verify'|'invite'|'checkout-return'} token={query.get('token')||''}
    resume={{route:query.get('route')||'',reference:query.get('reference')||'',transaction:query.get('transaction_id')||undefined}}/>;
  if(!data && !error)return <RouteSkeleton pathname={pathname}/>;
  if(!data && status===401)return <SignIn continuation={pathname+location.search}/>;
  if(!data)return <PublicShell><section className="apply-box compact"><Empty text={error}/><button className="button secondary" onClick={()=>window.location.reload()}>Try again</button></section></PublicShell>;
  const controls=actions(data,run,setModal);
  const section='/'+(pathname.split('/')[1]||'');
  const operator=data.actor.operator;
  const admissionsAccess=operator&&data.actor.memberships.some((m:Item)=>!m.tenant_id&&['owner','ops','finance'].includes(m.role));
  const currentTenant=data.tenants.find((school:Item)=>school.id===pathname.split('/')[2]);
  const labels:Item[]=allCountries.length?allCountries:data.countries;
  const roles=data.actor.memberships.filter((m:Item)=>!country||!m.country||m.country===country).map((m:Item)=>m.role);
  const operational=data.actor.owner||roles.includes('ops');
  const finance=operational||roles.includes('finance');
  const service=operational||roles.includes('support');
  const permissions:Record<string,boolean>=operator?{
    '/billing':finance,'/support':service,'/applications':operational||finance,'/countries':operational,'/hosting':operational,
    '/webhooks':operator,'/integrations':operational,'/staff':data.actor.owner,'/payment-routing':data.actor.owner,'/settings':operational,
  }:{'/':true,'/schools':true,'/help':true,'/management':roles.some((r:string)=>['school_admin','school_owner'].includes(r)),
    '/billing':roles.some((r:string)=>['school_owner','school_admin','school_billing'].includes(r)),
    '/support':roles.some((r:string)=>['school_owner','school_admin','school_support'].includes(r))};
  const applicationNav=finance&&!operational?'/applications/admissions':'/applications';
  const menu=navigation.filter(item=>permissions[item.href]??operator);
  const pending=data.reviewQueue;
  const countryName=(code:string)=>labels.find(m=>m.code===code)?.name||code;
  const exports=async()=>{
    try{
      const rows=await exportRows('schools',{country});
      download('schools'+(country?'-'+country.toLowerCase():'')+'.csv',[
        ['School','School ID','Country','Education system','Status','City','Created'],...rows.map(t=>[t.name,t.school_code,t.country,sectorName(t.education_sector),t.effectiveStatus,t.profile?.city||'',date(t.created_at)])]);
    }catch(e){setToast((e as Error).message);}
  };
  let view:ReactNode;
  if(loadedScope!==JSON.stringify([country,focusedSchool]))view=error?null:<Skeleton kind={routeShape(pathname)} label="Loading workspace data…"/>;
  else if(section==='/')view=operator?<Overview {...{data,pending,countryName,controls,exports,router}} selectCountry={setCountry}/>:
    <><PageHead heading="School overview" body="Manage your school account, invoices, and support."/>{data.tenants.map((school:Item)=>{
      const memberRoles=data.actor.memberships.filter((m:Item)=>m.tenant_id===school.id).map((m:Item)=>m.role);
      const manager=memberRoles.some((r:string)=>['school_owner','school_admin'].includes(r));
      const offered=data.agreements.some((a:Item)=>a.tenant_id===school.id&&a.state==='offered');
      return <section className="card padded admin-stack" key={school.id}><h2>{school.name}</h2><dl className="application-facts">
        <div><dt>School application</dt><dd>{school.application_id?'Approved':'Registered school'}</dd></div>
        <div><dt>Account activation</dt><dd><Badge value={school.effectiveStatus}/></dd></div></dl>
        {school.handoff&&<LaunchStatus record={school.handoff}/>}
        <div className="management-nav">{offered&&memberRoles.includes('school_owner')&&<Link href={'/schools/'+school.id+'?tab=agreements'}>Review your agreement</Link>}
        {manager&&<Link href={'/management/implementation?school='+school.id}>Open implementation checklist</Link>}
        {memberRoles.includes('school_owner')&&<Link href={'/schools/'+school.id+'/team'}>Invite school colleagues</Link>}
        {(manager||memberRoles.includes('school_billing'))&&<Link href="/billing">View invoices</Link>}
        {(manager||memberRoles.includes('school_support'))&&<Link href="/support">Contact support</Link>}</div></section>;
    })}<div className="card"><CardHead title="Your schools"/>{!data.tenants.length?<Empty text="Accept a school invitation to see your account here."/>:data.tenants.map((school:Item)=><Link className="school-link" key={school.id} href={'/schools/'+school.id}><Avatar name={school.name} country={school.country}/><span><strong>{school.name}</strong><small>{countryName(school.country)}</small></span><Badge value={school.effectiveStatus}/><ChevronRight size={18}/></Link>)}</div></>;
  else if((pathname==='/integrations/readiness'||pathname==='/settings/delivery-failures')&&operational)view=<AttentionQueue data={data} country={country} modules={section==='/integrations'}/>;
  else if(section==='/profile')view=<PersonalProfile key={data.actor.email} access={pathname==='/profile/access'} actor={data.actor} onSave={()=>reload(country)}/>;
  else if(section==='/webhooks'&&operator)view=<WebhooksPage key={pathname+country} parts={pathname.split('/').slice(2)} country={country} actor={data.actor}/>;
  else if(section==='/staff'&&pathname.split('/')[2]&&data.actor.owner)view=<StaffRecord key={pathname} memberId={pathname.split('/')[2]} self={data.actor.email}/>;
  else if(section==='/management')view=<ManagementPage area={pathname.split('/')[2]||''} data={data} country={country} show={setModal}/>;
  else if((section==='/schools'||section==='/applications'&&operator)&&pathname.split('/')[3]==='documents')view=<DocumentDesk key={pathname} id={pathname.split('/')[2]} school={section==='/schools'}/>;
  else if(pathname.startsWith('/applications/admissions/')&&operator)view=<RegistrationReview key={pathname} caseId={pathname.split('/')[3]} owner={data.actor.owner} market={country}/>;
  else if(pathname==='/applications/admissions')view=admissionsAccess?<AdmissionQueue key={country} scope={country} countries={data.countries} memberships={data.actor.memberships} owner={data.actor.owner}/>:<Empty text="Operations or finance access is required."/>;
  else if(section==='/applications'&&operator)view=<><PageHead heading="Applications" body="Review and track school applications across your countries.">{admissionsAccess&&<Link className="button secondary" href="/applications/admissions">Registration requests</Link>}<Link className="button primary" href={country?'/apply?country='+country:'/apply'}><Plus size={17}/>New application</Link></PageHead><Applications data={data} country={country} countryName={countryName} onOpen={controls.application}/></>;
  else if(section==='/schools'&&pathname.split('/')[3]==='identity'&&currentTenant)view=<SchoolIdentityPage key={currentTenant.id} tenant={currentTenant} onAppearance={()=>void reload(country)}/>;
  else if(section==='/schools'&&pathname.split('/')[3]==='team')view=<TeamPage key={pathname} data={data} tenant={pathname.split('/')[2]} run={run} show={setModal}/>;
  else if(section==='/schools')view=pathname.split('/')[2]?(currentTenant?<SchoolDetails tenant={currentTenant} data={data} actions={controls} countryName={countryName}/>:<Empty text="No school found in the selected country."/>):
    <><PageHead heading={operator?'Schools':'My schools'} body={operator?'Manage school accounts, campuses, and activation.':'Manage your school profile and contacts.'}><Export onClick={exports}/>{data.actor.owner&&<button className="button primary" onClick={controls.group}><Plus size={17}/>Link school group</button>}</PageHead>
      <Schools data={data} country={country} countryName={countryName} groups={data.groups}/></>;
  else if(section==='/settlements'&&operator)view=<Settlements key={country} scope={country} data={data} show={setModal}/>;
  else if(pathname==='/support/routing'&&operator)view=<SupportRouting data={data} show={setModal}/>;
  else if(section==='/billing')view=<Billing {...{data,country,countryName,run}} actions={controls} show={setModal}/>;
  else if(section==='/support')view=<Support {...{data,country,countryName,run}} actions={controls} ticketId={pathname.split('/')[2]} show={setModal}/>;
  else if(section==='/countries'&&operator&&pathname.split('/')[3]==='intake')view=<RequirementsPage key={pathname} country={pathname.split('/')[2]} sector={pathname.split('/')[4]||'k12'} owner={data.actor.owner}/>;
  else if(section==='/countries'&&operator)view=<CountriesPage data={data} code={pathname.split('/')[2]} run={run}/>;
  else if(pathname==='/integrations/mcp')view=data.actor.owner?<McpAccessPage/>:<Empty text="Company owner access is required to view MCP features and access."/>;
  else if(section==='/integrations'&&operator)view=<>{data.actor.owner&&<HealthCard/>}<IntegrationsPage {...{data,country,run}} path={pathname.split('/').slice(2)}/></>;
  else if(section==='/hosting'&&operator)view=<HostingPage {...{data,country,run}} path={pathname.split('/').slice(2)}/>;
  else if(section==='/payment-routing'&&data.actor.owner)view=<PaymentRoutingPage data={data} country={country||query.get('country')||''} run={run} initialTab={query.get('tab')||undefined} preferredAccount={query.get('account')||undefined} path={pathname.split('/').slice(2)}/>;
  else if(pathname==='/reports/geography'&&operator)view=<GeographicReport key={country} countries={labels} scope={country}/>;
  else if(section==='/reports'&&operator)view=<Reports email={data.actor.email} {...{country,countryName}}/>;
  else if(pathname==='/help')view=<><PageHead heading="Portal guides" body={operator?'Manage school applications and country operations.':'Manage your school workspace after approval.'}/><PortalGuide audience={operator?'operator':'school'} roles={data.actor.memberships.map((m:Item)=>m.role)}/></>;
  else if(section==='/staff'&&data.actor.owner)view=<TeamPage key={country} data={data} run={run} show={setModal}/>;
  else if(pathname==='/settings/admission')view=data.actor.owner?<AdmissionSettings key={country} marketScope={country}/>:<Empty text="Company owner access is required."/>;
  else if(pathname==='/settings/school-registry'&&data.actor.owner)view=<SchoolRegistrySettings/>;
  else if(section==='/settings'&&operator&&pathname.split('/')[2]==='providers'&&pathname.split('/')[3])view=<ProviderEditor key={country} data={data} identifier={pathname.split('/')[3]} channel={pathname.split('/')[4]} run={run}/>;
  else if(section==='/settings'&&operator)view=<Settings key={country} marketScope={country} {...{data,run}} show={setModal} initialTab={query.get('tab')||undefined}/>;
  else view=<Empty text="This page is outside your account scope."/>;
  return <MarketContext.Provider value={country}><WorkspaceShell home="/" label={operator?'OPERATIONS WORKSPACE':'SCHOOL WORKSPACE'} current={section==='/applications'?applicationNav:section} title={names[section]||'Portal'}
    links={menu.map((item,index)=>({...item,href:item.href==='/applications'?applicationNav:item.href,divider:index===5,count:item.href==='/applications'?data.totals.review:0}))}
    footer={permissions['/support']&&<Link href="/support" className="help"><Headphones size={17}/><span>Support desk</span><ArrowUpRight size={14}/></Link>}
    actions={<><label className="market-select"><Globe2 size={15}/><select aria-label="Filter by country" value={country} onChange={event=>setCountry(event.target.value)}><option value="">All countries</option>{labels.map(c=><option key={c.code} value={c.code}>{flag(c.code)} {c.name}</option>)}</select><ChevronDown size={14}/></label>
        <div className="notification-wrap"><button className="icon-button bell" aria-label="Notifications" aria-expanded={notifications} onClick={()=>setNotifications(!notifications)}><Bell size={19}/>{Boolean(data.totals.review||data.totals.urgent||data.totals.failedDeliveries?.length)&&<span/>}</button>
          {notifications&&<div className="notifications"><h3>Notifications</h3>{Boolean(data.totals.urgent)&&<Link href="/support?status=priority">{data.totals.urgent} priority support tickets</Link>}{Boolean(data.totals.failedDeliveries?.length)&&<Link href="/">Review delivery failures in overview</Link>}{data.totals.review?<Link onClick={()=>setNotifications(false)} href="/applications?status=review">{data.totals.review} applications need review <ArrowRight size={15}/></Link>:!data.totals.urgent&&!data.totals.failedDeliveries?.length&&<p>You’re all caught up.</p>}</div>}
        </div><ProfileMenu actor={data.actor} changeRole={role}/></>}>
    {error&&<p className="error">{error}</p>}{view}</WorkspaceShell>
    {modal&&<Modal data={modal} onClose={()=>setModal(undefined)}/>}
    {toast&&<div className="toast" role="status"><CircleCheck size={21}/>{toast}<button className="icon-button" aria-label="Dismiss notification" onClick={()=>setToast('')}><X size={17}/></button></div>}
  </MarketContext.Provider>;
}

function Overview({data,pending,countryName,controls,exports,router,selectCountry}:{
  data:Item;pending:Item[];countryName:(code:string)=>string;controls:Actions;exports:()=>void;router:ReturnType<typeof useRouter>;selectCountry:(code:string)=>void;
}) {
  const {t}=useRegistrationLanguage();
  const market=useSearchParams().get('market')||'';
  const roles=data.actor.memberships.filter((m:Item)=>!market||!m.country||m.country===market).map((m:Item)=>m.role);
  const ops=data.actor.owner||roles.includes('ops');
  const service=ops||roles.includes('support');
  const finance=ops||roles.includes('finance');
  const statistics=[
    {title:'Total schools',count:data.totals.schools,caption:'Across your selected markets',icon:Building2,tone:'mint',href:'/schools'},
    {title:'Applications to review',count:data.totals.review,caption:'Waiting for a decision',icon:ClipboardList,tone:'gold',href:'/applications?status=review'},
    {title:'Active schools',count:data.totals.byState.active||0,caption:'With active subscriptions',icon:CircleCheck,tone:'violet',href:'/schools?status=active'},
    {title:'Open support tickets',count:data.totals.tickets,caption:data.totals.urgent+' high priority',icon:Headphones,tone:'blue',href:'/support?status=unresolved'},
  ];
  if(data.totals.work)statistics.push({title:'Overdue work',count:data.totals.work.overdue,caption:data.totals.work.unassigned+' open tasks unassigned',icon:ClipboardList,tone:'gold',href:'/management/work?status=overdue'});
  if(data.actor.owner||data.actor.memberships?.some((m:Item)=>['ops','finance'].includes(m.role))||data.totals.overdueInvoices)
    statistics.push({title:'Overdue invoices',count:data.totals.overdueInvoices,caption:'Past due with a balance',icon:ReceiptText,tone:'gold',href:'/billing?status=overdue'});
  statistics.push({title:'Modules awaiting readiness',count:data.totals.modulesPending,caption:'Enabled modules awaiting confirmation',icon:Server,tone:'blue',href:'/integrations/readiness'},
    {title:'Failed webhooks',count:data.totals.failedDeliveries.find((r:Item)=>r.kind==='webhook')?.n||0,caption:'Integration deliveries needing attention',icon:Webhook,tone:'violet',href:'/webhooks/deliveries?status=failed'});
  if(data.actor.owner)statistics.push({title:'Failed notifications',count:data.totals.failedDeliveries.filter((r:Item)=>r.kind!=='webhook').reduce((n:number,r:Item)=>n+r.n,0),
    caption:'Email, SMS and WhatsApp',icon:Bell,tone:'gold',href:'/settings/delivery-failures'});
  const visible=statistics.filter(item=>item.title==='Open support tickets'?service:item.title==='Overdue invoices'?finance:['Applications to review','Modules awaiting readiness','Failed webhooks'].includes(item.title)?ops:true);
  const summary=visible.filter(item=>['Total schools','Active schools','Open support tickets'].includes(item.title));
  const health=visible.filter(item=>['Modules awaiting readiness','Failed webhooks','Failed notifications'].includes(item.title));
  const attention=visible.filter(item=>!summary.includes(item)&&item.count>0);
  if(service&&data.totals.urgent)attention.push({title:'High priority support tickets',count:data.totals.urgent,caption:'Support response required',icon:Headphones,tone:'gold',href:'/support?status=priority'});
  const statuses=[{id:'active',name:'Active',tone:'active'},{id:'trialing',name:'Trial',tone:'trial'},{id:'grace',name:'Grace period',tone:'grace'},{id:'suspended',name:'Suspended',tone:'suspended'},{id:'pending',name:'Pending',tone:'pending'},{id:'expired',name:'Expired',tone:'suspended'},{id:'archived',name:'Archived',tone:'pending'}]
    .map(x=>({...x,count:data.totals.byState[x.id]||0}));
  return <>
    <PageHead heading={t("Operations overview")} body={t("Manage school onboarding, billing, and support across your markets.")}><LanguagePicker/><Link className="button secondary" href="/reports/geography">{t("Schools by location")}</Link><Export onClick={exports}/>{ops&&<Link className="button primary" href={market?'/apply?country='+market:'/apply'}><Plus size={17}/>{t("New application")}</Link>}</PageHead>
    {!ops&&service&&<RoleQueue country={market} email={data.actor.email} support/>}{!ops&&finance&&<RoleQueue country={market} email={data.actor.email}/>}
    {!ops&&<div className="management-nav">{service&&<Link href="/support?assignment=mine&status=unresolved">My open tickets</Link>}{service&&<Link href="/support?status=priority">Priority tickets</Link>}{finance&&<Link href="/billing?status=overdue">Outstanding overdue invoices</Link>}{finance&&<Link href="/billing?tab=approvals">Finance approvals</Link>}</div>}
    <section className="card attention-panel"><CardHead title={t("Needs attention")} description={t("Work in your selected markets")}/>{attention.length?attention.map(item=><Link key={t(item.title)} href={item.href}><item.icon size={17}/><strong>{item.count} · {t(item.title)}</strong><span>{t(item.caption)}</span><ArrowRight size={16}/></Link>):<p>{t("No outstanding actions in this view.")}</p>}</section>
    {health.length>0&&<details key={health.some(item=>item.count>0)?'issues':'healthy'} open={health.some(item=>item.count>0)} className="card service-summary"><summary>{t(health.some(item=>item.count>0)?'Integration and delivery issues':'Integrations and delivery healthy')}</summary>{health.map(item=><Link key={t(item.title)} href={item.href}>{t(item.title)} · {item.count}</Link>)}</details>}
    <div className="stats">{summary.map(item=><Link className="stat card" href={item.href} key={t(item.title)}><div className="stat-top"><span className={'metric-icon '+item.tone}><item.icon size={19}/></span><ArrowUpRight className="stat-arrow" size={16}/></div><p>{t(item.title)}</p><strong>{item.count.toLocaleString()}</strong><small>{t(item.caption)}</small></Link>)}</div>
    <div className="overview-grid">
      <section className="card market-card"><CardHead title={t("Markets")} description="Country onboarding and SMS deployments"><LinkButton onClick={()=>router.push(marketHref('/countries',market))}>{data.actor.owner?'Manage countries':'View countries'}</LinkButton></CardHead>
        {!data.countries.length?<Empty/>:data.countries.map((market:Item)=>{
          const placements=data.deployments.filter((x:Item)=>x.country===market.code);
          const total=data.totals.byCountry[market.code]||0;
          return <button key={market.code} className="market-row" onClick={()=>selectCountry(market.code)}><span className="market-flag" aria-hidden="true">{flag(market.code)}</span><span className="market-name"><strong>{market.name}</strong><small>{placements.map((p:Item)=>p.label).join(' · ')||'Deployment unassigned'}</small></span><span className="market-count"><strong>{total}</strong><small>{total===1?'school':'schools'}</small></span><Badge value={market.state}/><ChevronRight size={16}/></button>;
        })}
      </section>
      <section className="card distribution"><CardHead title={t("School status")} description="Access across your selected markets"><span className="status-icon"><Activity size={18}/></span></CardHead>
        <div className="bar" aria-label="School status distribution">{statuses.filter(s=>s.count>0).map(s=><div key={s.id} style={{flex:s.count}} className={s.tone} title={s.name+': '+s.count}/>)}</div>
        <div className="legend">{(statuses.filter(s=>s.count>0).length?statuses.filter(s=>s.count>0):statuses.slice(0,4)).map(s=><div key={s.id}><span className={'legend-dot '+s.tone}/><span>{s.name}</span><strong>{s.count}</strong></div>)}</div>
      </section>
    </div>
    <div className="overview-grid">
      {finance&&<section className="card"><CardHead title="Receivables" description="Outstanding invoice balances by currency"/>{data.totals.balances.length?data.totals.balances.map((r:Item)=><Link className="market-row" href="/billing" key={r.currency}><strong>{r.currency}</strong><span>{currency(r.balance,r.currency)}</span></Link>):<Empty text="No balances in this scope."/>}</section>}
      {service&&<section className="card"><CardHead title="Module updates" description="Latest events from connected school systems"/>{data.totals.moduleEvents.length?data.totals.moduleEvents.map((r:Item)=><div className="market-row" key={r.tenant_id+r.event_id}><span><strong>{r.module} · {r.name}</strong><small className="block">{r.summary}</small></span><small>{relative(r.occurred_at)}</small></div>):<Empty text="No module events received in this scope."/>}</section>}
    </div>
    <div className="overview-bottom">
      {ops&&<section className="card"><CardHead title={t("Applications to review")} description="Schools waiting for your team"><LinkButton onClick={()=>router.push(marketHref('/applications?status=review',market))}>View all</LinkButton></CardHead>
        {!pending.length?<Empty text="No applications waiting for review."/>:<ApplicationRows rows={pending.slice(0,5)} countryName={countryName} onOpen={controls.application} compact/>}
      </section>}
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
function Applications({data,country,countryName,onOpen}:{data:Item;country:string;countryName:(code:string)=>string;onOpen:(row:Item)=>void}) {
  const selected=useSearchParams().get('review');
  const opener=useRef(onOpen);opener.current=onOpen;
  const [detailError,setDetailError]=useState('');
  const [opening,setOpening]=useState(false);
  useEffect(()=>{
    setOpening(!!selected);setDetailError('');
    if(!selected)return;
    let active=true;
    api('/v1/applications/'+encodeURIComponent(selected)).then(r=>{if(active)opener.current(r);}).catch(e=>{if(active)setDetailError(e.message);}).finally(()=>{if(active)setOpening(false);});
    return ()=>{active=false;};
  },[selected]);
  const [filter,setFilter]=useFilter('status','all');
  const [search,setSearch]=useState('');
  const {rows,pager,error,loading}=useDirectory('applications',{country,search,status:filter==='all'?'':filter},data);
  return <section className="card"><div className="table-tools"><SearchField value={search} onChange={setSearch} placeholder="Search applications…"/><select aria-label="Application status" value={filter} onChange={event=>setFilter(event.target.value)}><option value="all">All statuses</option><option value="review">Awaiting a decision</option>{['submitted','needs_info','unverified','approved','rejected','withdrawn'].map(state=><option key={state} value={state}>{title(state)}</option>)}</select></div>
    {opening&&<Skeleton kind="detail" label="Loading application review…"/>}{detailError&&<p className="error">{detailError}</p>}{rows.length?<ApplicationRows rows={rows} countryName={countryName} onOpen={onOpen}/>:loading?<Skeleton label="Loading applications…"/>:<Empty text={error||'No applications match these filters.'}/>} {pager}</section>;
}
function Schools({data,country,countryName,groups}:{data:Item;country:string;countryName:(code:string)=>string;groups:Item[]}) {
  const [search,setSearch]=useState('');
  const [filter,setFilter]=useFilter('status','all');
  const [sector,setSector]=useState('');
  const {rows,pager,error,loading}=useDirectory('schools',{country,search,status:filter==='all'?'':filter,sector},data);
  return <section className="card"><div className="table-tools"><SearchField value={search} onChange={setSearch} placeholder="Search schools…"/><select aria-label="Education system" value={sector} onChange={e=>setSector(e.target.value)}><option value="">All education systems</option>{educationSectors.map(s=><option key={s} value={s}>{sectorName(s)}</option>)}<option value="unclassified">Classification required</option></select><select aria-label="School status" value={filter} onChange={event=>setFilter(event.target.value)}><option value="all">All statuses</option>{['active','trialing','pending','grace','suspended','expired','archived'].map(state=><option key={state} value={state}>{title(state)}</option>)}</select></div>
    {rows.length?<Table compact="schools" head={['School','Country','Status','School group','Created','']}>{rows.map(row=><tr key={row.id}><td><Link href={'/schools/'+row.id} className="record"><Avatar name={row.name} country={row.country}/><span><strong>{row.name}</strong><small>{row.school_code} · {sectorName(row.education_sector)}{row.profile?.city?' · '+row.profile.city:''}</small></span></Link></td><td><Country code={row.country} name={countryName(row.country)}/></td><td><Badge value={row.effectiveStatus}/></td><td>{groups.find(g=>g.id===row.group_id)?.name||'—'}</td><td>{date(row.created_at)}</td><td><Link href={'/schools/'+row.id} className="icon-button" aria-label={'Open '+row.name}><ChevronRight size={17}/></Link></td></tr>)}</Table>:loading?<Skeleton label="Loading schools…"/>:<Empty text={error||'No schools match these filters.'}/>} {pager}</section>;
}

function AttentionQueue({data,country,modules}:{data:Item;country:string;modules:boolean}){
  const {rows,loading,error,pager}=useDirectory(modules?'readiness':'notifications',{country},data);
  return <><PageHead heading={modules?'Modules awaiting readiness':'Failed notifications'} body={modules?'Enabled school modules awaiting confirmation.':'Email, SMS and WhatsApp deliveries requiring attention.'}/>
    <section className="card">{loading?<Skeleton label="Loading records…"/>:rows.length?<Table head={modules?['School','Country','Module','Readiness']:['Delivery','Country','Channel','Attempts']}>{rows.map(r=><tr key={r.id+String(r.module||'')}><td>{modules?<Link href={'/schools/'+r.id+'?tab=modules'}>{r.name}</Link>:r.id}</td><td>{r.country||'Company'}</td><td>{r.module||r.kind}</td><td>{modules?<Badge value={r.readiness}/>:r.attempts}</td></tr>)}</Table>:<Empty text={error||(modules?'All enabled modules in this scope are ready.':'No failed deliveries in this scope.')}/>} {pager}</section></>;
}

function RoleQueue({country,email,support=false}:{country:string;email:string;support?:boolean}){
  const params=new URLSearchParams({limit:'5'});if(country)params.set('country',country);
  if(support){params.set('owner',email);params.set('state','unresolved');}else params.set('status','overdue');
  const {value,error}=useLoad<Item>((support?'/v1/tickets?':'/v1/directory/invoices?')+params);
  const rows:Item[]=value&&(support?value.items:value.rows)||[];
  return <section className="card"><CardHead title={support?'Assigned to me':'Collections due'}/>{!value?<Skeleton label="Loading your queue…" error={error}/>:rows.length?rows.map(r=><Link className="market-row" key={r.id} href={support?'/support/'+r.id:'/billing?status=overdue&invoice='+encodeURIComponent(r.id)}><strong>{support?r.title:r.number}</strong><span>{r.school_name}</span><span>{support?title(r.priority):currency(Number(r.amount)-Number(r.allocated),r.currency)}</span></Link>):<Empty text={support?'No open tickets assigned to you.':'No overdue balances in this scope.'}/>}</section>;
}
