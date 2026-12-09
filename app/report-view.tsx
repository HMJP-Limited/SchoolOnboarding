'use client';
import {RegistrationFunnel} from './registration-funnel';
import {Skeleton} from './skeleton';
import Link from './workspace-link';
import {addDays,nextBoundary,type ReportCadence} from '../shared/report-period';
import { sectorName } from '../shared/education';
import { useEffect,useState } from 'react';
import { ArrowDownToLine, FileSpreadsheet, FolderDown, RefreshCw } from 'lucide-react';
import { api,Badge,Control,Country,currency,date,Empty,Modal,Table,title,type Item,type ModalData } from './components';

export function Reports({country,countryName,email}:{email:string;country:string;countryName:(value:string)=>string}) {
  const [report,setReport]=useState<Item>();
  const [exports,setExports]=useState<Item[]>(),[exportError,setExportError]=useState('');
  const [filters,setFilters]=useState({from:'',to:'',currency:''});
  const [schedules,setSchedules]=useState<Item[]>(),[scheduleError,setScheduleError]=useState('');
  const [requested,setRequested]=useState('');
  useEffect(()=>{
    setRequested(new URLSearchParams(window.location.search).get('export')||'');
    api<Item[]>('/v1/reports/schedules').then(setSchedules).catch(e=>setScheduleError(e.message));
  },[]);
  const [tab,setTab]=useState('all');
  const [error,setError]=useState('');
  const [modal,setModal]=useState<ModalData>();
  const [version,setVersion]=useState(0);
  const [loading,setLoading]=useState(true);
  const cleaned={...(country?{country}:{}),...Object.fromEntries(Object.entries(filters).filter(([,value])=>value))};
  const query=new URLSearchParams(cleaned).toString();
  useEffect(()=>{
    let current=true;
    setLoading(true);setReport(undefined);setError('');
    api('/v1/reports'+(query?'?'+query:'')).then(value=>{if(current){setReport(value);setLoading(false);setError('');}}).catch(e=>{if(current){setReport(undefined);setLoading(false);setError(e.message);}});
    return ()=>{current=false;};
  },[query,version]);
  useEffect(()=>{
    let current=true;
    const load=()=>api<Item[]>('/v1/reports/exports').then(value=>{if(current){setExports(value);setExportError('');}}).catch(e=>{if(current)setExportError(e.message);});
    void load();
    const timer=setInterval(()=>void load(),2500);
    return ()=>{current=false;clearInterval(timer);};
  },[]);
  const finance:Item[]=report?.finance||[];
  const operations:Item[]=report?.operations||[];
  const adjustments:Item[]=report?.adjustments||[];
  const is=(section:string)=>tab===section||tab==='all';
  const see=(name:string,content:React.ReactNode)=>is(name)?content:null;
  const rows=(label:string,description:string,headers:string[],items:Item[],render:(item:Item)=>React.ReactNode)=>(
    <section className="card report-card" key={label}>
      <div className="card-head"><div><h2>{label}</h2><p>{description}</p></div></div>
      {items.length?<Table head={headers}>{items.map((item,index)=><tr key={index}>{render(item)}</tr>)}</Table>:<Empty text="No records match these filters."/>}
    </section>);
  const market=(row:Item)=><Country code={row.country} name={countryName(row.country)}/>;
  const showExport=()=>setModal({title:'Export report',description:'The export uses your current country, date, and currency filters.',submit:'Generate export',
    fields:[{name:'report',label:'Report',value:tab,options:['all','operations','finance','support'].map(value=>({value,label:value==='all'?'All reports':title(value)}))},
      {name:'format',label:'File format',value:'pdf',options:[{value:'pdf',label:'PDF document'},{value:'xlsx',label:'Excel workbook'},{value:'csv',label:'CSV data'},{value:'json',label:'JSON data'}]}],
    onSubmit:async values=>{await api('/v1/reports/exports',{...values,filters:cleaned});setExports(await api<Item[]>('/v1/reports/exports'));}});
  const scheduleReport=()=>setModal({title:'Schedule report',submit:'Create schedule',
    detail:<ScheduleForm firstPeriod={filters.from} report={tab} market={country?countryName(country):'All assigned countries'} currency={filters.currency} email={email}/>,
    detailFields:['report','format','cadence','periodStart','intervalDays','email','text','whatsapp','phone','consent'],
    onSubmit:async v=>{
      const channels=['email','text','whatsapp'].filter(k=>v[k]==='on');
      await api('/v1/reports/schedules',{report:v.report,format:v.format,cadence:v.cadence,periodStart:v.periodStart,intervalDays:v.cadence==='custom'?Number(v.intervalDays):7,
        country:country||undefined,currency:filters.currency||undefined,channels,phone:v.phone||undefined,phoneConsent:v.consent==='on'});
      setSchedules(await api<Item[]>('/v1/reports/schedules'));
    }});
  const totals:Record<string,number>={};
  finance.forEach(item=>{totals[item.currency]=(totals[item.currency]||0)+Number(item.receivables);});
  return <>
    <div className="page-head"><div><h1>Reports</h1><p>Compare operations, billing, and service performance across your authorized markets.</p><Link href="/reports/geography">Schools and collections by location</Link></div>
      <div className="page-actions"><button className="button secondary" onClick={scheduleReport}>Schedule report</button><button className="button primary" onClick={showExport}><ArrowDownToLine size={16}/>Export report</button></div></div>
    {requested&&<section className="card padded"><h2>Your scheduled report</h2><a className="button primary" href={'/api/v1/reports/exports/'+encodeURIComponent(requested)}>Download report</a><p>Available to the requesting operator for two days.</p></section>}
    <form className="card report-filters"  onSubmit={event=>{
      event.preventDefault();const form=new FormData(event.currentTarget);
      setLoading(true);setError('');setReport(undefined);setVersion(v=>v+1);
      setFilters({from:String(form.get('from')||''),to:String(form.get('to')||''),currency:String(form.get('currency')||'').toUpperCase()});
    }}>
      <label className="field">Date range<select defaultValue="" onChange={e=>{
        const form=e.currentTarget.form!,now=new Date(),year=now.getUTCFullYear(),month=now.getUTCMonth(),preset=e.target.value;
        const iso=(d:Date)=>d.toISOString().slice(0,10),today=iso(now);
        const first=preset==='last'?iso(new Date(Date.UTC(year,month-1,1))):preset==='month'?iso(new Date(Date.UTC(year,month,1))):preset==='week'?addDays(today,-6):'';
        (form.elements.namedItem('from') as HTMLInputElement).value=first;
        (form.elements.namedItem('to') as HTMLInputElement).value=preset==='last'?iso(new Date(Date.UTC(year,month,0))):first?today:'';
        form.requestSubmit();
      }}><option value="">All dates</option><option value="week">Last seven days</option><option value="month">This month</option><option value="last">Last month</option></select></label>
      <Control field={{name:'from',label:'From date',type:'date'}}/><Control field={{name:'to',label:'To date',type:'date'}}/>
      <Control field={{name:'currency',label:'Currency code',hint:'Leave blank for all currencies.'}}/>
      <button className="button secondary">Apply filters</button></form>
    {error&&<p className="error settings-space" role="alert">{error}</p>}
    <div className="tabs">{['all','operations','finance','support'].map(value=><button key={value} className={'tab '+(tab===value?'selected':'')} onClick={()=>setTab(value)}>{value==='all'?'Overview':title(value)}</button>)}</div>
    {loading?<Skeleton kind="dashboard" label="Loading report…"/>:report&&<>{is('finance')&&<div className="currency-grid">{Object.entries(totals).map(([code,amount])=><div className="card money-card" key={code}>
      <span className="metric-icon mint"><FileSpreadsheet size={18}/></span><span><small>{code} receivables</small><strong>{currency(amount,code)}</strong></span>
    </div>)}</div>}
    {see('operations',rows('Operations by country','School counts are current. Applications use the selected period.',
      ['Country','Schools','Active','New applications','Awaiting review','Open tickets','Overdue','Modules ready'],operations,row=><>
        <td>{market(row)}</td><td>{row.schools}</td><td>{row.active}</td><td>{row.applications}</td><td>{row.review}</td><td>{row.tickets}</td><td>{row.overdue}</td><td>{row.ready}</td></>))}
    {see('operations',rows('Schools by education system','Current school and deployment assignments in each country.',
      ['Country','Education system','Schools','Assigned'],report?.educationSystems||[],row=><><td>{market(row)}</td><td>{sectorName(row.education_sector)}</td><td>{row.schools}</td><td>{row.assigned}</td></>))}
    {report&&see('operations',<RegistrationFunnel query={query} drilldown={report.caseDrilldown} rows={report.registrationFunnel||[]} market={country?countryName(country):'All assigned countries'}/>)}
    {see('operations',rows('School onboarding funnel','Applications received in the selected period, followed through their current onboarding milestones.',
      ['Country','Received','Verified','Approved','Invited','First sign-in','Activated'],report?.funnel||[],row=><>
        <td>{market(row)}</td><td>{row.submitted}</td><td>{row.verified}</td><td>{row.approved}</td><td>{row.invited}</td><td>{row.first_login}</td><td>{row.activated}</td></>))}
    {see('finance',rows('Invoices and receivables','Invoices use the selected issue dates. Balances reflect current allocations.',
      ['Country','Currency','Gross billed','Tax','Withheld','Applied','Receivables','Overdue'],finance,row=><>
        <td>{market(row)}</td><td>{row.currency}</td>{['gross','tax','withheld','applied','receivables'].map(key=><td key={key}>{currency(row[key],row.currency)}</td>)}<td>{row.overdue}</td></>))}
    {see('finance',rows('Cash collected','Cash payments by receipt date. Credits and refunds are reported separately.',
      ['Country','Currency','Collected'],report?.cash||[],row=><><td>{market(row)}</td><td>{row.currency}</td><td>{currency(row.collected,row.currency)}</td></>))}
    {see('finance',rows('Payment adjustments','Credit notes, refunds, and reversals recorded in the selected period.',
      ['Country','Currency','Type','Amount','Tax'],adjustments,row=><><td>{market(row)}</td><td>{row.currency}</td><td>{title(row.kind)}</td><td>{currency(row.amount,row.currency)}</td><td>{currency(row.tax,row.currency)}</td></>))}
    {see('finance',rows('Tax components','Tax charged on invoices issued during the selected period.',
      ['Country','Currency','Component','Tax'],report?.taxes||[],row=><><td>{market(row)}</td><td>{row.currency}</td><td>{row.component}</td><td>{currency(row.tax,row.currency)}</td></>))}
    {see('finance',rows('Receivables aging','Remaining balances grouped by days past due.',
      ['Country','Currency','Days overdue','Amount'],report?.aging||[],row=><><td>{market(row)}</td><td>{row.currency}</td><td>{title(row.bucket)}</td><td>{currency(row.amount,row.currency)}</td></>))}
    {see('support',rows('Support performance','First-response and resolution averages for tickets opened during the selected period.',
      ['Country','Opened','Resolved','First response (min)','Resolution (min)'],report?.support||[],row=><><td>{market(row)}</td><td>{row.opened}</td><td>{row.resolved}</td><td>{row.response_minutes??'—'}</td><td>{row.resolution_minutes??'—'}</td></>))}
    </>}
    <section className="card report-card"><div className="card-head"><div><h2>Generated exports</h2><p>Downloads are available for two days to the requesting operator.</p></div><span className="metric-icon mint"><FolderDown size={18}/></span></div>
      {!exports?<Skeleton label="Loading report exports…" error={exportError}/>:exports.length?<Table head={['Report','Scope','Format','Created','Status','']}>{exports.map(item=><tr key={item.id}>
        <td>{title(item.report)}</td><td>{item.country?countryName(item.country):'Authorized markets'}</td><td>{item.format.toUpperCase()}</td><td>{date(item.created_at)}</td><td><Badge value={item.state}/></td>
        <td>{item.state==='ready'?<a className="button secondary small" href={'/api/v1/reports/exports/'+item.id}><ArrowDownToLine size={14}/>Download</a>:item.state==='pending'?<RefreshCw size={14} aria-label="Preparing export"/>:null}</td>
      </tr>)}</Table>:<Empty text="Generated files appear here."/>}
    </section>
    <section className="card report-card"><div className="card-head"><h2>My report schedules</h2></div>
      {!schedules?<Skeleton label="Loading report schedules…" error={scheduleError}/>:schedules.length?<Table head={['Report','Country','Frequency','Delivery','Next run (UTC)','']} >{schedules.map(item=><tr key={item.id}>
        <td>{title(item.report)} · {item.format.toUpperCase()}</td><td>{item.country||'Authorized markets'}</td>
        <td>{item.cadence==='custom'?item.interval_days+' days':title(item.cadence)}</td><td>{item.channels.join(', ')}</td>
        <td>{item.enabled?item.next_run:'Stopped'}</td><td>{item.enabled&&<button className="button secondary small" onClick={()=>setModal({
          title:'Stop this schedule?',submit:'Stop schedule',onSubmit:async()=>{await api('/v1/reports/schedules/'+item.id+'/stop',{});setSchedules(await api<Item[]>('/v1/reports/schedules'));}
        })}>Stop</button>}</td></tr>)}</Table>:<Empty text="No scheduled reports."/>}</section>
    {modal&&<Modal data={modal} onClose={()=>setModal(undefined)}/>}
  </>;
}

function ScheduleForm({report,market,currency,email,firstPeriod}:{firstPeriod:string;report:string;market:string;currency:string;email:string}){
  const [cadence,setCadence]=useState<ReportCadence>('monthly'),[start,setStart]=useState(firstPeriod||new Date().toISOString().slice(0,7)+'-01'),[days,setDays]=useState(7);
  const [channels,setChannels]=useState(['email']),[phone,setPhone]=useState('');
  const mobile=channels.some(c=>c!=='email');
  const end=start&&(cadence!=='custom'||days>0&&days<=3660)?nextBoundary(start,cadence,days,Number(start.slice(-2))):'';
  const destinations=channels.map(c=>c==='email'?email.replace(/^(.).*(@.*)$/,'$1…$2'):(c==='text'?'SMS':'WhatsApp')+' · '+(phone?'…'+phone.slice(-4):'enter a phone number'));
  const options=(values:string[])=>values.map(v=><option key={v} value={v}>{title(v)}</option>);
  return <div className="form-grid">
    <label className="field">Report<select name="report" defaultValue={report}>{options(['all','operations','finance','support'])}</select></label>
    <label className="field">Format<select name="format">{['pdf','xlsx','csv','json'].map(v=><option key={v} value={v}>{v.toUpperCase()}</option>)}</select></label>
    <label className="field">First period starts (UTC)<input type="date" name="periodStart" required value={start} onChange={e=>setStart(e.target.value)}/></label>
    <label className="field">Repeat<select name="cadence" value={cadence} onChange={e=>setCadence(e.target.value as ReportCadence)}>{options(['daily','weekly','monthly','quarterly','semiannual','annual','custom'])}</select></label>
    {cadence==='custom'&&<label className="field">Days per custom period<input type="number" name="intervalDays" min={1} max={3660} required value={days||''} onChange={e=>setDays(Number(e.target.value))}/></label>}
    <fieldset className="full"><legend>Delivery channels</legend>{[['email','Email my account'],['text','Send SMS'],['whatsapp','Send WhatsApp']].map(([k,label])=><label key={k} className="check-line"><input name={k} type="checkbox" checked={channels.includes(k)} onChange={e=>setChannels(e.target.checked?[...channels,k]:channels.filter(c=>c!==k))}/>{label}</label>)}</fieldset>
    {mobile&&<><label className="field">Receiving phone number<input name="phone" type="tel" required placeholder="+233…" value={phone} onChange={e=>setPhone(e.target.value)}/></label><label className="check-line full"><input name="consent" type="checkbox" required/>I consent to receiving these reports on my phone</label></>}
    <section className="notice full" aria-live="polite"><strong>Delivery preview</strong><p>{market} · {currency||'All currencies'}</p>{end&&<p>{start} through {addDays(end,-1)} · {end<=new Date().toISOString().slice(0,10)?'First delivery on the next scheduler run. Following boundary '+nextBoundary(end,cadence,days,Number(start.slice(-2)))+' at 00:00 UTC':'First scheduled delivery '+end+' at 00:00 UTC'}</p>}<p>{destinations.join(' · ')||'Choose a delivery channel.'}</p></section>
  </div>;
}
