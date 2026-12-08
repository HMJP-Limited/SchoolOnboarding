'use client';
import { sectorName, knownSector } from '../shared/education';
import {LocationFields} from './location-fields';
import {InstitutionFields} from './institution-fields';
import { api, Badge, currency, date, moduleOptions, title, toMinor, today, type Field, type Item, type ModalData } from './components';

type Run=(path:string,body:unknown,message?:string)=>Promise<Item>;
const field=(name:string,label:string,value?:string|number,required=true):Field=>({name,label,value,required});
const choose=(name:string,label:string,options:string[],value?:string):Field=>({name,label,value,required:true, options:options.map(option=>({value:option,label:title(option)}))});
const yes=(name:string,label:string,value=false):Field=>({name,label,value,type:'checkbox'});
const note=(name:string,label:string,value?:string,required=false):Field=>({name,label,value,required,type:'textarea',full:true});
const moduleFields=(selected:string[])=>moduleOptions.map((name,i)=>yes('module'+i,name,selected.includes(name)));

export function actions(data:Item,run:Run,show:(modal:ModalData)=>void) {
  const tenantSelect:Field={name:'tenantId',label:'School',required:true,options:data.tenants.map((t:Item)=>({value:t.id,label:t.name+' ('+t.country+')'}))};
  const getMarket=(country:string)=>data.countries.find((item:Item)=>item.code===country);
  async function application(item:Item,inviteUrl?:string,deliveryError?:string) {
    const path='/v1/applications/'+item.id;
    const [files,delivery,messages]=await Promise.all([
      api<Item[]>(path+'/files').catch(()=>[]),api<Item[]>(path+'/delivery').catch(()=>[]),api<Item[]>(path+'/messages').catch(()=>[])
    ]);
    async function resend(kind:string) {
      const result=await run(path+'/resend',{kind},'Email queued.');
      await application(item,result.invitationUrl);
    }
    const sector=item.profile.educationSector||knownSector(item.profile.type||'');
    const placement=data.deployments.find((row:Item)=>row.country===item.country&&row.education_sector===sector);
    const editable=['submitted','needs_info'].includes(item.status);
    show({
      title:item.name,description:item.country+' · '+sectorName(sector)+' · '+item.profile.type,
      detail:<div className="detail-grid"><div><small>Contact</small><strong>{item.profile.contactName}</strong><span>{item.email}</span></div>
        {item.profile.regionName&&<div><small>Registered location</small><strong>{item.profile.regionName} · {item.profile.districtName}</strong></div>}<div><small>School address</small><strong>{item.profile.city}</strong><span>{item.profile.address}</span></div>
        <div><small>Estimated enrolment</small><strong>{item.profile.enrolment}</strong></div>
        <div><small>Academic platform</small><strong>{placement?.label||'Awaiting assignment'}</strong></div>
        <div><small>Requested modules</small><strong>{item.profile.modules.join(', ')}</strong></div>
        {item.duplicate&&editable&&<p className="notice full">A school with this name already exists. Add a verification reason before approving.</p>}
        <div><small>Email verification</small><strong>{item.verified_at?'Verified':'Pending'}</strong></div>
        <div><small>Mobile verification</small><strong>{item.mobile_verified_at?'Verified':'Pending'}</strong><span>{item.profile.phone}</span></div>
        {messages.map(message=><div className="full" key={message.id}><small>{message.sender==='school'?'School reply':'Reviewer query'}</small><p className="preserve">{message.body}</p></div>)}
        {item.note&&<p className="notice full">{item.note}</p>}
        {item.profile.additionalInformation&&<p className="preserve full">{item.profile.additionalInformation}</p>}
        {item.profile.intake?.rules.questions.map((q:string,i:number)=><div key={q}><small>{q}</small><strong>{item.profile.answers?.[i]}</strong></div>)}
        {!!files.length&&<a className="button secondary" href={'/applications/'+item.id+'/documents'}>Review registration documents</a>}
        {files.map(file=><a className="subtle" href={'/api/v1/attachments/'+file.id} key={file.id}>{file.document_label?file.document_label+' · ':''}{file.filename}{file.superseded?' (previous version)':''} ↓</a>)}
        <div className="full"><small>Onboarding email activity</small>{deliveryError&&<p className="error" role="alert">{deliveryError}</p>}
          {delivery.length?delivery.map((message,i)=><div className="inline-tools" key={i}>{title(message.kind)} <Badge value={message.state}/> {date(message.available_at)}</div>):<span>No recorded email deliveries.</span>}
          <div className="inline-tools">
            {!item.verified_at&&item.status==='unverified'&&<button type="button" className="button secondary small" onClick={()=>void resend('verification').catch(error=>application(item,undefined,error.message))}>Resend verification</button>}
            {item.status==='approved'&&!item.owner_joined&&<button type="button" className="button secondary small" onClick={()=>void resend('invitation').catch(error=>application(item,undefined,error.message))}>Resend owner invitation</button>}
            <button type="button" className="button secondary small" onClick={()=>void resend('status').catch(error=>application(item,undefined,error.message))}>Email status link</button>
            {inviteUrl&&<a href={inviteUrl}>Open demo invitation</a>}
          </div>
        </div>
      </div>,
      ...(editable?{fields:[choose('action','Review decision',[...(item.mobile_verified_at&&item.status==='submitted'?['approve']:[]),'needs_info','reject','assign','withdraw']),field('owner','Assigned operator',item.owner||data.actor.email,false),note('note','Review note')],
        submit:'Save review',onSubmit:async (values:Item)=>{await run('/v1/applications/'+item.id+'/review',values,'Application review saved.');}}:{cancel:'Close'}),
    });
  }
  async function offer(tenant:Item) {
    let catalog:Item[];
    try{catalog=(await api<Item[]>('/v1/management/packages?country='+tenant.country)).filter(p=>p.sector===tenant.education_sector);}
    catch(e){show({title:'Cannot load packages',description:(e as Error).message});return;}
    const available=catalog.filter(p=>p.available);
    if(catalog.length&&!available.length){show({title:'No available package',description:'Publish a package for this country and education system before offering an agreement.'});return;}
    const market=getMarket(tenant.country);
    show({title:'Offer school agreement',description:tenant.name,
      fields:[choose('model','Pricing model',['fixed','per_student','custom']),choose('currency','Currency',market?.config.currencies||[],market?.config.defaultCurrency),
        choose('interval','Billing cycle',['monthly','annual'],'annual'),{...field('amount','Base amount or per-student rate'),type:'number'},
        field('taxCode','Base tax code (optional)',undefined,false),{...field('discount','Base line discount (%)',0,false),type:'number'},
        yes('withholding','Apply configured withholding'),
        choose('paymentTerms','Payment terms',['prepaid','credit']),{...field('dueDays','Days until due (blank uses country default)',undefined,false),type:'number'},
        {...field('effectiveOn','Effective date',today()),type:'date'},{...field('studentLimit','Per-period student count limit',undefined,false),type:'number'},
        ...(available.length?[{name:'packageId',label:'Subscription package',required:true,options:available.map(p=>({value:p.id,label:p.name+' v'+p.version+' · '+p.modules.join(', ')}))}]:moduleFields(tenant.profile?.modules||[])),field('addonName','Add-on description',undefined,false),field('addonTaxCode','Add-on tax code (optional)',undefined,false),{...field('addonAmount','Add-on amount',undefined,false),type:'number'}],
      submit:'Send agreement',onSubmit:async values=>{await run('/v1/tenants/'+tenant.id+'/agreements',{
        ...values,taxCode:values.taxCode||undefined,discountBps:Math.round((values.discount||0)*100),amount:toMinor(values.amount,values.currency),modules:available.find(p=>p.id===values.packageId)?.modules||moduleOptions.filter((_,i)=>values['module'+i]),
        addOns:values.addonName?[{label:values.addonName,amount:toMinor(values.addonAmount||0,values.currency),taxCode:values.addonTaxCode||undefined}]:[],
      },'Agreement offered to the school.');}});
  }
  function accept(tenant:Item,agreement:Item) {
    show({title:'Accept agreement',description:tenant.name,submit:'Accept agreement',
      detail:<div className="detail-grid"><div><small>Pricing</small><strong>{currency(agreement.terms.amount,agreement.terms.currency)} · {title(agreement.terms.model)}</strong></div><div><small>Modules</small><strong>{agreement.terms.modules.join(', ')}</strong></div>
      {agreement.terms.packageName&&<div><small>Package</small><strong>{agreement.terms.packageName} · v{agreement.terms.packageVersion}</strong></div>}<div><small>Terms version</small><strong>{agreement.terms.termsVersion||'—'}</strong></div><div><small>Billing</small><strong>{title(agreement.terms.interval)}</strong></div>
      {agreement.terms.termsText&&<p className="preserve full">{agreement.terms.termsText}</p>}</div>,
      fields:[{...yes('consent','I accept the agreement and its terms.'),required:true}],
      onSubmit:async()=>{await run('/v1/tenants/'+tenant.id+'/agreements/'+agreement.id,{},'Agreement accepted.');}});
  }
  function schoolProfile(tenant:Item) {
    show({title:'Edit school details',fields:[field('name','School name',tenant.name),field('city','City',tenant.profile?.city),
      field('contactName','Primary contact',tenant.profile?.contactName),field('address','School address',tenant.profile?.address),
      field('billingAddress','Billing address',tenant.profile?.billingAddress,false),{...field('billingEmail','Billing email',tenant.profile?.billingEmail,false),type:'email'},
      field('buyerTaxNumber','Buyer tax identification number',tenant.profile?.buyerTaxNumber,false),
      field('phone','Messaging phone (E.164)',tenant.profile?.phone,false),yes('textOptIn','Receive transactional text updates',tenant.profile?.textOptIn),yes('whatsappOptIn','Receive transactional WhatsApp updates',tenant.profile?.whatsappOptIn)],
      onSubmit:async values=>{await run('/v1/tenants/'+tenant.id+'/profile',values,'School profile updated.');}});
  }
  function location(tenant:Item){
    show({title:'Registered location',detail:<div className="form-grid"><LocationFields country={tenant.country} initialRegion={tenant.profile?.regionCode} initialDistrict={tenant.profile?.districtCode}/></div>,
      detailFields:['regionCode','districtCode'],onSubmit:async values=>{await run('/v1/tenants/'+tenant.id+'/location',values,'Registered location updated.');}});
  }
  function classification(tenant:Item) {
    show({title:'Manage education system',description:'Changing systems clears module readiness. The assigned integration must provision the school again.',
      detail:<div className="form-grid"><InstitutionFields preserveHistorical types={data.institutionTypes} initialSector={tenant.education_sector} initialType={tenant.profile?.type} initialCode={tenant.profile?.typeCode}/></div>,
      detailFields:['educationSector','type'],fields:[note('reason','Reason for change',undefined,true)],submit:'Save classification',
      onSubmit:async values=>{await run('/v1/tenants/'+tenant.id+'/classification',{...values,expectedRevision:tenant.revision},'School classification updated.');}});
  }
  function campus(tenant:Item) {
    show({title:'Add campus',description:tenant.name,fields:[field('name','Campus name'),note('address','Campus address',undefined,true)],
      onSubmit:async values=>{await run('/v1/tenants/'+tenant.id+'/campuses',values,'Campus added.');}});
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
    show({title:'New support ticket',fields:[{...tenantSelect,full:true}, {...field('title','Subject'),full:true},choose('priority','Priority',['normal','high','urgent']),choose('team','Support team',['General','Billing','Onboarding','Technical']),note('body','How can we help?',undefined,true)],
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
  function group() {
    show({title:'Link a school group',description:'Link country operations while keeping each tenant and agreement separate.',
      fields:[{...field('name','Group name'),full:true},...data.tenants.filter((t:Item)=>!t.group_id).map((t:Item)=>yes('tenant'+t.id,t.name+' · '+t.country))],
      onSubmit:async values=>{await run('/v1/groups',{name:values.name,tenants:data.tenants.filter((t:Item)=>values['tenant'+t.id]).map((t:Item)=>t.id)},'School group created.');}});
  }
  return {application,offer,accept,schoolProfile,location,classification,campus,count,approval,decide,createTicket,transfer,pay,group};
}
