import {admissionQueue} from '../server/admission';
import {after,before,test} from 'node:test';
import assert from 'node:assert/strict';
import {createServer} from 'node:net';
import {createHash} from 'node:crypto';
import {Store,one} from '../server/db';
import {seed} from '../server/seed';
import {requestAdmission,decideAdmission,redeemAdmission} from '../server/admission';
import {applicationSchema,submitApplication} from '../server/operations';
import {operatorCase,schoolCase,registerOfficialId} from '../server/registration';
import {maintainRegistrations,networkSchool,registrationMetrics,recoverCase} from '../server/registration-lifecycle';
import {provisionReference} from '../reference/provisioning';
import {scanDocument} from '../server/document-scan';
import type {Actor} from '../server/policy';

const owner:Actor={subject:'demo-owner',email:'owner@example.test',memberships:[{role:'owner',tenant_id:null,country:null}]};
const wrong={...owner,memberships:[{role:'ops',tenant_id:null,country:'NG'}]};
let db:Store;
before(async()=>{db=await Store.open({local:'memory://'});await seed(db,true);});
after(async()=>{await db.close();});
async function link(email:string,id?:string){
  const row=await one(db,"SELECT payload FROM jobs WHERE key LIKE 'registration-access:%' AND payload->>'to'=$1 AND ($2::text IS NULL OR position($2 in (payload->>'body'))>0) ORDER BY available_at DESC LIMIT 1",[email,id||null]);
  return String(row!.payload.body).split('#key=')[1];
}
async function caseFor(institution:string,email:string){
  await requestAdmission(db,{institution,email,country:'GH',locale:'fr'});
  const token=await link(email);
  const r=await schoolCase(db,'open',{token});
  return {key:r.id as string,token};
}
test('private request, country scope, collaborator roles, handover and independent registry evidence',async()=>{
  const contact='case-lead@example.test',authorizer='case-signer@example.test',preparer='case-preparer@example.test';
  const {token,key}=await caseFor('Dossier college',contact);
  await assert.rejects(operatorCase(db,wrong,key,'read',{}));
  await operatorCase(db,owner,key,'message',{message:'Merci de confirmer le mandat.'});
  const waiting=await admissionQueue(db,owner,{country:'GH',view:'waiting',offset:0});
  assert.ok(waiting.some(row=>row.id===key&&row.waiting_since));
  await schoolCase(db,'invite',{token,address:preparer,role:'prepare'});
  const prep=await link(preparer);
  await assert.rejects(schoolCase(db,'prepare',{token:prep,fields:{city:'Accra'}}));
  await schoolCase(db,'open',{token:prep});
  await schoolCase(db,'prepare',{token:prep,fields:{city:'Accra'}});
  await assert.rejects(schoolCase(db,'declare',{token:prep,authority:'Registry',number:'123'}));
  await assert.rejects(schoolCase(db,'transfer',{token,address:preparer}));
  await schoolCase(db,'invite',{token,address:authorizer,role:'authorize'});
  await schoolCase(db,'open',{token:await link(authorizer)});
  await schoolCase(db,'transfer',{token,address:authorizer});
  await assert.rejects(schoolCase(db,'status',{token}));
  const next=await link(authorizer);await schoolCase(db,'open',{token:next});
  await schoolCase(db,'declare',{token:next,authority:'Schools Register',number:'GH 12345'});
  await operatorCase(db,owner,key,'verify',{authority:'Schools Register',number:'GH 12345',method:'independent_callback',source:'Authority directory',contact:'Regional officer',finding:'Director’s mandate confirmed.'});
  const view=await operatorCase(db,owner,key,'read',{});
  assert.equal(view.evidence.reviewer,owner.email);assert.equal(view.prepared.city,'Accra');
  assert.equal(view.members.find((m:{email:string})=>m.email===authorizer).role,'lead');
  await schoolCase(db,'request-claim',{token:next,schoolCode:'EXISTING-SCHOOL'});
  assert.equal((await operatorCase(db,owner,key,'read',{})).claimedSchool,'EXISTING-SCHOOL');
  await decideAdmission(db,owner,key,{action:'approve',reason:''});
  assert.ok((await registrationMetrics(db,owner)).find(r=>r.country==='GH')!.verified>0);
});
test('delegated acceptance pins the signer, time and exact country agreements, and registry identifiers cannot be assigned twice',async()=>{
  const email='signature@example.test',signer='delegate@example.test',institution='Signatory school';
  const {token,key}=await caseFor(institution,email);
  await db.query(`UPDATE countries SET config=config||'{"dpaVersion":"2026","dpaText":"Approved source","dpaTextFr":"Texte approuvé"}'::jsonb WHERE code='GH'`);
  await schoolCase(db,'invite',{token,address:signer,role:'authorize'});
  const delegate=await link(signer),view=await schoolCase(db,'open',{token:delegate});
  await schoolCase(db,'authorize',{token:delegate,signer:'Named Delegate',accepted:true,termsVersion:view.agreements.termsVersion,dpaVersion:'2026'});
  await operatorCase(db,owner,key,'verify',{authority:'Official register',number:'A-172',method:'authority_confirmation',source:'Registrar directory',contact:'Registrar',finding:'Mandate verified'});
  const invite=await decideAdmission(db,owner,key,{action:'approve',reason:''});
  const resume='a'.repeat(64);await redeemAdmission(db,{code:(invite as {code:string}).code,resume});
  const input=applicationSchema.parse({country:'GH',email,legalName:institution,name:institution,regionCode:'AA',districtCode:'GH-D104',type:'Primary school',phone:'+233201234567',city:'Accra',address:'School Avenue',contactName:'Application Lead',enrolment:10,modules:['SIS'],campuses:[{name:'Main',address:'School Avenue'}],termsVersion:'1',accepted:true,dpaVersion:'2026',admissionToken:resume});
  await assert.rejects(submitApplication(db,{...input,dpaVersion:'outdated'}),/current data processing/);
  const app=await submitApplication(db,input);
  const signed=(await schoolCase(db,'status',{token:delegate})).receipt;
  assert.equal(signed.receipt.signer,'Named Delegate');assert.equal(signed.receipt.email,signer);assert.equal(signed.receipt.dpaText,'Texte approuvé');assert.ok(signed.accepted_at);
  const schools=(await db.query("SELECT id FROM tenants WHERE country='GH' LIMIT 2")).rows;
  await registerOfficialId(db,app.id,schools[0].id,'GH');
  await assert.rejects(registerOfficialId(db,app.id,schools[1]?.id||schools[0].id,'GH'),/already assigned/);
  await db.query("UPDATE countries SET config=config-'dpaText'-'dpaVersion'-'dpaTextFr' WHERE code='GH'");
});
test('uploads resume at the acknowledged byte, validate integrity and scan before reuse in a separate institution',async()=>{
  const scanner=createServer(socket=>{let stream=Buffer.alloc(0);socket.on('data',chunk=>{stream=Buffer.concat([stream,chunk]);if(stream.length>14){
    const n=stream.readUInt32BE(10);if(stream.length>=18+n)socket.end(stream.includes(Buffer.from('fixture-block'))?'stream: Fixture FOUND\0':'stream: OK\0');
  }});});
  await new Promise<void>(resolve=>scanner.listen(0,'127.0.0.1',resolve));
  const oldHost=process.env.CLAMAV_HOST,oldPort=process.env.CLAMAV_PORT;
  try{
    process.env.CLAMAV_HOST='127.0.0.1';process.env.CLAMAV_PORT=String((scanner.address() as {port:number}).port);
    await assert.rejects(scanDocument(Buffer.from('fixture-block')),/rejected/);
    const email='group-lead@example.test',{token,key}=await caseFor('Network A',email);
    const child=await networkSchool(db,{token,institution:'Network B',country:'GH'}),second=await link(email,child.id);
    await schoolCase(db,'open',{token:second});
    const content=Buffer.from('%PDF-1.4\n'+ 'a'.repeat(74000));
    const base={token,label:'Network charter',filename:'charter.pdf',mime:'application/pdf',size:content.length,checksum:createHash('sha256').update(content).digest('hex')};
    const first={...base,offset:0,chunk:content.subarray(0,65536).toString('base64')};
    assert.equal((await schoolCase(db,'upload',first)).received,65536);
    assert.equal((await schoolCase(db,'upload',first)).received,65536);
    await assert.rejects(schoolCase(db,'reuse',{token:second,source:key,label:base.label}));
    assert.ok((await schoolCase(db,'upload',{...base,offset:65536,chunk:content.subarray(65536).toString('base64')})).clean);
    await schoolCase(db,'reuse',{token:second,source:key,label:base.label});
    const view=await schoolCase(db,'status',{token:second});assert.equal(view.files[0].clean,true);assert.equal(view.network.length,2);
    const stranger=await caseFor('Another network','another@example.test');
    await assert.rejects(schoolCase(db,'reuse',{token:stranger.token,source:key,label:base.label}));
    assert.equal((await operatorCase(db,owner,key,'read',{})).network.length,0);
  }finally{
    if(oldHost===undefined)delete process.env.CLAMAV_HOST;else process.env.CLAMAV_HOST=oldHost;
    if(oldPort===undefined)delete process.env.CLAMAV_PORT;else process.env.CLAMAV_PORT=oldPort;
    await new Promise<void>(resolve=>scanner.close(()=>resolve()));
  }
});
test('overdue reminders, legal hold, expiry, redaction and replay are idempotent',async()=>{
  const email='retention-case@example.test',{token,key}=await caseFor('Retention school',email);
  await db.query("UPDATE registration_dossiers SET due_at=now()-interval '2 days' WHERE case_id=$1",[key]);
  await maintainRegistrations(db);await maintainRegistrations(db);
  assert.equal((await one(db,"SELECT count(*)::int AS n FROM registration_alerts WHERE key LIKE $1",['overdue:'+key+'%']))!.n,1);
  await decideAdmission(db,owner,key,{action:'reject',reason:'Institution closed.'});
  await db.query("UPDATE registration_dossiers SET touched_at=now()-interval '200 days' WHERE case_id=$1",[key]);
  await db.query("UPDATE admission_cases SET updated_at=now()-interval '200 days' WHERE id=$1",[key]);
  await operatorCase(db,owner,key,'hold',{reason:'Review requested'});
  await maintainRegistrations(db);assert.equal((await schoolCase(db,'status',{token})).id,key);
  await operatorCase(db,owner,key,'hold',{reason:''});await maintainRegistrations(db);
  await assert.rejects(schoolCase(db,'status',{token}));
  assert.equal((await one(db,'SELECT institution FROM admission_cases WHERE id=$1',[key]))!.institution,'Erased');
  assert.equal((await one(db,'SELECT erase_registration_case($1) AS erased',[key]))!.erased,false);
  assert.deepEqual(await recoverCase(db,{caseId:key,email}),{queued:true});
  assert.equal((await one(db,"SELECT count(*)::int AS n FROM jobs WHERE payload->>'registrationCaseId'=$1",[key]))!.n,0);
});
test('reference provisioning checks the assigned country, sector and deployment before acknowledging readiness',async()=>{
  const event={tenantId:'school',deploymentId:'cm-higher',country:'CM',educationSector:'higher',revision:8};
  const snapshot={...event,id:'school',grants:[{module:'SIS',enabled:true,readiness:'pending'}]};
  let writes=0,ack=0;
  const request:typeof fetch=async(url,init)=>{if(String(url).endsWith('/snapshot'))return Response.json(snapshot);
    assert.deepEqual(JSON.parse(String(init?.body)),{module:'SIS',state:'ready',revision:8});ack++;return Response.json({applied:true});};
  await provisionReference(event,'https://reference.invalid','fixture',async()=>{writes++;},request);
  assert.equal(ack,1);assert.equal(writes,1);
  await assert.rejects(provisionReference({...event,educationSector:'k12'},'https://reference.invalid','fixture',async()=>{writes++;},request));
  assert.equal(writes,1);
});

