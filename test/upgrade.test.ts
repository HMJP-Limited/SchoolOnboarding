import type {InvoiceFormat} from '../shared/school-registry';
import {setInvoiceFormat} from '../server/school-registry';
import assert from 'node:assert/strict';
import { before,after,test } from 'node:test';
import { createHmac } from 'node:crypto';
import { PDFDocument } from 'pdf-lib';
import { unzipSync,strFromU8 } from 'fflate';
import { Store,id,json,one } from '../server/db';
import { seed } from '../server/seed';
import { updateSettings,publicBrand,settings } from '../server/settings';
import { calculateInvoice,invoiceSettings,invoiceProfileSchema,calculateCredit,saveInvoiceProfile } from '../server/tax';
import { invoiceDocument } from '../server/documents';
import { acceptAgreement,agreementDraft,issueInvoice } from '../server/billing';
import { businessWindow, supportFix } from './upgrade-fixtures';
import { type Actor,today } from '../server/policy';
import { workbook } from '../server/xlsx';
import { contentList,inboundReply,postReply,saveContent,saveDraft,searchSchema,searchTickets,ticketDetails } from '../server/support';
import { listProviders,providerSchema,saveProvider,testProvider } from '../server/communications';
import { credentialValue } from '../server/credentials';
import { requestApproval } from '../server/operations';
import { reports } from '../server/reports';
import { checkout,reconcile,saveRoute,testPaymentRoute } from '../server/payments';

let store:Store;
const owner:Actor={subject:'upgrade-owner',email:'owner@example.test',memberships:[{role:'owner'}]};
const nigeria:Actor={subject:'upgrade-ng',email:'ng.agent@example.test',memberships:[{role:'support',country:'NG'}]};
const school:Actor={subject:'upgrade-school',email:'school1@example.test',memberships:[{role:'school_owner',country:'NG',tenant_id:'demo-school-1'}]};
const config=invoiceProfileSchema.parse({
  effectiveOn:today(),issuer:'Issuer Incorporated',address:'100 School Lane',taxNumber:'T-123',contactEmail:'billing@example.test',
  invoiceSeries:'INV',receiptSeries:'REC',creditSeries:'CR',dueDays:14,paymentInstructions:'Pay via the school portal',footer:'Thank you.',
  defaultTaxCode:'standard',rounding:'invoice',withholdingBps:200,rules:[
    {code:'standard',label:'Standard',treatment:'taxable',pricing:'exclusive',components:[{name:'VAT',rateBps:750}]},
    {code:'inclusive',label:'Inclusive',treatment:'taxable',pricing:'inclusive',components:[{name:'VAT',rateBps:1250},{name:'Levy',rateBps:250}]},
    {code:'zero',label:'Zero rated',treatment:'zero_rated',pricing:'exclusive',components:[]},
    {code:'exempt',label:'Exempt',treatment:'exempt',pricing:'exclusive',components:[]},
  ],
});
before(async()=>{
  process.env.PROVIDER_MASTER_KEY='a'.repeat(64);
  process.env.SUPPORT_REPLY_SECRET='test-only-reply-secret';
  process.env.SUPPORT_REPLY_DOMAIN='support.example.test';
  store=await Store.open(process.env.UPGRADE_TEST_DATABASE_URL?{url:process.env.UPGRADE_TEST_DATABASE_URL}:{local:'memory://'});
  await seed(store,true);
});
after(async()=>{await store.close();});

test('settings and branding inherit company defaults and protect owner operations',async()=>{
  await updateSettings(store,owner,'global',{section:'general',values:{companyName:'Atlas Schools'},reset:false});
  await updateSettings(store,owner,'global',{section:'brand',values:{name:'Atlas Schools',accent:'#125e49'},reset:false});
  await updateSettings(store,owner,'GH',{section:'brand',values:{name:'Atlas Ghana'},reset:false});
  assert.equal((await publicBrand(store,'NG')).brand.name,'Atlas Schools');
  assert.equal((await publicBrand(store,'GH')).brand.name,'Atlas Ghana');
  assert.equal((await publicBrand(store,'GH')).brand.accent,'#125e49');
  assert.equal((await settings(store,'GH')).general.timezone,'Africa/Accra');
  await assert.rejects(()=>updateSettings(store,nigeria,'NG',{section:'general',values:{companyName:'Denied'},reset:false}),/access/);
});

test('tax calculation supports inclusive, exclusive, exempt, discount, withholding, and deterministic rounding',()=>{
  const invoice=calculateInvoice([
    {label:'Licence',amount:10000,discountBps:1000},
    {label:'Support',amount:11500,taxCode:'inclusive'},
    {label:'Exempt item',amount:3000,taxCode:'exempt'},
    {label:'Zero-rated item',amount:100,taxCode:'zero'},
  ],config,true);
  assert.deepEqual(invoice.lines.map(r=>[r.net,r.tax,r.discount]),[[9000,675,1000],[10000,1500,0],[3000,0,0],[100,0,0]]);
  assert.equal(invoice.gross,24275);
  assert.equal(invoice.withheld,442);
  assert.equal(invoice.amountDue,23833);
  assert.deepEqual(invoice.taxComponents,{VAT:1925,Levy:250});
  const rounding=calculateInvoice([{label:'A',amount:6},{label:'B',amount:6}],config);
  assert.equal(rounding.tax,1);
  assert.equal(rounding.lines[0].tax+rounding.lines[1].tax,1);
});

test('country invoice profiles create immutable, numbered, downloadable invoice PDFs',async()=>{
  for(const [country,currency,tenantKey] of [['NG','NGN','demo-school-1'],['GH','GHS','demo-school-2']]){
    if(country==='GH')await setInvoiceFormat(store,owner,'series');
    const profile=await saveInvoiceProfile(store,owner,country,config);
    const tenant=(await one(store,'SELECT * FROM tenants WHERE id=$1',[tenantKey]))!;
    const offer=await store.transaction(db=>agreementDraft(db,tenant,{model:'fixed',currency,interval:'annual',amount:10000,modules:['SIS'],paymentTerms:'prepaid',effectiveOn:today(),addOns:[]}));
    await store.transaction(db=>acceptAgreement(db,tenant,offer.id,'school-test'));
    const agreement=(await one(store,'SELECT * FROM agreements WHERE id=$1',[offer.id]))!;
    const key=await store.transaction(db=>issueInvoice(db,agreement,tenant,today()));
    const first=(await one(store,'SELECT * FROM invoices WHERE id=$1',[key]))!;
    assert.equal(Number(first.amount),10750);assert.equal(first.snapshot.invoiceProfileId,profile.id);
    if(country==='NG')assert.match(first.number,/^[1-9][0-9]{11}$/);
    else assert.match(first.number,new RegExp('^'+country+'-INV-\\d{4}-000001$'));
    await saveInvoiceProfile(store,owner,country,{...config,issuer:'Later issuer'});
    assert.equal((await invoiceSettings(store,country,agreement.terms,today())).config.issuer,'Later issuer');
    assert.equal((await one(store,'SELECT snapshot FROM invoices WHERE id=$1',[key]))?.snapshot.issuer,config.issuer);
    const file=await invoiceDocument(store,owner,key,'invoice');
    const pdf=await PDFDocument.load(file.bytes);
    assert.ok(pdf.getPageCount()>=1);
    assert.equal(pdf.getTitle(),'Invoice '+first.number);
  }
  await setInvoiceFormat(store,owner,'random12');
});

test('support targets respect country business hours and inbox search respects internal notes',async()=>{
  const deadline=businessWindow();
  assert.equal(deadline.toISOString(),'2026-12-07T10:00:00.000Z');
  await postReply(store,nigeria,'demo-ticket-1',{body:'Confidential test reference',internal:true});
  assert.equal((await ticketDetails(store,nigeria,'demo-ticket-1')).ticket.first_response_at,null);
  assert.equal((await searchTickets(store,school,searchSchema.parse({q:'Confidential test reference'}))).items.length,0);
  await postReply(store,nigeria,'demo-ticket-1',{body:'Reply test for the school',internal:false});
  assert.ok((await ticketDetails(store,school,'demo-ticket-1')).ticket.first_response_at);
  assert.equal((await searchTickets(store,school,searchSchema.parse({q:'Reply test'}))).items.length,1);
  await assert.rejects(()=>ticketDetails(store,nigeria,'demo-ticket-2'),/access/);
});

test('provider settings encrypt credentials and authenticated inbound replies deduplicate',async()=>{
  const key=await saveProvider(store,owner,providerSchema.parse({country:'NG',channel:'email',driver:'postmark',name:'Nigeria inbound',
    mode:'test',priority:10,enabled:true,sender:'sender@example.test',account:'',replyTo:'',
    environmentRef:'',credential:'delivery-token',webhookSecret:'inbound-key',testRecipient:'test@example.test'}));
  const stored=(await one(store,'SELECT * FROM communication_providers WHERE id=$1',[key.id]))!;
  assert.match(stored.credential_ref,/^VAULT_/);
  assert.equal(await credentialValue(store,stored.credential_ref),'delivery-token');
  assert.ok(!JSON.stringify(await listProviders(store,owner)).includes('delivery-token'));
  await assert.rejects(()=>testProvider(store,owner,key.id,'someone@example.test'),/configured test recipient/);
  await testProvider(store,owner,key.id,'test@example.test');
  const mark=createHmac('sha256',process.env.SUPPORT_REPLY_SECRET!).update('demo-ticket-1').digest('hex').slice(0,16);
  const req=supportFix(mark);
  await inboundReply(store,key.id,req);
  await inboundReply(store,key.id,req);
  const messages=await ticketDetails(store,school,'demo-ticket-1');
  assert.equal(messages.messages.filter(m=>m.body==='Inbound test message').length,1);
});

test('MCP-compatible draft and approval services queue changes without affecting school access',async()=>{
  await saveDraft(store,nigeria,'demo-ticket-1','Draft for review');
  const {drafts}=await ticketDetails(store,nigeria,'demo-ticket-1');
  assert.equal(drafts[0].body,'Draft for review');
  await store.query(`UPDATE controls SET value='"direct"' WHERE key='approvals'`);
  const tenant=(await one(store,"SELECT * FROM tenants WHERE id='demo-school-1'"))!;
  const result=await requestApproval(store,owner,tenant,{kind:'suspend',reason:'Review required',invoiceId:'',paymentId:'',reference:''},true);
  assert.equal(result.state,'pending');
  assert.equal((await one(store,'SELECT hold FROM tenants WHERE id=$1',[tenant.id]))?.hold,null);
});

test('country reports and XLSX exports preserve original currencies and quote text fields safely',async()=>{
  const result=await reports(store,owner,{country:'NG',from:today(),to:today()});
  assert.ok(result.finance.every(r=>r.country==='NG'&&r.currency==='NGN'));
  assert.equal((await reports(store,nigeria,{country:'NG'})).finance.length,0);
  assert.ok(result.taxes.some(r=>r.component==='VAT'));
  const bytes=workbook([{title:'Payments',headers:['Country','Value'],rows:[['=SUM(1,1)',42],['Ghana & Nigeria',null]]}]);
  const sheet=strFromU8(unzipSync(bytes)['xl/worksheets/sheet1.xml']);
  assert.match(sheet,/inlineStr/);
  assert.match(sheet,/Ghana &amp; Nigeria/);
  assert.doesNotMatch(sheet,/<f>/);
});

test('payment attempts can reconcile against their original encrypted merchant version',async()=>{
  const tenant=(await one(store,"SELECT * FROM tenants WHERE id='demo-school-1'"))!;
  const agreement=(await one(store,'SELECT id FROM agreements WHERE tenant_id=$1 LIMIT 1',[tenant.id]))!;
  const invoice=id();
  await store.query(`INSERT INTO invoices(id,tenant_id,country,agreement_id,currency,amount,state,number,period,service_end,due_on,snapshot)
    VALUES($1,$2,'NG',$3,'NGN',1234,'open',$1,'2018-01-01','2018-02-01','2018-01-01','{}')`,[invoice,tenant.id,agreement.id]);
  const route={country:'NG',currency:'NGN',provider:'paystack' as const,merchant:'Rotatable merchant',method:'card' as const,priority:0,enabled:true,
    secretRef:'',bridgeUrl:'',payItemId:'',mode:'live' as const};
  const first=await saveRoute(store,owner,{...route,credential:'old-merchant-key'});
  const real=globalThis.fetch;
  let reference='';
  globalThis.fetch=async(input,init)=>{
    assert.equal((init?.headers as Record<string,string>).authorization,'Bearer old-merchant-key');
    if(String(input).endsWith('initialize')){
      reference=JSON.parse(String(init!.body)).reference;
      return Response.json({data:{authorization_url:'https://merchant.example.test/checkout'}});
    }
    return Response.json({data:{reference,currency:'NGN',status:'success',amount:1234}});
  };
  try {
    await checkout(store,owner,invoice,'card');
    const updated=await saveRoute(store,owner,{...route,credential:'new-merchant-key'});
    assert.equal(updated.id,first.id);
    assert.equal((await reconcile(store,first.id,reference,owner)).state,'allocated');
  } finally {globalThis.fetch=real;}
});

test('help articles publish independently of agent-only reply templates',async()=>{
  await saveContent(store,owner,{country:'NG',kind:'article',title:'Using support',body:'Create a support ticket.',published:true});
  await saveContent(store,nigeria,{country:'NG',kind:'template',title:'Agent response',body:'Internal reply template.',published:true});
  assert.deepEqual((await contentList(store,school,'NG')).map(e=>e.kind),['article']);
  assert.equal((await contentList(store,nigeria,'NG')).length,2);
});

test('sandbox route checkout verifies without touching the invoice ledger',async()=>{
  const route=await saveRoute(store,owner,{country:'NG',currency:'NGN',provider:'paystack',merchant:'Sandbox test',
    method:'card',priority:0,enabled:true,secretRef:'',credential:'sk_test_fixture',
    bridgeUrl:'',payItemId:'',mode:'test'});
  const invoiceTotal=Number((await one(store,"SELECT SUM(allocated) AS amount FROM invoices WHERE country='NG'"))?.amount);
  let reference='';
  const real=globalThis.fetch;
  globalThis.fetch=async(input,init)=>{
    if(String(input).endsWith('/initialize')){
      reference=JSON.parse(String(init?.body)).reference;
      return Response.json({data:{authorization_url:'https://merchant.example.test/sandbox'}});
    }
    return Response.json({data:{status:'success',reference,currency:'NGN',amount:10000}});
  };
  try{
    const check=await testPaymentRoute(store,owner,route.id,owner.email);
    if(!check.simulated) {
      assert.equal(check.reference,reference);
      assert.equal((await reconcile(store,route.id,reference,owner)).state,'verified');
    }
    assert.equal(Number((await one(store,"SELECT SUM(allocated) AS amount FROM invoices WHERE country='NG'"))?.amount),invoiceTotal);
  }finally{globalThis.fetch=real;}
});

test('credit notes preserve the original tax on the selected line',async()=>{
  const value=calculateInvoice([{label:'Taxable',amount:10000},{label:'Exempt',amount:4000,taxCode:'exempt'}],config);
  const invoice={id:'credit-fixture',amount:value.amountDue,snapshot:value};
  const exempt=await calculateCredit(store,invoice,2000,1);
  assert.equal(exempt.tax,0);
  assert.equal(exempt.lines[0].applied,2000);
  const taxable=await calculateCredit(store,invoice,5375,0);
  assert.equal(taxable.tax,375);
  assert.equal(taxable.lines[0].net,5000);
  await assert.rejects(()=>calculateCredit(store,invoice,4001,1),/remaining value/);
});

test('all invoice formats issue once per agreement period and preserve the original number on retry',async()=>{
  const tenant=(await one(store,"SELECT * FROM tenants WHERE id='demo-school-1'"))!;
  const agreement=(await one(store,"SELECT * FROM agreements WHERE tenant_id=$1 ORDER BY version DESC LIMIT 1",[tenant.id]))!;
  const patterns:Record<InvoiceFormat,RegExp>={random12:/^[1-9]\d{11}$/,series:/^NG-INV-\d{4}-\d{6}$/,countryYear:/^NG-\d{4}-\d{6}$/,
    countryRandom10:/^NG[1-9]\d{9}$/,random10Country:/^[1-9]\d{9}NG$/,schoolSerial:/^demo-school-1-INV-\d{6}$/,uuid:/^[a-f\d-]{36}$/};
  let month=0;
  for(const format of Object.keys(patterns) as InvoiceFormat[]){
    const period='2030-'+String(++month).padStart(2,'0')+'-01';
    await setInvoiceFormat(store,owner,format);
    const issue=()=>store.transaction(db=>issueInvoice(db,agreement,tenant,period));
    const ids=await Promise.all([issue(),issue()]);
    assert.equal(ids[0],ids[1]);
    const invoice=(await one(store,'SELECT * FROM invoices WHERE id=$1',[ids[0]]))!;
    assert.match(invoice.number,patterns[format]);
    if(format==='uuid')assert.equal(invoice.number,invoice.id);
  }
  await setInvoiceFormat(store,owner,'random12');
});
test('onboarding guide visibility is company-wide and independent of school and operator guides',async()=>{
  await updateSettings(store,owner,'global',{section:'general',values:{onboardingGuideEnabled:false},reset:false});
  assert.equal((await publicBrand(store,'KE')).onboardingGuideEnabled,false);
  await assert.rejects(updateSettings(store,owner,'KE',{section:'general',values:{onboardingGuideEnabled:true},reset:false}),/company-wide/);
  await updateSettings(store,owner,'global',{section:'general',values:{onboardingGuideEnabled:true},reset:false});
});
test('school contacts and logos enforce tenant scope and image validation',async()=>{
  const {changeSchoolLogo,saveAppearance,appearanceInput,saveCommunity,communityInput,schoolIdentity}=await import('../server/school-identity');
  const contacts=communityInput.parse({email:'office@school.example',admissionsEmail:'',phone:'+2348123456789',whatsapp:'',website:'https://school.example',address:'Office',hours:'Weekdays'});
  const id='demo-school-1';
  const appearance=appearanceInput.parse({accent:'#194da8',font:'serif',mode:'dark'});
  await assert.rejects(saveAppearance(store,school,'demo-school-2',appearance),/access/);
  assert.throws(()=>appearanceInput.parse({accent:'red;display:none'}));
  await saveAppearance(store,school,id,appearance);
  await saveCommunity(store,school,id,contacts);
  await assert.rejects(saveCommunity(store,school,'demo-school-2',contacts),/access/);
  const tenant=(await one(store,'SELECT * FROM tenants WHERE id=$1',[id]))!;
  assert.equal((await schoolIdentity(store,tenant)).contacts.email,contacts.email);
  assert.deepEqual((await schoolIdentity(store,tenant)).appearance,appearance);
  assert.throws(()=>communityInput.parse({...contacts,website:'javascript:alert(1)'}));
  const image={slot:'horizontalDark' as const,type:'image/png' as const,data:'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+X+MYAAAAASUVORK5CYII='};
  await assert.rejects(changeSchoolLogo(store,school,'demo-school-2',image),/access/);
  await assert.rejects(changeSchoolLogo(store,school,id,{...image,data:'invalid'}),/Choose/);
  await changeSchoolLogo(store,school,id,{slot:'horizontalDark',remove:true});
  assert.equal((await schoolIdentity(store,tenant)).logos.horizontalDark,undefined);
});
