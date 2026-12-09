import assert from 'node:assert/strict';
import { before,after,test } from 'node:test';
import { SESv2Client } from '@aws-sdk/client-sesv2';
import { SNSClient } from '@aws-sdk/client-sns';
import nodemailer from 'nodemailer';
import { Store, id, one } from '../server/db';
import { seed } from '../server/seed';
import { marketSchema,saveMarket } from '../server/operations';
import { credentialValue } from '../server/credentials';
import { merchantAccountSchema,paymentRouting,paymentRuleSchema,saveMerchantAccount,savePaymentRule,selectPaymentRule } from '../server/payment-routing';
import { checkout,reconcile } from '../server/payments';
import { hostingRegionSchema,placementSchema,previewPlacement,savePlacement,saveRegion } from '../server/hosting';
import { deliverIntegrationWebhook,deliveryFilters,deliveryHistory,integrationOverview,issueDeploymentCredential,queueTestWebhook,replayDelivery,revokeDeploymentCredential } from '../server/integration-operations';
import { integration } from '../server/integration';
import { inviteTeam,manageMember,teamMembers } from '../server/team';
import { redeemInvite,type Request } from '../server/auth';
import { type Actor } from '../server/policy';
import { credentialBundle,deliverWithAdapter } from '../server/messaging-adapters';
import { providerSchema } from '../server/communications';

const owner:Actor={subject:'demo-owner',email:'operator@example.test',memberships:[{role:'owner',tenant_id:null,country:null}]};
const nigeria:Actor={subject:'ng-op',email:'ng@example.test',memberships:[{role:'ops',country:'NG',tenant_id:null}]};
const school:Actor={subject:'demo-school',email:'school1@example.test',memberships:[{role:'school_owner',country:'NG',tenant_id:'demo-school-1'}]};
let store:Store;
before(async()=>{
  process.env.PROVIDER_MASTER_KEY='a'.repeat(64);
  store=await Store.open(process.env.ADMIN_TEST_DATABASE_URL?{url:process.env.ADMIN_TEST_DATABASE_URL}:{local:'memory://'});
  await seed(store,true);
});
after(async()=>{await store.close();});
const bearer=(secret:string,method='GET',body:unknown=undefined)=>({method,url:'/',originalUrl:'/',body,headers:{authorization:'Bearer '+secret}} as Request);

test('country editor saves independently of hosting and prevents duplicate creation',async()=>{
  const country=marketSchema.parse({code:'TZ',name:'Tanzania',state:'draft',currencies:['TZS'],defaultCurrency:'TZS',
    locale:'en-TZ',timezone:'Africa/Dar_es_Salaam',termsVersion:'1'});
  await saveMarket(store,owner,country,'create');
  assert.equal(await one(store,"SELECT id FROM deployments WHERE country='TZ'"),undefined);
  await assert.rejects(()=>saveMarket(store,owner,{...country,name:'Overwrite attempt'},'create'),/already exists/);
  await saveMarket(store,owner,{...country,name:'Tanzania pilot'},'update');
  assert.equal((await one(store,"SELECT name FROM countries WHERE code='TZ'"))?.name,'Tanzania pilot');
});

test('reusable merchant accounts separate countries and stick to the original pending payment version',async()=>{
  const gateway=(country:string,name:string,key:string)=>merchantAccountSchema.parse({
    provider:'paystack',country,name,mode:'live',enabled:true,credential:key,
  });
  const nigeriaPrimary=await saveMerchantAccount(store,owner,gateway('NG','Nigeria primary','sk_live_ng_old'));
  const nigeriaBackup=await saveMerchantAccount(store,owner,gateway('NG','Nigeria backup','sk_live_ng_backup'));
  const ghana=await saveMerchantAccount(store,owner,gateway('GH','Ghana settlement','sk_live_gh'));
  const input={country:'NG',currency:'NGN',mode:'live',method:'card',enabled:true};
  await assert.rejects(()=>savePaymentRule(store,owner,paymentRuleSchema.parse({...input,accountId:ghana.id,priority:1})),/country and environment/);
  const primary=await savePaymentRule(store,owner,paymentRuleSchema.parse({...input,accountId:nigeriaPrimary.id,priority:1}));
  await savePaymentRule(store,owner,paymentRuleSchema.parse({...input,accountId:nigeriaBackup.id,priority:9}));
  await savePaymentRule(store,owner,paymentRuleSchema.parse({...input,country:'GH',currency:'GHS',accountId:ghana.id,priority:1}));
  assert.equal(await credentialValue(store,(await selectPaymentRule(store,'GH','GHS','card'))?.secret_ref),'sk_live_gh');
  assert.equal((await paymentRouting(store,owner)).accounts.length,3);
  assert.ok(!JSON.stringify(await paymentRouting(store,owner)).includes('sk_live'));
  const agreement=await one(store,"SELECT id FROM agreements WHERE tenant_id='demo-school-1' LIMIT 1");
  const key=id();
  await store.query(`INSERT INTO invoices(id,tenant_id,country,agreement_id,currency,amount,state,number,period,service_end,due_on,snapshot)
    VALUES($1,'demo-school-1','NG',$2,'NGN',1000,'open',$1,'2021-01-01','2021-02-01','2021-01-01','{}')`,[key,agreement!.id]);
  const original=globalThis.fetch;
  let reference='';
  globalThis.fetch=async(input,init)=>{
    assert.equal((init?.headers as Record<string,string>).authorization,'Bearer sk_live_ng_old');
    if(String(input).endsWith('initialize')){
      reference=JSON.parse(String(init?.body)).reference;
      return Response.json({data:{authorization_url:'https://checkout.example.test/start'}});
    }
    return Response.json({data:{reference,status:'success',currency:'NGN',amount:1000}});
  };
  try{
    await checkout(store,owner,key,'card');
    await saveMerchantAccount(store,owner,{...gateway('NG','Nigeria primary','sk_live_ng_new'),enabled:false},nigeriaPrimary.id);
    assert.equal((await selectPaymentRule(store,'NG','NGN','card'))?.account_id,nigeriaBackup.id);
    assert.equal((await reconcile(store,primary.id,reference,owner)).state,'allocated');
  }finally{globalThis.fetch=original;}
});

test('country placement rejects changes without confirmation and prevents retirement in use',async()=>{
  const region=await saveRegion(store,owner,hostingRegionSchema.parse({code:'ops-eu-2',name:'Ops Europe 2',provider:'Example Cloud',location:'Europe',state:'active'}));
  const placement=placementSchema.parse({regionId:region.id,label:'Ghana schools',portalUrl:'https://schools-gh.example.test'});
  await assert.rejects(()=>savePlacement(store,owner,'GH',placement),/Confirm the routing change/);
  const result=await savePlacement(store,owner,'GH',{...placement,confirmSwitch:true});
  assert.equal(result.id,'gh-sms');
  assert.equal((await one(store,"SELECT hosting_region_id FROM deployments WHERE country='GH'"))?.hosting_region_id,region.id);
  await assert.rejects(()=>saveRegion(store,owner,hostingRegionSchema.parse({...region,state:'retired'}),region.id),/Reassign/);
  await assert.rejects(()=>savePlacement(store,nigeria,'GH',placement),/access/);
});

test('routing preview and save isolate the selected country and sector and detect stale previews',async()=>{
  const first=placementSchema.parse({educationSector:'higher',regionId:'demo-region',label:'Ghana higher',portalUrl:'https://higher-gh.example.test'});
  const deployment=await savePlacement(store,owner,'GH',first);
  await store.query(`INSERT INTO tenants(id,country,deployment_id,name,email,status,education_sector,school_code)
    VALUES('preview-college','GH',$1,'Preview College','college@example.test','active','higher','preview-college')`,[deployment.id]);
  const before=()=>store.query("SELECT id,revision,deployment_id FROM tenants WHERE id IN ('demo-school-1','demo-school-2') ORDER BY id");
  const unaffected=(await before()).rows;
  const credential=await issueDeploymentCredential(store,owner,deployment.id,{label:'College client',scopes:['tenant:read'],expiresInDays:1});
  const proposed={...first,portalUrl:'https://next-gh.example.test',confirmSwitch:true};
  const impact=await previewPlacement(store,owner,'GH',proposed);
  assert.equal(impact.from?.portal,first.portalUrl);assert.equal(impact.to.portal,proposed.portalUrl);
  assert.deepEqual(impact.affected.map(r=>r.id),['preview-college']);assert.equal(impact.revokedCredentials,1);
  assert.ok(impact.warnings.some(s=>s.includes('credential')));
  assert.equal((await integration(bearer(credential.token),store,'preview-college','snapshot')).country,'GH');
  await assert.rejects(()=>previewPlacement(store,nigeria,'GH',proposed));
  await savePlacement(store,owner,'GH',{...proposed,previewToken:impact.previewToken});
  await assert.rejects(()=>savePlacement(store,owner,'GH',{...proposed,previewToken:impact.previewToken}),/Preview/);
  await assert.rejects(()=>integration(bearer(credential.token),store,'preview-college','snapshot'));
  assert.deepEqual((await before()).rows,unaffected);
});

test('scoped deployment credentials enforce method, country, and revocation',async()=>{
  const read=await issueDeploymentCredential(store,owner,'ng-sms',{label:'Read client',scopes:['tenant:read'],expiresInDays:10});
  assert.equal((await integration(bearer(read.token),store,'demo-school-1','snapshot')).country,'NG');
  await assert.rejects(()=>integration(bearer(read.token),store,'demo-school-2','snapshot'),/deployment or scope/);
  await assert.rejects(()=>integration(bearer(read.token,'POST',{module:'SIS',state:'ready',revision:2}),store,'demo-school-1','readiness'),/scope/);
  await revokeDeploymentCredential(store,owner,'ng-sms',read.id);
  await assert.rejects(()=>integration(bearer(read.token),store,'demo-school-1','snapshot'),/scope/);
});

test('webhook delivery records attempts and replay keeps the original event identifier',async()=>{
  process.env.APPROVED_INTEGRATION_HOSTS='webhook.example.test';
  process.env.ADMIN_TEST_SIGNING='a test webhook signing secret of more than 32 characters';
  await store.query("UPDATE deployments SET webhook_url='https://webhook.example.test/events',signing_ref='ADMIN_TEST_SIGNING' WHERE id='ng-sms'");
  const queued=await queueTestWebhook(store,owner,'ng-sms');
  const row=(await one(store,"SELECT * FROM jobs WHERE payload->>'id'=$1",[queued.id]))!;
  const real=globalThis.fetch;
  globalThis.fetch=async(url,init)=>{
    assert.equal(String(url),'https://webhook.example.test/events');
    const headers=init?.headers as Record<string,string>;
    assert.equal(headers['x-event-id'],queued.id);
    assert.ok(headers['x-event-signature']);
    assert.ok(headers['x-delivery-id']);
    return new Response(null,{status:204});
  };
  try{await deliverIntegrationWebhook(store,{...row,attempts:1});}finally{globalThis.fetch=real;}
  await store.query("UPDATE jobs SET state='delivered' WHERE id=$1",[row.id]);
  const history=await deliveryHistory(store,nigeria,row.id);
  assert.equal(history.attempts[0].http_status,204);
  const overview=await integrationOverview(store,nigeria,deliveryFilters.parse({country:'NG'}));
  assert.ok(overview.deliveries.some(d=>d.event_id===queued.id&&d.http_status===204));
  await replayDelivery(store,nigeria,row.id);
  assert.equal((await one(store,'SELECT * FROM jobs WHERE id=$1',[row.id]))?.payload.id,queued.id);
});

test('company and school teams onboard verified users, enforce access scopes, and protect the last owner',async()=>{
  const staff=await inviteTeam(store,owner,{emails:['finance1@example.test','finance2@example.test'],role:'finance',country:'GH'});
  assert.equal(staff.queued.length,2);
  const duplicate=await inviteTeam(store,owner,{emails:['finance1@example.test'],role:'finance',country:'GH'});
  assert.deepEqual(duplicate.existing,['finance1@example.test']);
  const invite=(await one(store,"SELECT payload FROM jobs WHERE payload->>'to'='finance1@example.test'"))!.payload.body;
  const url=new URL(/https?:\/\/\S+$/.exec(invite)![0]);
  const person={subject:'finance-accepted',email:'finance1@example.test',memberships:[]};
  await assert.rejects(()=>redeemInvite(store,{...person,email:'wrong@example.test'},url.searchParams.get('token')!),/another email/);
  await redeemInvite(store,person,url.searchParams.get('token')!);
  const row=(await teamMembers(store,owner)).members.find(m=>m.email===person.email);
  assert.equal(row?.status,'active');
  await manageMember(store,owner,row!.id,{action:'change_role',role:'support',country:'GH'});
  await manageMember(store,owner,row!.id,{action:'revoke'});
  assert.equal((await teamMembers(store,owner)).members.find(m=>m.id===row!.id)?.status,'revoked');
  await assert.rejects(()=>manageMember(store,owner,'demo-company-owner',{action:'revoke'}),/at least one active owner/);
  await inviteTeam(store,school,{emails:['bursar@example.test','frontdesk@example.test'],role:'school_billing',country:null},'demo-school-1');
  assert.ok((await teamMembers(store,school,'demo-school-1')).members.some(m=>m.email==='bursar@example.test'));
  await assert.rejects(()=>teamMembers(store,school,'demo-school-2'),/access/);
});

test('provider-specific validators separate email, text, cloud, and OAuth profiles',()=>{
  const base={country:'NG',name:'Provider',mode:'test',priority:10,enabled:false};
  assert.equal(providerSchema.parse({...base,channel:'email',driver:'aws_ses',sender:'sender@example.test',region:'eu-west-1',workloadIdentity:true}).driver,'aws_ses');
  assert.equal(providerSchema.safeParse({...base,channel:'text',driver:'brevo',sender:'sender@example.test'}).success,false);
  assert.equal(providerSchema.safeParse({...base,channel:'email',driver:'google',sender:'sender@example.test',account:'client',credential:'secret'}).success,false);
  assert.equal(providerSchema.safeParse({...base,channel:'text',driver:'aws_sns',sender:'',region:'eu-west-1',workloadIdentity:true}).success,true);
});

test('email and text adapters produce provider-specific outbound requests',async context=>{
  const email={to:'contact@example.test',subject:'Subject',body:'Text message',html:'<p>Text message</p>'};
  const text={...email,to:'+2348030000000'};
  const reqs=[
    ['brevo','api.brevo.com','messageId',{messageId:'brevo-1'},email,{sender:'sender@example.test'}],
    ['sendgrid','api.sendgrid.com','x-message-id',{},email,{sender:'sender@example.test'}],
    ['resend','api.resend.com','id',{id:'resend-1'},email,{sender:'sender@example.test'}],
    ['mailgun','api.eu.mailgun.net','id',{id:'mailgun-1'},email,{sender:'sender@example.test',account:'example.test',apiRegion:'eu'}],
    ['termii','api.ng.termii.com','message_id',{message_id:'termii-1'},text,{sender:'SchoolOps',apiRegion:'ng',textChannel:'generic'}],
    ['africastalking','api.sandbox.africastalking.com','Recipients',{SMSMessageData:{Recipients:[{statusCode:101,messageId:'at-1'}]}},text,{account:'sandbox'}],
    ['vonage','rest.nexmo.com','messages',{messages:[{status:'0','message-id':'vonage-1'}]},text,{account:'vonage-key',sender:'SchoolOps'}],
  ] as const;
  for(const [driver,host,field,response,message,config] of reqs)await context.test(driver,async()=>{
    const original=globalThis.fetch;
    globalThis.fetch=async(input,init)=>{
      assert.equal(new URL(String(input)).hostname,host);
      assert.equal(init?.redirect,'error');
      if(driver==='sendgrid')return new Response(null,{status:202,headers:{'x-message-id':'sendgrid-1'}});
      if(driver==='termii')assert.equal(JSON.parse(String(init?.body)).to,'2348030000000');
      if(driver==='africastalking')assert.equal((init?.body as URLSearchParams).get('username'),'sandbox');
      return Response.json(response);
    };
    try{assert.equal((await deliverWithAdapter({driver,config,mode:'test'},'fixture',message))?.endsWith('-1'),true);}
    finally{globalThis.fetch=original;}
  });
  await context.test('AWS SES and SNS',async()=>{
    const ses=SESv2Client.prototype.send,sns=SNSClient.prototype.send;
    SESv2Client.prototype.send=(async(command:any)=>{assert.equal(command.input.Destination.ToAddresses[0],email.to);return {MessageId:'ses-1'};}) as typeof ses;
    SNSClient.prototype.send=(async(command:any)=>{assert.equal(command.input.PhoneNumber,text.to);return {MessageId:'sns-1'};}) as typeof sns;
    try{
      assert.equal(await deliverWithAdapter({driver:'aws_ses',config:{region:'eu-west-1',sender:'sender@example.test'}},undefined,email),'ses-1');
      assert.equal(await deliverWithAdapter({driver:'aws_sns',config:{region:'eu-west-1'}},undefined,text),'sns-1');
    }finally{SESv2Client.prototype.send=ses;SNSClient.prototype.send=sns;}
  });
  await context.test('Google OAuth SMTP',async()=>{
    const transport=nodemailer.createTransport;
    nodemailer.createTransport=((input:any)=>{assert.equal(input.auth.clientId,'google-client');assert.equal(input.auth.refreshToken,'fixture-refresh');
      return {sendMail:async()=>({messageId:'google-1'})};}) as unknown as typeof transport;
    try{
      assert.equal(await deliverWithAdapter({driver:'google',config:{sender:'sender@example.test',account:'google-client'}},
        credentialBundle('google','fixture-secret','fixture-refresh'),email),'google-1');
    }finally{nodemailer.createTransport=transport;}
  });
});

test('scheduled periods preserve their UTC anchor and queue each closed period once',async()=>{
  const {scheduleInput,createSchedule,nextBoundary,queueDueReports,stopSchedule}=await import('../server/report-schedules');
  assert.equal(nextBoundary('2028-01-31','monthly',0,31),'2028-02-29');
  assert.equal(nextBoundary('2028-02-29','monthly',0,31),'2028-03-31');
  assert.equal(nextBoundary('2028-02-29','annual',0,29),'2029-02-28');
  assert.equal(nextBoundary('2028-08-31','semiannual',0,31),'2029-02-28');
  assert.equal(nextBoundary('2028-10-31','quarterly',0,31),'2029-01-31');
  const {today,addDays}=await import('../server/policy');
  const start=today(),end=addDays(start,11);
  const input=scheduleInput.parse({cadence:'custom',intervalDays:11,periodStart:start,report:'all',format:'pdf',channels:['email','whatsapp'],
    phone:'+233200000001',phoneConsent:true,country:'NG'});
  assert.equal(scheduleInput.safeParse({...input,phoneConsent:false}).success,false);
  const schedule=await createSchedule(store,owner,input);
  await assert.rejects(()=>createSchedule(store,nigeria,{...input,country:'GH'}),/scope/);
  await queueDueReports(store,end);await queueDueReports(store,end);
  const {rows}=await store.query('SELECT * FROM report_exports WHERE schedule_id=$1',[schedule.id]);
  assert.equal(rows.length,1);
  assert.deepEqual(rows[0].filters,{from:start,to:addDays(end,-1),country:'NG'});
  assert.ok(await one(store,"SELECT id FROM jobs WHERE key=$1",['report:'+rows[0].id]));
  await assert.rejects(()=>stopSchedule(store,nigeria,schedule.id));
  await stopSchedule(store,owner,schedule.id);await queueDueReports(store,addDays(end,11));
  assert.equal((await store.query('SELECT id FROM report_exports WHERE schedule_id=$1',[schedule.id])).rows.length,1);
});

test('invoice verification reads the current ledger and publishes only the summary',async()=>{
  const {verifyInvoice}=await import('../server/documents');
  const invoice=(await one(store,"SELECT * FROM invoices WHERE id='demo-invoice-4'"))!;
  let record=await verifyInvoice(store,invoice.verification_token);
  assert.equal(record.number,invoice.number);
  assert.deepEqual(Object.keys(record).sort(),['allocated','amount','balance','currency','due','issued','issuer','number','school','state'].sort());
  await store.query("UPDATE invoices SET allocated=amount,state='paid' WHERE id=$1",[invoice.id]);
  try{
    record=await verifyInvoice(store,invoice.verification_token);
    assert.equal(record.state,'paid');assert.equal(record.balance,'0');
    await assert.rejects(()=>verifyInvoice(store,invoice.id),/not found/);
  }finally{await store.query('UPDATE invoices SET allocated=$2,state=$3 WHERE id=$1',[invoice.id,invoice.allocated,invoice.state]);}
});

test('signed module events are scoped, idempotent, and visible to the correct operations dashboard',async()=>{
  const {dashboardTotals}=await import('../server/directories');
  const {webhookSignature}=await import('../server/events');
  const {token}=await issueDeploymentCredential(store,owner,'ng-sms',{label:'Module events',scopes:['events:write'],expiresInDays:3});
  process.env.ADMIN_MODULE_SIGNING='test module receipt signing key';
  await store.query("UPDATE deployments SET signing_ref='ADMIN_MODULE_SIGNING' WHERE id='ng-sms'");
  const body={version:1,eventId:id(),module:'SIS',kind:'activity',summary:'Import completed',occurredAt:new Date().toISOString()};
  const req=bearer(token,'POST',body);
  req.rawBody=Buffer.from(JSON.stringify(body));
  const stamp=String(Math.floor(Date.now()/1000));
  await assert.rejects(()=>integration(req,store,'demo-school-1','events-webhook'),/signature/);
  req.headers['x-event-timestamp']=stamp;
  req.headers['x-event-signature']=webhookSignature(process.env.ADMIN_MODULE_SIGNING,stamp,req.rawBody.toString());
  assert.equal((await integration(req,store,'demo-school-1','events-webhook')).applied,true);
  assert.equal((await integration(req,store,'demo-school-1','events')).applied,false);
  await assert.rejects(()=>integration({...req,body:{...body,summary:'Another import'}},store,'demo-school-1','events'),/different content/);
  await assert.rejects(()=>integration(req,store,'demo-school-2','events'),/scope/);
  assert.equal((await dashboardTotals(store,nigeria,'NG')).moduleEvents[0].event_id,body.eventId);
  assert.equal((await dashboardTotals(store,owner,'GH')).moduleEvents.length,0);
});

test('WhatsApp templates and allowlisted HTTP adapters deliver channel-specific payloads',async()=>{
  const {deliveryEndpoint,messagePayload}=await import('../server/custom-messaging');
  const was=process.env.APPROVED_INTEGRATION_HOSTS,real=globalThis.fetch;
  process.env.APPROVED_INTEGRATION_HOSTS='messaging.example.test';
  const msg={to:'+233200000001',subject:'Report',body:'Report "ready"',html:'<p>Ready</p>'};
  try{
    assert.throws(()=>deliveryEndpoint('http://messaging.example.test/send'));
    assert.throws(()=>deliveryEndpoint('https://unlisted.example.test/send'));
    assert.throws(()=>messagePayload('{"content":"{{body}}"}',{}));
    const template='{"recipients":["{{to}}"],"content":"{{body}}"}';
    for(const channel of ['email','text','whatsapp']){
      const profile=providerSchema.parse({country:'GH',channel,driver:'custom_http',mode:'live',enabled:true,name:'Custom',priority:1,
        endpoint:'https://messaging.example.test/send',headerMode:'x-api-key',bodyTemplate:template,sender:'sender@example.test'});
      globalThis.fetch=async(url,init)=>{
        assert.equal(url,profile.endpoint);assert.equal((init?.headers as Record<string,string>)['x-api-key'],'test-secret');
        assert.deepEqual(JSON.parse(String(init?.body)),{recipients:[msg.to],content:msg.body});
        return new Response(null,{status:202});
      };
      assert.equal(await deliverWithAdapter({driver:'custom_http',config:profile},'test-secret',msg),null);
    }
    globalThis.fetch=async(url,init)=>{
      assert.equal(url,'https://graph.facebook.com/v23.0/123456/messages');
      assert.equal(JSON.parse(String(init?.body)).template.components[0].parameters[0].text,msg.body);
      return Response.json({messages:[{id:'whatsapp-id'}]});
    };
    assert.equal(await deliverWithAdapter({driver:'meta_whatsapp',config:{graphVersion:'v23.0',account:'123456',templateName:'report',language:'en_US'}},'test-secret',msg),'whatsapp-id');
    globalThis.fetch=async(_,init)=>{
      const form=init?.body as URLSearchParams;
      assert.equal(form.get('To'),'whatsapp:'+msg.to);
      assert.equal(JSON.parse(form.get('ContentVariables')!)['1'],msg.body);
      return Response.json({sid:'twilio-id'});
    };
    assert.equal(await deliverWithAdapter({driver:'twilio_whatsapp',config:{sender:'+233200000000',templateName:'HXexample',account:'ACexample'}},'test-secret',msg),'twilio-id');
  }finally{globalThis.fetch=real;if(was===undefined)delete process.env.APPROVED_INTEGRATION_HOSTS;else process.env.APPROVED_INTEGRATION_HOSTS=was;}
});

test('Meta and custom provider receipts authenticate before changing delivery state',async()=>{
  const {communicationWebhook,verifyMessagingSubscription,saveProvider}=await import('../server/communications');
  const {createHmac}=await import('node:crypto');
  const {job,webhookSignature}=await import('../server/events');
  const original=process.env.APPROVED_INTEGRATION_HOSTS;
  process.env.APPROVED_INTEGRATION_HOSTS='messaging.example.test';
  try{
    for(const driver of ['meta_whatsapp','custom_http']){
      const profile=await saveProvider(store,owner,providerSchema.parse({channel:'whatsapp',driver,mode:'live',enabled:false,name:driver,priority:1,
        country:'GH',sender:'',account:'123456',graphVersion:'v23.0',templateName:'report',language:'en',webhookSecret:'fixture-signature',
        verifyToken:'fixture-challenge',endpoint:'https://messaging.example.test/send',bodyTemplate:'{"to":"{{to}}","message":"{{body}}"}'}));
      const marker=id(),external=id();
      await job(store,'whatsapp',marker,{},'GH');
      const entry=await one(store,'SELECT id FROM jobs WHERE key=$1',[marker]);
      await store.query("INSERT INTO communication_deliveries(id,job_id,provider_id,channel,external_id,state) VALUES($1,$2,$3,'whatsapp',$4,'accepted')",[id(),entry!.id,profile.id,external]);
      const body=driver==='meta_whatsapp'?{entry:[{changes:[{value:{metadata:{phone_number_id:'123456'},statuses:[{status:'delivered',id:external}]}}]}]}:{id:external,status:'delivered'};
      const req=bearer('','POST',body);req.rawBody=Buffer.from(JSON.stringify(body));
      await assert.rejects(()=>communicationWebhook(store,profile.id,req));
      if(driver==='meta_whatsapp'){
        const params=new URLSearchParams({'hub.mode':'subscribe','hub.challenge':'12345','hub.verify_token':'fixture-challenge'});
        assert.equal(await verifyMessagingSubscription(store,profile.id,params),'12345');
        req.headers['x-hub-signature-256']='sha256='+createHmac('sha256','fixture-signature').update(req.rawBody).digest('hex');
      }else{
        const stamp=String(Math.floor(Date.now()/1000));
        req.headers['x-event-timestamp']=stamp;
        req.headers['x-event-signature']=webhookSignature('fixture-signature',stamp,req.rawBody.toString());
      }
      await communicationWebhook(store,profile.id,req);
      assert.equal((await one(store,'SELECT state FROM communication_deliveries WHERE job_id=$1',[entry!.id]))!.state,'delivered');
    }
  }finally{if(original===undefined)delete process.env.APPROVED_INTEGRATION_HOSTS;else process.env.APPROVED_INTEGRATION_HOSTS=original;}
});
