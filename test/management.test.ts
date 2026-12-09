import assert from 'node:assert/strict';
import {before,after,test} from 'node:test';
import {Store,one} from '../server/db';
import {seed} from '../server/seed';
import {addDays,today,schoolStatus,type Actor} from '../server/policy';
import {reconcileTasks,workQueue,updateTask} from '../server/work-queue';
import {catalog,packageImpact,packageInput,publishPackage,validateSelection} from '../server/packages';
import {addRecovery,closeRecovery,launchAction,launchReadiness,recordRehearsal,setLaunchScope,renewalDesk} from '../server/market-management';
import {finishStep,implementation,permissionAction,permissions,saveTemplate,successAccount,successChange} from '../server/school-management';
import {approvalSchema,requestApproval,decideApproval} from '../server/operations';
import {agreementDraft,agreementSchema} from '../server/billing';
import {management} from '../server/management';

let db:Store;
const actor=(sub:string,role:string,country:string|null,tenant_id:string|null=null):Actor=>({subject:sub,email:sub+'@example.test',memberships:[{role,country,tenant_id}]});
const owner=actor('hq','owner',null),ops=actor('ops-ng','ops','NG'),school=actor('school','school_admin','NG','demo-school-1');
const support=actor('support','support','NG'),gh=actor('ops-gh','ops','GH'),fin=actor('finance','finance','NG');
before(async()=>{
 db=await Store.open({local:'memory://'});await seed(db,true);
 for(const a of [ops,support,fin]){
   await db.query('INSERT INTO memberships(id,subject,email,role,country) VALUES($1,$1,$2,$3,$4)',[a.subject,a.email,a.memberships[0].role,a.memberships[0].country]);
 }
});
after(async()=>{await db.close();});

test('queue tracks source episodes, assignments, due escalation and resolution across role boundaries',async()=>{
 await reconcileTasks(db);
 const q=await workQueue(db,ops,'NG');const item=q.records.find(t=>t.source==='application');assert.ok(item);
 await updateTask(db,ops,item.id,{assignee:ops.subject,dueOn:addDays(today(),-1),escalatesTo:ops.subject});
 await reconcileTasks(db);await reconcileTasks(db);
 assert.equal((await workQueue(db,ops,'NG')).records.filter(r=>r.source_key===item.source_key).length,1);
 assert.ok((await one(db,'SELECT escalated_at FROM management_tasks WHERE id=$1',[item.id]))?.escalated_at);
 assert.equal((await db.query("SELECT id FROM jobs WHERE key LIKE $1",['escalate:'+item.id+'%'])).rows.length,1);
 await assert.rejects(()=>updateTask(db,gh,item.id,{assignee:null,dueOn:today(),escalatesTo:null}),/Forbidden/);
 const mixed={...ops,memberships:[...ops.memberships,{role:'finance',country:'GH',tenant_id:null}]};
 assert.ok((await workQueue(db,mixed)).records.every(t=>t.country==='NG'?t.source!=='invoice':t.source!=='application'));
 await db.query("UPDATE applications SET status='approved' WHERE id=$1",[item.source_key]);await reconcileTasks(db);
 assert.ok((await one(db,'SELECT closed_at FROM management_tasks WHERE id=$1',[item.id]))?.closed_at);
 assert.ok((await workQueue(db,ops)).metrics.resolution_hours!=null);
});
test('implementation templates apply to new plans and the school alone signs off the completed checklist',async()=>{
 await saveTemplate(db,ops,{country:'NG',sector:'k12',steps:['Import pupils','Train staff']});
 const plan=await implementation(db,ops,'demo-school-1');assert.deepEqual(plan.steps.map(r=>r.label),['Import pupils','Train staff','School go-live sign-off']);
 const sign=plan.steps[2].id;
 await assert.rejects(()=>finishStep(db,school,'demo-school-1',sign,'Ready'),/Complete each/);
 await assert.rejects(()=>implementation(db,gh,'demo-school-1'));
 for(const s of plan.steps.slice(0,2))await finishStep(db,ops,'demo-school-1',s.id,'Evidence reviewed');
 await assert.rejects(()=>finishStep(db,owner,'demo-school-1',sign,'Ready'),/School owner/);
 await finishStep(db,school,'demo-school-1',sign,'Launch approved by school');
 assert.ok((await implementation(db,school,'demo-school-1')).steps.every(r=>r.completed_at));
});
test('renewals use currency-specific invoice balances, recovery tasks and audited expiring grace',async()=>{
 const invoice=(await renewalDesk(db,fin,'NG')).invoices[0];assert.ok(invoice);
 await assert.rejects(()=>addRecovery(db,gh,{invoice:invoice.id,kind:'follow-up',note:'Call',dueOn:today()}));
 const r=await addRecovery(db,fin,{invoice:invoice.id,kind:'promise',note:'Agreed payment',amount:100,dueOn:today()});
 await reconcileTasks(db);assert.ok((await workQueue(db,fin,'NG')).records.some(t=>t.source_key===r.id));
 await closeRecovery(db,fin,r.id);await reconcileTasks(db);assert.ok((await one(db,'SELECT closed_at FROM management_tasks WHERE source_key=$1',[r.id]))?.closed_at);
 await db.query("UPDATE tenants SET status='expired',access_until=now()-interval '2 days',grace_until=NULL,hold=NULL WHERE id=$1",[invoice.tenant_id]);
 const t=(await one(db,'SELECT * FROM tenants WHERE id=$1',[invoice.tenant_id]))!;
 const request=await requestApproval(db,fin,t,approvalSchema.parse({kind:'extend_grace',until:addDays(today(),4),reason:'Approved payment plan'}),true);
 await assert.rejects(()=>decideApproval(db,fin,request.id,{action:'approve'}));
 await decideApproval(db,owner,request.id,{action:'approve'});
 const updated=(await one(db,'SELECT * FROM tenants WHERE id=$1',[t.id]))!;
 assert.equal(schoolStatus(updated),'grace');assert.equal(schoolStatus(updated,new Date(addDays(today(),6)).getTime()),'expired');
});
test('package publication previews impact, enforces dependencies and preserves agreements on revision',async()=>{
 const d=packageInput.parse({country:'NG',sector:'k12',name:'Core',modules:['SIS','LMS'],dependencies:{LMS:['SIS']}});
 await assert.rejects(()=>packageImpact(db,gh,d));
 await assert.rejects(()=>packageImpact(db,ops,{...d,dependencies:{SIS:['LMS'],LMS:['SIS']}}),/cycle/);
 const preview=await packageImpact(db,ops,d);
 const p=await publishPackage(db,ops,d,preview.confirmation);
 await assert.rejects(()=>publishPackage(db,ops,d,preview.confirmation),/preview/);
 await assert.rejects(()=>validateSelection(db,'NG','k12',['LMS']),/dependencies/);
 const t=(await one(db,"SELECT * FROM tenants WHERE id='demo-school-1'"))!;
 await db.query("UPDATE countries SET config=config||'{\"issuer\":\"Test issuer\"}'::jsonb WHERE code='NG'");
 const terms=agreementSchema.parse({currency:'NGN',amount:1000,effectiveOn:today(),interval:'annual',model:'fixed',modules:['SIS','LMS'],packageId:p.id});
 const a=await db.transaction(tx=>agreementDraft(tx,t,terms));
 const next={...d,modules:['SIS'] as ['SIS'],dependencies:{}};
 const second=await packageImpact(db,ops,next);assert.ok(second.schools.some(s=>s.id===t.id));
 await publishPackage(db,ops,next,second.confirmation);assert.equal((await catalog(db,'NG','k12'))[0].version,2);
 assert.deepEqual((await one(db,'SELECT terms FROM agreements WHERE id=$1',[a.id]))!.terms.modules,['SIS','LMS']);
 await assert.rejects(()=>validateSelection(db,'NG','k12',['LMS'],p.id));
});
test('launch verification records evidence and invalidates it when configuration changes',async()=>{
 const d=await launchReadiness(db,ops,'NG');assert.equal(d.items.length,12);
 await launchAction(db,ops,'NG','verify','currency');
 assert.equal((await launchReadiness(db,ops,'NG')).items.find(i=>i.item==='currency')?.review?.verified_by,ops.email);
 await db.query(`UPDATE countries SET config=jsonb_set(config,'{currencies}','["NGN","EUR"]') WHERE code='NG'`);
 assert.equal((await launchReadiness(db,ops,'NG')).items.find(i=>i.item==='currency')?.review,null);
 await assert.rejects(()=>launchAction(db,owner,'NG','open'),/Verify all/);await assert.rejects(()=>launchReadiness(db,gh,'NG'));
});
test('country launch can verify a single education system and open registration',async()=>{
 await setLaunchScope(db,owner,'NG',['k12']);
 await db.query(`UPDATE countries SET state='draft',config=config||'{"currencies":["NGN"],"defaultCurrency":"NGN","termsVersion":"1","termsText":"Test terms","issuer":"Test issuer"}'::jsonb WHERE code='NG'`);
 await db.query("UPDATE deployments SET portal_url='https://school.example.test',webhook_url='https://hooks.example.test' WHERE id='ng-sms'");
 await db.query("INSERT INTO routes(id,country,currency,provider,merchant,method,priority,enabled,secret_ref,mode) VALUES('launch-route','NG','NGN','offline','launch-test','transfer',10,true,'','live')");
 for(const channel of ['email','text'])await db.query("INSERT INTO communication_providers(id,country,channel,driver,name,mode,priority,enabled,config,credential_ref) VALUES($1,'NG',$2,'custom_http',$2,'live',1,true,'{}','fixture')",['launch-'+channel,channel]);
 await db.query("INSERT INTO intake_versions(country,sector,version,rules,published_by) VALUES('NG','k12',1,'{\"questions\":[],\"documents\":[]}', 'test owner')");
 const readiness=await launchReadiness(db,ops,'NG');assert.equal(readiness.items.length,9);
 const rehearsal=readiness.items.find(i=>i.item==='rehearsal-k12')!;
 const evidence={sector:'k12' as const,stagingHost:'https://staging.example.test',release:'abc1234',emailReceipt:'test-mail',smsReceipt:'test-text',sandboxAccount:'test-account',paymentReceipt:'test-payment',sisSignIn:'test-event',fingerprint:rehearsal.fingerprint};
 await assert.rejects(()=>launchAction(db,ops,'NG','verify',rehearsal.item));
 await assert.rejects(()=>recordRehearsal(db,gh,'NG',evidence));
 await assert.rejects(()=>recordRehearsal(db,ops,'NG',{...evidence,fingerprint:'0'.repeat(64)}));
 await recordRehearsal(db,ops,'NG',evidence);
 for(const item of readiness.items.filter(i=>i!==rehearsal)){assert.ok(item.ready,item.label);await launchAction(db,ops,'NG','verify',item.item);}
 await assert.rejects(()=>launchAction(db,ops,'NG','open'));
 await launchAction(db,owner,'NG','open');assert.equal((await launchReadiness(db,owner,'NG')).state,'open');
 await assert.rejects(()=>validateSelection(db,'NG','higher',['SIS']),/offering/);
});
test('success activity and consented inspections stay scoped to the assigned school and named operator',async()=>{
 const t='demo-school-1';
 await successChange(db,ops,t,'manager',{member:support.subject});
 await successChange(db,support,t,'entry',{kind:'follow-up',dueOn:today(),note:'Review teacher training'});
 const account=await successAccount(db,ops,t);assert.equal(account.manager?.email,support.email);assert.ok(account.timeline.some(e=>e.note==='Review teacher training'));
 await assert.rejects(()=>successAccount(db,school,t));
 const grant={member:support.subject,module:'SIS',reason:'Investigate provisioning',hours:2};
 await assert.rejects(()=>permissionAction(db,owner,t,'grant',grant));
 const access=await permissionAction(db,school,t,'grant',grant);
 const payload={permission:access.id};
 await assert.rejects(()=>permissionAction(db,actor('other','support','NG'),t,'inspect',payload));
 const read=await permissionAction(db,support,t,'inspect',payload);assert.deepEqual(read.modules?.map((m:any)=>m.module),['SIS']);
 assert.equal((await permissions(db,school,t)).history.length,1);
 await permissionAction(db,school,t,'revoke',payload);await assert.rejects(()=>permissionAction(db,support,t,'inspect',payload),/expired/);
 const second=await permissionAction(db,school,t,'grant',grant);await db.query("UPDATE support_permissions SET expires_at=now()-interval '1 minute' WHERE id=$1",[second.id]);
 await assert.rejects(()=>permissionAction(db,support,t,'inspect',{permission:second.id}),/expired/);
 const schools=await management(db,school,'GET','schools',undefined,undefined,new URLSearchParams('area=access'),null);
 assert.deepEqual((schools as any[]).map(r=>r.id),[t]);
});
