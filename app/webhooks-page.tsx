'use client';
import {Skeleton} from './skeleton';
import Link,{useFilter} from './workspace-link';
import {useState} from 'react';
import {Webhook,Plus,RefreshCw,Copy} from 'lucide-react';
import {api,Badge,Empty,SearchField,Table,title,type Item} from './components';
import {DeliveryPage,Header,Panel,useApi} from './admin-pages';
import {sectorName} from '../shared/education';

const base='/webhooks',resource='/v1/webhooks';
const endpointPath=(id:string)=>base+'/endpoints/'+encodeURIComponent(id);
function endpointState(e:Item){return e.retired_at?'retired':!e.url?'unconfigured':e.paused?'paused':'active';}

export function WebhooksPage({parts,country,actor}:{parts:string[];country:string;actor:Item}){
  const [section,key]=parts;
  const overview=useApi(resource+(!key&&country?'?country='+country:''),10000);
  if(section==='deliveries'&&key)return <DeliveryPage event={key} data={{actor}} run={api}/>;
  if(!overview.data)return <><Header name="Webhooks" description="Manage event subscriptions and inspect delivery attempts."/><Skeleton kind="table" label="Loading webhooks…" error={overview.error}/></>;
  const desk=overview.data,endpoints:Item[]=desk.endpoints;
  if(section==='new')return desk.manage?<EndpointEditor desk={desk} refresh={overview.refresh}/>:<Empty text="Only a company owner can create subscriptions."/>;
  if(section==='endpoints'){
    const item=endpoints.find(e=>e.id===(key||'').replace(/^primary%3a/i,'primary:'));
    return item?<EndpointEditor key={item.id} desk={desk} endpoint={item} refresh={overview.refresh}/>:<Empty text="Endpoint unavailable in your country scope."/>;
  }
  return <><Header name="Webhooks" description="Manage the events sent to each institution system and follow delivery from queue to receipt.">
    {desk.manage&&<Link href={base+'/new'} className="button primary"><Plus size={16}/>Add endpoint</Link>}</Header>
    <div className="ops-metrics">{[['Active endpoints',endpoints.filter(e=>endpointState(e)==='active').length],['Queued deliveries','queued'],['Delivered','delivered'],['Failed deliveries','failed']].map(([label,value])=><div key={label} className="card"><span>{label}</span><strong>{typeof value==='number'?value:endpoints.reduce((n,e)=>n+Number(e[value]||0),0)}</strong></div>)}</div>
    <nav className="tabs" aria-label="Webhooks"><Link className={'tab '+(section!=='deliveries'?'selected':'')} href={base}>Endpoints</Link><Link className={'tab '+(section==='deliveries'?'selected':'')} href={base+'/deliveries'}>Deliveries</Link></nav>
    {overview.error&&<p className="error" role="alert">{overview.error}</p>}
    {section==='deliveries'?<DeliveryList endpoints={endpoints} country={country}/>:<Panel name="Endpoints">
      {endpoints.length?<Table head={['Endpoint','Deployment','Subscriptions','State','']}><>{endpoints.map(e=><tr key={e.id}><td><Link href={endpointPath(e.id)}><strong>{e.name}</strong></Link><small className="block wrap">{e.url||'No destination set'}</small></td><td>{e.country} · {sectorName(e.education_sector)}<small className="block">{e.deployment}</small></td><td>{e.topics.includes('*')?'All tenant events':e.topics.length+' event types'}</td><td><Badge value={endpointState(e)}/></td><td><Link href={endpointPath(e.id)} className="button secondary small">Details</Link></td></tr>)}</></Table>:<Empty text="No deployments in this country."/>}
    </Panel>}</>;
}

function DeliveryList({country,endpoints}:{country:string;endpoints:Item[]}){
  const [state,setState]=useFilter('status',''),[endpoint,setEndpoint]=useState(''),[q,setQ]=useState(''),[page,setPage]=useState(0);
  const params=new URLSearchParams({offset:String(page*25),...(country?{country}:{}),...(state?{state}:{}),...(endpoint?{endpoint}:{}),...(q?{q}:{})});
  const list=useApi('/v1/integration-ops?'+params,6000);
  return <Panel name="Delivery log" tools={<button className="button secondary small" onClick={list.refresh}><RefreshCw size={15}/>Refresh</button>}>
    <div className="table-tools inbox-tools"><SearchField value={q} onChange={v=>{setQ(v);setPage(0);}} placeholder="Search event ID or topic…"/>
      <select aria-label="Delivery state" value={state} onChange={e=>{setState(e.target.value);setPage(0);}}><option value="">All states</option>{['pending','running','delivered','failed','cancelled'].map(s=><option key={s} value={s}>{title(s)}</option>)}</select>
      <select aria-label="Endpoint" value={endpoint} onChange={e=>{setEndpoint(e.target.value);setPage(0);}}><option value="">All endpoints</option>{endpoints.map(e=><option key={e.id} value={e.id}>{e.country} · {e.name}</option>)}</select></div>
    {list.error&&<p className="error" role="alert">{list.error}</p>}{list.data?.deliveries.length?<Table head={['Event','Endpoint','State','Latest result','']}><>{list.data.deliveries.map((d:Item)=><tr key={d.id}><td><strong>{d.topic}</strong><small className="block wrap">{d.event_id}</small></td><td>{endpoints.find(e=>e.id===d.endpoint)?.name||d.deployment_id}<small className="block">{d.country}</small></td><td><Badge value={d.state}/></td><td>{d.http_status?'HTTP '+d.http_status:d.outcome?title(d.outcome):'Awaiting attempt'}{d.last_attempt_at&&<small className="block">{new Date(d.last_attempt_at).toLocaleString()}</small>}</td><td><Link className="button secondary small" href={base+'/deliveries/'+d.id}>Details</Link></td></tr>)}</></Table>:list.data?<Empty text="No deliveries match these filters."/>:!list.error&&<Skeleton label="Loading deliveries…"/>}
    {(page>0||list.data?.hasMore)&&<div className="card-footer pagination"><button className="button secondary small" disabled={!page} onClick={()=>setPage(page-1)}>Previous</button><span>Page {page+1}</span><button className="button secondary small" disabled={!list.data?.hasMore} onClick={()=>setPage(page+1)}>Next</button></div>}
  </Panel>;
}

function EndpointEditor({desk,endpoint,refresh}:{desk:Item;endpoint?:Item;refresh:()=>void}){
  const [name,setName]=useState(endpoint?.name||''),[url,setUrl]=useState(endpoint?.url||''),[paused,pause]=useState(!!endpoint?.paused);
  const [topics,setTopics]=useState<string[]>(endpoint?.topics||['*']),[revision,setRevision]=useState<number>(endpoint?.revision||0);
  const deployments:Item[]=desk.endpoints.filter((e:Item)=>e.primary_endpoint);
  const [deployment,setDeployment]=useState(endpoint?.deployment||deployments[0]?.deployment||'');
  const [secret,setSecret]=useState(''),[created,setCreated]=useState(''),[error,fail]=useState(''),[notice,note]=useState(''),[busy,wait]=useState(false);
  async function submit(action:'edit'|'rotate'|'test'|'retire'){
    wait(true);fail('');note('');
    try{
      const result=await api(resource+'/endpoints'+(endpoint?'/'+encodeURIComponent(endpoint.id)+'/'+action:''),action==='edit'?{deployment,name,url,topics,paused,revision}:{revision});
      if(result.secret)setSecret(result.secret);if(!endpoint)setCreated(result.id);
      if(endpoint&&action!=='test')setRevision(revision+1);
      note(action==='test'?'Test event queued. Event ID '+result.id:action==='rotate'?'Signing key rotated.':action==='retire'?'Subscription retired.':'Endpoint saved.');refresh();
    }catch(e){fail((e as Error).message);}finally{wait(false);}
  }
  return <><Header name={endpoint?.name||'Add webhook endpoint'} description={endpoint?endpoint.country+' · '+sectorName(endpoint.education_sector)+' · '+endpoint.deployment:'Subscribe an approved HTTPS destination to deployment events.'} back={[base,'Webhooks']}/><div className="admin-stack">
    {error&&<p role="alert" className="error">{error}</p>}{notice&&<p role="status" className="notice">{notice}</p>}
    {secret&&<Panel name="Copy the signing key" description="Store this key in the receiving service. It is shown once."><div className="padded admin-stack"><code className="ops-secret">{secret}</code><div className="inline-tools"><button className="button secondary" onClick={()=>void navigator.clipboard.writeText(secret).then(()=>note('Key copied.')).catch(()=>fail('Select the key to copy it manually.'))}><Copy size={15}/>Copy key</button><button className="button secondary" onClick={()=>setSecret('')}>Hide key</button></div></div></Panel>}
    {created?<Link className="button secondary" href={endpointPath(created)}>Open endpoint</Link>:<><Panel name="Endpoint configuration"><form className="padded admin-stack" onSubmit={e=>{e.preventDefault();void submit('edit');}}><fieldset disabled={busy||!desk.manage||!!endpoint?.retired_at} className="plain-fieldset admin-stack">
      <label className="field"><span>Deployment</span><select required value={deployment} disabled={!!endpoint} onChange={e=>setDeployment(e.target.value)}>{deployments.map(e=><option key={e.id} value={e.deployment}>{e.country} · {e.name}</option>)}</select></label>
      <label className="field"><span>Endpoint name</span><input required maxLength={120} readOnly={!!endpoint?.primary_endpoint} value={name} onChange={e=>setName(e.target.value)}/></label>
      <label className="field"><span>Destination URL</span><input type="url" required readOnly={!!endpoint&&!endpoint.primary_endpoint} value={url} placeholder="https://events.school.edu/webhooks" onChange={e=>setUrl(e.target.value)}/></label>
      <fieldset disabled={!!endpoint?.primary_endpoint} className="plain-fieldset"><legend>Subscribed events</legend><div className="ops-scope-list">{['*',...desk.topics].map(t=><label key={t}><input type="checkbox" checked={topics.includes(t)} onChange={e=>{if(t==='*')setTopics(e.target.checked?['*']:[]);else setTopics(e.target.checked?[...topics.filter(a=>a!=='*'),t]:topics.filter(a=>a!==t));}}/>{t==='*'?'All tenant events':t}</label>)}</div></fieldset>
      {endpoint&&<label><input type="checkbox" checked={paused} onChange={e=>pause(e.target.checked)}/> Pause delivery and retain queued events</label>}
      {desk.manage&&!endpoint?.retired_at&&<button className="button primary" disabled={!topics.length||!deployment}>{endpoint?'Save changes':'Create endpoint'}</button>}</fieldset></form></Panel>
      {endpoint&&<Panel name="Signing and testing" description="A test sends an integration.test event only to this destination. Key rotation allows the previous key for 24 hours."><div className="padded admin-stack">{endpoint.overlap_until&&new Date(endpoint.overlap_until)>new Date()&&<p>Previous key valid until {new Date(endpoint.overlap_until).toLocaleString()}.</p>}
        {endpoint.retired_at&&<p>Retired on {new Date(endpoint.retired_at).toLocaleDateString()}.</p>}{desk.manage&&!endpoint.retired_at&&<div className="inline-tools"><button className="button secondary" disabled={busy||!endpoint.url||endpoint.paused} onClick={()=>void submit('test')}><Webhook size={16}/>Send test event</button>
        <button className="button secondary" disabled={busy||!!endpoint.overlap_until&&new Date(endpoint.overlap_until)>new Date()} onClick={()=>{if(window.confirm('Generate a new signing key for this endpoint?'))void submit('rotate');}}>Rotate signing key</button>{!endpoint.primary_endpoint&&endpoint.paused&&<button className="button secondary" disabled={busy} onClick={()=>{if(window.confirm('Retire this subscription and cancel queued deliveries? Delivery history will remain available.'))void submit('retire');}}>Retire subscription</button>}</div>}<Link href={base+'/deliveries'}>View delivery log</Link></div></Panel>}</>}
  </div></>;
}
