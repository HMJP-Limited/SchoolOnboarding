'use client';
import { api, currency, moduleOptions, title, toMinor, today, type Field, type Item, type ModalData } from './components';

type Run=(path:string,body:unknown,message?:string)=>Promise<Item>;
const field=(name:string,label:string,value?:string|number,required=true):Field=>({name,label,value,required});
const choose=(name:string,label:string,options:string[],value?:string):Field=>({name,label,value,required:true, options:options.map(option=>({value:option,label:title(option)}))});
const yes=(name:string,label:string,value=false):Field=>({name,label,value,type:'checkbox'});
const note=(name:string,label:string,value?:string,required=false):Field=>({name,label,value,required,type:'textarea',full:true});
const moduleFields=(selected:string[])=>moduleOptions.map((name,i)=>yes('module'+i,name,selected.includes(name)));

export function actions(data:Item,run:Run,show:(modal:ModalData)=>void) {
  const tenantSelect:Field={name:'tenantId',label:'School',required:true,options:data.tenants.map((t:Item)=>({value:t.id,label:t.name+' ('+t.country+')'}))};
  const getMarket=(country:string)=>data.countries.find((item:Item)=>item.code===country);
  async function application(item:Item) {
    const files=await api<Item[]>('/v1/applications/'+item.id+'/files').catch(()=>[]);
    const editable=['submitted','needs_info'].includes(item.status);
    show({
      title:item.name,description:item.country+' · '+item.profile.type,
      detail:<div className="detail-grid"><div><small>Contact</small><strong>{item.profile.contactName}</strong><span>{item.email}</span></div>
        <div><small>School address</small><strong>{item.profile.city}</strong><span>{item.profile.address}</span></div>
        <div><small>Estimated enrolment</small><strong>{item.profile.enrolment}</strong></div>
        <div><small>Requested modules</small><strong>{item.profile.modules.join(', ')}</strong></div>
        {item.duplicate&&editable&&<p className="notice full">A school with this name already exists. Add a verification reason before approving.</p>}
        {item.note&&<p className="notice full">{item.note}</p>}
        {item.profile.additionalInformation&&<p className="preserve full">{item.profile.additionalInformation}</p>}
        {files.map(file=><a className="subtle" href={'/api/v1/attachments/'+file.id} key={file.id}>{file.filename} ↓</a>)}
      </div>,
      ...(editable?{fields:[choose('action','Review decision',['approve','needs_info','reject','assign','withdraw']),field('owner','Assigned operator',item.owner||data.actor.email,false),note('note','Review note')],
        submit:'Save review',onSubmit:async (values:Item)=>{await run('/v1/applications/'+item.id+'/review',values,'Application review saved.');}}:{cancel:'Close'}),
    });
  }
  function market(existing?:Item) {
    const cfg=existing?.config||{};
    const placement=data.deployments.find((item:Item)=>item.country===existing?.code)||{};
    show({title:existing?'Configure '+existing.name:'Add a country',description:'Set signup, billing, and the school management deployment for this market.',
      fields:[
        field('code','ISO country code',existing?.code),field('name','Country name',existing?.name),choose('state','Signup status',['draft','pilot','open','paused'],existing?.state),
        field('locale','Locale',cfg.locale||'en'),field('timezone','Timezone',cfg.timezone||'Africa/Lagos'),
        field('currencies','Currency codes',cfg.currencies?.join(', ')),field('defaultCurrency','Default currency',cfg.defaultCurrency),
        field('issuer','Invoice issuer',cfg.issuer,false),field('taxNumber','Tax registration',cfg.taxNumber,false),
        {...field('taxRate','Tax rate (%)',(cfg.taxBps||0)/100),type:'number'},
        {...field('graceDays','Payment grace (days)',cfg.graceDays??7),type:'number'},
        {...field('retentionDays','Retention review (days)',cfg.retentionDays??365),type:'number'},
        field('termsVersion','Terms version',cfg.termsVersion||'1'),note('termsText','Country terms',cfg.termsText),
        note('verificationRequirements','Verification requirements',cfg.verificationRequirements),
        note('pilotEmails','Pilot email addresses (comma-separated)',cfg.pilotEmails?.join(', ')),
        field('label','SMS deployment name',placement.label),field('region','Approved hosting region',placement.region),
        {...field('portalUrl','SMS portal URL',placement.portal_url,false),type:'url'}, {...field('webhookUrl','SMS webhook URL',placement.webhook_url,false),type:'url'},
        field('credentialRef','Service token environment variable',placement.credential_ref,false),
        field('signingRef','Webhook signing environment variable',placement.signing_ref,false),
      ],onSubmit:async values=>{
        const code=values.code.toUpperCase();
        if(existing && code!==existing.code) throw new Error('An existing country code is permanent. Add a new country instead.');
        await run('/v1/countries',{...values,code,currencies:values.currencies.toUpperCase().split(',').map((value:string)=>value.trim()).filter(Boolean),
          defaultCurrency:values.defaultCurrency.toUpperCase(),taxBps:Math.round(values.taxRate*100),
          pilotEmails:values.pilotEmails.split(/[\s,]+/).filter(Boolean),
          deployment:{label:values.label,region:values.region,portalUrl:values.portalUrl,webhookUrl:values.webhookUrl,
            credentialRef:values.credentialRef||'SMS_'+code+'_TOKEN',signingRef:values.signingRef||'SMS_'+code+'_SIGNING_SECRET'}},'Country configuration saved.');
      }});
  }
  function route(existing?:Item) {
    show({title:existing?'Edit payment route':'Add payment route',description:'Only enable routes with a verified merchant account for this country, currency, and method.',
      fields:[choose('country','Country',data.countries.map((m:Item)=>m.code),existing?.country),field('currency','Currency',existing?.currency),
        choose('provider','Provider',['paystack','flutterwave','coralpay','interswitch'],existing?.provider),field('merchant','Merchant account label',existing?.merchant),
        choose('method','Method',['card','bank_transfer','mobile_money'],existing?.method),{...field('priority','Routing priority',existing?.priority??10),type:'number'},
        field('secretRef','Merchant credential environment variable',existing?.secret_ref,false),
        {...field('credential','New encrypted merchant credential',undefined,false),type:'password'},
        {...field('webhookSecret','New encrypted callback secret',undefined,false),type:'password'},
        field('payItemId','Interswitch pay item ID',existing?.config?.payItemId,false),choose('mode','Interswitch environment',['test','live'],existing?.config?.mode),{...field('bridgeUrl','Merchant integration URL',existing?.config?.bridgeUrl,false),type:'url'},
        yes('enabled','Enable payment route',existing?.enabled)],
      onSubmit:async values=>{await run('/v1/routes',{...values,currency:values.currency.toUpperCase()},'Payment route saved.');}});
  }
  function offer(tenant:Item) {
    const market=getMarket(tenant.country);
    show({title:'Offer school agreement',description:tenant.name,
      fields:[choose('model','Pricing model',['fixed','per_student','custom']),choose('currency','Currency',market?.config.currencies||[],market?.config.defaultCurrency),
        choose('interval','Billing cycle',['monthly','annual'],'annual'),{...field('amount','Base amount or per-student rate'),type:'number'},
        field('taxCode','Base tax code (optional)',undefined,false),{...field('discount','Base line discount (%)',0,false),type:'number'},
        yes('withholding','Apply configured withholding'),
        choose('paymentTerms','Payment terms',['prepaid','credit']),{...field('dueDays','Days until due (blank uses country default)',undefined,false),type:'number'},
        {...field('effectiveOn','Effective date',today()),type:'date'},{...field('studentLimit','Per-period student count limit',undefined,false),type:'number'},
        ...moduleFields(tenant.profile?.modules||[]),field('addonName','Add-on description',undefined,false),field('addonTaxCode','Add-on tax code (optional)',undefined,false),{...field('addonAmount','Add-on amount',undefined,false),type:'number'}],
      submit:'Send agreement',onSubmit:async values=>{await run('/v1/tenants/'+tenant.id+'/agreements',{
        ...values,taxCode:values.taxCode||undefined,discountBps:Math.round((values.discount||0)*100),amount:toMinor(values.amount,values.currency),modules:moduleOptions.filter((_,i)=>values['module'+i]),
        addOns:values.addonName?[{label:values.addonName,amount:toMinor(values.addonAmount||0,values.currency),taxCode:values.addonTaxCode||undefined}]:[],
      },'Agreement offered to the school.');}});
  }
  function accept(tenant:Item,agreement:Item) {
    show({title:'Accept agreement',description:tenant.name,submit:'Accept agreement',
      detail:<div className="detail-grid"><div><small>Pricing</small><strong>{currency(agreement.terms.amount,agreement.terms.currency)} · {title(agreement.terms.model)}</strong></div><div><small>Modules</small><strong>{agreement.terms.modules.join(', ')}</strong></div>
      <div><small>Terms version</small><strong>{agreement.terms.termsVersion||'—'}</strong></div><div><small>Billing</small><strong>{title(agreement.terms.interval)}</strong></div>
      {agreement.terms.termsText&&<p className="preserve full">{agreement.terms.termsText}</p>}</div>,
      fields:[{...yes('consent','I accept the agreement and its terms.'),required:true}],
      onSubmit:async()=>{await run('/v1/tenants/'+tenant.id+'/agreements/'+agreement.id,{},'Agreement accepted.');}});
  }
  function schoolProfile(tenant:Item) {
    show({title:'Edit school details',fields:[field('name','School name',tenant.name),field('city','City',tenant.profile?.city),
      field('contactName','Primary contact',tenant.profile?.contactName),field('address','School address',tenant.profile?.address),
      field('billingAddress','Billing address',tenant.profile?.billingAddress,false),{...field('billingEmail','Billing email',tenant.profile?.billingEmail,false),type:'email'},
      field('buyerTaxNumber','Buyer tax identification number',tenant.profile?.buyerTaxNumber,false),
      field('phone','Text notification phone (E.164)',tenant.profile?.phone,false),yes('textOptIn','Receive transactional text updates',tenant.profile?.textOptIn)],
      onSubmit:async values=>{await run('/v1/tenants/'+tenant.id+'/profile',values,'School profile updated.');}});
  }
  function campus(tenant:Item) {
    show({title:'Add campus',description:tenant.name,fields:[field('name','Campus name'),note('address','Campus address',undefined,true)],
      onSubmit:async values=>{await run('/v1/tenants/'+tenant.id+'/campuses',values,'Campus added.');}});
  }
  function invite(tenant:Item) {
    show({title:'Invite school user',description:tenant.name,fields:[{...field('email','Email'),type:'email'},choose('role','School role',['school_admin','school_billing','school_support'])],
      onSubmit:async values=>{await run('/v1/tenants/'+tenant.id+'/invite',values,'Invitation sent.');}});
  }
  function count(tenant:Item,row?:Item) {
    show({title:row?'Review student count':'Record student count',description:tenant.name,
      fields:[{...field('period','Billing period start',row?String(row.period).slice(0,10):today()),type:'date'},
        {...field('count','Billable student count',row?.count),type:'number'},...(data.actor.operator?[yes('approve','Approve this count for billing',Boolean(row))]:[])],
      onSubmit:async values=>{await run('/v1/tenants/'+tenant.id+'/counts',values,'Student count recorded.');}});
  }
  function approval(tenant:Item,invoice?:Item,payment?:Item) {
    const finance=Boolean(invoice);
    const kinds=payment?['confirm_transfer','refund','reversal']:finance?['confirm_transfer','credit','refund','reversal']:['trial','suspend','restore','non_renew','archive'];
    show({title:finance?'Request finance action':'Request access change',description:tenant.name,
      fields:[choose('kind','Action',kinds,payment?.state==='allocated'?'refund':undefined),note('reason','Reason for the audit record',undefined,true),
        ...(invoice?[{...field('amount','Amount in '+invoice.currency,payment?Number(payment.amount)/10**(new Intl.NumberFormat('en',{style:'currency',currency:invoice.currency}).resolvedOptions().maximumFractionDigits??2):undefined),type:'number'},
          field('reference','Bank or adjustment reference',payment?.provider==='offline'?String(payment.reference).split(':').slice(1).join(':'):undefined),
          ...(invoice.snapshot?.lines?.some((line:Item)=>line.taxCode)?[{name:'creditLine',label:'Apply a credit to',options:[{value:'',label:'Distribute across invoice lines'},...invoice.snapshot.lines.map((line:Item,index:number)=>({value:String(index),label:line.label}))]}]:[]),
          {...field('paymentId','Original payment ID',payment?.id,false),hint:'Required for refunds and reversals.'}]:
          [{...field('days','Trial duration in days',14,false),type:'number'}])],
      onSubmit:async values=>{const result=await run('/v1/tenants/'+tenant.id+'/approvals',{...values,invoiceId:invoice?.id,creditLine:values.kind==='credit'&&values.creditLine!==undefined&&values.creditLine!==''?Number(values.creditLine):undefined,amount:invoice?toMinor(values.amount,invoice.currency):undefined},'Request recorded.');
        if(result.state==='pending') return; }});
  }
  function decide(item:Item) {
    show({title:'Review approval request',description:title(item.kind)+' · '+item.reason,
      fields:[choose('action','Decision',['approve','reject']),field('overrideReason','Owner override reason',undefined,false)],
      onSubmit:async values=>{await run('/v1/approvals/'+item.id,{...values,overrideReason:values.overrideReason||undefined},'Approval decision saved.');}});
  }
  function createTicket() {
    show({title:'New support ticket',fields:[{...tenantSelect,full:true}, {...field('title','Subject'),full:true},choose('priority','Priority',['normal','high','urgent']),note('body','How can we help?',undefined,true)],
      submit:'Create ticket',onSubmit:async values=>{await run('/v1/tickets',values,'Support ticket created.');}});
  }
  function transfer(invoice:Item) {
    show({title:'Report bank transfer',description:invoice.number+' · '+currency(invoice.amount,invoice.currency),
      fields:[field('reference','Bank reference'),{...field('amount','Amount in '+invoice.currency),type:'number'}],
      onSubmit:async values=>{await run('/v1/invoices/'+invoice.id+'/transfer',{...values,amount:toMinor(values.amount,invoice.currency)},'Transfer sent for reconciliation.');}});
  }
  function pay(invoice:Item) {
    show({title:'Pay invoice',description:invoice.number,fields:[choose('method','Payment method',['card','bank_transfer','mobile_money'])],submit:'Continue to checkout',
      onSubmit:async values=>{const response=await api('/v1/invoices/'+invoice.id+'/checkout',values);window.location.assign(response.url);}});
  }
  function staff() {
    show({title:'Grant operator access',fields:[{...field('email','Verified email'),type:'email'},choose('role','Staff role',['ops','finance','support']),
      {name:'country',label:'Country scope',options:[{value:'',label:'All countries'},...data.countries.map((m:Item)=>({value:m.code,label:m.name}))]}],
      onSubmit:async values=>{await run('/v1/staff',{...values,country:values.country||null},'Staff access configured.');}});
  }
  function group() {
    show({title:'Link a school group',description:'Link country operations while keeping each tenant and agreement separate.',
      fields:[{...field('name','Group name'),full:true},...data.tenants.filter((t:Item)=>!t.group_id).map((t:Item)=>yes('tenant'+t.id,t.name+' · '+t.country))],
      onSubmit:async values=>{await run('/v1/groups',{name:values.name,tenants:data.tenants.filter((t:Item)=>values['tenant'+t.id]).map((t:Item)=>t.id)},'School group created.');}});
  }
  return {application,market,route,offer,accept,schoolProfile,campus,invite,count,approval,decide,createTicket,transfer,pay,staff,group};
}
