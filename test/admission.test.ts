import {schoolCase} from '../server/registration';
import assert from 'node:assert/strict';
import {after,before,test} from 'node:test';
import {createHmac,randomBytes} from 'node:crypto';
import {freeAdmission,type AdmissionPolicy} from '../shared/admission';
import {Store,one} from '../server/db';
import {seed} from '../server/seed';
import {admissionQueue,reviewerViews,beginOpen,decideAdmission,issueAdmission,policyDesk,redeemAdmission,requestAdmission,savePolicy} from '../server/admission';
import {admissionCheckout,admissionStatus,checkAdmissionPayment,recordAdmissionRefund} from '../server/admission-payments';
import {applicationSchema,publicMarkets,submitApplication} from '../server/operations';
import {draftSchema,saveIntakeDraft} from '../server/intake';
import {merchantAccountSchema,paymentRuleSchema,saveMerchantAccount,savePaymentRule} from '../server/payment-routing';
import {paymentWebhook} from '../server/payments';
import {issueInvoice} from '../server/billing';
import type {Actor} from '../server/policy';

const owner:Actor={subject:'demo-owner',email:'owner@example.test',memberships:[{role:'owner',country:null,tenant_id:null}]};
const ghOps={...owner,memberships:[{role:'ops',country:'GH',tenant_id:null}]};
const ngOps={...owner,memberships:[{role:'ops',country:'NG',tenant_id:null}]};
const school={...owner,memberships:[{role:'school_owner',country:'GH',tenant_id:'demo-school-2'}]};
const secret=()=>randomBytes(32).toString('hex');
const identity=(part:string)=>({country:'GH',institution:'Registered '+part,email:part+'@example.test'});
function application(part:string,admissionToken?:string){
  const {country,email,institution:legalName}=identity(part);
  return applicationSchema.parse({country,email,legalName,name:'School '+part,regionCode:'AA',districtCode:'GH-D104',type:'Primary school',
    phone:'+233201234567',city:'Accra',address:'School Avenue',contactName:'School Owner',enrolment:28,modules:['SIS'],
    campuses:[{name:'Main campus',address:'School Avenue'}],termsVersion:'1',accepted:true,admissionToken});
}
let db:Store;
before(async()=>{db=await Store.open({url:process.env.ADMISSION_TEST_DATABASE_URL,local:'memory://'});await seed(db,true);});
after(async()=>{await db.close();});
async function setPolicy(scope:string,policy:AdmissionPolicy|null,emails?:string[]){
  const row=await one(db,'SELECT revision FROM admission_policies WHERE scope=$1',[scope]);
  await savePolicy(db,owner,{scope,policy,emails,revision:row?.revision||0});
}
async function emailedCode(to:string){
  const job=await one(db,"SELECT payload FROM jobs WHERE payload->>'to'=$1 AND key LIKE 'admission-invite:%' ORDER BY available_at DESC LIMIT 1",[to]);
  assert.ok(job);return String(job.payload.body).match(/#invite=([A-F0-9-]+)/)![1];
}
test('effective admission policy inherits, resets with a new revision, audits changes and restricts administration',async()=>{
  assert.equal((await publicMarkets(db)).find(m=>m.code==='GH')?.admission.mode,'request');
  assert.deepEqual((await policyDesk(db,owner)).companyDefault,{policy:freeAdmission,source:'built-in default',revision:0});
  await assert.rejects(submitApplication(db,application('unsolicited')),/not open/);
  await assert.rejects(saveIntakeDraft(db,draftSchema.parse({...identity('unsolicited'),fields:{name:'Uninvited'}})),/not open/);
  await assert.rejects(policyDesk(db,school),/access/);
  await assert.rejects(savePolicy(db,ghOps,{scope:'GH',policy:freeAdmission,revision:0}),/access/);
  await setPolicy('global',{...freeAdmission,mode:'request'});
  await setPolicy('GH',{...freeAdmission,mode:'invite'});
  assert.equal((await publicMarkets(db)).find(m=>m.code==='GH')?.admission.mode,'invite');
  assert.equal((await publicMarkets(db)).find(m=>m.code==='NG')?.admission.mode,'request');
  await setPolicy('GH',null);
  const desk=await policyDesk(db,owner);
  assert.equal(desk.countries.find(m=>m.code==='GH')?.source,'global');
  assert.equal(desk.policies.find(p=>p.scope==='GH')?.revision,2);
  assert.match(desk.changes[0].detail,/inherit/);
  await assert.rejects(savePolicy(db,owner,{scope:'GH',revision:0,policy:freeAdmission}),/Reload/);
  await assert.rejects(setPolicy('GH',{...freeAdmission,charge:'fee',amount:100,currency:'EUR',terms:'Processing fee'}),/supported currency/);
  await setPolicy('global',null);
});
test('requests, review and legacy drafts enforce school identity, scope, expiry and single use across policy changes',async()=>{
  await setPolicy('GH',{...freeAdmission,mode:'open'});
  const old=application('legacy');
  await saveIntakeDraft(db,draftSchema.parse({country:old.country,email:old.email,fields:{name:old.name,legalName:old.legalName}}));
  const draftMail=await one(db,"SELECT payload FROM jobs WHERE payload->>'to'=$1 AND key LIKE 'application-draft:%'",[old.email]);
  const draftToken=String(draftMail!.payload.body).match(/draft=([\w-]+)/)![1];
  await setPolicy('GH',{...freeAdmission,mode:'request'});
  const contact=identity('registered');
  await assert.rejects(submitApplication(db,application('registered')),/not open/);
  await assert.rejects(saveIntakeDraft(db,draftSchema.parse({...contact,fields:{name:'Different'}})),/not open/);
  await requestAdmission(db,contact);await requestAdmission(db,contact);
  const found=(await admissionQueue(db,ghOps,{offset:0})).filter(r=>r.email===contact.email);
  assert.equal(found.length,1);
  const filtered=await admissionQueue(db,ghOps,{offset:0,q:contact.email,state:'requested'});
  assert.equal(filtered.length,1);assert.equal(filtered[0].matched,1);
  assert.equal((await admissionQueue(db,ngOps,{offset:0,q:contact.email})).length,0);
  await assert.rejects(admissionQueue(db,school,{offset:0}),/Forbidden/);
  await assert.rejects(decideAdmission(db,ngOps,found[0].id,{action:'approve',reason:''}),/access/);
  await assert.rejects(decideAdmission(db,ghOps,found[0].id,{action:'approve',reason:''}),/confirm their email/);
  const receipt=await one(db,"SELECT payload FROM jobs WHERE key LIKE 'registration-access:%' AND payload->>'to'=$1",[contact.email]);
  await schoolCase(db,'open',{token:receipt!.payload.body.split('#key=')[1]});
  const grant=await decideAdmission(db,ghOps,found[0].id,{action:'approve',reason:''});
  const code=(grant as {code:string}).code;
  await setPolicy('GH',{...freeAdmission,mode:'paused'});
  const resume=secret();await redeemAdmission(db,{code,resume});await redeemAdmission(db,{code,resume});
  await assert.rejects(redeemAdmission(db,{code,resume:secret()}),/already used/);
  assert.equal((await admissionStatus(db,resume)).policy.mode,'request');
  await assert.rejects(submitApplication(db,{...application('registered',resume),legalName:'A different institution'}),/another institution/);
  const result=await submitApplication(db,application('registered',resume));
  assert.equal((await submitApplication(db,application('registered',resume))).id,result.id);
  assert.equal((await admissionStatus(db,resume)).applicationId,result.id);
  assert.ok((await submitApplication(db,{...old,draftToken})).id);
  await assert.rejects(beginOpen(db,{...identity('paused'),resume:secret()}),/not open/);
  await setPolicy('GH',{...freeAdmission,mode:'allowlist'},[identity('allow').email]);
  await requestAdmission(db,identity('unknown'));
  assert.equal(await one(db,'SELECT id FROM admission_cases WHERE email=$1',[identity('unknown').email]),undefined);
  await requestAdmission(db,identity('allow'));const initial=await emailedCode(identity('allow').email);
  await requestAdmission(db,identity('allow'));assert.equal(await emailedCode(identity('allow').email),initial);
  await redeemAdmission(db,{code:initial,resume:secret()});
  await setPolicy('GH',{...freeAdmission,mode:'invite'});
  const expired=await issueAdmission(db,ghOps,identity('expired'));
  await db.query("UPDATE admission_cases SET expires_at=now()-interval '1 day' WHERE id=$1",[expired.id]);
  await assert.rejects(redeemAdmission(db,{code:expired.code,resume:secret()}),/expired/);
  const renewed=await decideAdmission(db,ghOps,expired.id,{action:'reissue',reason:''}) as {code:string};
  await assert.rejects(redeemAdmission(db,{code:expired.code,resume:secret()}),/invalid/);
  await decideAdmission(db,ghOps,expired.id,{action:'revoke',reason:'Withdrawn by institution'});
  await assert.rejects(redeemAdmission(db,{code:renewed.code,resume:secret()}),/invalid/);
});
test('verified registration charges survive retries, reconcile exceptions, and credit deposits across invoice periods',async()=>{
  const originalFetch=globalThis.fetch,oldKey=process.env.PROVIDER_MASTER_KEY;
  process.env.PROVIDER_MASTER_KEY='1'.repeat(64);
  try{
    const credential='sk_live_admission_test_fixture';
    const account=await saveMerchantAccount(db,owner,merchantAccountSchema.parse({provider:'paystack',country:'GH',name:'Admissions',mode:'live',enabled:true,credential}));
    const route=await savePaymentRule(db,owner,paymentRuleSchema.parse({accountId:account.id,country:'GH',currency:'GHS',mode:'live',method:'card',enabled:true,priority:0}));
    let expected=700000,ref='',initializations=0,actualCurrency='GHS';
    globalThis.fetch=async(url,init)=>{
      if(String(url).endsWith('/initialize')){
        const body=JSON.parse(String(init?.body));assert.equal(body.amount,expected);
        assert.equal(body.currency,'GHS');assert.match(body.callback_url,/apply\?admissionReturn=adm-/);
        ref=body.reference;initializations++;return Response.json({data:{authorization_url:'https://checkout.example.test/'+ref}});
      }
      assert.ok(String(url).endsWith('/verify/'+ref));
      return Response.json({data:{status:'success',reference:ref,currency:actualCurrency,amount:expected}});
    };
    async function startPaid(part:string,charge:'fee'|'deposit'){
      await setPolicy('GH',{mode:'open',charge,amount:expected,currency:'GHS',terms:'Published terms'});
      const contact=identity(part);await requestAdmission(db,contact);
      const resume=secret();await redeemAdmission(db,{code:await emailedCode(contact.email),resume});
      assert.deepEqual((await admissionStatus(db,resume)).availableMethods,['card']);
      await assert.rejects(submitApplication(db,application(part,resume)),/payment first/);
      await assert.rejects(admissionCheckout(db,{resume,method:'mobile_money'}),/unavailable/);
      await admissionCheckout(db,{resume,method:'card'});
      return resume;
    }
    const resume=await startPaid('deposit','deposit');
    assert.equal((await admissionCheckout(db,{resume,method:'card'})).reference,ref);
    assert.equal(initializations,1);
    const depositRef=ref,paidBody={data:{reference:ref}},rawBody=Buffer.from(JSON.stringify(paidBody));
    const req={method:'POST',url:'/',originalUrl:'/',body:paidBody,rawBody,headers:{'x-paystack-signature':'invalid'}};
    await assert.rejects(paymentWebhook(db,route.id,req),/Forbidden/);
    req.headers['x-paystack-signature']=createHmac('sha512',credential).update(rawBody).digest('hex');
    await paymentWebhook(db,route.id,req);await paymentWebhook(db,route.id,req);
    await setPolicy('GH',{...freeAdmission,mode:'paused'});
    const submitted=await submitApplication(db,application('deposit',resume));
    const tenant=(await one(db,"UPDATE tenants SET application_id=$1 WHERE id='demo-school-2' RETURNING *",[submitted.id]))!;
    const agreement=(await one(db,'SELECT * FROM agreements WHERE tenant_id=$1',[tenant.id]))!;
    const bill=(period:string)=>db.transaction(tx=>issueInvoice(tx,agreement,tenant,period));
    const first=await bill('2030-01-01');assert.equal(await bill('2030-01-01'),first);
    const second=await bill('2031-01-01');
    const firstBill=(await one(db,'SELECT * FROM invoices WHERE id=$1',[first]))!,secondBill=(await one(db,'SELECT * FROM invoices WHERE id=$1',[second]))!;
    assert.equal(firstBill.state,'paid');assert.equal(secondBill.state,'partial');
    assert.equal(Number(firstBill.allocated)+Number(secondBill.allocated),700000);
    await assert.rejects(recordAdmissionRefund(db,owner,depositRef,'no-balance'),/no refundable/);
    expected=1500;const fee=await startPaid('fee','fee');
    actualCurrency='USD';assert.equal((await checkAdmissionPayment(db,{resume:fee})).state,'exception');
    await assert.rejects(submitApplication(db,application('fee',fee)),/payment first/);
    await recordAdmissionRefund(db,owner,ref,'gateway-exception-return');
    actualCurrency='GHS';await admissionCheckout(db,{resume:fee,method:'card'});
    assert.equal((await checkAdmissionPayment(db,{resume:fee})).state,'paid');
    const feeApp=await submitApplication(db,application('fee',fee));
    tenant.application_id=feeApp.id;await db.query('UPDATE tenants SET application_id=$2 WHERE id=$1',[tenant.id,feeApp.id]);
    assert.equal(Number((await one(db,'SELECT allocated FROM invoices WHERE id=$1',[await bill('2032-01-01')]))!.allocated),0);
    await assert.rejects(recordAdmissionRefund(db,ngOps,ref,'refund'),/access/);
    await recordAdmissionRefund(db,owner,ref,'external-refund');await recordAdmissionRefund(db,owner,ref,'external-refund');
    assert.equal(Number((await admissionStatus(db,fee)).payment?.refunded),1500);
  }finally{globalThis.fetch=originalFetch;if(oldKey)process.env.PROVIDER_MASTER_KEY=oldKey;else delete process.env.PROVIDER_MASTER_KEY;}
});

test('review filters and saved views follow reviewer identity and market',async()=>{
  const reviewer={...ghOps,subject:'reviewer-a'},other={...ghOps,subject:'reviewer-b'};
  const filters={country:'GH',view:'replied' as const};
  await reviewerViews(db,reviewer,{action:'save',name:'Ghana replies',filters});
  assert.deepEqual(await reviewerViews(db,reviewer),[{name:'Ghana replies',filters}]);
  assert.deepEqual(await reviewerViews(db,other),[]);
  await assert.rejects(()=>reviewerViews(db,reviewer,{action:'save',name:'Outside market',filters:{country:'NG'}}));
  await assert.rejects(()=>reviewerViews(db,school));await assert.rejects(()=>admissionQueue(db,reviewer,{country:'NG',offset:0}));
  await reviewerViews(db,reviewer,{action:'remove',name:'Ghana replies'});
  assert.deepEqual(await reviewerViews(db,reviewer),[]);
});
