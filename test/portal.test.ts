import {verifyFixtureInstitution} from './registration-fixtures';
import {savePolicy} from '../server/admission';
import {freeAdmission} from '../shared/admission';
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { after, before, test } from 'node:test';
import { Store, id, json, one } from '../server/db';
import { seed } from '../server/seed';
import { evaluateAccess, nextPeriod, today, type Actor } from '../server/policy';
import { requestApproval, decideApproval, reviewApplication, saveMarket, snapshot, submitApplication, verifyApplication } from '../server/operations';
import { acceptAgreement, agreementDraft, applyPayment } from '../server/billing';
import { integration } from '../server/integration';
import { schedule } from '../server/worker';
import { checkout, interswitchForm, paymentWebhook, reconcile, saveRoute } from '../server/payments';
import { applicantAccounts, saveApplicantProfile, endApplicantSessions, applicantDetail, correctApplication, requestMobile, verifyMobile, respond, requestAccess, useAccess } from '../server/applicant';
import { mobileCode } from '../server/auth';
import { reports } from '../server/reports';
import { webhookSignature } from '../server/events';
import type { Request } from '../server/auth';

let store:Store;
const owner:Actor={subject:'owner',email:'owner@example.test',memberships:[{role:'owner'}]};
const nigeria:Actor={subject:'nigeria',email:'ng@example.test',memberships:[{role:'ops',country:'NG'}]};
function sms(token:string,body?:unknown,headers:Request['headers']={}) {
  return {method:body?'POST':'GET',url:'/',originalUrl:'/',headers:{authorization:'Bearer '+token,...headers},body,rawBody:body?Buffer.from(JSON.stringify(body)):undefined};
}
before(async()=>{
  store=await Store.open(process.env.TEST_DATABASE_URL ? {url:process.env.TEST_DATABASE_URL} : {local:'memory://'});
  await seed(store,true);
  await savePolicy(store,owner,{scope:'global',revision:0,policy:{...freeAdmission,mode:'open'}});
  process.env.SMS_NG_TOKEN='test-ng-sms';
  process.env.SMS_GH_TOKEN='test-gh-sms';
  process.env.SMS_NG_SIGNING_SECRET='test-ng-events';
});
after(async()=>{await store.close();});

test('country-scoped operators and school accounts can see only their assigned records',async()=>{
  const view=await snapshot(store,nigeria,'NG');
  assert.equal(view.tenants.length,3);
  assert.ok(view.tenants.every(school=>school.country==='NG'));
  await assert.rejects(()=>snapshot(store,nigeria,'GH'),/outside your scope/);
  const school=await snapshot(store,{subject:'school',email:'school1@example.test',memberships:[{role:'school_owner',country:'NG',tenant_id:'demo-school-1'}]});
  assert.deepEqual(school.tenants.map(t=>t.id),['demo-school-1']);
  assert.equal(school.applications.length,0);
  assert.ok(school.invoices.every(invoice=>invoice.tenant_id==='demo-school-1'));
});

test('different SMS deployments cannot access or report on another country',async()=>{
  await assert.rejects(()=>integration(sms('test-ng-sms'),store,'demo-school-2','snapshot'),/cannot access/);
  const current=await integration(sms('test-gh-sms'),store,'demo-school-2','snapshot');
  assert.equal(current!.country,'GH');
  await assert.rejects(()=>integration(sms('test-ng-sms',{module:'SIS',campusId:current!.campuses![0].id}),store,'demo-school-1','access-check'),/outside this tenant/);
  const payload={count:123,period:today(),revision:1,observedAt:new Date().toISOString()};
  const timestamp=String(Math.floor(Date.now()/1000));
  const headers={'x-event-timestamp':timestamp,'x-event-signature':webhookSignature(process.env.SMS_NG_SIGNING_SECRET!,timestamp,JSON.stringify(payload))};
  assert.equal((await integration(sms('test-ng-sms',payload,headers),store,'demo-school-1','student-counts-webhook'))!.applied,true);
  assert.equal((await integration(sms('test-ng-sms',payload,headers),store,'demo-school-1','student-counts-webhook'))!.applied,false);
});

test('applicant access, mobile lockout and query replies gate idempotent approval',async()=>{
  const result=await submitApplication(store,{country:'NG',regionCode:'LA',districtCode:'NGA.025.014',name:'Pilot Test School',legalName:'Pilot Test School Limited',type:'Primary school',
    address:'1 School Lane',city:'Lagos',contactName:'School Lead',email:'test-school@example.test',phone:'+2348012345678',website:'',
    enrolment:120,modules:['SIS'],campuses:[{name:'Main campus',address:'1 School Lane'}],accepted:true,termsVersion:'1'});
  await assert.rejects(()=>reviewApplication(store,nigeria,result.id,{action:'approve',note:'',owner:''}),/not awaiting review/);
  const app=await one(store,'SELECT * FROM applications WHERE id=$1',[result.id]);
  assert.equal(app?.status,'unverified');
  const message=await one(store,'SELECT payload FROM jobs WHERE key=$1',['verify:'+result.id]);
  const token=new URL(/https?:\/\/\S+\/verify\?token=\S+/.exec(message!.payload.body)![0]).searchParams.get('token')!;
  const {account}=await verifyApplication(store,token);
  const user={applicantId:account.id,subject:'applicant:'+account.id,email:account.email,memberships:[]};
  await assert.rejects(()=>verifyApplication(store,token));
  await assert.rejects(()=>applicantDetail(store,{...user,applicantId:'wrong-country-account'},result.id),/not found/);
  await requestAccess(store,{country:'NG',email:user.email});
  const accessJob=await one(store,"SELECT payload FROM jobs WHERE key LIKE 'applicant-login:%' AND payload->>'to'=$1",[user.email]);
  const access=new URL(accessJob!.payload.body.split(' ').at(-1)).searchParams.get('access')!;
  assert.deepEqual(await useAccess(store,access),account);
  await assert.rejects(()=>useAccess(store,access),/expired|used/);
  const record=await applicantDetail(store,user,result.id);
  await correctApplication(store,user,result.id,{...record.profile,name:record.name,revision:record.revision,contactName:'Verified School Lead'} as Parameters<typeof correctApplication>[3]);
  await store.query("INSERT INTO communication_providers(id,country,channel,driver,name,mode,priority,enabled,config,credential_ref) VALUES('test-sms','NG','text','termii','Test SMS','live',0,true,'{}','')");
  await requestMobile(store,user,result.id,'+2348012345678');
  await assert.rejects(()=>requestMobile(store,user,result.id,'+2348012345678'),/wait/);
  const challenge=await one(store,'SELECT nonce FROM application_phone_challenges WHERE application_id=$1',[result.id]);
  const valid=mobileCode(challenge!.nonce);
  for(let i=0;i<5;i++)await assert.rejects(()=>verifyMobile(store,user,result.id,valid==='111111'?'222222':'111111'),/Incorrect/);
  await assert.rejects(()=>verifyMobile(store,user,result.id,valid),/Incorrect/);
  await store.query("DELETE FROM intake_limits WHERE key LIKE 'mobile-cooldown:%'");
  await requestMobile(store,user,result.id,'+2348012345678');
  const next=await one(store,'SELECT nonce FROM application_phone_challenges WHERE application_id=$1',[result.id]);
  await verifyMobile(store,user,result.id,mobileCode(next!.nonce));
  await assert.rejects(()=>verifyMobile(store,user,result.id,mobileCode(next!.nonce)),/Incorrect/);
  await reviewApplication(store,nigeria,result.id,{action:'needs_info',note:'Please confirm the campus address.',owner:''});
  await assert.rejects(()=>reviewApplication(store,nigeria,result.id,{action:'approve',note:'',owner:''}),/outstanding query/);
  const pending=await applicantDetail(store,user,result.id);
  await assert.rejects(()=>respond(store,user,result.id,'An outdated reply','stale-query'),/current review query/);
  await respond(store,user,result.id,'The address on the application is correct.',pending.messages[0].id);
  assert.equal((await applicantDetail(store,user,result.id)).messages.length,2);
  await verifyFixtureInstitution(store,nigeria,result.id);
  const first=await reviewApplication(store,nigeria,result.id,{action:'approve',note:'',owner:''});
  const retry=await reviewApplication(store,nigeria,result.id,{action:'approve',note:'',owner:''});
  assert.equal(retry.tenantId,first.tenantId);
  const created=await one(store,'SELECT * FROM tenants WHERE id=$1',[first.tenantId]);
  assert.equal(created?.deployment_id,'ng-sms');
  assert.equal(created?.status,'pending');
  assert.equal(created?.profile.contactName,'Verified School Lead');
  assert.equal((await store.query('SELECT id FROM campuses WHERE tenant_id=$1',[created!.id])).rows.length,1);
});

test('a new country is configured with multiple currencies and an independent deployment',async()=>{
  await saveMarket(store,owner,{code:'TZ',name:'Tanzania',state:'open',currencies:['TZS','USD'],defaultCurrency:'TZS',locale:'en-TZ',
    timezone:'Africa/Dar_es_Salaam',issuer:'Tanzania pilot issuer',taxNumber:'',taxBps:0,termsVersion:'1',termsText:'Pilot terms',
    verificationRequirements:'',graceDays:7,retentionDays:365,pilotEmails:[],deployment:{label:'Tanzania SMS',region:'Approved test region',
      portalUrl:'',webhookUrl:'',credentialRef:'SMS_TZ_TOTZN',signingRef:'SMS_TZ_SIGNING_SECRET'}});
  assert.equal((await one(store,'SELECT id FROM deployments WHERE country=\'TZ\''))?.id,'tz-sms');
});

test('access mode bounds cached decisions by policy and by entitlement expiry',()=>{
  const now=Date.now();
  const tenant={id:'test',country:'NG',status:'active',revision:2,access_until:new Date(now+40_000)};
  for(const [policy,expires] of [['live',0],['short',40],['long',40]] as const) {
    const access=evaluateAccess(tenant,{enabled:true,readiness:'ready'},policy,now);
    assert.equal(access.allowed,true);assert.equal(access.cacheSeconds,expires);
  }
  assert.equal(evaluateAccess({...tenant,hold:'review'}, {enabled:true,readiness:'ready'},'short',now).reason,'suspended');
  assert.equal(evaluateAccess(tenant,{enabled:true,readiness:'pending'},'short',now).allowed,false);
  assert.equal(nextPeriod('2024-02-29','monthly',31),'2024-03-31');
});

test('country reports keep NGN and GHS apart and transfer approval is idempotent',async()=>{
  await store.query(`INSERT INTO payments(id,invoice_id,country,provider,reference,currency,amount,state)
    VALUES('merchant-transfer','demo-invoice-4','GH','offline','GH:bank-1','GHS',1000,'reported')`);
  const tenant=(await one(store,"SELECT * FROM tenants WHERE id='demo-school-4'"))!;
  const result=await requestApproval(store,owner,tenant,{kind:'confirm_transfer',reason:'Bank evidence matched',invoiceId:'demo-invoice-4',reference:'bank-1',amount:1000,paymentId:''});
  assert.equal(result.state,'pending');
  await assert.rejects(()=>decideApproval(store,owner,result.id,{action:'approve'}),/different approver/);
  const fin:Actor={subject:'finance',email:'finance@example.test',memberships:[{role:'finance',country:'GH'}]};
  await decideApproval(store,fin,result.id,{action:'approve'});
  await decideApproval(store,fin,result.id,{action:'approve'});
  const payment=await one(store,"SELECT * FROM payments WHERE id='merchant-transfer'");
  assert.equal(payment?.state,'allocated');
  assert.equal(Number((await one(store,"SELECT allocated FROM invoices WHERE id='demo-invoice-4'"))?.allocated),1000);
  const consolidated=await reports(store,owner);
  assert.deepEqual(consolidated.finance.map(row=>row.currency),['GHS','NGN']);
  assert.deepEqual((await reports(store,nigeria)).finance.map(row=>row.currency),['NGN']);
  await assert.rejects(()=>reports(store,nigeria,'GH'),/outside your scope/);
});

test('incorrect merchant amount or currency never allocates an invoice payment',async()=>{
  await store.query(`INSERT INTO payments(id,invoice_id,country,provider,reference,currency,amount,state)
    VALUES($1,'demo-invoice-5','NG','paystack','bad-currency-ref','NGN',100,'pending')`,['bad-currency']);
  const result=await store.transaction(db=>applyPayment(db,'demo-invoice-5',{id:'bad-currency',amount:100,currency:'GHS'}));
  assert.equal(result,'exception');
  assert.equal(Number((await one(store,"SELECT allocated FROM invoices WHERE id='demo-invoice-5'"))?.allocated),0);
});

test('renewal scheduling locks the approved student count and issues once',async()=>{
  const tenant=(await one(store,"SELECT * FROM tenants WHERE id='demo-school-1'"))!;
  await store.query(`UPDATE countries SET config=config||$1::jsonb WHERE code='NG'`,[json({issuer:'Pilot school billing',taxBps:0})]);
  const agreement=await store.transaction(db=>agreementDraft(db,tenant,{model:'per_student',amount:500,currency:'NGN',
    interval:'monthly',modules:['SIS'],paymentTerms:'prepaid',dueDays:0,effectiveOn:today(),addOns:[]}));
  await store.transaction(db=>acceptAgreement(db,tenant,agreement.id,'test-approver'));
  await schedule(store);
  const invoice=await one(store,'SELECT * FROM invoices WHERE agreement_id=$1',[agreement.id]);
  assert.equal(Number(invoice?.amount),61_500);
  assert.equal(invoice?.snapshot.count.quantity,123);
  await store.query(`INSERT INTO student_counts VALUES($1,'NG',$2,2,150,'finance',now(),true)`,[tenant.id,today()]);
  await schedule(store);
  assert.equal((await store.query('SELECT id FROM invoices WHERE agreement_id=$1',[agreement.id])).rows.length,1);
  assert.equal((await one(store,'SELECT snapshot FROM invoices WHERE id=$1',[invoice!.id]))?.snapshot.count.quantity,123);
});

test('gateway adapters create checkout and verify merchant confirmations before allocating',async context=>{
  process.env.TEST_GATEWAY_KEY='merchant-test-secret';
  process.env.TEST_GATEWAY_KEY_WEBHOOK='flutter-test-signing';
  process.env.APPROVED_INTEGRATION_HOSTS='merchant.example.test';
  const options=[
    {provider:'paystack',country:'NG',currency:'NGN',school:'demo-school-1',method:'card'},
    {provider:'flutterwave',country:'GH',currency:'GHS',school:'demo-school-2',method:'mobile_money'},
    {provider:'interswitch',country:'NG',currency:'NGN',school:'demo-school-3',method:'card'},
    {provider:'coralpay',country:'GH',currency:'GHS',school:'demo-school-4',method:'card'},
  ] as const;
  for(const [index,opt] of options.entries()) await context.test(opt.provider,async()=>{
    const agreement=await one(store,'SELECT id FROM agreements WHERE tenant_id=$1 ORDER BY version DESC LIMIT 1',[opt.school]);
    const key=id(), amount=1234;
    await store.query(`INSERT INTO invoices(id,tenant_id,country,agreement_id,currency,amount,state,number,period,service_end,due_on,snapshot)
      VALUES($1,$2,$3,$4,$5,$6,'open',$1,$7,$8,$7,'{}')`,[key,opt.school,opt.country,agreement!.id,opt.currency,amount,'2020-01-0'+(index+1),'2020-02-01']);
    const route=await saveRoute(store,owner,{
      country:opt.country,currency:opt.currency,provider:opt.provider,method:opt.method,enabled:true,
      merchant:opt.provider==='interswitch'?'MXTEST':opt.provider+' merchant',priority:opt.provider==='interswitch'?0:10,secretRef:'TEST_GATEWAY_KEY',
      bridgeUrl:opt.provider==='coralpay'?'https://merchant.example.test':'',mode:'live',payItemId:'123456',
    });
    const realFetch=globalThis.fetch;
    let reference='';
    globalThis.fetch=async(input,init)=>{
      const url=String(input);
      const body=init?.body?JSON.parse(String(init.body)):null;
      if(opt.provider==='paystack'){
        if(url.endsWith('/initialize')) {reference=body.reference;return Response.json({data:{authorization_url:'https://merchant.example.test/pay'}});}
        return Response.json({data:{reference,currency:opt.currency,amount,status:'success'}});
      }
      if(opt.provider==='flutterwave'){
        if(url.endsWith('/payments')) {reference=body.tx_ref;return Response.json({data:{link:'https://merchant.example.test/pay'}});}
        return Response.json({data:{tx_ref:reference,currency:opt.currency,amount:12.34,status:'successful'}});
      }
      if(opt.provider==='interswitch') return Response.json({MerchantReference:reference,Amount:amount,ResponseCode:'00'});
      if(url.endsWith('/checkout')){reference=body.reference;return Response.json({checkoutUrl:'https://merchant.example.test/pay'});}
      return Response.json({reference,currency:opt.currency,amountMinor:amount,status:'paid'});
    };
    try{
      const started=await checkout(store,owner,key,opt.method);
      const payment=await one(store,'SELECT * FROM payments WHERE invoice_id=$1',[key]);
      assert.equal(payment?.route_id,route.id);
      reference=payment!.reference;
      assert.ok(started.url);
      if(opt.provider==='interswitch'){
        const form=await interswitchForm(store,owner,route.id,reference);
        assert.equal(form.fields.currency,'566');
        assert.equal((await reconcile(store,route.id,reference,owner)).state,'pending');
        const payload={data:{merchantReference:reference,currencyCode:'566'}};
        const signed=createHmac('sha512',process.env.TEST_GATEWAY_KEY!).update(JSON.stringify(payload)).digest('hex');
        assert.equal((await paymentWebhook(store,route.id,sms('',payload,{'x-interswitch-signature':signed}))).state,'allocated');
      }else{
        assert.equal((await reconcile(store,route.id,reference,owner)).state,'allocated');
      }
      assert.equal((await reconcile(store,route.id,reference,owner)).state,'allocated');
      assert.equal(Number((await one(store,'SELECT allocated FROM invoices WHERE id=$1',[key]))?.allocated),amount);
    }finally{globalThis.fetch=realFetch;}
  });
});

test('profile and session management are scoped to the applicant account',async()=>{
  const email='profile-check@example.test';
  const ng=id(),gh=id();
  await store.query("INSERT INTO applicant_accounts(id,country,email) VALUES($1,'NG',$3),($2,'GH',$3)",[ng,gh,email]);
  const user={subject:'applicant:'+ng,applicantId:ng,email,memberships:[]};
  const profile={displayName:'School registrar',jobTitle:'Registrar'};
  await assert.rejects(()=>saveApplicantProfile(store,user,gh,profile),/not found/);
  await assert.rejects(()=>endApplicantSessions(store,user,gh),/not found/);
  await saveApplicantProfile(store,user,ng,profile);
  const accounts=await applicantAccounts(store,user);
  assert.equal(accounts.length,1);
  assert.equal(accounts[0].display_name,profile.displayName);
  await requestAccess(store,{country:'NG',email});
  await requestAccess(store,{country:'GH',email});
  assert.deepEqual(await endApplicantSessions(store,user,ng),{ok:true,endedCurrent:true});
  assert.equal((await one(store,'SELECT session_version FROM applicant_accounts WHERE id=$1',[ng]))?.session_version,1);
  assert.equal((await store.query('SELECT account_id FROM applicant_signins WHERE account_id=$1',[ng])).rows.length,0);
  assert.equal((await store.query('SELECT account_id FROM applicant_signins WHERE account_id=$1',[gh])).rows.length,1);
});
