import assert from 'node:assert/strict';
import {after,before,test} from 'node:test';
import {Store} from '../server/db';
import {seed} from '../server/seed';
import {captchaSettings,configureCaptcha,publicCaptcha,verifyCaptcha} from '../server/captcha';
import {accessGroups,changeAccessGroup,manageMember} from '../server/team';
import {can,type Actor} from '../server/policy';
import type {CaptchaProvider} from '../shared/captcha';

let store:Store;
const owner:Actor={email:'owner@example.test',subject:'demo-owner',memberships:[{role:'owner',country:null,tenant_id:null}]};
const school:Actor={...owner,subject:'demo-school',memberships:[{role:'school_owner',country:'NG',tenant_id:'demo-school-1'}]};
before(async()=>{store=await Store.open({local:'memory://'});await seed(store,true);});
after(async()=>{await store.close();});

test('registration protection selects retained provider keys and verifies tokens on the server',async()=>{
  const original=globalThis.fetch,oldKey=process.env.PROVIDER_MASTER_KEY;
  process.env.PROVIDER_MASTER_KEY='b'.repeat(64);
  try{
    assert.deepEqual(await publicCaptcha(store),{provider:'off'});await verifyCaptcha(store,undefined);
    await assert.rejects(()=>configureCaptcha(store,school,{provider:'off'}),/access/);
    for(const name of ['turnstile','hcaptcha','recaptcha'] as CaptchaProvider[]){
      const input={provider:name,hostname:'join.example.test',siteKey:name+'-public',secret:name+'-private'};
      await configureCaptcha(store,owner,input);
      assert.deepEqual(await publicCaptcha(store),{provider:name,siteKey:input.siteKey});
      const privateSettings=await captchaSettings(store,owner);
      assert.ok(!JSON.stringify(privateSettings).includes('private'));
      await assert.rejects(()=>verifyCaptcha(store,''),/Complete/);
      let host=input.hostname,passed=true,action='school_onboarding';
      globalThis.fetch=async(url,init)=>{
        const form=init!.body as URLSearchParams;
        assert.equal(form.get('secret'),input.secret);assert.equal(form.get('response'),'provider-issued-fixture');
        assert.equal(new URL(String(url)).hostname,{recaptcha:'www.google.com',hcaptcha:'api.hcaptcha.com',turnstile:'challenges.cloudflare.com'}[name]);
        if(name==='hcaptcha')assert.equal(form.get('sitekey'),input.siteKey);
        return Response.json({success:passed,hostname:host,action});
      };
      await verifyCaptcha(store,'provider-issued-fixture');
      host='unrelated.example.test';await assert.rejects(()=>verifyCaptcha(store,'provider-issued-fixture'),/invalid/);
      host=input.hostname;passed=false;await assert.rejects(()=>verifyCaptcha(store,'provider-issued-fixture'),/invalid/);
      if(name==='turnstile'){passed=true;action='other';await assert.rejects(()=>verifyCaptcha(store,'provider-issued-fixture'),/invalid/);}
      globalThis.fetch=async()=>{throw new Error('timeout');};
      await assert.rejects(()=>verifyCaptcha(store,'provider-issued-fixture'),/unavailable/);
    }
    await assert.rejects(()=>configureCaptcha(store,owner,{provider:'hcaptcha',siteKey:'changed',hostname:'join.example.test'}),/secret/);
    await configureCaptcha(store,owner,{provider:'off'});await verifyCaptcha(store,undefined);
    await configureCaptcha(store,owner,{provider:'hcaptcha',siteKey:'hcaptcha-public',hostname:'join.example.test'});
    assert.equal((await captchaSettings(store,owner)).providers.length,3);
    await configureCaptcha(store,owner,{provider:'off'});
  }finally{globalThis.fetch=original;if(oldKey)process.env.PROVIDER_MASTER_KEY=oldKey;else delete process.env.PROVIDER_MASTER_KEY;}
});

test('group grants intersect country and school scope, reject stale changes and end on revocation',async()=>{
  await store.query(`INSERT INTO memberships(id,subject,email,role,country,tenant_id) VALUES
    ('group-ng','group-staff','g@example.test','support','NG',null),
    ('group-school-member','group-school-user','s@example.test','school_billing','NG','demo-school-1')`);
  const user=async(subject:string):Promise<Actor>=>({subject,email:subject+'@example.test',memberships:(await store.query('SELECT * FROM effective_memberships WHERE subject=$1',[subject])).rows});
  const create={action:'save' as const,name:'Market finance',role:'finance' as const,country:null,members:['group-ng']};
  await assert.rejects(()=>changeAccessGroup(store,school,create),/access/);
  await assert.rejects(()=>changeAccessGroup(store,owner,{...create,country:'GH'}),/scope/);
  const group=await changeAccessGroup(store,owner,create);
  assert.ok(can(await user('group-staff'),['finance'],'NG'));assert.ok(!can(await user('group-staff'),['finance'],'GH'));
  await assert.rejects(()=>changeAccessGroup(store,owner,{...create,id:group.id,revision:8}),/changed/);
  const local=await changeAccessGroup(store,school,{...create,role:'school_admin',members:['group-school-member']},'demo-school-1');
  assert.ok(can(await user('group-school-user'),['school_admin'],'NG','demo-school-1'));
  assert.ok(!can(await user('group-school-user'),['school_admin'],'NG','demo-school-3'));
  await assert.rejects(()=>accessGroups(store,school,'demo-school-3'),/access/);
  await assert.rejects(()=>changeAccessGroup(store,school,{...create,role:'school_admin'},'demo-school-1'),/scope/);
  await changeAccessGroup(store,school,{action:'remove',id:local.id,revision:1},'demo-school-1');
  assert.ok(!can(await user('group-school-user'),['school_admin'],'NG','demo-school-1'));
  await manageMember(store,owner,'group-ng',{action:'revoke'});
  assert.deepEqual((await user('group-staff')).memberships,[]);
  assert.deepEqual((await accessGroups(store,owner))[0].members,[]);
});
