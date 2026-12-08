'use client';
import { educationSectors, sectorName, type EducationSector } from '../shared/education';
import Link from 'next/link';
import { useEffect,useState,type FormEvent,type ReactNode } from 'react';
import { useRouter } from 'next/navigation';
import { ArrowLeft,ArrowRight,CheckCircle2,CircleAlert,Copy,CreditCard,ExternalLink,KeyRound,Link2,Plus,RefreshCw,Server,Webhook } from 'lucide-react';
import { api,Badge,Control,Country,date,Empty,flag,SearchField,Table,title,type Field,type Item } from './components';

type Run=(path:string,body:unknown,message?:string)=>Promise<Item>;
const gatewayLabels:Record<string,string>={paystack:'Paystack',flutterwave:'Flutterwave',coralpay:'CoralPay',interswitch:'Interswitch'};
const options=(list:string[])=>list.map(value=>({value,label:title(value)}));
const field=(name:string,label:string,value?:any,extra:Partial<Field>={}):Field=>({name,label,value,...extra});
const slug=(value:string)=>encodeURIComponent(value);
const toObject=(form:HTMLFormElement)=>Object.fromEntries(new FormData(form));
const split=(value:unknown)=>String(value||'').split(/[\s,]+/).filter(Boolean);
const flagColor=(code:string)=>code==='GH'?'gold':'mint';
function localTime(value:string|undefined){return value?new Intl.DateTimeFormat('en-GB',{day:'numeric',month:'short',hour:'2-digit',minute:'2-digit'}).format(new Date(value)):'—';}
function useApi(path:string,interval=0){
  const [result,setResult]=useState<{path:string;data:Item}>();
  const [failure,setFailure]=useState<{path:string;error:string}>();
  const [revision,setRevision]=useState(0);
  useEffect(()=>{
    if(!path)return;
    let alive=true;
    const refresh=()=>api(path).then(data=>{if(alive){setResult({path,data});setFailure(undefined);}}).catch(error=>{if(alive)setFailure({path,error:error.message});});
    void refresh();
    const timer=interval?setInterval(()=>void refresh(),interval):undefined;
    return ()=>{alive=false;if(timer)clearInterval(timer);};
  },[path,revision,interval]);
  return {data:result?.path===path?result?.data:undefined,error:failure?.path===path?failure?.error:'',refresh:()=>setRevision(n=>n+1)};
}
function Header({name,description,back,children}:{name:string;description:string;back?:[string,string];children?:ReactNode}){
  return <>{back&&<Link href={back[0]} className="back"><ArrowLeft size={16}/>{back[1]}</Link>}
    <div className="page-head"><div><h1>{name}</h1><p>{description}</p></div>{children&&<div className="page-actions">{children}</div>}</div></>;
}
function Panel({name,description,tools,children}:{name:string;description?:string;tools?:ReactNode;children?:ReactNode}){
  return <section className="card admin-panel"><div className="card-head"><div><h2>{name}</h2>{description&&<p>{description}</p>}</div>{tools}</div>{children}</section>;
}
function Grid({fields}:{fields:Field[]}){
  return <div className="form-grid padded">{fields.map(item=><Control key={item.name} field={item}/>)}</div>;
}
function FormFeedback({error,notice}:{error?:string;notice?:string}){
  return <>{error&&<p className="error" role="alert"><CircleAlert size={16}/>{error}</p>}{notice&&<p className="settings-success" role="status"><CheckCircle2 size={16}/>{notice}</p>}</>;
}
function Save({busy,caption,back}:{busy:boolean;caption:string;back:string}){
  return <div className="dialog-actions admin-save"><Link href={back} className="button secondary">Cancel</Link><button className="button primary" disabled={busy}>{busy?'Saving…':caption}</button></div>;
}
function Summary({items}:{items:[string,ReactNode][]}){
  return <dl className="admin-summary">{items.map(([label,value])=><div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>;
}
function NewLink({href,children,secondary=false}:{href:string;children:ReactNode;secondary?:boolean}){
  return <Link className={'button '+(secondary?'secondary':'primary')} href={href}><Plus size={16}/>{children}</Link>;
}

export function CountriesPage({data,code,run}:{data:Item;code?:string;run:Run}){
  const [search,setSearch]=useState('');
  const [state,setState]=useState('all');
  if(code)return <CountryEditor data={data} code={code} run={run}/>;
  const rows=data.countries.filter((row:Item)=>
    (state==='all'||row.state===state)&&(row.name+' '+row.code).toLowerCase().includes(search.trim().toLowerCase()));
  return <>
    <Header name="Countries" description="Manage school signup, supported currencies, and country policies.">
      {data.actor.owner&&<NewLink href="/countries/new">Add country</NewLink>}
    </Header>
    <div className="card table-tools admin-filters"><SearchField value={search} onChange={setSearch} placeholder="Search countries…"/>
      <select aria-label="Signup status" value={state} onChange={e=>setState(e.target.value)}><option value="all">All signup states</option>
        {options(['draft','pilot','open','paused']).map(o=><option key={o.value} value={o.value}>{o.label}</option>)}</select>
    </div>
    <div className="market-grid admin-space">{rows.map((market:Item)=>{
      const placements=data.deployments.filter((d:Item)=>d.country===market.code);
      const schools=data.totals.byCountry[market.code]||0;
      return <section className="card country-card" key={market.code}>
        <div className="country-card-top"><span className="market-flag">{flag(market.code)}</span>
          <div><h2>{market.name}</h2><p>{market.code} · {market.config.timezone}</p></div><Badge value={market.config.onboardingEnabled===false?'disabled':market.state}/></div>
        <div className="country-details"><div className="attribute"><small>Schools</small><strong>{schools}</strong></div>
          <div className="attribute"><small>Default currency</small><strong>{market.config.defaultCurrency}</strong></div>
          <div className="attribute"><small>Accepted currencies</small><strong>{market.config.currencies.join(', ')}</strong></div>
          <div className="attribute"><small>Hosting region</small><strong>{placements.map((p:Item)=>sectorName(p.education_sector)+' · '+p.region).join(', ')||'Unassigned'}</strong></div>
        </div>
        <Link href={'/countries/'+slug(market.code)} className="button secondary">
          {data.actor.owner?'Manage country':'View country'}<ArrowRight size={15}/>
        </Link>
      </section>;
    })}</div>
    {!rows.length&&<Empty text="No countries match your filters."/>}
  </>;
}
function CountryEditor({data,code,run}:{data:Item;code:string;run:Run}){
  const router=useRouter();
  const creating=code==='new';
  const owner=data.actor.owner;
  const {data:details,error:loadError,refresh}=useApi(creating?'':'/v1/countries/'+slug(code));
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState('');
  if(creating&&!owner)return <Empty text="Company owner access is required to add a country."/>;
  if(!creating&&!details)return <><Header name="Manage country" description="Country settings" back={['/countries','Countries']}/><Empty text={loadError||'Loading country…'}/></>;
  const market=details?.market;
  const config=market?.config||{};
  const created=market?.code||'';
  async function submit(event:FormEvent<HTMLFormElement>){
    event.preventDefault();const values=toObject(event.currentTarget);
    setBusy(true);setError('');
    const key=creating?String(values.code).trim().toUpperCase():created;
    try {
      await run('/v1/countries/'+(creating?'create':slug(created)),{
        ...values,code:key,onboardingEnabled:new FormData(event.currentTarget).has('onboardingEnabled'),currencies:split(values.currencies).map(c=>c.toUpperCase()),defaultCurrency:String(values.defaultCurrency).trim().toUpperCase(),
        taxBps:Math.round(Number(values.taxRate)*100),graceDays:Number(values.graceDays),retentionDays:Number(values.retentionDays),registrationRetention:{rejected:Number(values.rejected),withdrawn:Number(values.withdrawn),abandoned:Number(values.abandoned)},
        pilotEmails:split(values.pilotEmails),requiredDocuments:String(values.requiredDocuments||'').split(/\r?\n/).map(label=>label.trim()).filter(Boolean),
      },creating?'Country added.':'Country settings saved.');
      if(creating)router.push('/countries/'+slug(key));
      else refresh();
    }catch(e){setError((e as Error).message);}finally{setBusy(false);}
  }
  return <>
    <Header name={creating?'Add country':market.name} description={creating?'Create a country profile, then configure hosting and payment routing.':'Manage signup, local billing defaults, and country policies.'}
      back={['/countries','Countries']}>{market&&<Badge value={market.config.onboardingEnabled===false?'disabled':market.state}/>}</Header>
    <div className="admin-editor">
      <form className="admin-stack" onSubmit={submit} key={code}>
        <FormFeedback error={error}/>
        <fieldset className="plain-fieldset" disabled={!owner}>
          <Panel name="Country profile" description="Set the country identity and public signup availability.">
            <Grid fields={[
              ...(creating?[field('code','ISO country code','',{required:true,hint:'Two letters, for example KE.'})]:[]),
              field('onboardingEnabled','Enable school onboarding',config.onboardingEnabled!==false,{type:'checkbox',hint:'Permit submissions and final approvals while signup is open, or for invited pilot schools.'}),
              field('name','Country name',market?.name,{required:true}),field('state','Signup status',market?.state||'draft',{options:options(['draft','pilot','open','paused'])}),
              field('locale','Locale',config.locale||'en',{required:true}),field('timezone','Time zone',config.timezone||'UTC',{required:true}),
            ]}/>
          </Panel>
          <Panel name="Billing defaults" description="Credential accounts and checkout rules are configured in Payment routing.">
            <Grid fields={[
              field('currencies','Supported currencies',config.currencies?.join(', '),{required:true,hint:'ISO currency codes separated by commas.'}),
              field('defaultCurrency','Default currency',config.defaultCurrency,{required:true}),
              field('issuer','Default invoice issuer',config.issuer),field('taxNumber','Tax registration number',config.taxNumber),
              field('taxRate','Default tax rate (%)',(config.taxBps||0)/100,{type:'number'}),
              field('graceDays','Payment grace days',config.graceDays??7,{type:'number',required:true}),
            ]}/>
          </Panel>
          <Panel name="Signup and retention" description="Control who can apply and what a school must provide.">
            <Grid fields={[
              field('termsVersion','Terms version',config.termsVersion||'1',{required:true}),
              field('dpaVersion','Data processing agreement version',config.dpaVersion),
              field('dpaText','Data processing agreement',config.dpaText,{type:'textarea',full:true}),
              ...['rejected','withdrawn','abandoned'].map(key=>field(key,key[0].toUpperCase()+key.slice(1)+' registration retention (days)',config.registrationRetention?.[key]??(key==='abandoned'?180:90),{type:'number',required:true})),
              field('retentionDays','Retention review (days)',config.retentionDays??365,{type:'number',required:true}),
              field('termsText','Signup terms',config.termsText,{type:'textarea',full:true}),
              field('termsTextFr','Signup terms in French',config.termsTextFr,{type:'textarea',full:true}),
              field('dpaTextFr','Data processing agreement in French',config.dpaTextFr,{type:'textarea',full:true}),
              field('verificationRequirementsFr','Verification instructions in French',config.verificationRequirementsFr,{type:'textarea',full:true}),
              field('verificationRequirements','Verification requirements',config.verificationRequirements,{type:'textarea',full:true}),
              field('requiredDocuments','Required application documents',(config.requiredDocuments||[]).join('\n'),{type:'textarea',full:true,hint:'Country defaults for sectors without published requirements. One document per line, up to five.'}),
              field('pilotEmails','Pilot email addresses',config.pilotEmails?.join(', '),{type:'textarea',full:true,hint:'Required for invited schools when signup is in pilot mode.'}),
            ]}/>
          </Panel>
        </fieldset>
        {owner&&<Save busy={busy} caption={creating?'Create country':'Save country'} back="/countries"/>}
      </form>
      <aside className="admin-stack">
        {market&&<Panel name="Registration requirements"><Link href={'/countries/'+market.code+'/intake/k12'}>Manage country and sector requirements</Link></Panel>}
        {market&&<Panel name="Country overview"><Summary items={[
          ['Country code',market.code],['Schools',details?.counts.schools||0],['Applications to review',details?.counts.applications||0],
          ['Enabled payment rules',details?.counts.rules||0],['Hosting region',details?.placements?.map((p:Item)=>sectorName(p.education_sector)+' · '+p.region).join(', ')||'Unassigned'],
        ]}/></Panel>}
        <Panel name={market?'Related configuration':'After setup'}>
          <div className="admin-links">
            {market?<>{educationSectors.map(sector=><Link key={sector} href={'/hosting/placements/'+slug(market.code)+'/'+sector}><Server size={16}/>{sectorName(sector)} hosting<ArrowRight size={15}/></Link>)}
              {owner&&<Link href={'/payment-routing?country='+slug(market.code)+'&tab=rules'}><CreditCard size={16}/>Payment routing<ArrowRight size={15}/></Link>}</>:
              <p>Save the country to assign a hosting region and add checkout rules.</p>}
          </div>
        </Panel>
      </aside>
    </div>
  </>;
}

export function PaymentRoutingPage({data,path,country,initialTab,preferredAccount,run}:{data:Item;path:string[];country:string;initialTab?:string;preferredAccount?:string;run:Run}){
  const {data:routing,error,refresh}=useApi('/v1/payment-routing');
  if(!routing)return <><Header name="Payment routing" description="Manage merchant accounts and country checkout rules."/><Empty text={error||'Loading payment routing…'}/></>;
  if(path[0]==='accounts'&&path[1]==='new'&&!path[2])return <MerchantAdapterPicker country={country}/>;
  if(path[0]==='accounts'&&path[1])return <AccountEditor key={path[1]+(path[2]||'')} data={data} routing={routing} identifier={path[1]} adapter={path[2]} country={country} run={run} refresh={refresh}/>;
  if(path[0]==='rules'&&path[1])return <RuleEditor key={path[1]} data={data} routing={routing} identifier={path[1]} country={country} preferredAccount={preferredAccount} run={run} refresh={refresh}/>;
  return <RoutingDirectory data={data} routing={routing} country={country} initialTab={initialTab} refresh={refresh}/>;
}
function RoutingDirectory({data,routing,country,initialTab,refresh}:{data:Item;routing:Item;country:string;initialTab?:string;refresh:()=>void}){
  const [tab,setTab]=useState(initialTab==='rules'?'rules':'accounts');
  const [search,setSearch]=useState('');
  const [adapter,setAdapter]=useState('');
  const [mode,setMode]=useState('');
  useEffect(()=>{if(initialTab==='rules')setTab('rules');},[initialTab]);
  const [checking,setChecking]=useState('');
  const [outcome,setOutcome]=useState<Item>();
  const [error,setError]=useState('');
  const names=Object.fromEntries(data.countries.map((c:Item)=>[c.code,c.name]));
  const accounts=routing.accounts.filter((a:Item)=>(!country||a.country===country)&&(!adapter||a.provider===adapter)&&(!mode||a.mode===mode)
    &&(a.name+' '+a.merchant+' '+a.country+' '+a.provider).toLowerCase().includes(search.toLowerCase()));
  const accountMap=new Map<string,Item>(routing.accounts.map((a:Item)=>[a.id,a]));
  const rules=routing.rules.filter((r:Item)=>(!country||r.country===country)&&(!adapter||r.provider===adapter)&&(!mode||r.mode===mode)
    &&([r.currency,r.country,r.method,r.provider,accountMap.get(r.account_id)?.name||r.merchant].join(' ')).toLowerCase().includes(search.toLowerCase()));
  const variant=country?'?country='+slug(country):'';
  async function test(rule:Item){
    setChecking(rule.id);setOutcome(undefined);setError('');
    try{setOutcome(await api('/v1/payment-routing/rules/'+slug(rule.id)+'/test',{email:data.actor.email}));refresh();}
    catch(e){setError((e as Error).message);}
    finally{setChecking('');}
  }
  return <>
    <Header name="Payment routing" description="Connect country-specific merchant accounts and decide which one handles each checkout.">
      <NewLink href={'/payment-routing/accounts/new'+variant} secondary>Add merchant account</NewLink>
      <NewLink href={'/payment-routing/rules/new'+variant}>Add routing rule</NewLink>
    </Header>
    <div className="admin-metrics">
      {[['Merchant accounts',routing.accounts.filter((r:Item)=>!country||r.country===country).length,KeyRound],
        ['Routing rules',routing.rules.filter((r:Item)=>!country||r.country===country).length,Link2],
        ['Active checkout routes',routing.rules.filter((r:Item)=>(!country||r.country===country)&&r.mode==='live'&&r.enabled&&(!r.account_id||accountMap.get(r.account_id)?.enabled)).length,CreditCard]].map(([label,count,Icon]:any)=>
        <div className="card money-card" key={label}><span className="metric-icon mint"><Icon size={18}/></span><span><small>{label}</small><strong>{count}</strong></span></div>)}
    </div>
    <div className="tabs"><button className={'tab '+(tab==='accounts'?'selected':'')} onClick={()=>{setTab('accounts');setSearch('');}}>Merchant accounts</button>
      <button className={'tab '+(tab==='rules'?'selected':'')} onClick={()=>{setTab('rules');setSearch('');}}>Routing rules</button></div>
    <FormFeedback error={error} notice={outcome?.message}/>
    {outcome?.url&&<p className="notice"><a href={outcome.url} className="link-button" target="_blank" rel="noreferrer">Open sandbox checkout<ExternalLink size={15}/></a></p>}
    <section className="card">
      <div className="table-tools admin-filters"><SearchField value={search} onChange={setSearch} placeholder={tab==='accounts'?'Search merchant accounts…':'Search routing rules…'}/>
        <div className="inline-tools"><select aria-label="Payment adapter" value={adapter} onChange={e=>setAdapter(e.target.value)}><option value="">All adapters</option>{Object.entries(gatewayLabels).map(([value,label])=><option key={value} value={value}>{label}</option>)}</select>
          <select aria-label="Payment environment" value={mode} onChange={e=>setMode(e.target.value)}><option value="">All environments</option><option value="test">Sandbox</option><option value="live">Live</option></select></div>
      </div>
      {tab==='accounts'?(accounts.length?<Table head={['Merchant account','Country','Adapter','Environment','Status','']}>{accounts.map((a:Item)=><tr key={a.id}>
        <td><Link href={'/payment-routing/accounts/'+slug(a.id)} className="record"><span className="metric-icon mint"><KeyRound size={16}/></span>
          <span><strong>{a.name}</strong><small>{a.hasCredential?'Credentials configured':'Credentials pending'}</small></span></Link></td>
        <td><Country code={a.country} name={names[a.country]}/></td><td>{gatewayLabels[a.provider]}</td><td>{a.mode==='test'?'Sandbox':'Live'}</td>
        <td><Badge value={a.enabled?'active':'disabled'}/></td><td><Link className="button secondary small" href={'/payment-routing/accounts/'+slug(a.id)}>Manage</Link></td>
      </tr>)}</Table>:<Empty text="No merchant accounts match. Add an account to reuse its credentials across checkout rules."/>):
      rules.length?<Table head={['Country and currency','Method','Merchant account','Priority','Environment','State','']}>{rules.map((r:Item)=>{
        const a=accountMap.get(r.account_id);const active=r.enabled&&(!r.account_id||a?.enabled);
        return <tr key={r.id}><td><Country code={r.country} name={names[r.country]}/><small className="block">{r.currency}</small></td>
          <td>{title(r.method)}</td><td><strong>{a?.name||r.merchant}</strong><small className="block">{gatewayLabels[r.provider]}{!a?' · Legacy route':''}</small></td>
          <td>{r.priority}</td><td>{r.mode==='test'?'Sandbox':'Live'}</td><td><Badge value={active?'active':r.enabled?'account_disabled':'disabled'}/></td>
          <td><div className="inline-tools"><Link className="button secondary small" href={'/payment-routing/rules/'+slug(r.id)}>Edit rule</Link>
            {r.mode==='test'&&active&&<button className="button secondary small" disabled={checking===r.id} onClick={()=>void test(r)}>{checking===r.id?'Testing…':'Test'}</button>}</div></td></tr>;
      })}</Table>:<Empty text="No routing rules match your filters."/>}
    </section>
    {tab==='rules'&&routing.tests.some((entry:Item)=>!country||entry.country===country)&&<div className="admin-space"><Panel name="Sandbox activity" description="Test checkouts have their own records.">
      <Table head={['Market','Reference','Status','Created']}>{routing.tests.filter((entry:Item)=>!country||entry.country===country).map((entry:Item)=><tr key={entry.id}>
        <td><Country code={entry.country}/> · {entry.currency}</td><td><code>{entry.reference}</code></td><td><Badge value={entry.state}/></td><td>{date(entry.created_at)}</td>
      </tr>)}</Table></Panel></div>}
  </>;
}

function MerchantAdapterPicker({country}:{country:string}){
  const copy:Record<string,string>={paystack:'Use the secret key for a country-specific Paystack merchant.',flutterwave:'Configure both the private API key and callback signing secret.',
    coralpay:'Connect a certified CoralPay merchant bridge.',interswitch:'Configure Nigeria Web Checkout or a merchant bridge.'};
  return <><Header name="Add merchant account" description="Choose the gateway whose credentials you want to configure." back={['/payment-routing','Payment routing']}/>
    <div className="market-grid">{Object.entries(gatewayLabels).map(([name,label])=><section className="card country-card" key={name}>
      <div className="country-card-top"><span className="metric-icon mint"><CreditCard size={18}/></span><div><h2>{label}</h2><p>{copy[name]}</p></div></div>
      <Link className="button secondary" href={'/payment-routing/accounts/new/'+name+(country?'?country='+slug(country):'')}>Configure {label}<ArrowRight size={15}/></Link>
    </section>)}</div></>;
}
function AccountEditor({data,routing,identifier,adapter,country,run,refresh}:{data:Item;routing:Item;identifier:string;adapter?:string;country:string;run:Run;refresh:()=>void}){
  const router=useRouter();
  const account=routing.accounts.find((a:Item)=>a.id===identifier);
  const creating=identifier==='new';
  const provider=account?.provider||adapter||'paystack';
  const [market,setMarket]=useState(account?.country||country||data.countries[0]?.code||'');
  const [mode,setMode]=useState(account?.mode||'test');
  const [managedBridge,setBridge]=useState(Boolean(account?.bridgeUrl)||provider==='coralpay');
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState('');
  if(!gatewayLabels[provider]||!creating&&!account)return <Empty text="Merchant account not found."/>;
  const bridge=provider==='coralpay'||provider==='interswitch'&&managedBridge;
  const direct=provider==='interswitch'&&!bridge;
  const providerHints:Record<string,string>={
    paystack:'Use the secret key for this Paystack account. Paystack signs callbacks with the same key.',
    flutterwave:'Use the private API key and the callback signing secret for this Flutterwave account.',
    coralpay:'Use a bridge URL approved for CoralPay and the private credential shared with that bridge.',
    interswitch:bridge?'Use the approved bridge and its shared credential.':'Enter the Interswitch Nigeria merchant code, pay item ID, and webhook signing secret.',
  };
  async function submit(event:FormEvent<HTMLFormElement>){
    event.preventDefault();const values=toObject(event.currentTarget);
    setBusy(true);setError('');
    try{
      const result=await run('/v1/payment-routing/accounts'+(creating?'':'/'+slug(identifier)),
        {...values,country:market,provider,mode,enabled:Boolean(values.enabled),...(bridge?{}:{bridgeUrl:''})},
        creating?'Merchant account created.':'Merchant account saved.');
      refresh();
      if(creating)router.push('/payment-routing/accounts/'+slug(result.id));
    }catch(e){setError((e as Error).message);}finally{setBusy(false);}
  }
  const activeRules=routing.rules.filter((r:Item)=>r.account_id===identifier);
  return <>
    <Header name={creating?'Add '+gatewayLabels[provider]+' account':account.name}
      description="Store one set of credentials for a country, adapter, and environment. Reuse it across multiple checkout rules."
      back={['/payment-routing','Payment routing']}>{account&&<Badge value={account.enabled?'active':'disabled'}/>}</Header>
    <div className="admin-editor"><form className="admin-stack" onSubmit={submit}><FormFeedback error={error}/>
      <Panel name="Account details">
        <div className="form-grid padded">
          <Control field={field('name','Account name',account?.name,{required:true,hint:'For example, Paystack Nigeria · Primary.'})}/>
          <Control field={field('adapter','Payment adapter',gatewayLabels[provider],{options:[{value:gatewayLabels[provider],label:gatewayLabels[provider]}]})}/>
          <label className="field"><span>Country</span><select aria-label="Country" value={market} disabled={!creating} onChange={e=>setMarket(e.target.value)} required>{data.countries.map((c:Item)=><option key={c.code} value={c.code}>{c.name}</option>)}</select></label>
          <label className="field"><span>Environment</span><select aria-label="Environment" value={mode} disabled={!creating} onChange={e=>setMode(e.target.value)}><option value="test">Sandbox</option><option value="live">Live</option></select></label>
          <Control field={field('enabled','Enable account for checkout rules',account?.enabled||false,{type:'checkbox',full:true})}/>
        </div>
      </Panel>
      <Panel name={gatewayLabels[provider]+' credentials'} description={providerHints[provider]}>
        <div className="form-grid padded" key={provider}>
          {provider==='interswitch'&&<label className="field full"><span>Integration type</span><select aria-label="Integration type" value={bridge?'bridge':'direct'} onChange={e=>setBridge(e.target.value==='bridge')}><option value="direct">Nigeria Web Checkout</option><option value="bridge">Merchant bridge</option></select></label>}
          {(direct||bridge)&&<Control field={field('merchant',direct?'Merchant code':'Bridge merchant identifier',account?.merchant,{required:true})}/>}
          {direct&&<Control field={field('payItemId','Pay item ID',account?.payItemId,{required:true})}/>}
          {bridge&&<Control field={field('bridgeUrl','Approved merchant bridge URL',account?.bridgeUrl,{type:'url',full:true,required:true})}/>}
          <Control field={field('credential',direct?'Webhook signing secret':bridge?'Bridge credential':'Secret API key','',{type:'password',hint:account?.hasCredential?'Leave blank to keep the saved credential.':'Stored encrypted when entered here.'})}/>
          <Control field={field('secretRef','Credential environment reference',account?.secretRef,{hint:'Use this field to reference a secret already set on the server.'})}/>
          {provider==='flutterwave'&&<>
            <Control field={field('webhookSecret','Callback signing secret','',{type:'password',hint:account?.hasWebhookSecret?'Leave blank to keep the saved secret.':'Used to verify Flutterwave callbacks.'})}/>
            <Control field={field('webhookRef','Callback environment reference',account?.webhookRef)}/>
          </>}
        </div>
      </Panel>
      <Save busy={busy} caption={creating?'Create merchant account':'Save merchant account'} back="/payment-routing"/>
    </form><aside className="admin-stack">
      <Panel name="Checkout scope"><Summary items={[
        ['Adapter',gatewayLabels[provider]],['Country',market?<Country code={market}/>: '—'],['Environment',mode==='test'?'Sandbox':'Live'],
        ['Linked rules',activeRules.length],
      ]}/>
      {account&&<div className="padded"><Link className="button secondary" href={'/payment-routing/rules/new?country='+slug(market)+'&account='+slug(account.id)}>Create a rule<ArrowRight size={15}/></Link></div>}
      </Panel>
      <Panel name="Credential changes"><div className="padded subtle">A new credential takes effect for future checkouts. Pending payments continue to use the credential they started with.</div></Panel>
    </aside></div>
  </>;
}
function RuleEditor({data,routing,identifier,country,preferredAccount,run,refresh}:{data:Item;routing:Item;identifier:string;country:string;preferredAccount?:string;run:Run;refresh:()=>void}){
  const router=useRouter();
  const existing=routing.rules.find((r:Item)=>r.id===identifier);
  const creating=identifier==='new';
  const preferred=routing.accounts.find((a:Item)=>a.id===preferredAccount);
  const [market,setMarket]=useState(existing?.country||preferred?.country||country||data.countries[0]?.code||'');
  const [mode,setMode]=useState(existing?.mode||preferred?.mode||'test');
  const [account,setAccount]=useState(existing?.account_id||preferred?.id||'');
  const [currency,setCurrency]=useState(existing?.currency||data.countries.find((c:Item)=>c.code===market)?.config.defaultCurrency||'');
  const [method,setMethod]=useState(existing?.method||'card');
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState('');
  if(!creating&&!existing)return <Empty text="Payment routing rule not found."/>;
  const candidate=routing.accounts.filter((a:Item)=>a.country===market&&a.mode===mode);
  const placement=candidate.find((a:Item)=>a.id===account);
  const currencies=data.countries.find((c:Item)=>c.code===market)?.config.currencies||[];
  async function submit(event:FormEvent<HTMLFormElement>){
    event.preventDefault();const values=toObject(event.currentTarget);
    setBusy(true);setError('');
    try{
      await run('/v1/payment-routing/rules'+(creating?'':'/'+slug(identifier)),
        {country:market,currency,mode,method,accountId:account,priority:Number(values.priority),enabled:Boolean(values.enabled)},
        'Routing rule saved.');
      refresh();router.push('/payment-routing?tab=rules');
    }catch(e){setError((e as Error).message);}finally{setBusy(false);}
  }
  return <>
    <Header name={creating?'Add routing rule':'Manage routing rule'} description="Match the checkout country, currency, method, and environment to a merchant account."
      back={['/payment-routing?tab=rules','Payment routing']}/>
    <div className="admin-editor"><form className="admin-stack" onSubmit={submit}>
      <FormFeedback error={error}/>
      {existing&&!existing.account_id&&<p className="notice">This rule uses legacy credentials. Select a reusable merchant account to update future checkouts.</p>}
      <Panel name="Checkout match">
        <div className="form-grid padded">
          <label className="field"><span>Country</span><select aria-label="Country" value={market} disabled={!creating} onChange={e=>{setMarket(e.target.value);setAccount('');setCurrency(data.countries.find((c:Item)=>c.code===e.target.value)?.config.defaultCurrency||'');}}>{data.countries.map((c:Item)=><option key={c.code} value={c.code}>{c.name}</option>)}</select></label>
          <label className="field"><span>Currency</span><select aria-label="Currency" value={currency} disabled={!creating} onChange={e=>setCurrency(e.target.value)}>{currencies.map((c:string)=><option key={c}>{c}</option>)}</select></label>
          <label className="field"><span>Payment method</span><select aria-label="Payment method" value={method} disabled={!creating} onChange={e=>setMethod(e.target.value)}>{options(['card','bank_transfer','mobile_money']).map(o=><option key={o.value} value={o.value}>{o.label}</option>)}</select></label>
          <label className="field"><span>Environment</span><select aria-label="Environment" value={mode} disabled={!creating} onChange={e=>{setMode(e.target.value);setAccount('');}}><option value="test">Sandbox</option><option value="live">Live</option></select></label>
        </div>
      </Panel>
      <Panel name="Merchant account" description="Lower priority numbers are selected first among enabled rules.">
        <div className="form-grid padded">
          <label className="field full"><span>Account</span><select aria-label="Merchant account" value={account} onChange={e=>setAccount(e.target.value)} required><option value="">Choose a merchant account</option>{candidate.map((a:Item)=><option key={a.id} value={a.id}>{a.name} · {gatewayLabels[a.provider]}{a.enabled?'':' (disabled)'}</option>)}</select>
            {!candidate.length&&<small><Link className="link-button" href={'/payment-routing/accounts/new?country='+slug(market)}>Add an account for this country</Link></small>}</label>
          <Control field={field('priority','Priority',existing?.priority??10,{type:'number',required:true})}/>
          <Control field={field('enabled','Enable routing rule',existing?.enabled||false,{type:'checkbox'})}/>
        </div>
      </Panel>
      <Save busy={busy||!account} caption={creating?'Create routing rule':'Save routing rule'} back="/payment-routing?tab=rules"/>
    </form><aside><Panel name="Rule summary"><Summary items={[
      ['Country',market?<Country code={market}/>: '—'],['Currency',currency||'—'],['Method',title(method)],['Environment',mode==='test'?'Sandbox':'Live'],
      ['Account',placement?.name||'Unassigned'],
    ]}/></Panel></aside></div>
  </>;
}

export function HostingPage({data,path,run,country}:{data:Item;path:string[];run:Run;country:string}){
  const {data:catalog,error,refresh}=useApi('/v1/hosting');
  if(!catalog)return <><Header name="Hosting" description="Manage approved regions and country deployments."/><Empty text={error||'Loading hosting…'}/></>;
  if(path[0]==='regions'&&path[1]&&data.actor.owner)return <RegionEditor key={path[1]} id={path[1]} catalog={catalog} run={run} refresh={refresh}/>;
  if(path[0]==='placements'&&path[1]){
    const sector=path[2]||'k12';
    if(!educationSectors.includes(sector as EducationSector))return <Empty text="Unknown education system."/>;
    return <PlacementEditor key={path.join('/')} sector={sector as EducationSector} code={path[1]} catalog={catalog} run={run} refresh={refresh} owner={data.actor.owner}/>;
  }
  const assignments=catalog.countries.filter((c:Item)=>!country||c.code===country);
  return <>
    <Header name="Hosting" description="Manage the region catalog and assign deployments by country and education system.">
      {data.actor.owner&&<NewLink href="/hosting/regions/new">Add hosting region</NewLink>}
    </Header>
    <Panel name="Country placements" description="Manage separate integrations for basic and secondary schools and higher institutions.">
      {assignments.length?<Table head={['Country','Education system','Region','Deployment','Schools','Status','']}>{assignments.flatMap((c:Item)=>educationSectors.map(sector=>{
        const configured=catalog.placements.find((p:Item)=>p.country===c.code&&p.education_sector===sector);
        return <tr key={c.code+sector}><td><Country code={c.code} name={c.name}/></td><td>{sectorName(sector)}</td><td>{configured?.region_name||'Unassigned'}</td>
          <td>{configured?.label||'—'}</td><td>{configured?.schools??0}</td><td><Badge value={configured?.region_state||'unassigned'}/></td>
          <td><Link href={'/hosting/placements/'+slug(c.code)+'/'+sector} className="button secondary small">{configured?.hosting_region_id?'Manage placement':'Assign region'}</Link></td></tr>;
      }))}</Table>:<Empty text="No countries are visible in this view."/>}
    </Panel>
    <div className="admin-space"><Panel name="Hosting regions" description="Register a provider and location before routing a country to its infrastructure.">
      {catalog.regions.length?<Table head={['Region','Provider','Location','Countries','State','']}>{catalog.regions.map((r:Item)=><tr key={r.id}>
        <td><strong>{r.name}</strong><small className="block">{r.code}</small></td><td>{r.provider}</td><td>{r.location}</td>
        <td>{catalog.placements.filter((p:Item)=>p.hosting_region_id===r.id).map((p:Item)=>p.country).join(', ')||'—'}</td>
        <td><Badge value={r.state}/></td><td>{data.actor.owner&&<Link className="button secondary small" href={'/hosting/regions/'+slug(r.id)}>Manage region</Link>}</td>
      </tr>)}</Table>:<Empty text="No hosting regions are registered."/>}
    </Panel></div>
  </>;
}
function RegionEditor({id,catalog,run,refresh}:{id:string;catalog:Item;run:Run;refresh:()=>void}){
  const router=useRouter();
  const creating=id==='new';
  const region=catalog.regions.find((r:Item)=>r.id===id);
  const [busy,setBusy]=useState(false),[error,setError]=useState('');
  if(!creating&&!region)return <Empty text="Hosting region not found."/>;
  async function submit(e:FormEvent<HTMLFormElement>){
    e.preventDefault();const form=toObject(e.currentTarget);
    setBusy(true);setError('');
    try{
      const response=await run('/v1/hosting/regions'+(creating?'':'/'+slug(id)),{...form,code:region?.code||String(form.code).trim().toLowerCase()},'Hosting region saved.');
      refresh();if(creating)router.push('/hosting/regions/'+slug(response.id));
    }catch(e){setError((e as Error).message);}finally{setBusy(false);}
  }
  return <><Header name={creating?'Add hosting region':region.name} description="Register the infrastructure provider and approved deployment location."
    back={['/hosting','Hosting']}>{region&&<Badge value={region.state}/>}</Header>
    <div className="admin-editor"><form className="admin-stack" onSubmit={submit}>
      <FormFeedback error={error}/>
      <Panel name="Region details"><Grid fields={[
        ...(creating?[field('code','Region code','',{required:true,hint:'For example, hetzner-fsn1.'})]:[]),
        field('name','Region name',region?.name,{required:true}),field('provider','Infrastructure provider',region?.provider,{required:true}),
        field('location','Geographic location',region?.location,{required:true}),
        field('state','State',region?.state||'active',{options:options(['active','maintenance','retired'])}),
        field('notes','Operations notes',region?.notes,{type:'textarea',full:true}),
      ]}/></Panel>
      <Save busy={busy} caption={creating?'Create region':'Save region'} back="/hosting"/>
    </form><aside><Panel name="Assigned countries"><div className="admin-links">
      {catalog.placements.filter((p:Item)=>p.hosting_region_id===id).map((p:Item)=><Link key={p.id} href={'/hosting/placements/'+slug(p.country)+'/'+p.education_sector}><Country code={p.country}/><span>{p.label}</span><ArrowRight size={15}/></Link>)}
      {!catalog.placements.some((p:Item)=>p.hosting_region_id===id)&&<p>No countries assigned.</p>}
    </div></Panel></aside></div></>;
}
function PlacementEditor({code,sector,catalog,run,refresh,owner}:{code:string;sector:EducationSector;catalog:Item;run:Run;refresh:()=>void;owner:boolean}){
  const market=catalog.countries.find((c:Item)=>c.code===code);
  const placement=catalog.placements.find((p:Item)=>p.country===code&&p.education_sector===sector);
  const [busy,setBusy]=useState(false),[error,setError]=useState('');
  if(!market)return <Empty text="Country not found in your hosting scope."/>;
  const regions=catalog.regions.filter((r:Item)=>r.state==='active'||r.id===placement?.hosting_region_id);
  async function submit(e:FormEvent<HTMLFormElement>){
    e.preventDefault();const form=toObject(e.currentTarget);
    setBusy(true);setError('');
    try{await run('/v1/hosting/placements/'+slug(code),{...form,educationSector:sector,confirmSwitch:Boolean(form.confirmSwitch),disableLegacy:Boolean(form.disableLegacy)},'Country routing saved.');refresh();}
    catch(e){setError((e as Error).message);}finally{setBusy(false);}
  }
  return <><Header name={market.name+' · '+sectorName(sector)} description="Choose the region and the existing school management endpoints for this country." back={['/hosting','Hosting']}/>
    <div className="admin-editor"><form className="admin-stack" onSubmit={submit}>
      <FormFeedback error={error}/>
      <fieldset className="plain-fieldset" disabled={!owner}>
        <Panel name="Placement" description="Select the region already approved for this deployment.">
          <Grid fields={[
            field('regionId','Hosting region',placement?.hosting_region_id||'',{required:true,options:[{value:'',label:'Select a hosting region'},...regions.map((r:Item)=>({value:r.id,label:r.name+' · '+r.provider}))]}),
            field('label','Deployment name',placement?.label||market.name+' '+sectorName(sector),{required:true}),
            field('portalUrl','School management portal URL',placement?.portal_url,{type:'url',full:true,hint:'Schools use this endpoint to open their modules.'}),
          ]}/>
          {!regions.length&&owner&&<div className="padded"><Link href="/hosting/regions/new" className="button secondary">Register an active region</Link></div>}
        </Panel>
        <Panel name="Integration endpoints">
          <Grid fields={[
            field('webhookUrl','Webhook destination URL',placement?.webhook_url,{type:'url',full:true,hint:'Use a host approved for integration deliveries.'}),
            field('signingSecret','New webhook signing secret','',{type:'password',hint:'At least 32 characters. Leave blank to retain the saved secret.'}),
            field('signingRef','Webhook signing environment reference',placement?.signingRef),
            ...(sector==='k12'?[field('credentialRef','Legacy bearer environment reference',placement?.credentialRef,{full:true,hint:'Use scoped credentials from Integrations for new consumers.'}),
            field('disableLegacy','Disable the legacy bearer credential',false,{type:'checkbox',full:true,hint:'Enable this after all callers have moved to scoped credentials.'})]:[]),
          ]}/>
        </Panel>
        {!!placement?.schools&&<div className="card padded"><Control field={field('confirmSwitch','I have prepared the target deployment for existing schools',false,
          {type:'checkbox',hint:'A move clears module readiness and revokes existing service credentials for this system. Issue new credentials to the destination.'})}/></div>}
      </fieldset>
      {owner&&<Save busy={busy||!regions.length} caption="Save country routing" back="/hosting"/>}
    </form><aside className="admin-stack"><Panel name="Deployment summary"><Summary items={[
      ['Country',<Country code={market.code} name={market.name}/>],['Deployment ID',placement?.id||'Assigned on save'],
      ['Schools',placement?.schools||0],['Current region',placement?.region_name||'Unassigned'],
    ]}/>{placement&&<div className="padded"><Link className="button secondary" href={'/integrations/deployments/'+slug(placement.id)}>Manage integration<ArrowRight size={15}/></Link></div>}</Panel>
      <Panel name="Before switching"><p className="padded subtle">Prepare the target infrastructure and school data before saving a new placement. Provisioning and data transfer are separate operations.</p></Panel></aside>
    </div></>;
}

export function IntegrationsPage({data,path,country,run}:{data:Item;path:string[];country:string;run:Run}){
  const deployment=path[0]==='deployments'?path[1]:undefined;
  const event=path[0]==='deliveries'?path[1]:undefined;
  const [state,setState]=useState('');
  const [page,setPage]=useState(0);
  const query=new URLSearchParams({offset:String(page*25),...(!deployment&&country?{country}:{}),...(deployment?{deployment}:{}),...(state?{state}:{})});
  const {data:info,error,refresh}=useApi(event?'':'/v1/integration-ops?'+query,6000);
  useEffect(()=>{setState('');setPage(0);},[deployment,country]);
  if(event)return <DeliveryPage key={event} event={event} data={data} run={run}/>;
  if(!info)return <><Header name="Integrations" description="Track deployment connections, credentials, and webhook deliveries."/><Empty text={error||'Loading integrations…'}/></>;
  const placement=info.placements.find((p:Item)=>p.id===deployment);
  const open=!deployment||Boolean(placement);
  if(!open)return <Empty text="Deployment not found in your integration scope."/>;
  return <>
    <Header name={placement?placement.label:'Integrations'}
      description={placement?'Manage this deployment’s service access and webhook deliveries.':'Manage school management connections and monitor signed webhook deliveries.'}
      back={placement?['/integrations','Integrations']:undefined}>
      {placement&&<Link className="button secondary" href={'/hosting/placements/'+slug(placement.country)+'/'+placement.education_sector}><Server size={16}/>Hosting settings</Link>}
      {!placement&&<Link className="button secondary" href="/hosting"><Server size={16}/>Hosting</Link>}
    </Header>
    {placement?<DeploymentTools key={placement.id} placement={placement} credentials={info.credentials} owner={data.actor.owner} run={run} refresh={refresh}/>:
      <div className="market-grid">{info.placements.map((p:Item)=><section className="card country-card" key={p.id}><div className="country-card-top">
        <span className={'metric-icon '+flagColor(p.country)}><Webhook size={18}/></span>
        <div><h2>{p.label}</h2><p>{p.country} · {sectorName(p.education_sector)} · {p.region_name||'Unassigned hosting'}</p></div><Badge value={p.webhook_url?'configured':'unconfigured'}/>
      </div>
      <div className="country-details"><div className="attribute"><small>Deployment ID</small><strong>{p.id}</strong></div>
        <div className="attribute"><small>School assignments</small><strong>{p.schools}</strong></div></div>
      <Link className="button secondary" href={'/integrations/deployments/'+slug(p.id)}>View integration<ArrowRight size={15}/></Link>
      </section>)}</div>}
    <div className="admin-metrics admin-space">{[
      ['Queued',Number(info.totals.pending||0)+Number(info.totals.running||0)],['Delivered',info.totals.delivered||0],['Failed',info.totals.failed||0],
    ].map(([label,count])=><div key={label} className="card money-card"><span className="metric-icon mint"><Webhook size={17}/></span><span><small>{label}</small><strong>{count}</strong></span></div>)}</div>
    <Panel name="Webhook deliveries" description="Delivery state and most recent transport result for each event."
      tools={<div className="inline-tools"><select className="composer-select" aria-label="Delivery state" value={state} onChange={e=>{setState(e.target.value);setPage(0);}}>
        <option value="">All states</option>{options(['pending','running','delivered','failed']).map(o=><option value={o.value} key={o.value}>{o.label}</option>)}
      </select><button className="button secondary small" onClick={refresh} aria-label="Refresh webhook deliveries"><RefreshCw size={15}/></button></div>}>
      {info.deliveries.length?<Table head={['Event','Country','Status','Last result','Last attempt','']}>{info.deliveries.map((row:Item)=><tr key={row.id}>
        <td><strong>{row.topic}</strong><small className="block">{row.deployment_id}</small></td><td><Country code={row.country}/></td>
        <td><Badge value={row.state}/></td><td>{row.http_status?'HTTP '+row.http_status:row.outcome?title(row.outcome):'—'}{row.duration_ms!==null&&<small className="block">{row.duration_ms} ms</small>}</td>
        <td>{localTime(row.last_attempt_at)}</td><td><Link className="button secondary small" href={'/integrations/deliveries/'+slug(row.id)}>Details</Link></td>
      </tr>)}</Table>:<Empty text="No webhook events match this view."/>}
      {(page>0||info.hasMore)&&<div className="card-footer pagination"><button className="button secondary small" disabled={page===0} onClick={()=>setPage(n=>n-1)}>Previous</button>
        <span>Page {page+1}</span><button className="button secondary small" disabled={!info.hasMore} onClick={()=>setPage(n=>n+1)}>Next</button></div>}
    </Panel>
    {!deployment&&<div className="admin-space"><Panel name="Administration MCP" description="The operator connection uses scoped OAuth tokens and the same access policies as the portal.">
      <div className="padded mcp-config"><code>/api/mcp</code><p>Use <code>schoolops.read</code> for scoped access and <code>schoolops.request</code> for drafts or requests that require review. Management tools require <code>schoolops.manage</code>.</p>{data.actor.owner&&<Link href="/integrations/mcp">MCP features and access</Link>}</div>
    </Panel></div>}
  </>;
}
function DeploymentTools({placement,credentials,owner,run,refresh}:{placement:Item;credentials:Item[];owner:boolean;run:Run;refresh:()=>void}){
  const [token,setToken]=useState('');
  const [showIssue,setShowIssue]=useState(false);
  const [busy,setBusy]=useState(false),[error,setError]=useState(''),[notice,setNotice]=useState('');
  async function action(doWork:()=>Promise<unknown>,message:string){
    setBusy(true);setError('');setNotice('');
    try{await doWork();setNotice(message);refresh();}catch(e){setError((e as Error).message);}finally{setBusy(false);}
  }
  function issue(event:FormEvent<HTMLFormElement>){
    event.preventDefault();const body=new FormData(event.currentTarget);
    void action(async()=>{
      const result=await run('/v1/integration-ops/deployments/'+slug(placement.id)+'/credentials',
        {label:body.get('label'),scopes:body.getAll('scopes'),expiresInDays:Number(body.get('expiresInDays'))});
      setToken(result.token);setShowIssue(false);
    },'Service credential created.');
  }
  return <>
    <FormFeedback error={error} notice={notice}/>
    <div className="admin-stack">
      <Panel name="Connection" description="Confirm inbound access with the status endpoint and send a signed test event to the configured webhook."
        tools={owner?<button type="button" className="button secondary small" disabled={busy} onClick={()=>void action(
          ()=>run('/v1/integration-ops/deployments/'+slug(placement.id)+'/test',{}),'Test webhook queued.')}>
          <Webhook size={15}/>Send test event</button>:undefined}>
        <Summary items={[
          ['Assigned region',placement.region_name||'Unassigned'],
          ['Webhook destination',placement.webhook_url||'Unconfigured'],
          ['Connection endpoint',<code>{'/api/v1/sms-deployments/'+placement.id+'/connection'}</code>],
          ['Legacy bearer reference',placement.hasLegacyCredential?'Configured':'Unconfigured'],
        ]}/>
      </Panel>
      {owner&&<Panel name="Service credentials" description="Issue an expiring token for read access, module readiness, or SIS count submissions."
        tools={<button type="button" className="button primary small" onClick={()=>setShowIssue(v=>!v)}><Plus size={16}/>Issue credential</button>}>
        {showIssue&&<form className="padded" onSubmit={issue}><div className="form-grid">
          <Control field={field('label','Credential name','',{required:true})}/>
          <Control field={field('expiresInDays','Expires in days',90,{type:'number',required:true})}/>
        </div><div className="check-list settings-space">{[
          ['tenant:read','Read school data and access status'],['readiness:write','Update module readiness'],['counts:write','Submit SIS counts'],['events:write','Publish module events'],
        ].map(([value,label])=><label key={value}><input type="checkbox" name="scopes" value={value} defaultChecked={value==='tenant:read'}/>{label}</label>)}</div>
        <div className="dialog-actions"><button className="button primary" disabled={busy}>Create credential</button></div></form>}
        {token&&<div className="token-display padded"><div><strong>Copy your service credential</strong><p>This token is shown once.</p></div>
          <input aria-label="New service credential" readOnly value={token} onFocus={e=>e.target.select()}/>
          <div className="inline-tools"><button type="button" className="button secondary small" onClick={()=>void navigator.clipboard.writeText(token).then(()=>setNotice('Credential copied.')).catch(()=>setError('Select the token to copy it manually.'))}><Copy size={14}/>Copy credential</button>
            <button type="button" className="button secondary small" onClick={()=>setToken('')}>Hide credential</button></div></div>}
        {credentials.length?<Table head={['Credential','Scopes','Expires','Last used','Status','']}>{credentials.map(c=>{
          const expired=new Date(c.expires_at).getTime()<=Date.now();
          return <tr key={c.id}><td>{c.label}</td><td className="wrap">{c.scopes.join(', ')}</td><td>{date(c.expires_at)}</td><td>{localTime(c.last_used_at)}</td>
            <td><Badge value={c.revoked_at?'revoked':expired?'expired':'active'}/></td>
            <td>{!c.revoked_at&&<button type="button" className="button secondary small" disabled={busy} onClick={()=>{
              if(window.confirm('Revoke this service credential? Consumers using it will lose access.'))void action(
                ()=>run('/v1/integration-ops/deployments/'+slug(placement.id)+'/credentials/'+slug(c.id)+'/revoke',{}),'Credential revoked.');
            }}>Revoke</button>}</td></tr>;
        })}</Table>:<Empty text="No scoped credentials have been issued."/>}
      </Panel>}
    </div>
  </>;
}
function DeliveryPage({event,data,run}:{event:string;data:Item;run:Run}){
  const view=useApi('/v1/integration-ops/deliveries/'+slug(event),4000);
  const [busy,setBusy]=useState(false),[error,setError]=useState(''),[notice,setNotice]=useState('');
  if(!view.data)return <Empty text={view.error||'Loading delivery…'}/>;
  const delivery=view.data.event;
  const replay=data.actor.owner||data.actor.memberships.some((m:Item)=>m.role==='ops'&&(!m.country||m.country===delivery.country));
  const back='/integrations/deployments/'+slug(delivery.deployment_id);
  async function replayEvent(){
    setBusy(true);setError('');
    try{await run('/v1/integration-ops/deliveries/'+slug(event)+'/replay',{});setNotice('Replay queued with the original event ID.');view.refresh();}
    catch(e){setError((e as Error).message);}finally{setBusy(false);}
  }
  return <><Header name="Webhook delivery" description={delivery.topic} back={[back,'Deployment integration']}>
    <Badge value={delivery.state}/>{replay&&['failed','delivered'].includes(delivery.state)&&<button type="button" className="button secondary" onClick={()=>void replayEvent()} disabled={busy}><RefreshCw size={15}/>Replay event</button>}
  </Header><FormFeedback error={error} notice={notice}/>
  <Panel name="Delivery attempts" description="A replay uses the original event ID so the receiving deployment can deduplicate it.">
    {view.data.attempts.length?<Table head={['Attempt','Result','HTTP','Duration','Recorded','Details']}>{view.data.attempts.map((row:Item)=><tr key={row.id}>
      <td>{row.attempt}</td><td><Badge value={row.state}/></td><td>{row.http_status||'—'}</td><td>{row.duration_ms} ms</td><td>{localTime(row.created_at)}</td><td>{row.detail}</td>
    </tr>)}</Table>:<Empty text="No attempt has been recorded for this delivery."/>}
  </Panel></>;
}
