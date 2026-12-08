import {verifyFixtureInstitution} from './registration-fixtures';
import {savePolicy} from '../server/admission';
import {freeAdmission} from '../shared/admission';
import assert from 'node:assert/strict';
import { after,before,test } from 'node:test';
import { one,Store } from '../server/db';
import { seed } from '../server/seed';
import { applicationSchema,reviewApplication,saveMarket,publicMarkets,marketSchema,snapshot,submitApplication,submitTicket,verifyApplication } from '../server/operations';
import { draftSchema,intakeDelivery,intakeStatus,readIntakeDraft,recoverIntake,resendIntakeAsOperator,saveIntakeDraft } from '../server/intake';
import { redeemInvite } from '../server/auth';
import { requestMobile, verifyMobile, workspaceDrafts, resumeDraft } from '../server/applicant';
import { sendCommunication } from '../server/communications';
import { reports } from '../server/reports';
import { importSettlements,reviewSettlement,settlements } from '../server/settlements';
import { saveSupportRule,warnSupportDeadlines } from '../server/support-routing';
import { readiness } from '../server/health';

let store:Store;
const owner={subject:'demo-owner',email:'operator@example.test',memberships:[{role:'owner',country:null,tenant_id:null}]};
const ngFinance={subject:'ng-finance',email:'finance@example.test',memberships:[{role:'finance',country:'NG',tenant_id:null}]};
const input=applicationSchema.parse({country:'GH',regionCode:'AA',districtCode:'GH-D104',email:'pilot@example.test',name:'Pilot Academy',legalName:'Pilot Academy',type:'Primary school',
  phone:'+233201234567',city:'Accra',address:'School Avenue',contactName:'School Owner',enrolment:28,modules:['SIS'],
  campuses:[{name:'Main campus',address:'School Avenue'}],termsVersion:'1',accepted:true});
function link(body:string,path:string) {
  const url=[...body.matchAll(/https?:\/\/\S+/g)].map(match=>new URL(match[0])).find(candidate=>candidate.pathname===path);
  assert.ok(url,'Expected email link for '+path);
  return url.searchParams.get(path==='/apply'?'draft':'token')!;
}
before(async()=>{
  store=await Store.open({url:process.env.PILOT_TEST_DATABASE_URL,local:'memory://'});
  await seed(store,true);
  await savePolicy(store,owner,{scope:'global',revision:0,policy:{...freeAdmission,mode:'open'}});
});
after(async()=>{await store?.close();});

test('application draft, status, resend, and first invite connect the same school',async()=>{
  const baseline=(await reports(store,owner,'GH')).funnel[0];
  await saveIntakeDraft(store,draftSchema.parse({country:'GH',email:input.email,fields:{name:'Draft academy'}}));
  const draftAccount=await one(store,'SELECT id,email FROM applicant_accounts WHERE email=$1 AND country=$2',[input.email,'GH']);
  const draftUser={subject:'applicant:'+draftAccount!.id,applicantId:draftAccount!.id,email:input.email,memberships:[]};
  const drafts=await workspaceDrafts(store,draftUser);
  assert.equal(drafts.length,1);
  const resumed=await resumeDraft(store,draftUser,drafts[0].id);
  assert.equal((await readIntakeDraft(store,new URL(resumed.url,'http://local').searchParams.get('draft')!)).fields.name,'Draft academy');
  await assert.rejects(()=>resumeDraft(store,{...draftUser,applicantId:'another-account'},drafts[0].id),/not found/);
  const draftJob=await one(store,"SELECT payload FROM jobs WHERE key LIKE 'application-draft:%' AND payload->>'to'=$1",[input.email]);
  const draft=link(draftJob!.payload.body,'/apply');
  assert.equal((await readIntakeDraft(store,draft)).fields.name,'Draft academy');
  await saveIntakeDraft(store,draftSchema.parse({country:'GH',email:input.email,token:draft,fields:{name:input.name}}));
  assert.equal((await readIntakeDraft(store,draft)).fields.name,input.name);
  await assert.rejects(()=>saveIntakeDraft(store,draftSchema.parse({country:'NG',email:input.email,token:draft,fields:{}})),/country or email/);
  await store.query(`UPDATE countries SET config=config||'{"requiredDocuments":["Registration"]}'::jsonb WHERE code='GH'`);
  try { await assert.rejects(()=>submitApplication(store,{...input,draftToken:draft}),/Attach each document/); }
  finally {await store.query("UPDATE countries SET config=config-'requiredDocuments' WHERE code='GH'");}
  const application=await submitApplication(store,{...input,draftToken:draft});
  await assert.rejects(()=>readIntakeDraft(store,draft),/expired/);
  const message=await one(store,'SELECT payload FROM jobs WHERE key=$1',['verify:'+application.id]);
  const oldVerification=link(message!.payload.body,'/verify');
  const oldStatus=link(message!.payload.body,'/application-status');
  assert.equal((await intakeStatus(store,oldStatus)).status,'unverified');
  assert.deepEqual(await recoverIntake(store,{country:'GH',email:'unmatched@example.test'}),{queued:true});
  await store.query('UPDATE applications SET status_hash=NULL,status_expires=NULL WHERE id=$1',[application.id]);
  assert.deepEqual(await recoverIntake(store,{country:'GH',email:input.email}),{queued:true});
  await assert.rejects(()=>intakeStatus(store,oldStatus),/expired/);
  await assert.rejects(()=>verifyApplication(store,oldVerification),/no longer valid/);
  const latest=await one(store,'SELECT payload FROM jobs WHERE key LIKE $1',['verify:'+application.id+':%']);
  const status=link(latest!.payload.body,'/application-status');
  const {account}=await verifyApplication(store,link(latest!.payload.body,'/verify'));
  const applicant={applicantId:account.id,subject:'applicant:'+account.id,email:input.email,memberships:[]};
  assert.equal((await intakeStatus(store,status)).status,'unverified');
  await assert.rejects(()=>reviewApplication(store,owner,application.id,{action:'approve',owner:'',note:''}),/not awaiting review/);
  await store.query("INSERT INTO communication_providers(id,country,channel,driver,name,mode,priority,enabled,config,credential_ref) VALUES('pilot-test-sms','GH','text','termii','Test SMS','live',0,true,'{}','') ON CONFLICT DO NOTHING");
  await requestMobile(store,applicant,application.id,input.phone);
  const smsJob=await one(store,"SELECT * FROM jobs WHERE kind='text' AND payload->>'applicationId'=$1",[application.id]);
  await store.query("UPDATE communication_providers SET credential_ref='PILOT_TEST_SMS_SECRET' WHERE id='pilot-test-sms'");
  const originalFetch=globalThis.fetch;
  let received='';
  process.env.PILOT_TEST_SMS_SECRET='test-transport';
  try {
    globalThis.fetch=async(url,options)=>{
      assert.equal(String(url),'https://v3.api.termii.com/api/sms/send');
      const message=JSON.parse(String(options?.body));
      assert.equal(message.to,input.phone.slice(1));
      received=message.sms.match(/\b[0-9]{6}\b/)?.[0]||'';
      return Response.json({message_id:'test-mobile-delivery'});
    };
    await sendCommunication(store,smsJob!);
  }finally{globalThis.fetch=originalFetch;delete process.env.PILOT_TEST_SMS_SECRET;}
  assert.match(received,/^\d{6}$/);
  await verifyMobile(store,applicant,application.id,received);
  assert.equal((await intakeStatus(store,status)).status,'submitted');
  await verifyFixtureInstitution(store,owner,application.id);
  const {tenantId}=await reviewApplication(store,owner,application.id,{action:'approve',owner:'',note:''});
  assert.ok(tenantId);
  const initial=await one(store,"SELECT j.payload FROM jobs j JOIN onboarding_messages m ON m.job_key=j.key WHERE m.application_id=$1 AND m.kind='invitation'",[application.id]);
  await store.query("UPDATE memberships SET invite_expires=now()-interval '1 minute' WHERE tenant_id=$1 AND role='school_owner'",[tenantId]);
  await assert.rejects(()=>redeemInvite(store,{subject:'school-pilot',email:input.email,memberships:[]},link(initial!.payload.body,'/invite')),/expired/);
  await resendIntakeAsOperator(store,owner,application.id,'invitation');
  const replacement=await one(store,"SELECT payload FROM jobs WHERE key LIKE 'team-invite:%' AND payload->>'to'=$1",[input.email]);
  await assert.rejects(()=>redeemInvite(store,{subject:'school-pilot',email:input.email,memberships:[]},link(initial!.payload.body,'/invite')),/expired/);
  await redeemInvite(store,{subject:'school-pilot',email:input.email,memberships:[]},link(replacement!.payload.body,'/invite'));
  assert.equal((await intakeStatus(store,status)).owner_joined,true);
  assert.deepEqual(new Set((await intakeDelivery(store,owner,application.id)).map(row=>row.kind)),new Set(['verification','invitation']));
  const report=await reports(store,owner,'GH');
  assert.equal(report.funnel[0].first_login,baseline.first_login+1);
  assert.equal(report.funnel[0].activated,baseline.activated);
});

test('module launch URL follows active school access and exposes no integration credentials',async()=>{
  await store.query("UPDATE deployments SET portal_url='https://school.ng.example.test' WHERE country='NG'");
  const actor={subject:'demo-school',email:'school1@example.test',memberships:[{role:'school_owner',country:'NG',tenant_id:'demo-school-1'}]};
  await store.query("UPDATE tenants SET status='active',access_until=NULL,hold=NULL WHERE id='demo-school-1'");
  await store.query("UPDATE grants SET enabled=true,readiness='ready' WHERE tenant_id='demo-school-1'");
  const dashboard=await snapshot(store,actor);
  assert.equal(dashboard.deployments[0].portal_url,'https://school.ng.example.test');
  assert.equal(dashboard.deployments[0].signing_ref,undefined);
  await store.query("UPDATE tenants SET status='suspended' WHERE id='demo-school-1'");
  assert.equal((await snapshot(store,actor)).deployments[0].portal_url,undefined);
});

test('finance imports bank statements idempotently and reviews exceptions without changing invoices',async()=>{
  const invoice=await one(store,"SELECT * FROM invoices WHERE country='NG' ORDER BY id LIMIT 1");
  assert.ok(invoice);
  await store.query(`INSERT INTO payments(id,invoice_id,country,provider,reference,currency,amount,state)
    VALUES('settlement-test-payment',$1,'NG','offline','NG:bank-pilot',$2,15000,'allocated')`,[invoice.id,invoice.currency]);
  const row={payout:'2026-10-bank',reference:'bank-pilot',date:'2026-10-14',currency:invoice.currency,gross:15000,fees:50};
  const batch={country:'NG',source:'bank',rows:[row,{...row,reference:'unmatched-pilot'}]};
  assert.deepEqual(await importSettlements(store,ngFinance,batch),{imported:2,duplicates:0});
  assert.deepEqual(await importSettlements(store,ngFinance,batch),{imported:0,duplicates:2});
  await assert.rejects(()=>importSettlements(store,ngFinance,{...batch,rows:[{...row,gross:1000}]}),/different values/);
  await assert.rejects(()=>settlements(store,ngFinance,'GH'),/access|scope|allowed/i);
  const queue=await settlements(store,ngFinance,'NG',invoice.currency);
  assert.equal(queue.rows.find(r=>r.transaction_reference===row.reference)?.state,'matched');
  const skipped=queue.rows.find(r=>r.transaction_reference==='unmatched-pilot');
  assert.equal(skipped?.state,'unmatched');
  await reviewSettlement(store,ngFinance,skipped!.id,'Reviewed separately with the bank.');
  assert.equal((await settlements(store,ngFinance,'NG')).rows.find(r=>r.id===skipped!.id)?.state,'reviewed');
  assert.equal((await one(store,'SELECT allocated FROM invoices WHERE id=$1',[invoice.id]))?.allocated,invoice.allocated);
});

test('support assigns country tickets and sends deduplicated deadline notifications',async()=>{
  await saveSupportRule(store,owner,{country:'NG',team:'Billing',owner:owner.email,minutes:60});
  const {id}=await submitTicket(store,owner,{tenantId:'demo-school-1',title:'Invoice question',body:'Please review this invoice.',team:'Billing',priority:'normal'});
  const ticket=await one(store,'SELECT * FROM tickets WHERE id=$1',[id]);
  assert.equal(ticket?.owner,owner.email);
  await store.query("UPDATE tickets SET due_at=now()+interval '20 minutes',resolution_due_at=now()+interval '30 minutes' WHERE id=$1",[id]);
  await warnSupportDeadlines(store);
  await warnSupportDeadlines(store);
  const notices=await store.query("SELECT key FROM jobs WHERE key LIKE $1",['support-warning:%:'+id+':%']);
  assert.equal(notices.rows.length,2);
});

test('readiness checks both worker and scheduler heartbeats',async()=>{
  await store.query('DELETE FROM worker_heartbeat');
  assert.equal((await readiness(store)).status,'degraded');
  await store.query("INSERT INTO worker_heartbeat VALUES('worker',now()),('scheduler',now())");
  assert.equal((await readiness(store)).status,'ok');
  await store.query("UPDATE worker_heartbeat SET checked_at=now()-interval '5 minutes' WHERE component='worker'");
  assert.equal((await readiness(store)).status,'degraded');
});

test('an approved university waits for its country higher-education integration and cannot use K–12 credentials',async()=>{
  const {classifyTenant,placementSchema,savePlacement}=await import('../server/hosting');
  const {issueDeploymentCredential}=await import('../server/integration-operations');
  const {integration}=await import('../server/integration');
  const address='registrar@university.example.test';
  const university={...input,email:address,name:'Pilot University',type:'University',educationSector:'higher' as const};
  await assert.rejects(()=>submitApplication(store,{...university,educationSector:'k12'}),/must match/);
  await assert.rejects(()=>submitApplication(store,{...university,type:'Other',educationSector:undefined}),/Select the education system/);
  const app=await submitApplication(store,university);
  await store.query("UPDATE applications SET status='submitted',verified_at=now(),mobile_verified_at=now() WHERE id=$1",[app.id]);
  await verifyFixtureInstitution(store,owner,app.id);
  const approved=await reviewApplication(store,owner,app.id,{action:'approve',owner:'',note:''});
  const key=approved.tenantId!;
  const before=await one(store,'SELECT * FROM tenants WHERE id=$1',[key]);
  assert.equal(before!.education_sector,'higher');
  assert.equal(before!.deployment_id,null);
  const placement=await savePlacement(store,owner,'GH',placementSchema.parse({regionId:'demo-region',educationSector:'higher',label:'Ghana tertiary institutions',portalUrl:'https://higher.example.test'}));
  const request=(token:string,method='GET',body?:unknown)=>({method,headers:{authorization:'Bearer '+token},url:'/',originalUrl:'/',body});
  const token=async(deployment:string)=>(await issueDeploymentCredential(store,owner,deployment,{label:'Pilot integration',scopes:['tenant:read','readiness:write'],expiresInDays:7})).token;
  const basic=await token('gh-sms'),higher=await token(placement.id);
  const info=await integration(request(higher),store,key,'snapshot');
  assert.equal(info.educationSector,'higher');assert.equal(info.institutionType,'University');
  await assert.rejects(()=>integration(request(basic),store,key,'snapshot'),/scope/);
  await assert.rejects(()=>integration(request(higher),store,'demo-school-2','snapshot'),/scope/);
  await store.query("INSERT INTO grants(tenant_id,country,module,readiness) VALUES($1,'GH','SIS','ready') ON CONFLICT(tenant_id,module) DO UPDATE SET enabled=true,readiness='ready'",[key]);
  await store.query("UPDATE tenants SET status='active' WHERE id=$1",[key]);
  const user={email:address,subject:'registrar',memberships:[{tenant_id:key,country:'GH',role:'school_owner'}]};
  assert.equal((await snapshot(store,user)).deployments.find(d=>d.id===placement.id)?.portal_url,'https://higher.example.test');
  const change={educationSector:'k12' as const,type:'Secondary school',reason:'Verified school registration',expectedRevision:info.revision};
  await assert.rejects(()=>classifyTenant(store,user,key,change),/access/);
  await classifyTenant(store,owner,key,change);
  await assert.rejects(()=>classifyTenant(store,owner,key,change),/changed/);
  assert.equal((await integration(request(basic),store,key,'snapshot')).grants[0].readiness,'pending');
  await assert.rejects(()=>integration(request(higher,'POST',{module:'SIS',revision:5,state:'ready'}),store,key,'readiness'),/scope/);
  assert.equal((await one(store,"SELECT payload FROM jobs WHERE key LIKE $1",['removed:'+key+':%']))!.payload.deploymentId,placement.id);
  await savePlacement(store,owner,'GH',placementSchema.parse({regionId:'demo-region',educationSector:'higher',label:'Replacement higher system',portalUrl:'https://replacement.example.test',confirmSwitch:true}));
  const {deploymentIdentity}=await import('../server/integration-operations');
  await assert.rejects(()=>deploymentIdentity(store,request(higher),placement.id),/scope/);
  const identity=await deploymentIdentity(store,request(basic),'gh-sms');
  assert.equal(identity.educationSector,'k12');
});

test('school search, totals, late directory pages and detail lookup work beyond 500 schools',async()=>{
  const {directory,directoryFilter}=await import('../server/directories');
  await store.query(`INSERT INTO tenants(id,country,name,email,status,education_sector)
    SELECT 'volume-school-'||lpad(n::text,3,'0'),'GH','Volume School '||n,'office@example.test','pending','higher' FROM generate_series(1,501) n`);
  const view=await snapshot(store,owner,'GH');
  const count=await one(store,"SELECT count(*)::int AS schools FROM tenants WHERE country='GH'");
  assert.equal(view.totals.schools,count!.schools);assert.equal(view.totals.byCountry.GH,count!.schools);
  const filter=directoryFilter.parse({country:'GH',search:'Volume School ',sector:'higher',limit:500});
  const first=await directory(store,owner,'schools',filter),last=await directory(store,owner,'schools',{...filter,offset:500});
  assert.equal(first.rows.length,500);assert.equal(first.hasMore,true);assert.equal(last.rows.length,1);
  assert.equal((await snapshot(store,owner,'GH',last.rows[0].id)).tenants[0].id,last.rows[0].id);
  assert.equal((await directory(store,ngFinance,'schools',filter)).rows.length,0);
});

test('reminder batches continue past 400, catch up after downtime and deduplicate retries',async()=>{
  const {schedule}=await import('../server/worker');
  await store.query(`INSERT INTO invoices(id,tenant_id,country,agreement_id,currency,amount,state,number,period,service_end,due_on,snapshot)
    SELECT 'batch-inv-'||n,a.tenant_id,a.country,a.id,'GHS',100,'open','BATCH-'||n,DATE '2000-01-01'+n,DATE '2002-01-01',CURRENT_DATE-1,'{}'
    FROM generate_series(1,401) n CROSS JOIN (SELECT * FROM agreements WHERE country='GH' LIMIT 1) a`);
  await schedule(store);await schedule(store);await schedule(store);
  const jobs=await one(store,"SELECT count(*)::int AS queued FROM jobs WHERE key LIKE 'reminder:batch-inv-%'");
  assert.equal(jobs!.queued,401);
});

test('market drafts retain the reviewed version while new applicants receive current rules and terms',async()=>{
  const {editRules,rulesForm,sectorOptions,ticket}=await import('../server/intake-rules');
  const ghOps={...owner,memberships:[{role:'ops',country:'GH',tenant_id:null}]};
  const sector='k12',country='GH',email='pinned-draft@example.test';
  const first={questions:['Which authority registered the school?'],documents:[]};
  const second={questions:['What is the registration code?','What is the approval date?'],documents:[]};
  const initial=await rulesForm(store,ghOps,country,sector);
  const draft=await editRules(store,ghOps,country,sector,{rules:first,revision:initial.revision},false);
  await assert.rejects(()=>editRules(store,ghOps,'NG',sector,{rules:first,revision:0},false));
  await assert.rejects(()=>editRules(store,ghOps,country,sector,{rules:first,revision:draft.revision,marketConfirmed:true},true));
  await assert.rejects(()=>editRules(store,owner,country,sector,{rules:first,revision:draft.revision},true),/sign-off/);
  const published=await editRules(store,owner,country,sector,{rules:first,revision:draft.revision,marketConfirmed:true},true);
  await assert.rejects(()=>editRules(store,owner,country,sector,{rules:second,revision:draft.revision},false),/Reload/);
  await saveIntakeDraft(store,draftSchema.parse({country,email,fields:{educationSector:sector},intakeTicket:ticket(published.published),answers:['District office']}));
  const job=await one(store,"SELECT payload FROM jobs WHERE key LIKE 'application-draft:%' AND payload->>'to'=$1",[email]);
  const resume=link(job!.payload.body,'/apply');
  const updated=await editRules(store,ghOps,country,sector,{rules:second,revision:published.revision},false);
  await editRules(store,owner,country,sector,{rules:second,revision:updated.revision,marketConfirmed:true},true);
  const old=await readIntakeDraft(store,resume);
  assert.deepEqual(old.fields.intake.rules,first);assert.deepEqual(old.fields.answers,['District office']);
  await assert.rejects(()=>submitApplication(store,{...input,email,termsVersion:'previous',draftToken:resume,answers:['District office']}),/terms changed/);
  await assert.rejects(()=>submitApplication(store,{...input,email,answers:['District office']}),/Answer each/);
  const other=(await sectorOptions(store,country)).higher;
  await assert.rejects(()=>submitApplication(store,{...input,email,intakeTicket:other.ticket}),/requirements changed/);
  const app=await submitApplication(store,{...input,email,draftToken:resume,answers:['District office']});
  const record=await one(store,'SELECT profile FROM applications WHERE id=$1',[app.id]);
  assert.equal(record!.profile.intake.version,published.published.version);
  const verify=await one(store,'SELECT payload FROM jobs WHERE key=$1',['verify:'+app.id]);
  await verifyApplication(store,link(verify!.payload.body,'/verify'));
  const {correctApplication,corrections}=await import('../server/applicant');
  const account=await one(store,'SELECT id FROM applicant_accounts WHERE country=$1 AND email=$2',[country,email]);
  const user={subject:'applicant:'+account!.id,applicantId:account!.id,email,memberships:[]};
  const change=corrections.parse({...input,educationSector:'higher',type:'University',revision:0,answers:[]});
  await assert.rejects(()=>correctApplication(store,user,app.id,change),/confirm the change/);
  await correctApplication(store,user,app.id,{...change,confirmSector:true,intakeTicket:other.ticket});
  assert.equal((await one(store,'SELECT profile FROM applications WHERE id=$1',[app.id]))!.profile.intake.sector,'higher');
});

test('expired documents create one reminder and work item, preserving access through renewal review',async()=>{
  const {decideFile,remindExpiries,checkDocuments,schoolDocuments}=await import('../server/intake-documents');
  const {reconcileTasks}=await import('../server/work-queue');
  const {addDays,today}=await import('../server/policy');
  const app='expiry-application',label='Accreditation letter',school={id:'expiry-school',status:'active'};
  const rules={documents:[{label,expires:true}],questions:[]};
  await store.query(`INSERT INTO applications(id,country,name,email,status,profile,terms_version) VALUES($1,'GH','Expiry fixture','expiry@example.test','approved',$2,'1')`,
    [app,JSON.stringify({intake:{country:'GH',sector:'k12',version:1,rules}})]);
  await store.query(`INSERT INTO tenants(id,country,application_id,name,email,status,education_sector) VALUES($1,'GH',$2,'Expiry fixture','expiry@example.test',$3,'k12')`,
    [school.id,app,school.status]);
  async function attach(id:string,replaces:string|null=null){
    await store.query('INSERT INTO attachments(id,application_id,country,object_key,filename,content_type,document_label,replaces_id,scanned_at) VALUES($1,$2,\'GH\',$1,$1,\'application/pdf\',$3,$4,now())',[id,app,label,replaces]);
  }
  await attach('expiry-first');
  await assert.rejects(()=>decideFile(store,ngFinance,app,'expiry-first',{decision:'accepted',reason:''}));
  await assert.rejects(()=>decideFile(store,owner,app,'expiry-first',{decision:'accepted',reason:''}),/expiry date/);
  await decideFile(store,owner,app,'expiry-first',{decision:'accepted',reason:'Checked',expiresOn:addDays(today(),5)});
  await remindExpiries(store);await remindExpiries(store);
  assert.equal((await one(store,"SELECT count(*)::int AS n FROM jobs WHERE key='document-expiry:expiry-first:due'"))!.n,1);
  // Simulate the passage of time after the original review.
  await store.query("UPDATE intake_file_decisions SET expires_on=CURRENT_DATE-1 WHERE file_id='expiry-first'");
  await assert.rejects(()=>checkDocuments(store,{id:app,profile:{intake:{rules:{documents:[{label,expires:false}]}}}}),/valid current document/);
  await remindExpiries(store);await reconcileTasks(store);await reconcileTasks(store);
  const active=async(key:string)=>!!await one(store,"SELECT id FROM management_tasks WHERE source='document' AND source_key=$1 AND closed_at IS NULL",[key]);
  assert.equal(await active('expiry-first'),true);
  await attach('expiry-second','expiry-first');
  await reconcileTasks(store);
  assert.equal(await active('review:expiry-second'),true);
  const record=await one(store,'SELECT * FROM applications WHERE id=$1',[app]);
  await assert.rejects(()=>checkDocuments(store,record!),/current document/);
  await decideFile(store,owner,app,'expiry-second',{decision:'replace',reason:'Include seal'});
  await attach('expiry-third','expiry-second');await reconcileTasks(store);
  assert.equal(await active('expiry-first'),true);
  await decideFile(store,owner,app,'expiry-third',{decision:'accepted',reason:'',expiresOn:addDays(today(),90)});
  await checkDocuments(store,record!);await reconcileTasks(store);
  assert.equal(await active('expiry-first'),false);assert.equal(await active('review:expiry-third'),false);
  assert.equal((await one(store,'SELECT status FROM tenants WHERE id=$1',[school.id]))!.status,school.status);
  await assert.rejects(()=>schoolDocuments(store,{subject:'outside',email:'outside@example.test',memberships:[]},school.id));
});

test('country directories validate parent-child selections, including the FCT and Guan',async()=>{
  const {regions,districts,schoolLocation}=await import('../server/geography');
  for(const [country,parents,children] of [['NG',37,774],['GH',16,261],['KE',47,290],['ZA',9,52],['CM',10,58],['SL',5,16],['LR',15,136],['GM',8,49],['MW',3,32]] as const){
    const list=regions(country);
    assert.equal(list.length,parents);
    assert.equal(new Set(list.flatMap(r=>districts(country,r.code).map(d=>d.code))).size,children);
  }
  assert.equal(districts('NG','FC').length,6);
  assert.equal(schoolLocation('GH','OT','GH-D261').districtName,'Guan District');
  assert.throws(()=>schoolLocation('NG','FC','NGA.025.014'),/belonging/);
  assert.throws(()=>schoolLocation('GH','AA','NGA.025.014'),/belonging/);
  assert.throws(()=>schoolLocation('GH'),/Choose/);
  assert.deepEqual(schoolLocation('TZ'),{});
  assert.equal(schoolLocation('KE','001','KEN.001.001').districtName,'Changamwe');
});

test('approval issues one permanent school code using the selected format and catalog sector',async()=>{
  const {setFormat,saveSchoolType,resolveSchoolType,schoolTypes}=await import('../server/school-registry');
  const type={code:'TECH',label:'Technical institute',sectors:['higher' as const],active:true};
  await assert.rejects(()=>saveSchoolType(store,ngFinance,type));
  await saveSchoolType(store,owner,type);
  await assert.rejects(()=>setFormat(store,ngFinance,'random8'));
  for(const format of ['uuid','random8','countryYear','locationType','random12','countryRandom10','random10Country'] as const){
    await setFormat(store,owner,format);
    const school={...input,name:'School code '+format,country:'NG',email:format.toLowerCase()+'@registry.example.test',regionCode:'LA',districtCode:'NGA.025.014',type:type.label,typeCode:type.code,educationSector:'higher' as const};
    await assert.rejects(()=>submitApplication(store,{...school,districtCode:'GH-D104'}),/belonging/);
    await assert.rejects(()=>submitApplication(store,{...school,educationSector:'k12'}),/must match/);
    const app=await submitApplication(store,school);
    const stored=await one(store,'SELECT profile FROM applications WHERE id=$1',[app.id]);
    assert.equal(stored!.profile.typeCode,'TECH');assert.equal(stored!.profile.districtName,'Lagos Island');
    await store.query("UPDATE applications SET status='submitted',verified_at=now(),mobile_verified_at=now() WHERE id=$1",[app.id]);
    await verifyFixtureInstitution(store,owner,app.id);
    const approve=()=>reviewApplication(store,owner,app.id,{action:'approve',note:'',owner:''});
    const first=await approve(),again=await approve();assert.equal(again.schoolCode,first.schoolCode);assert.equal(again.tenantId,first.tenantId);
    if(format==='uuid')assert.equal(first.schoolCode,first.tenantId);
    if(format==='random8')assert.match(first.schoolCode!,/^[1-9][0-9]{7}$/);
    if(format==='random12')assert.match(first.schoolCode!,/^[1-9][0-9]{11}$/);
    if(format==='countryRandom10')assert.match(first.schoolCode!,/^NG[1-9][0-9]{9}$/);
    if(format==='random10Country')assert.match(first.schoolCode!,/^[1-9][0-9]{9}NG$/);
    if(format==='countryYear')assert.match(first.schoolCode!,/^NG-\d{4}-\d{6,}$/);
    if(format==='locationType')assert.match(first.schoolCode!,/^NG-LA-TECH-\d{6,}$/);
  }
  await saveSchoolType(store,owner,{...type,label:'Technical college',active:false},type.code);
  assert.ok(!(await schoolTypes(store)).some(t=>t.code===type.code));
  await assert.rejects(()=>resolveSchoolType(store,type.label,'higher',type.code),/active/);
  const prior={type:type.label,typeCode:type.code,educationSector:'higher' as const};
  assert.deepEqual(await resolveSchoolType(store,type.label,'higher',type.code,prior),prior);
  await saveSchoolType(store,owner,{...type,label:'Technical college'},type.code);
  assert.equal((await resolveSchoolType(store,'Technical college','higher')).typeCode,'TECH');
  await setFormat(store,owner,'uuid');
});

test('geographic dashboard counts schools independently of currency and reconciles net cash after refunds',async()=>{
  const {geographicReport}=await import('../server/geographic-report');
  const invoice=await one(store,"SELECT id,tenant_id,currency FROM invoices WHERE country='NG' ORDER BY id LIMIT 1");
  assert.ok(invoice);
  await store.query(`UPDATE tenants SET profile=profile||'{"regionCode":"FC","districtCode":"NGA.015.002"}'::jsonb WHERE id=$1`,[invoice.tenant_id]);
  // Use an isolated reporting day so previous receipts cannot affect this reconciliation.
  await store.query(`INSERT INTO payments(id,invoice_id,country,provider,reference,currency,amount,state,created_at) VALUES
    ('geo-cash',$1,'NG','offline','geo-receipt',$2,15000,'allocated','2020-02-01'),('geo-credit',$1,'NG','credit','geo-credit',$2,800,'allocated','2020-02-01')`,[invoice.id,invoice.currency]);
  await store.query(`INSERT INTO adjustments(id,payment_id,invoice_id,country,kind,amount,reference,created_at)
    VALUES('geo-refund','geo-cash',$1,'NG','refund',1300,'geo-adjustment','2020-02-01')`,[invoice.id]);
  const filters={country:'NG',region:'FC',from:'2020-02-01',to:'2020-02-01'};
  const report=await geographicReport(store,ngFinance,filters),abuja=report.areas.find(a=>a.code==='NGA.015.002')!;
  assert.equal(abuja.schools,1);assert.equal(abuja.money.length,1);assert.equal(abuja.money[0].currency,invoice.currency);
  assert.equal(abuja.money[0].net,'13700');
  const summary=await geographicReport(store,ngFinance,{...filters,region:undefined});
  assert.equal(summary.areas.find(a=>a.code==='FC')!.money[0].net,'13700');
  assert.ok(summary.areas.some(a=>!a.code&&a.schools>0));
  await assert.rejects(()=>geographicReport(store,ngFinance,{country:'GH'}),/outside/);
  const support={...ngFinance,memberships:[{role:'support',country:'NG',tenant_id:null}]};
  const counts=await geographicReport(store,support,filters);assert.equal(counts.canFinance,false);assert.ok(counts.areas.every(a=>!a.money.length));
});

test('market switch blocks new submissions and pending approvals and survives configuration edits',async()=>{
  const market=await one(store,"SELECT * FROM countries WHERE code='KE'");
  const write=(config:Record<string,unknown>)=>saveMarket(store,owner,marketSchema.parse({...market!.config,...config,code:'KE',name:'Kenya',state:'open'}),'update');
  const school={...input,country:'KE',regionCode:'001',districtCode:'KEN.001.001',email:'ke-launch@example.test',name:'Kenya launch school'};
  const approval=await submitApplication(store,school);
  await store.query("UPDATE applications SET status='submitted',verified_at=now(),mobile_verified_at=now() WHERE id=$1",[approval.id]);
  await write({onboardingEnabled:false});
  await write({onboardingEnabled:undefined});
  assert.ok(!(await publicMarkets(store)).some(m=>m.code==='KE'));
  await assert.rejects(submitApplication(store,school),/not open/);
  await assert.rejects(reviewApplication(store,owner,approval.id,{action:'approve',owner:'',note:''}),/disabled/);
  await write({onboardingEnabled:true,issuer:'Pilot office',termsText:'Pilot terms'});
  assert.ok((await publicMarkets(store)).some(m=>m.code==='KE'));
  await verifyFixtureInstitution(store,owner,approval.id);
  assert.ok((await reviewApplication(store,owner,approval.id,{action:'approve',owner:'',note:''})).tenantId);
});

test('all seven new markets route approved schools to the selected education system',async()=>{
  const {regions,districts}=await import('../server/geography');
  for(const country of ['KE','ZA','CM','SL','LR','GM','MW']){
    const region=regions(country)[0],area=districts(country,region.code)[0];
    for(const educationSector of ['k12','higher'] as const){
      const name='Registration '+country+' '+educationSector;
      const registration=await submitApplication(store,{...input,name,country,educationSector,
        type:educationSector==='higher'?'University':'Primary school',regionCode:region.code,districtCode:area.code,
        email:country.toLowerCase()+'-'+educationSector+'@new-markets.example.test'});
      await store.query("UPDATE applications SET status='submitted',verified_at=now(),mobile_verified_at=now() WHERE id=$1",[registration.id]);
      await verifyFixtureInstitution(store,owner,registration.id);
      const approved=await reviewApplication(store,owner,registration.id,{action:'approve',owner:'',note:''});
      const tenant=(await one(store,'SELECT t.profile,d.country,d.education_sector FROM tenants t JOIN deployments d ON d.id=t.deployment_id WHERE t.id=$1',[approved.tenantId]))!;
      assert.equal(tenant.country,country);assert.equal(tenant.education_sector,educationSector);
      assert.equal(tenant.profile.districtName,area.name);
    }
  }
});
