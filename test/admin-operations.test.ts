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
import { hostingRegionSchema,placementSchema,savePlacement,saveRegion } from '../server/hosting';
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
    try{assert.match(await deliverWithAdapter({driver,config,mode:'test'},'fixture',message),/-1$/);}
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
