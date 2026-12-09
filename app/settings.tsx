'use client';
import {Skeleton} from './skeleton';
import {CaptchaSettings} from './captcha';
import {invoiceFormats,type InvoiceFormat} from '../shared/school-registry';
import { useEffect,useState,type FormEvent,type ReactNode } from 'react';
import { Building2, CheckCircle2, ChevronRight, CircleDollarSign, ImagePlus, Plug2, Plus, ReceiptText, Settings2, ShieldCheck, Upload } from 'lucide-react';
import { api,Badge,Control,Country,currency,date,Empty,Table,title,toMinor,today,type Field,type Item,type ModalData } from './components';
import { useBrand } from './branding';
import Link from './workspace-link';
import { emailProviders,textProviders,whatsappProviders } from './provider-editor';
type Run=(path:string,body:unknown,message?:string)=>Promise<Item>;
type Show=(modal:ModalData)=>void;
const asset=(id:string)=>'/api/v1/brand/assets/'+id;
const options=(list:string[])=>list.map(value=>({value,label:title(value)}));
const f=(name:string,label:string,value?:any,type='text'):Field=>({name,label,value,type});
function fields(data:FormData,keys:string[]) { return Object.fromEntries(keys.map(key=>[key,String(data.get(key)||'')])); }
async function encoded(file:File) {
  if(file.size>1_048_576)throw new Error('Choose an image up to 1 MB.');
  return new Promise<string>((resolve,reject)=>{
    const reader=new FileReader();
    reader.onload=()=>resolve(String(reader.result).split(',')[1]);
    reader.onerror=()=>reject(new Error('Could not read this image.'));
    reader.readAsDataURL(file);
  });
}
function Panel({label,description,actions,children}:{label:string;description?:string;actions?:ReactNode;children?:ReactNode}) {
  return <section className="card settings-panel"><div className="card-head"><div><h2>{label}</h2>{description&&<p>{description}</p>}</div>{actions}</div>{children}</section>;
}
const labels=[
  {id:'general',name:'General',icon:Settings2},{id:'brand',name:'Branding',icon:ImagePlus},{id:'invoices',name:'Invoices & tax',icon:ReceiptText},
  {id:'providers',name:'Providers',icon:Plug2},{id:'policies',name:'Access policies',icon:ShieldCheck},
];
const brandSlots=[
  ['logoLight','Logo for light backgrounds','Used on light portal and email surfaces.'],
  ['logoDark','Logo for dark backgrounds','Used on dark portal surfaces.'],
  ['wordmark','Wordmark','An optional text-and-logo lockup for the portal header.'],
  ['favicon','Favicon','Used in browser tabs and bookmarks.'],
  ['invoiceLogo','Invoice logo','Saved with issued invoices, receipts, and credit notes.'],
];
type Rule={code:string;label:string;treatment:string;pricing:string;components:{name:string;rateBps:number}[]};
const starterRules:Rule[]=[
  {code:'standard',label:'Standard rate',treatment:'taxable',pricing:'exclusive',components:[{name:'VAT',rateBps:0}]},
  {code:'zero',label:'Zero rated',treatment:'zero_rated',pricing:'exclusive',components:[]},
  {code:'exempt',label:'Exempt',treatment:'exempt',pricing:'exclusive',components:[]},
];

export function Settings({data,run,show,initialTab,marketScope}:{marketScope:string;data:Item;run:Run;show:Show;initialTab?:string}) {
  const [tab,setTab]=useState(labels.find(item=>item.id===initialTab)?.id||'general');
  const [scope,setScope]=useState(marketScope||'global');
  const [config,setConfig]=useState<Item>();
  const [providers,setProviders]=useState<Item>();
  const [error,setError]=useState('');
  const [success,setSuccess]=useState('');
  const [busy,setBusy]=useState(false);
  const [revision,setRevision]=useState(0);
  const [previewTheme,setPreviewTheme]=useState<'light'|'dark'>('light');
  const {refresh}=useBrand();
  const owner=data.actor.owner;
  const market=data.countries.find((m:Item)=>m.code===scope);
  useEffect(()=>{
    if(!owner)return;
    let current=true;
    Promise.all([api('/v1/settings/'+scope),tab==='providers'?api('/v1/providers'):Promise.resolve(undefined)])
      .then(([value,details])=>{if(current){setConfig({...value,scope});if(details)setProviders(details);}})
      .catch(e=>{if(current)setError(e.message);});
    return ()=>{current=false;};
  },[scope,tab,revision,owner]);
  async function commit(task:()=>Promise<unknown>,message:string) {
    setBusy(true);setError('');setSuccess('');
    try{await task();setRevision(x=>x+1);refresh();setSuccess(message);}
    catch(e){setError((e as Error).message);}
    finally{setBusy(false);}
  }
  const change=(value:string)=>{setTab(value);setError('');setSuccess('');};
  const current=config?.scope===scope?config:undefined;
  const general=current?.general;
  const brand=current?.brand;
  function providerTest(provider:Item) {
    show({title:'Send provider test',description:provider.name,submit:'Queue test',
      fields:[{...f('to',provider.channel==='email'?'Recipient email':'Recipient phone',provider.config.testRecipient),required:true}],
      onSubmit:async values=>{await api('/v1/providers/'+provider.id+'/test',values);setSuccess('Test queued. Its status will appear in delivery activity.');setRevision(x=>x+1);}});
  }
  useEffect(()=>{
    if(tab!=='providers'||!owner)return;
    const interval=setInterval(()=>{api('/v1/providers').then(setProviders).catch(()=>{});},5000);
    return ()=>clearInterval(interval);
  },[tab,owner]);
  return <>
    <div className="page-head"><div><h1>Settings</h1><p>Manage company defaults, country overrides, and connected services.</p></div>
      {owner&&<div className="page-actions"><label className="scope-control"><span>Configuration scope</span><select aria-label="Configuration scope" value={scope} onChange={event=>{setScope(event.target.value);setError('');setSuccess('');}}>
        {!marketScope&&<option value="global">Company defaults</option>}{data.countries.map((country:Item)=><option key={country.code} value={country.code}>{country.name}</option>)}
      </select></label></div>}</div>
    <div className="settings-layout">
      <nav className="card settings-nav" aria-label="Settings sections">{labels.filter(item=>owner||item.id==='policies').map(item=><button key={item.id} type="button" className={'nav-link '+(tab===item.id||!owner&&item.id==='policies'?'selected':'')} onClick={()=>change(item.id)}>
        <item.icon size={17}/>{item.name}<ChevronRight className="settings-chevron" size={15}/>
      </button>)}{owner&&<Link className="nav-link" href="/settings/admission">Admission policy</Link>}{owner&&<Link className="nav-link" href="/settings/school-registry"><Building2 size={17}/>School IDs and institution types</Link>}</nav>
      <div className="settings-body">
        {error&&<p className="error" role="alert">{error}</p>}{success&&<p className="settings-success" role="status"><CheckCircle2 size={16}/>{success}</p>}
        {tab==='general'&&owner&&scope==='global'&&<CaptchaSettings/>}
        {tab==='general'&&owner&&(general?<Panel label="Company and operations" description={scope==='global'?'Defaults for every market.':'Editing '+(market?.name||scope)+'. '+Object.keys(current?.overrides.general||{}).length+' settings currently override defaults.'}>
          <form key={scope+revision} className="padded" onSubmit={event=>{
            event.preventDefault();const form=new FormData(event.currentTarget);
            const values={...fields(form,['companyName','supportEmail','billingEmail','phone','companyAddress','locale','timezone','businessOpen','businessClose']),
              ...Object.fromEntries(['defaultGraceDays','supportReplyHours','supportResolutionHours'].map(key=>[key,Number(form.get(key))])),
              ...(scope==='global'?{onboardingGuideEnabled:form.has('onboardingGuideEnabled')}:{}),businessDays:form.getAll('businessDays').map(Number),sendInvoiceReminders:form.has('sendInvoiceReminders'),
              supportEmailUpdates:form.has('supportEmailUpdates'),whatsappNotifications:form.has('whatsappNotifications'),textNotifications:form.has('textNotifications')};
            const changed=scope==='global'?values:Object.fromEntries(Object.entries(values).filter(([key,value])=>JSON.stringify(value)!==JSON.stringify(general[key])));
            void commit(()=>api('/v1/settings/'+scope,{section:'general',values:changed}),'General settings saved.');
          }}>
            <div className="form-grid">{[
              f('companyName','Company name',general.companyName),f('supportEmail','Support inbox email',general.supportEmail,'email'),
              f('billingEmail','Billing email',general.billingEmail,'email'),f('phone','Contact phone',general.phone),
              f('locale','Default locale',general.locale),f('timezone','Default timezone',general.timezone),
              {...f('companyAddress','Company address',general.companyAddress,'textarea'),full:true},
              f('defaultGraceDays','Default payment grace days',general.defaultGraceDays,'number'),
            ].map(field=><Control key={field.name} field={field}/>)}</div>
            {scope==='global'&&<><h3 className="settings-subtitle">School onboarding</h3><Control field={f('onboardingGuideEnabled','Show the onboarding guide to applicants',general.onboardingGuideEnabled,'checkbox')}/></>}
            <h3 className="settings-subtitle">Support hours and targets</h3>
            <div className="check-list">{['Sun','Mon','Tue','Wed','Thu','Fri','Sat'].map((day,index)=><label key={day}><input type="checkbox" name="businessDays" value={index} defaultChecked={general.businessDays.includes(index)}/>{day}</label>)}</div>
            <div className="form-grid settings-space">{[
              f('businessOpen','Opens at',general.businessOpen,'time'),f('businessClose','Closes at',general.businessClose,'time'),
              f('supportReplyHours','First response target (hours)',general.supportReplyHours,'number'),
              f('supportResolutionHours','Resolution target (hours)',general.supportResolutionHours,'number'),
            ].map(field=><Control key={field.name} field={{...field,required:true}}/>)}</div>
            <h3 className="settings-subtitle">Notifications</h3>
            <div className="form-grid">{[
              f('sendInvoiceReminders','Send invoice reminders',general.sendInvoiceReminders,'checkbox'),
              f('supportEmailUpdates','Email schools about support replies',general.supportEmailUpdates,'checkbox'),
              f('whatsappNotifications','Send WhatsApp updates to opted-in schools',general.whatsappNotifications,'checkbox'),
              f('textNotifications','Send text updates to opted-in schools',general.textNotifications,'checkbox'),
            ].map(field=><Control key={field.name} field={field}/>)}</div>
            <div className="dialog-actions">{scope!=='global'&&<button type="button" className="button secondary" disabled={busy} onClick={()=>void commit(()=>api('/v1/settings/'+scope,{section:'general',reset:true}),'Country general settings reset.')}>Reset country overrides</button>}<button className="button primary" disabled={busy}>Save general settings</button></div>
          </form></Panel>:!error&&<Skeleton kind="form" label="Loading general settings…"/>)}
        {tab==='brand'&&owner&&(brand?<Panel label="Brand identity" description="Preview how your brand appears in the portal, email, and billing documents.">
          <div className="brand-studio padded">
            <div className="brand-studio-head"><div><h3>Asset previews</h3><p>Check the logo, wordmark, and portal header on both background treatments.</p></div>
              <div className="brand-preview-switch" aria-label="Preview background">
                <button type="button" className={previewTheme==='light'?'selected':''} onClick={()=>setPreviewTheme('light')} aria-pressed={previewTheme==='light'}>Light</button>
                <button type="button" className={previewTheme==='dark'?'selected':''} onClick={()=>setPreviewTheme('dark')} aria-pressed={previewTheme==='dark'}>Dark</button>
              </div></div>
            <div className={'brand-studio-grid '+previewTheme}>
              {(['Logo','Wordmark','Portal header'] as const).map(label=>{
                const logo=brand[previewTheme==='light'?'logoLight':'logoDark']||brand[previewTheme==='light'?'logoDark':'logoLight'];
                const source=label==='Logo'?logo:label==='Wordmark'?brand.wordmark:brand.wordmark||logo;
                return <div className="brand-studio-card" key={label}><small>{label}</small>
                  <div className={'brand-studio-sample '+(label==='Logo'?'square':'')}>
                    {source?<img src={asset(source)} alt={label+' preview'}/>:label==='Wordmark'?<span className="brand-placeholder">Upload a wordmark</span>:<Building2 size={24}/>}
                    {label==='Portal header'&&!brand.wordmark&&<strong>{brand.name}</strong>}
                  </div>
                </div>;
              })}
            </div>
          </div>
          <form className="padded" key={scope+revision} onSubmit={event=>{
            event.preventDefault();const form=new FormData(event.currentTarget);
            const values=fields(form,['name','accent','theme','font']);
            const changed=scope==='global'?values:Object.fromEntries(Object.entries(values).filter(([key,value])=>value!==brand[key]));
            void commit(()=>api('/v1/settings/'+scope,{section:'brand',values:changed}),'Brand settings saved.');
          }}><div className="form-grid">
            <Control field={{...f('name','Display name',brand.name),required:true}}/><Control field={f('accent','Brand accent',brand.accent,'color')}/>
            <Control field={{...f('theme','Portal theme',brand.theme),options:options(['light','dark','system'])}}/><Control field={{...f('font','Portal typeface',brand.font||'sans'),options:options(['sans','serif'])}}/>
          </div><div className="dialog-actions">{scope!=='global'&&<button type="button" className="button secondary" disabled={busy} onClick={()=>void commit(()=>api('/v1/settings/'+scope,{section:'brand',reset:true}),'Country brand reset.')}>Reset country overrides</button>}<button className="button primary" disabled={busy}>Save brand settings</button></div></form>
          <div className="asset-list">{brandSlots.map(([slot,label,hint])=><div className="asset-row" key={slot}>
            <div className="asset-thumb">{brand[slot]?<img src={asset(brand[slot])} alt=""/>:<ImagePlus size={19}/>}</div>
            <div><strong>{label}</strong><small>{hint}{scope!=='global'&&brand[slot]&&!current?.overrides.brand[slot]?' Inherited.':''}</small></div>
            <label className="button secondary small upload"><Upload size={14}/>Upload<input type="file" aria-label={'Upload '+label} accept={slot==='favicon'?'.png,.jpg,.jpeg,.ico':'.png,.jpg,.jpeg'} disabled={busy} onChange={event=>{
              const file=event.currentTarget.files?.[0];event.currentTarget.value='';if(file)void commit(async()=>api('/v1/settings/'+scope+'/brand',{slot,type:file.name.toLowerCase().endsWith('.ico')?'image/x-icon':file.type,data:await encoded(file)}),label+' updated.');
            }}/></label>
            {current?.overrides.brand[slot]&&<button className="button secondary small" disabled={busy} onClick={()=>void commit(()=>api('/v1/settings/'+scope+'/clear-asset',{slot}),label+' removed.')}>Remove</button>}
          </div>)}</div>
        </Panel>:!error&&<Skeleton kind="form" label="Loading branding settings…"/>)}
        {tab==='invoices'&&owner&&scope==='global'&&<InvoiceNumberSettings/>}
        {tab==='invoices'&&owner&&(scope==='global'?<Panel label="Invoices and tax are configured per country" description="Select an operating country to set its issuer, tax rules, and document series."><div className="padded country-buttons">{data.countries.map((c:Item)=><button key={c.code} type="button" className="button secondary" onClick={()=>setScope(c.code)}><Country code={c.code} name={c.name}/></button>)}</div></Panel>:
          current?<InvoiceSettings key={scope+revision} scope={scope} config={current} market={market} commit={commit} busy={busy}/>:!error&&<Skeleton kind="form" label="Loading invoice settings…"/>)}
        {tab==='providers'&&owner&&<div className="settings-stack">
          <Panel label="Payment routing" description="Manage provider-specific merchant accounts and checkout rules in the dedicated workspace."
            actions={<Link className="button secondary small" href="/payment-routing">Open payment routing<ChevronRight size={15}/></Link>}/>
          {(['email','text','whatsapp'] as const).map(kind=><Panel key={kind} label={kind==='email'?'Email providers':kind==='text'?'Text messaging providers':'WhatsApp providers'}
            description="Configure country routing, credentials, and test recipients."
            actions={<Link className="button secondary small" href={'/settings/providers/new/'+kind}><Plus size={15}/>Add provider</Link>}>
            {!providers?(!error&&<Skeleton label="Loading providers…"/>):providers.providers.some((p:Item)=>p.channel===kind)?<Table head={['Provider','Scope','Status','Actions']}>{providers.providers.filter((p:Item)=>p.channel===kind).map((p:Item)=><tr key={p.id}><td><strong>{p.name}</strong><small className="block">{(p.channel==='email'?emailProviders:p.channel==='text'?textProviders:whatsappProviders)[p.driver]||title(p.driver)} · {p.config.sender||'Provider default'}</small></td><td>{p.country||'Company default'}</td><td><Badge value={p.enabled?'active':'disabled'}/><small className="block">{title(p.mode)}</small></td><td><div className="inline-tools"><Link className="button secondary small" href={'/settings/providers/'+p.id}>Edit</Link><button className="button secondary small" onClick={()=>providerTest(p)}>Test</button></div></td></tr>)}</Table>:<Empty text={kind==='email'?'SMTP server defaults apply until you enable an email provider.':'No provider profiles for this channel yet.'}/>}
          </Panel>)}
          <Panel label="Delivery activity" description="See accepted, delivered, bounced, failed, and simulated messages.">
            {!providers?(!error&&<Skeleton label="Loading delivery activity…"/>):providers.deliveries.length?<Table head={['Provider','Channel','Country','Status','Updated','']}>{providers.deliveries.map((row:Item)=><tr key={row.id}><td>{row.name||'Server default'}</td><td>{title(row.channel)}</td><td>{row.country||'—'}</td><td><Badge value={row.state}/></td><td>{date(row.updated_at)}</td><td>{row.state==='failed'&&<button className="button secondary small" disabled={busy} onClick={()=>void commit(()=>api('/v1/jobs/'+row.job_id,{}),'Delivery queued again.')}>Retry</button>}</td></tr>)}</Table>:<Empty text="No recorded deliveries."/>}
          </Panel>
        </div>}
        {(tab==='policies'||!owner)&&<div className="settings-stack">
          {owner&&<Panel label="Staff access" description="Assign permissions and country scope." actions={<Link href="/staff" className="button secondary small">Manage staff<ChevronRight size={15}/></Link>}/>}
          <Panel label="Approval and module policies" description="Choose who can approve sensitive actions and how existing sessions behave during an outage.">
            <div className="padded form-grid">{[
              {key:'approvals',label:'Approval mode',values:[['two_person','Two-person approval'],['direct','Authorized staff act directly'],['owner','Owner-only approval']]},
              {key:'outage',label:'School management outage mode',values:[['live','Live verification only'],['short','Cache up to 60 seconds'],['long','Cache up to 15 minutes']]},
            ].map(policy=><form className="settings-form" key={policy.key} onSubmit={event=>{
              event.preventDefault();const value=new FormData(event.currentTarget).get('value');
              void commit(()=>run('/v1/controls',{key:policy.key,value}),policy.label+' updated.');
            }}><Control field={{name:'value',label:policy.label,value:data.controls[policy.key],options:policy.values.map(([value,label])=>({value,label}))}}/>
              {owner&&<button className="button secondary" disabled={busy}>Save policy</button>}</form>)}</div>
          </Panel>
          <Panel label="Administration MCP" description="Connect through Keycloak with a country-scoped operator token.">
            <div className="padded mcp-config"><code>/api/mcp</code><p>Use <code>schoolops.read</code> to read schools, invoices, reports, and support queues. Use <code>schoolops.request</code> for reply drafts and approval requests. Management tools require <code>schoolops.manage</code>.</p>{owner&&<Link href="/integrations/mcp">MCP features and access</Link>}</div>
          </Panel>
        </div>}
      </div>
    </div>
  </>;
}

function InvoiceNumberSettings(){
  const [saved,setSaved]=useState<InvoiceFormat>(),[format,setFormat]=useState<InvoiceFormat>('random12');
  const [saving,setSaving]=useState(false),[message,setMessage]=useState(''),[error,setError]=useState('');
  useEffect(()=>{let active=true;api('/v1/school-registry').then(r=>{if(active){setSaved(r.invoiceFormat);setFormat(r.invoiceFormat);}}).catch(e=>{if(active)setError(e.message);});return ()=>{active=false;};},[]);
  async function submit(event:FormEvent){event.preventDefault();setSaving(true);setMessage('');setError('');
    try{await api('/v1/school-registry/invoice-format',{format});setSaved(format);setMessage('Invoice numbering saved.');}
    catch(e){setError((e as Error).message);}finally{setSaving(false);}
  }
  return <Panel label="Invoice numbering" description="Choose the company-wide format for newly issued invoices.">
    <form className="padded admin-stack" onSubmit={submit}>
      <label className="field"><span>Invoice number format</span><select value={format} disabled={!saved||saving} onChange={e=>setFormat(e.target.value as InvoiceFormat)}>
        {Object.entries(invoiceFormats).map(([key,value])=><option key={key} value={key}>{value.name}</option>)}</select></label>
      <p>Example <strong>{invoiceFormats[format].example}</strong></p>
      <button className="button primary" disabled={!saved||format===saved||saving}>Save invoice numbering</button>
      {message&&<p role="status">{message}</p>}{error&&<p role="alert" className="error">{error}</p>}
    </form></Panel>;
}

function InvoiceSettings({scope,config,market,commit,busy}:{scope:string;config:Item;market?:Item;commit:(task:()=>Promise<unknown>,message:string)=>Promise<void>;busy:boolean}) {
  const latest=config.profiles[0]?.config;
  const [rules,setRules]=useState<Rule[]>(latest?.rules||starterRules);
  const [preview,setPreview]=useState<Item>();
  const [failure,setFailure]=useState('');
  const marketCurrency=market?.config.defaultCurrency||'USD';
  const readProfile=(form:FormData)=>({
    ...fields(form,['effectiveOn','issuer','address','taxNumber','contactEmail','invoiceSeries','receiptSeries','creditSeries','paymentInstructions','footer','defaultTaxCode','rounding']),
    dueDays:Number(form.get('dueDays')),withholdingBps:Math.round(Number(form.get('withholdingRate'))*100),rules,
  });
  function changeRule(index:number,patch:Partial<Rule>){setRules(current=>current.map((rule,i)=>i===index?{...rule,...patch}:rule));}
  async function calculate(event:React.MouseEvent<HTMLButtonElement>) {
    if(!event.currentTarget.form)return;
    setFailure('');const form=new FormData(event.currentTarget.form);
    if(!event.currentTarget.form.reportValidity())return;
    try{setPreview(await api('/v1/settings/'+scope+'/tax-preview',{date:String(form.get('effectiveOn')),profile:readProfile(form),
      amount:toMinor(form.get('previewAmount'),marketCurrency),taxCode:form.get('previewCode'),withholding:form.has('previewWithholding')}));}
    catch(e){setFailure((e as Error).message);}
  }
  return <div className="settings-stack"><Panel label={'Invoices and tax · '+(market?.name||scope)} description="Publish an effective-dated profile for future documents. Issued documents retain their original terms.">
    <form className="padded" onSubmit={(event:FormEvent<HTMLFormElement>)=>{event.preventDefault();const form=new FormData(event.currentTarget);void commit(()=>api('/v1/settings/'+scope+'/invoices',readProfile(form)),'Invoice profile published.');}}>
      <div className="form-grid">{[
        {...f('effectiveOn','Effective date',today(),'date'),required:true},{...f('issuer','Legal issuer',latest?.issuer||market?.config.issuer),required:true},
        {...f('address','Issuer address',latest?.address,'textarea'),required:true,full:true},
        f('taxNumber','Issuer tax number',latest?.taxNumber||market?.config.taxNumber),f('contactEmail','Invoice contact email',latest?.contactEmail,'email'),
        {...f('invoiceSeries','Invoice series',latest?.invoiceSeries||scope),required:true},{...f('receiptSeries','Receipt series',latest?.receiptSeries||scope+'R'),required:true},
        {...f('creditSeries','Credit note series',latest?.creditSeries||scope+'C'),required:true},f('dueDays','Default due days',latest?.dueDays??30,'number'),
        {...f('rounding','Rounding method',latest?.rounding||'line'),options:options(['line','invoice'])},
        f('withholdingRate','Optional withholding rate (%)',(latest?.withholdingBps??0)/100,'number'),
        {...f('paymentInstructions','Payment instructions',latest?.paymentInstructions,'textarea'),full:true},
        {...f('footer','Document footer',latest?.footer,'textarea'),full:true},
      ].map(field=><Control key={field.name} field={field}/>)}</div>
      <div className="section-heading settings-subtitle"><h3>Line tax rules</h3><button type="button" className="button secondary small" onClick={()=>setRules(current=>[...current,{code:'',label:'',treatment:'taxable',pricing:'exclusive',components:[{name:'Tax',rateBps:0}]}])}><Plus size={15}/>Add tax rule</button></div>
      {rules.map((rule,index)=><div className="tax-rule" key={index}>
        <div className="form-grid">
          <label className="field"><span>Tax code</span><input required value={rule.code} onChange={event=>changeRule(index,{code:event.target.value})}/></label>
          <label className="field"><span>Rule label</span><input required value={rule.label} onChange={event=>changeRule(index,{label:event.target.value})}/></label>
          <label className="field"><span>Treatment</span><select value={rule.treatment} onChange={event=>changeRule(index,{treatment:event.target.value,components:event.target.value==='taxable'?[{name:'VAT',rateBps:0}]:[]})}>{options(['taxable','zero_rated','exempt']).map(o=><option value={o.value} key={o.value}>{o.label}</option>)}</select></label>
          <label className="field"><span>Price basis</span><select value={rule.pricing} onChange={event=>changeRule(index,{pricing:event.target.value})}><option value="exclusive">Tax exclusive</option><option value="inclusive">Tax inclusive</option></select></label>
          {rule.components.map((component,j)=><div className="tax-component full" key={j}>
            <label className="field"><span>Component name</span><input required value={component.name} onChange={event=>changeRule(index,{components:rule.components.map((c,i)=>i===j?{...c,name:event.target.value}:c)})}/></label>
            <label className="field"><span>Rate (%)</span><input type="number" min="0" max="100" step=".01" value={component.rateBps/100} onChange={event=>changeRule(index,{components:rule.components.map((c,i)=>i===j?{...c,rateBps:Math.round(Number(event.target.value)*100)}:c)})}/></label>
            <button className="button secondary small" type="button" onClick={()=>changeRule(index,{components:rule.components.filter((_,i)=>i!==j)})}>Remove</button>
          </div>)}</div>
        <div className="inline-tools settings-space">{rule.treatment==='taxable'&&<button type="button" className="button secondary small" onClick={()=>changeRule(index,{components:[...rule.components,{name:'Tax',rateBps:0}]})}><Plus size={14}/>Add component</button>}
          <button type="button" className="button secondary small" onClick={()=>setRules(current=>current.filter((_,i)=>i!==index))}>Remove rule</button></div>
      </div>)}
      <div className="form-grid settings-space"><Control field={{name:'defaultTaxCode',label:'Default tax code',value:latest?.defaultTaxCode||'standard',options:rules.filter(r=>r.code).map(r=>({value:r.code,label:r.code}))}}/></div>
      <h3 className="settings-subtitle">Preview an invoice line</h3>
      <div className="form-grid">
        <Control field={f('previewAmount','Example amount ('+marketCurrency+')',1000,'number')}/>
        <Control field={{name:'previewCode',label:'Preview tax code',options:rules.filter(r=>r.code).map(r=>({value:r.code,label:r.code}))}}/>
        <Control field={f('previewWithholding','Apply configured withholding',false,'checkbox')}/>
      </div>
      <div className="inline-tools settings-space"><button type="button" className="button secondary" onClick={calculate}><CircleDollarSign size={16}/>Calculate preview</button></div>
      {failure&&<p className="error settings-space" role="alert">{failure}</p>}
      {preview&&<div className="settings-preview-result">{[['Net',preview.subtotal],['Tax',preview.tax],['Withholding',preview.withheld],['Due',preview.amountDue]].map(([label,amount])=><div key={label}><small>{label}</small><strong>{currency(amount,marketCurrency)}</strong></div>)}</div>}
      <div className="dialog-actions"><button className="button primary" disabled={busy}>Publish invoice profile</button></div>
    </form>
  </Panel><Panel label="Published profiles">{config.profiles.length?<Table head={['Effective date','Revision','Issuer','Rules']}>{config.profiles.map((row:Item)=><tr key={row.id}><td>{date(row.effective_on)}</td><td>{row.revision}</td><td>{row.config.issuer}</td><td>{row.config.rules.length}</td></tr>)}</Table>:<Empty text="No published profiles for this country yet."/>}</Panel></div>;
}
