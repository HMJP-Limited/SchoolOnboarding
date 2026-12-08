import {savePolicy} from '../server/admission';
import {freeAdmission} from '../shared/admission';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { test } from 'node:test';
import { exportJWK,generateKeyPair,SignJWT } from 'jose';
import { Store } from '../server/db';
import { seed } from '../server/seed';
import { applicantAccounts } from '../server/applicant';
import { submitApplication } from '../server/operations';
import { digest } from '../server/policy';
import { permitsMembership,readConnections } from '../server/identity-connections';
import type { Request,Response as PortalResponse } from '../server/auth';

const policy=JSON.stringify({providers:[{provider:'google'},{provider:'microsoft'},{provider:'google',organization:'company.example'}],
  staff:['google-company.example'],schools:{'demo-school-2':['google-company.example']}});

test('institutional policies require a configured tenant or hosted domain',()=>{
  const settings=readConnections(policy);
  assert.equal(permitsMembership(settings,'google','demo-school-1'),true);
  assert.equal(permitsMembership(settings,'google','demo-school-2'),false);
  assert.equal(permitsMembership(settings,'google-company.example',null),true);
  assert.equal(permitsMembership(settings,undefined,null),false);
  assert.equal(permitsMembership(settings,'unknown','demo-school-1'),false);
  assert.throws(()=>readConnections('{"providers":[{"provider":"google"}],"staff":["google"]}'));
  assert.throws(()=>readConnections('{"providers":[{"provider":"microsoft","organization":"common"}]}'));
});

test('broker callbacks, invitation redemption and subsequent requests preserve identity and scope',async t=>{
  const issuer='https://identity.example.test/realms/schoolops',email='broker@example.test',subject='verified-keycloak-subject';
  const env={OIDC_ISSUER:issuer,OIDC_CLIENT_ID:'portal-test',AUTH_SECRET:'temporary-test-session-signature-value',OIDC_CONNECTIONS:policy};
  const previous=Object.fromEntries(Object.keys(env).map(key=>[key,process.env[key]]));
  Object.assign(process.env,env);
  t.after(()=>{for(const [key,value] of Object.entries(previous))if(value===undefined)delete process.env[key];else process.env[key]=value;});
  // The realm and signing secret are read when the auth module is initialized.
  const auth:typeof import('../server/auth')=await import(new URL('../server/auth.ts?identity-test',import.meta.url).href);
  const store=await Store.open({local:'memory://'});
  t.after(()=>store.close());
  await seed(store,true);
  await savePolicy(store,{subject:'fixture',email:'owner@example.test',memberships:[{role:'owner'}]},{scope:'global',revision:0,policy:{...freeAdmission,mode:'open'}});
  for(const country of ['NG','GH']){
    await submitApplication(store,{country,regionCode:country==='NG'?'LA':'AA',districtCode:country==='NG'?'NGA.025.014':'GH-D104',email,name:'Broker School',legalName:'Broker School Ltd',type:'Primary school',educationSector:'k12',
      address:'1 Test Street',city:'Test City',contactName:'Applicant',phone:'+2348012345678',website:'',enrolment:20,modules:['SIS'],
      campuses:[{name:'Main',address:'1 Test Street'}],accepted:true,termsVersion:'1'});
  }
  await store.query(`INSERT INTO memberships(id,tenant_id,country,email,role,invite_hash,invite_expires)
    VALUES('broker-invite','demo-school-1','NG',$1,'school_admin',$2,now()+interval '1 day')`,[email,digest('invite-token')]);
  await store.query(`INSERT INTO memberships(id,tenant_id,country,email,role,subject) VALUES
    ('broker-staff',NULL,'GH',$1,'ops',$2),('broker-restricted','demo-school-2','GH',$1,'school_admin',$2)`,[email,subject]);
  const keys=await generateKeyPair('RS256');
  const jwk={...await exportJWK(keys.publicKey),kid:'test-key'};
  let token='',challenge='';
  t.mock.method(globalThis,'fetch',async(input:string|URL,options?:RequestInit)=>{
    if(String(input)===issuer+'/protocol/openid-connect/certs')return Response.json({keys:[jwk]});
    assert.equal(String(input),issuer+'/protocol/openid-connect/token');
    const verifier=(options?.body as URLSearchParams).get('code_verifier')!;
    assert.equal(createHash('sha256').update(verifier).digest('base64url'),challenge);
    return Response.json({id_token:token});
  });
  function request(url:string,cookie=''):Request{return {originalUrl:url,url,headers:{cookie},method:'GET',body:undefined};}
  function capture(){
    const data={redirect:'',cookies:[] as string[]};
    const res={redirect:(url:string)=>{data.redirect=url;},setHeader:(_name:string,value:string|string[])=>{data.cookies=[value].flat();}} as PortalResponse;
    return {data,res};
  }
  async function login(provider:string,claims:Record<string,unknown>={}){
    const start=capture(),end=capture();
    await auth.startLogin(request('/api/auth/login?'+new URLSearchParams({provider,return:'/invite?token=invite-token'})),start.res,store);
    const params=new URL(start.data.redirect).searchParams;
    assert.equal(params.get('kc_idp_hint'),provider);
    challenge=params.get('code_challenge')!;
    token=await new SignJWT({email,email_verified:true,nonce:params.get('nonce'),schoolops_idp:provider,schoolops_identity_version:'1',...claims})
      .setProtectedHeader({alg:'RS256',kid:'test-key'}).setIssuer(issuer).setAudience('portal-test').setSubject(subject).setExpirationTime('2m').sign(keys.privateKey);
    await auth.finishLogin(request('/api/auth/callback?code=issued&state='+params.get('state'),start.data.cookies[0].split(';')[0]),end.res,store);
    return end.data;
  }
  for(const claims of [{email_verified:false},{schoolops_idp:'microsoft'},{schoolops_identity_version:'0'}]){
    const denied=await login('google',claims);assert.match(denied.redirect,/^\/sign-in\?/);assert.equal(denied.cookies.length,1);
  }
  await assert.rejects(()=>auth.startLogin(request('/api/auth/login?provider=unconfigured'),capture().res,store),/Unknown sign-in provider/);
  const good=await login('google');
  assert.equal(good.redirect,'/invite?token=invite-token');
  const req=request('/',good.cookies[1].split(';')[0]),user=(await auth.session(req,store))!;
  assert.deepEqual(user.memberships,[]);
  await assert.rejects(()=>applicantAccounts(store,user),/applicant account/);
  const applications=await store.query('SELECT verified_at FROM applications WHERE email=$1',[email]);
  assert.equal(applications.rows.length,2);assert.ok(applications.rows.every(row=>!row.verified_at));
  await assert.rejects(()=>auth.redeemInvite(store,{...user,email:'another@example.test'},'invite-token'),/another email/);
  await store.query(`INSERT INTO memberships(id,country,email,role,invite_hash,invite_expires)
    VALUES('broker-staff-invite','NG',$1,'finance',$2,now()+interval '1 day')`,[email,digest('staff-invite')]);
  await assert.rejects(()=>auth.redeemInvite(store,user,'staff-invite'),/approved by your organization/);
  await auth.redeemInvite(store,user,'invite-token');
  assert.deepEqual((await auth.session(req,store))!.memberships.map(m=>m.id),['broker-invite']);
  await store.query("UPDATE memberships SET revoked_at=now() WHERE id='broker-invite'");
  assert.equal((await auth.session(req,store))!.memberships.length,0);
  const corporate=await login('google-company.example');
  const staff=await auth.session(request('/',corporate.cookies[1].split(';')[0]),store);
  assert.deepEqual(staff!.memberships.map(m=>m.id).sort(),['broker-restricted','broker-staff']);
  await auth.redeemInvite(store,staff!,'staff-invite');
});
