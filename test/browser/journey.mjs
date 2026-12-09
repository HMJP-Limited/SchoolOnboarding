import {verifyDesignSystem} from './astryx.mjs';
import {verifyReflow,verifyUsability} from './ui-review.mjs';
import {verifySkeletons} from './skeleton-loading.mjs';
import {deliverReferenceHandoff} from './reference-handoff.mjs';
import assert from 'node:assert/strict';
import {withPortal} from './harness.mjs';
import {Client} from '@modelcontextprotocol/sdk/client/index.js';
import {StreamableHTTPClientTransport} from '@modelcontextprotocol/sdk/client/streamableHttp.js';

const pdf=name=>({name,mimeType:'application/pdf',buffer:Buffer.from('%PDF-1.4\n% synthetic registration receipt\n%%EOF')});
const next=page=>page.getByRole('button',{name:'Continue',exact:true}).click();
async function api(origin,actor,path,data,status=200,token){
  const response=await actor.request.fetch(origin+'/api/v1'+path,{method:data===undefined?'GET':'POST',data,
    headers:{origin,...(token?{authorization:'Bearer '+token}:{})}});
  const body=await response.json();
  assert.equal(response.status(),status,path+' '+(body.message||''));return body;
}
async function configure(operator,origin,country,sector){
  const question=country+' '+sector+' registration authority';
  await operator.goto(origin+'/countries/'+country+'/intake/'+sector);
  await operator.getByLabel(/Required questions/).fill(question);
  await operator.getByRole('button',{name:'Add document'}).click();
  await operator.getByLabel('Document 1',{exact:true}).fill('Registration certificate');
  await operator.getByLabel('Expiry date required').check();
  await operator.getByRole('button',{name:'Save draft'}).click();
  await operator.getByText('Draft saved for review.').waitFor();
  await operator.getByLabel(/confirmed these requirements/).check();
  await operator.getByRole('button',{name:'Publish requirements'}).click();
  await operator.getByRole('heading',{name:'Published version 1'}).waitFor();
  const placement=await api(origin,operator,'/hosting/placements/'+country,{educationSector:sector,regionId:'demo-region',
    label:country+' '+sector,portalUrl:'https://'+sector+'.example.test',confirmSwitch:true});
  const {token}=await api(origin,operator,'/integration-ops/deployments/'+placement.id+'/credentials',{
    label:'Journey reference consumer',scopes:['tenant:read','readiness:write','events:write'],expiresInDays:1});
  return {question,token,deployment:placement.id};
}
const dial={GH:'233',NG:'234',KE:'254',ZA:'27',CM:'237',SL:'232',LR:'231',GM:'220',MW:'265'};
async function register(page,operator,origin,market,sector,question){
  const country=market.code;
  const name='Journey '+country+' '+sector, email='journey-'+country.toLowerCase()+'-'+sector+'@example.test';
  await page.goto(origin+'/apply');await page.getByText(market.name,{exact:true}).click();
  const {code:invitation}=await api(origin,operator,'/admissions/invite',{country,institution:name+' Ltd',email});
  await page.getByRole('button',{name:'I have an invitation code'}).click();
  await page.getByLabel('Registration code').fill(invitation);
  await page.getByRole('button',{name:'Redeem code'}).click();
  await page.getByText('Registration cleared for '+name+' Ltd.').waitFor();
  await next(page);
  for(const [field,value] of Object.entries({name,city:'Test city',address:'1 School Road',contactName:'Registrar',
    phone:('+'+dial[country]+'20123450')+(sector==='higher'?'3':'4'),enrolment:'200'})){
    await page.locator('input[name="'+field+'"]').fill(value);
  }
  const parents=page.locator('[name=regionCode]'),children=page.locator('[name=districtCode]');
  const geography='/geography/'+country;
  const regions=await api(origin,operator,geography);
  const [first,second]=country==='GH'?['OT','AA']:country==='NG'?['FC','LA']:regions.slice(0,2).map(r=>r.code);
  await parents.selectOption(first);
  const prior=await api(origin,operator,geography+'/'+first);
  await children.selectOption(prior[0].code);
  await parents.selectOption(second);assert.equal(await children.inputValue(),'');
  const districts=await api(origin,operator,geography+'/'+second);
  const district=country==='GH'?'GH-D104':country==='NG'?'NGA.025.014':districts[0].code;
  await children.selectOption(district);
  assert.deepEqual(await children.locator('option').evaluateAll(opts=>opts.map(o=>o.value).filter(Boolean)),districts.map(d=>d.code));
  await page.getByLabel('Education system *').selectOption(sector);
  await page.getByLabel('Institution type *').selectOption(sector==='higher'?'University':country==='NG'?'Science academy':'Primary school');
  await page.getByLabel(question).fill('National registrar');
  await next(page);await page.getByRole('checkbox',{name:'SIS',exact:true}).check();await next(page);
  const certificate=pdf('certificate.pdf'),interrupt=country==='GH'&&sector==='k12';
  if(interrupt){
    certificate.buffer=Buffer.concat([certificate.buffer,Buffer.alloc(90000,32)]);
    await page.getByRole('button',{name:'Save draft'}).click();
    await page.getByRole('button',{name:'Submit application',exact:true}).waitFor();
    let failOnce=true;
    await page.route('**/api/v1/admission/upload',async route=>{
      if(failOnce&&route.request().postDataJSON().offset>0){failOnce=false;return route.abort();}
      return route.continue();
    });
  }
  await page.getByLabel('Registration certificate').setInputFiles(certificate);
  await page.getByLabel(/authorized to apply/).check();await page.getByRole('button',{name:'Submit application'}).click();
  if(interrupt){
    await page.getByText(/Select the same file to resume/).waitFor();
    await page.reload();
    await next(page);await next(page);await next(page);
    await page.getByText(/Select the same file to resume/).waitFor();
    await page.getByLabel('Registration certificate').setInputFiles(certificate);
    await page.getByLabel(/authorized to apply/).check();
    const resumed=page.waitForRequest(r=>r.url().endsWith('/admission/upload')&&r.method()==='POST');
    await page.getByRole('button',{name:'Submit application'}).click();
    assert.equal((await resumed).postDataJSON().offset,65536);
  }
  await page.getByRole('link',{name:'Verify demo application'}).click();
  await page.getByRole('button',{name:'Verify school email'}).click();await page.getByRole('link',{name:'Open my application'}).click();
  if(interrupt)await verifyReflow(page,origin+'/onboarding',{en:'Application overview',fr:'Vue d’ensemble de la demande'});
  await page.getByRole('link',{name:'Verify mobile number'}).click();
  await page.waitForURL(url=>url.pathname==='/onboarding/verification'&&url.searchParams.has('application'));
  const key=new URL(page.url()).searchParams.get('application');assert.ok(key);
  await api(origin,page,'/dashboard',undefined,403);
  await api(origin,page,'/mcp-access',undefined,403);
  await page.getByRole('button',{name:'Send SMS code'}).click();
  const code=(await page.getByText(/Demo SMS code/).innerText()).match(/\d{6}/)[0];
  await page.locator('input[name=code]').fill(code);await page.getByRole('button',{name:'Verify number'}).click();
  await page.getByText('Mobile number verified.').waitFor();return {key,region:second,district};
}
async function review(page,operator,origin,id){
  const cases=await api(origin,operator,'/admissions/queue');
  const dossier=cases.find(r=>r.application_id===id);
  await api(origin,operator,'/registrations/'+dossier.id+'/verify',{authority:'Journey register',number:id,method:'independent_callback',source:'Journey directory',contact:'Test registrar',finding:'Representative confirmed by registrar.'});
  const base='/applications/'+id,review={action:'approve',owner:'',note:''};
  await api(origin,operator,base+'/review',review,409);
  await operator.goto(origin+base+'/documents');
  await operator.getByRole('combobox',{name:/Decision/}).selectOption('replace',{timeout:6000}).catch(async e=>{throw Error((await operator.locator('main').innerText())+' · '+e.message);});
  await operator.getByLabel(/Review note/).fill('Supply the signed copy.');
  await operator.getByRole('button',{name:'Save decision'}).click();await operator.getByText('Document decision saved.').waitFor();
  await page.goto(origin+'/onboarding?application='+id);
  const replace=page.getByRole('link',{name:'Replace document'});
  await replace.click();
  await page.waitForURL(url=>url.pathname==='/onboarding/documents'&&url.hash==='#application-file');
  await page.getByLabel('Upload action').waitFor();await page.getByText('Supply the signed copy.').first().waitFor();
  assert.equal(await page.getByLabel('Upload action').locator('option:checked').textContent(),'Replace certificate.pdf');
  await page.getByLabel('Upload action').selectOption({label:'Replace certificate.pdf'});
  await page.locator('input[type=file]').setInputFiles(pdf('signed.pdf'));
  await page.getByLabel('Explanation (optional)').fill('The signed copy is attached.');
  const sending=page.waitForRequest(r=>r.method()==='POST'&&r.url().endsWith('/documents'));
  await page.getByRole('button',{name:'Send correction for review'}).click();
  const correction=(await sending).postDataJSON();
  await page.getByText('Your application is back in review.',{exact:true}).waitFor();
  await page.getByRole('link',{name:'signed.pdf'}).waitFor();
  assert.ok(await page.getByText(/^Received ·/).count()>0);
  await api(origin,page,'/applicant/'+id+'/documents',correction);
  await api(origin,page,'/applicant/'+id+'/documents',{...correction,filename:'different.pdf'},409);
  const updated=await api(origin,page,'/applicant/'+id);
  assert.equal(updated.messages.filter(m=>m.sender==='school'&&m.body==='The signed copy is attached.').length,1);
  assert.equal(updated.files.filter(f=>f.filename==='signed.pdf').length,1);
  await operator.reload();await operator.getByLabel('Expiry date').fill(new Date(Date.now()+365*86400000).toISOString().slice(0,10));
  await operator.getByRole('button',{name:'Save decision'}).click();await operator.getByText('Document decision saved.').waitFor();
  return (await api(origin,operator,base+'/review',review)).tenantId;
}
async function ownerLogin(page,operator,origin,id,tenant){
  const {invitationUrl}=await api(origin,operator,'/applications/'+id+'/resend',{kind:'invitation'});
  await page.goto(origin+'/api/auth/login?'+new URLSearchParams({return:invitationUrl,provider:page.viewportSize().width<600?'google':'microsoft'}));
  await page.getByRole('button',{name:'Accept school invitation'}).click();
  await page.getByRole('link',{name:'Go to portal'}).click();await page.getByRole('heading',{name:'School overview'}).waitFor();
  await page.goto(origin+'/schools/'+tenant+'/documents');
  await page.getByRole('link',{name:'signed.pdf'}).waitFor();
  await page.locator('input[type=file]').setInputFiles(pdf('renewal.pdf'));await page.getByRole('button',{name:'Submit replacement'}).click();
  await page.getByText('Replacement submitted for review.').waitFor();
}
await withPortal(async(browser,origin,mcpToken,receipt)=>{
  await verifySkeletons(browser,origin);
  await verifyUsability(browser,origin);
  await verifyDesignSystem(browser,origin);
  const endpoint=new URL('/api/mcp',origin);
  const unauthenticated=await fetch(endpoint);
  assert.equal(unauthenticated.status,401);
  assert.match(unauthenticated.headers.get('www-authenticate'),/oauth-protected-resource/);
  for(const [subject,scope] of [['demo-school','schoolops.read'],['demo-owner','schoolops.request']]){
    const bearer=await mcpToken(subject,scope);
    const denied=await fetch(endpoint,{headers:{authorization:'Bearer '+bearer}});
    assert.equal(denied.status,401);
  }
  let featureCount;
  const client=new Client({name:'portal-journey',version:'1'});
  const token=await mcpToken('demo-owner','schoolops.read');
  try{
    await client.connect(new StreamableHTTPClientTransport(endpoint,{requestInit:{headers:{authorization:'Bearer '+token}}}));
    const {tools}=await client.listTools();
    featureCount=tools.length+(await client.listResources()).resources.length;
    assert.ok(tools.length>100);
    const preview=await client.callTool({name:'preview_hosting_placement',arguments:{country:'GH',body:{educationSector:'higher',regionId:'demo-region',label:'Preview college destination',portalUrl:'https://preview.example.test'}}});
    assert.ok(!preview.isError,JSON.stringify(preview.content));
    assert.equal(JSON.parse(preview.content[0].text).sector,'higher');
    assert.equal(tools.find(t=>t.name==='preview_hosting_placement').annotations.readOnlyHint,true);
    const denied=await client.callTool({name:'set_admission_policy',arguments:{body:{scope:'global',policy:null,revision:0}}});
    assert.equal(denied.isError,true);
    assert.match(denied.content[0].text,/schoolops.manage/);
    const result=await client.callTool({name:'list_schools',arguments:{country:'NG'}});
    assert.ok(!result.isError);
    assert.ok(JSON.parse(result.content[0].text).length);
  }finally{await client.close();}
  const manager=new Client({name:'settings-check',version:'1'});
  try{
    const bearer=await mcpToken('demo-owner','schoolops.read schoolops.manage');
    await manager.connect(new StreamableHTTPClientTransport(endpoint,{requestInit:{headers:{authorization:'Bearer '+bearer}}}));
    const call=async(name,args={})=>{
      const result=await manager.callTool({name,arguments:args});
      assert.ok(!result.isError,JSON.stringify(result.content));
      return JSON.parse(result.content[0].text);
    };
    const initial=await call('get_admission_policies');
    assert.equal(initial.companyDefault.policy.mode,'request');
    const registry=await call('get_registry_settings');
    assert.equal(Object.keys(registry.schoolFormats).length,7);
    assert.equal(Object.keys(registry.invoiceFormats).length,7);
    assert.equal(initial.countries.find(c=>c.code==='NG').policy.mode,'request');
    await call('set_admission_policy',{body:{scope:'NG',revision:0,policy:{...initial.defaultPolicy,mode:'invite'}}});
    const changed=await call('get_admission_policies');
    assert.equal(changed.countries.find(c=>c.code==='NG').policy.mode,'invite');
    const revision=changed.policies.find(p=>p.scope==='NG').revision;
    await call('set_admission_policy',{body:{scope:'NG',revision,policy:null}});
    assert.equal((await call('get_admission_policies')).countries.find(c=>c.code==='NG').policy.mode,'request');
    await call('update_portal_settings',{scope:'GH',body:{section:'brand',values:{theme:'dark'}}});
    assert.equal((await call('get_portal_settings',{scope:'GH'})).brand.theme,'dark');
    await call('update_portal_settings',{scope:'GH',body:{section:'brand',reset:true}});
  }finally{await manager.close();}
  const operator=await browser.newPage();
  await operator.goto(origin+'/settings');
  await operator.getByRole('heading',{name:'Registration protection'}).waitFor();
  await operator.getByLabel(/Challenge provider/).selectOption('turnstile');
  await operator.getByLabel('Site key',{exact:true}).fill('test-public');
  await operator.getByLabel('Portal hostname',{exact:true}).fill('join.example.test');
  await operator.getByLabel(/^Secret key/).fill('test-secret');
  await operator.getByRole('button',{name:'Save registration protection'}).click();
  await operator.getByText('Registration protection saved.').waitFor();
  for(const path of ['/apply','/apply/draft','/apply/recover','/applicant/access','/admission/request','/admission/begin','/admission/redeem']){
    await api(origin,operator,path,{},403);
  }
  const applicantCheck=await browser.newPage();
  await applicantCheck.route('https://challenges.cloudflare.com/turnstile/v0/api.js*',async route=>{
    const callback=new URL(route.request().url()).searchParams.get('onload');
    await route.fulfill({contentType:'application/javascript',body:`window.turnstile={render(node,options){
      node.textContent='Challenge for '+options.sitekey+' / '+options.action;return 1;},remove(){}};
      window[${JSON.stringify(callback)}]();`});
  });
  await applicantCheck.goto(origin+'/application-status');
  await applicantCheck.getByText('Challenge for test-public / school_onboarding').waitFor();
  await applicantCheck.close();
  await api(origin,operator,'/captcha-settings',{provider:'off'});
  await operator.goto(origin+'/settings/admission');
  const marketPolicy=operator.getByLabel('Policy scope');
  await marketPolicy.selectOption('GH');
  await operator.getByLabel('Admission mode').selectOption('request');
  await operator.getByRole('button',{name:'Save admission policy'}).click();
  await operator.getByText('Admission policy saved.').waitFor();
  const mobile=await browser.newPage({viewport:{width:390,height:844},isMobile:true,locale:'fr-FR'});
  await mobile.goto(origin+'/apply');
  await mobile.getByLabel('Language / Langue').selectOption('fr');
  await mobile.getByRole('heading',{name:'Dans quel pays votre établissement est-il situé ?'}).waitFor();
  await mobile.getByText('Ghana',{exact:true}).click();
  await mobile.getByRole('button',{name:'Demander un accès'}).waitFor();
  assert.equal(await mobile.locator('main.entry').getAttribute('lang'),'fr');
  await mobile.getByRole('link',{name:'Reprendre mon inscription'}).last().focus();
  await mobile.keyboard.press('Enter');
  await mobile.getByRole('heading',{name:'Reprendre mon inscription'}).waitFor();
  await mobile.close();
  const prospect=await browser.newPage();
  await prospect.goto(origin+'/apply');
  await prospect.getByText('Ghana',{exact:true}).click();
  await prospect.getByLabel('Institution name',{exact:true}).fill('Admission journey school');
  await prospect.getByLabel('Institution work email').fill('admission-journey@example.test');
  await prospect.getByRole('button',{name:'Request registration access'}).click();
  await prospect.getByText(/Request received/).waitFor();
  const tracker=await browser.newPage();
  await tracker.goto(await receipt('admission-journey@example.test'));
  await tracker.getByRole('button',{name:'Confirm my email and open my case'}).click();
  await tracker.getByRole('link',{name:'Messages',exact:true}).click();
  await tracker.getByLabel('Message to reviewer').fill('Ready for review.');
  await tracker.getByRole('button',{name:'Send message'}).click();
  await tracker.getByText('Ready for review.').waitFor();
  await tracker.close();
  const returning=await browser.newPage();
  await returning.goto(origin+'/onboarding');
  await returning.getByLabel('School country',{exact:false}).first().selectOption('GH');
  await returning.getByLabel(/Application email/).fill('admission-journey@example.test');
  await returning.getByRole('button',{name:'Email sign-in link'}).click();
  await returning.getByText('Check your work inbox for a private link to your registration.').waitFor();
  await returning.goto(await receipt('signin:admission-journey@example.test'));
  await returning.getByRole('button',{name:'Continue',exact:true}).click();
  await returning.getByRole('heading',{name:'Admission journey school'}).waitFor();
  await returning.close();
  await operator.getByRole('link',{name:'Registration requests'}).click();
  await operator.getByRole('heading',{name:'Registration requests',exact:true}).waitFor();
  await operator.getByLabel('Filter by country').selectOption('GH');
  const reviewRow=operator.getByRole('row').filter({hasText:'admission-journey@example.test'});
  await reviewRow.getByRole('link',{name:'Admission journey school'}).click({timeout:8000}).catch(async e=>{
    throw Error(operator.url()+'\n'+await operator.locator('main').innerText()+'\n'+e.message);
  });
  await operator.getByRole('heading',{name:'Admission journey school'}).waitFor();
  await operator.getByLabel('Filter by country').selectOption('NG');
  await operator.getByText('This case belongs to GH. Your current country is NG.').waitFor();
  assert.equal(await operator.getByRole('button',{name:'Send to school'}).count(),0);
  await operator.getByLabel('Filter by country').selectOption('GH');
  await operator.getByRole('heading',{name:'Admission journey school'}).waitFor();
  await operator.getByRole('link',{name:'Registration requests'}).click();
  assert.equal(await operator.getByLabel('Invitation country').inputValue(),'GH');
  await operator.getByRole('row').filter({hasText:'Admission journey school'}).getByRole('button',{name:'Approve access request',exact:true}).click();
  await operator.getByRole('button',{name:'Confirm approve access request'}).click();
  const issued=operator.getByText(/Invitation emailed/);
  await issued.waitFor();
  const invite=(await issued.innerText()).match(/[0-9A-F]{4}(?:-[0-9A-F]{4}){7}/)[0];
  await prospect.getByRole('button',{name:'I have an invitation code'}).click();
  await prospect.getByLabel('Registration code').fill(invite);
  await prospect.getByRole('button',{name:'Redeem code'}).click();
  await prospect.getByText(/Registration cleared for Admission journey school/).waitFor();
  await next(prospect);
  assert.equal(await prospect.locator('[name=legalName]').inputValue(),'Admission journey school');
  await prospect.close();
  await operator.goto(origin+'/settings/admission');
  await marketPolicy.selectOption('GH');
  await operator.getByRole('button',{name:'Use company default'}).click();
  await operator.getByText('Admission policy saved.').waitFor();
  await operator.goto(origin+'/staff');
  await operator.getByRole('button',{name:'New group'}).click();
  await operator.getByLabel('Group name',{exact:true}).fill('Regional review team');
  await operator.getByRole('button',{name:'Save group',exact:true}).click();
  await operator.getByRole('cell',{name:'Regional review team',exact:true}).waitFor();
  const staffEmail='journey-ng-staff@example.test';
  const invited=await api(origin,operator,'/team/invite',{emails:[staffEmail],country:'NG',role:'support'});
  const memberPage=await browser.newPage();
  await memberPage.goto(origin+'/api/auth/login?'+new URLSearchParams({return:invited.queued[0].invitationUrl}));
  await memberPage.getByRole('button',{name:'Accept staff invitation'}).click();
  await memberPage.getByRole('link',{name:'Go to portal'}).waitFor();
  const membership=(await api(origin,operator,'/team')).members.find(m=>m.email===staffEmail);
  await operator.getByRole('button',{name:'Account menu'}).click();
  await operator.getByRole('link',{name:'My profile',exact:true}).click();
  await operator.getByLabel('Display name').fill('Journey operator');
  await operator.getByRole('button',{name:'Save profile'}).click();
  await operator.getByText('Profile saved.',{exact:true}).waitFor();
  await operator.goto(origin+'/staff/'+membership.id);
  await operator.getByLabel('Department').fill('Client services');
  await operator.getByLabel('Staff induction completed').check();
  await operator.getByRole('button',{name:'Save staff record'}).click();
  await operator.getByText('Staff record saved.').waitFor();
  await operator.goto(origin+'/support/demo-ticket-1');
  const teamAction=operator.getByLabel('Team action');
  await teamAction.selectOption('add');await operator.getByRole('combobox',{name:'Staff member',exact:true}).selectOption(staffEmail);
  await operator.getByRole('button',{name:'Add collaborator'}).click();
  await operator.getByText('Ticket team updated.').waitFor();
  await operator.getByRole('button',{name:'Internal note',exact:true}).click();
  await operator.getByLabel('Staff-only note').fill('**Private** follow-up');
  await operator.getByRole('button',{name:'Preview',exact:true}).click();
  await operator.locator('.ops-preview strong').getByText('Private',{exact:true}).waitFor();
  await operator.getByLabel('Attach file').setInputFiles(pdf('private-followup.pdf'));
  await operator.getByText('File added to draft.').waitFor();
  assert.equal((await api(origin,operator,'/tickets/demo-ticket-1')).attachments.length,0);
  await operator.getByRole('button',{name:'Save draft'}).click();
  await operator.getByText('Private draft saved.').waitFor();
  await operator.reload();
  await operator.getByLabel('Load saved draft').selectOption({label:'Note · **Private** follow-up'});
  await operator.getByText(/private-followup.pdf · Staff only/).waitFor();
  await operator.getByRole('button',{name:'Add internal note'}).click();
  await operator.getByText('Internal note added.').waitFor();
  const thread=await api(origin,operator,'/tickets/demo-ticket-1');
  assert.ok(thread.attachments.some(f=>f.filename==='private-followup.pdf'&&f.internal&&thread.messages.some(m=>m.id===f.message_id&&m.internal)));
  await operator.goto(origin+'/webhooks');
  await operator.getByRole('link',{name:'Add endpoint'}).click();
  await operator.getByRole('combobox',{name:'Deployment',exact:true}).selectOption('ke-sms');
  await operator.getByLabel('Endpoint name').fill('Journey subscriber');
  await operator.getByLabel('Destination URL').fill('https://hooks.example.test/journey');
  await operator.getByRole('checkbox',{name:'tenant.updated',exact:true}).check();
  await operator.getByRole('button',{name:'Create endpoint'}).click();
  await operator.getByRole('heading',{name:'Copy the signing key'}).waitFor();
  await operator.getByRole('link',{name:'Open endpoint'}).click();
  await operator.getByLabel('Pause delivery and retain queued events').check();
  await operator.getByRole('button',{name:'Save changes'}).click();
  await operator.getByText('Endpoint saved.').waitFor();
  await operator.getByRole('link',{name:'View delivery log'}).click();
  await operator.getByRole('heading',{name:'Delivery log'}).waitFor();
  const desktopSize=operator.viewportSize();
  await operator.setViewportSize({width:375,height:812});
  for(const route of ['/support/demo-ticket-1','/staff/'+membership.id,'/webhooks','/profile']){
    await operator.goto(origin+route);await operator.getByRole('button',{name:'Account menu'}).waitFor();
    assert.ok(await operator.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),route+' fits a mobile screen');
  }
  await operator.setViewportSize(desktopSize);
  const identity='/tenants/demo-school-1/identity';
  await api(origin,memberPage,identity,undefined,403);
  const staffClient=new Client({name:'access-group-journey',version:'1'});
  try{
    const accessToken=await mcpToken(staffEmail,'schoolops.read');
    await staffClient.connect(new StreamableHTTPClientTransport(endpoint,{requestInit:{headers:{authorization:'Bearer '+accessToken}}}));
    const getIdentity=()=>staffClient.callTool({name:'get_school_identity',arguments:{tenantId:'demo-school-1'}});
    assert.equal((await getIdentity()).isError,true);
    const group=await api(origin,operator,'/team/access-groups',{action:'save',name:'Nigeria operations',role:'ops',country:'NG',members:[membership.id]});
    await api(origin,memberPage,identity);
    assert.ok(!(await getIdentity()).isError);
    assert.equal((await staffClient.callTool({name:'get_school_identity',arguments:{tenantId:'demo-school-2'}})).isError,true);
    await api(origin,operator,'/team/access-groups',{action:'remove',id:group.id,revision:group.revision});
    assert.equal((await getIdentity()).isError,true);
    await api(origin,memberPage,identity,undefined,403);
  }finally{await staffClient.close();await memberPage.close();}
  await operator.goto(origin+'/integrations');
  await operator.getByRole('link',{name:'MCP features and access'}).click();
  const matrix=operator.getByRole('table',{name:/MCP feature status/});
  await matrix.getByText('list_schools',{exact:true}).waitFor();
  assert.equal(await matrix.locator('tbody tr').count(),featureCount);
  await operator.getByLabel('Find a feature').fill('set_school_contacts');
  assert.equal(await matrix.locator('tbody tr').count(),1);
  await operator.getByLabel('Find a feature').fill('');
  await operator.getByLabel('Access level',{exact:true}).selectOption('support');
  await matrix.getByRole('row',{name:/Country reports/}).getByText('Nonfinancial',{exact:true}).waitFor();
  await operator.getByLabel('Status',{exact:true}).selectOption('Pending');
  await matrix.getByText('No matching features.').waitFor();
  await operator.setViewportSize({width:375,height:812});
  assert.ok(await operator.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth));
  const restricted=await browser.newPage();
  for(const role of ['nigeria','school']){
    const session=await restricted.request.post(origin+'/api/auth/demo',{data:{role},headers:{origin}});
    assert.equal(session.status(),200);
    await api(origin,restricted,'/mcp-access',undefined,403);
    await restricted.goto(origin+'/integrations/mcp');
    await restricted.getByText('Company owner access is required to view MCP features and access.').waitFor();
    assert.equal(await restricted.getByRole('table').count(),0);
  }
  await restricted.close();
  await api(origin,operator,'/controls',{key:'approvals',value:'owner'});
  await operator.setViewportSize({width:375,height:812});
  await operator.goto(origin+'/sign-in');
  const google=operator.getByRole('link',{name:'Continue with Google'}),ms=operator.getByRole('link',{name:'Continue with Microsoft'});
  await google.waitFor();await ms.waitFor();
  assert.equal((await google.boundingBox()).y,(await ms.boundingBox()).y);
  assert.ok(await google.locator('img').evaluate(img=>img.complete&&img.naturalWidth>0));
  await operator.setViewportSize({width:1280,height:850});
  await operator.goto(origin+'/settings');
  const guide=operator.getByLabel('Show the onboarding guide to applicants');
  await guide.uncheck();
  await operator.getByRole('button',{name:'Save general settings'}).click();
  await operator.getByText('General settings saved.').waitFor();
  await operator.goto(origin+'/guide');await operator.getByText('The onboarding guide is currently disabled.').waitFor();
  await api(origin,operator,'/settings/global',{section:'general',values:{onboardingGuideEnabled:true}});
  await operator.reload();await operator.getByRole('heading',{name:'School onboarding guide'}).waitFor();
  await operator.goto(origin+'/settings?tab=invoices');
  await operator.getByLabel('Invoice number format').selectOption('countryRandom10');
  await operator.getByRole('button',{name:'Save invoice numbering'}).click();
  await operator.getByText('Invoice numbering saved.').waitFor();
  await operator.goto(origin+'/countries/KE');
  await operator.getByLabel('Enable school onboarding').uncheck();
  await operator.getByRole('button',{name:'Save country'}).click();
  await operator.getByText('Country settings saved.').first().waitFor();
  assert.ok(!(await api(origin,operator,'/markets')).some(c=>c.code==='KE'));
  await operator.getByLabel('Enable school onboarding').check();
  await Promise.all([operator.waitForResponse(r=>r.url().includes('/api/v1/countries/KE')&&r.request().method()==='GET'),
    operator.getByRole('button',{name:'Save country'}).click()]);
  assert.ok((await api(origin,operator,'/markets')).some(c=>c.code==='KE'));
  const tenants=[];
  const enabled=await api(origin,operator,'/markets');
  assert.equal(enabled.length,9);
  for(const market of enabled){
    const country=market.code;
    const settings=await api(origin,operator,'/countries/'+country);
    const account=await api(origin,operator,'/payment-routing/accounts',{country,name:'Rehearsal '+country,provider:'flutterwave',mode:'test',enabled:true});
    for(const currency of settings.market.config.currencies){
      const rule=await api(origin,operator,'/payment-routing/rules',{country,currency,accountId:account.id,mode:'test',method:'card',priority:90,enabled:true});
      assert.equal(rule.account_id,account.id);assert.equal(rule.country,country);assert.equal(rule.currency,currency);
      const trial=await api(origin,operator,'/payment-routing/rules/'+rule.id+'/test',{email:'sandbox@example.test'});
      assert.equal(trial.simulated,true);
    }
    for(const sector of market.sectors){
      await operator.goto(origin+'/settings/school-registry');
      const format=country==='GH'?(sector==='k12'?'uuid':'random8'):country==='NG'?(sector==='k12'?'locationType':'countryYear'):'random8';
      const picker=operator.getByLabel('Format for new approvals');await picker.waitFor();
      if(await picker.inputValue()!==format){
        await picker.selectOption(format);await operator.getByRole('button',{name:'Save ID format'}).click();
        await operator.getByText('School ID format saved.').waitFor();
      }
      if(country==='NG'&&sector==='k12'){
        await operator.getByRole('button',{name:'Add institution type'}).click();
        await operator.getByLabel('Permanent code').fill('SCI');await operator.getByLabel('Display name').fill('Science academy');
        await operator.getByLabel('Basic and secondary (K–12)',{exact:true}).check();
        await operator.getByRole('button',{name:'Save institution type'}).click();await operator.getByText('Institution type saved.').waitFor();
      }
      const config=await configure(operator,origin,country,sector);
      const context=await browser.newContext({viewport:{width:sector==='k12'?390:1280,height:850},hasTouch:sector==='k12'});const page=await context.newPage();
      const errors=[];page.on('pageerror',e=>errors.push(e.message));page.setDefaultTimeout(10000);
      const {key:id,region,district}=await register(page,operator,origin,market,sector,config.question);
      const tenant=await review(page,operator,origin,id);assert.ok(tenant);
      await ownerLogin(page,operator,origin,id,tenant);
      if(country==='GH'&&sector==='k12'){
        const logo={name:'mark.png',mimeType:'image/png',buffer:Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+X+MYAAAAASUVORK5CYII=','base64')};
        await page.goto(origin+'/schools/'+tenant+'/identity');
        await page.getByLabel('General enquiries email').fill('office@school.example');
        await page.getByRole('button',{name:'Save contact information'}).click();
        await page.getByText('Contact information saved.').waitFor();
        const upload=page.getByLabel('Upload Horizontal logo for dark backgrounds');
        const slot='horizontalDark';
        await upload.setInputFiles(logo);await page.getByText('School logo saved.').waitFor();
        const snapshot=()=>api(origin,operator,'/sms/'+tenant+'/snapshot',undefined,200,config.token);
        const first=(await snapshot()).identity;assert.equal(first.contacts.email,'office@school.example');
        assert.equal((await page.request.get(origin+first.logos[slot])).status(),200);
        const saved=page.waitForResponse(r=>r.url().endsWith('/logos')&&r.request().method()==='POST');
        await upload.setInputFiles(logo);await saved;
        const second=(await snapshot()).identity;assert.notEqual(first.logos[slot],second.logos[slot]);
        assert.equal((await page.request.get(origin+first.logos[slot])).status(),404);
        await page.getByRole('button',{name:'Remove horizontal logo for dark backgrounds'}).click();await page.getByText('School logo removed.').waitFor();
        assert.equal((await snapshot()).identity.logos[slot],undefined);
      }
      const path='/sms/'+tenant;
      const state=await api(origin,operator,path+'/snapshot',undefined,200,config.token);
      if(format==='uuid')assert.equal(state.schoolCode,tenant);
      if(format==='random8')assert.match(state.schoolCode,/^[1-9][0-9]{7}$/);
      if(format==='locationType')assert.match(state.schoolCode,/^NG-LA-SCI-\d{6}$/);
      if(format==='countryYear')assert.match(state.schoolCode,/^NG-\d{4}-\d{6}$/);
      assert.equal(state.regionCode,region);assert.equal(state.districtCode,district);
      assert.equal(state.country,country);assert.equal(state.educationSector,sector);assert.equal(state.deploymentId,config.deployment);
      for(const prior of tenants){
        await api(origin,page,'/tenants/'+prior.tenant+'/documents',undefined,403);
        await api(origin,operator,path+'/snapshot',undefined,403,prior.token);
      }
      await api(origin,operator,'/tenants/'+tenant+'/approvals',{kind:'trial',days:7,reason:'Synthetic trial'});
      await deliverReferenceHandoff(origin,state,config.token);
      const access=()=>api(origin,operator,path+'/access-check',{module:'SIS'},200,config.token);
      assert.equal((await access()).allowed,true);
      const event={version:1,eventId:crypto.randomUUID(),module:'SIS',kind:'sign_in',summary:'Synthetic authenticated session',occurredAt:new Date().toISOString()};
      assert.equal((await api(origin,operator,path+'/events',event,200,config.token)).applied,true);
      assert.equal((await api(origin,operator,path+'/events',event,200,config.token)).applied,false);
      await api(origin,operator,'/tenants/'+tenant+'/approvals',{kind:'suspend',reason:'Synthetic suspension'});
      assert.equal((await access()).allowed,false);assert.deepEqual(errors,[]);
      tenants.push({tenant,token:config.token});await context.close();
      console.log(country+' '+sector+' passed registration, verification, document review, owner login, renewal, routing and suspension');
    }
  }
  const progress=await api(origin,operator,'/reports?country=GH');
  assert.ok(progress.registrationFunnel.every(row=>row.country==='GH'));
  for(const sector of ['k12','higher']){
    const cases=await api(origin,operator,'/reports/registration-cases?country=GH&sector='+sector+'&stage=sis_login');
    assert.ok(cases.items.some(c=>c.country==='GH'&&c.sector===sector&&c.institution.startsWith('Journey GH')));
    const row=progress.registrationFunnel.find(item=>item.sector===sector);
    assert.ok(row&&row.approved>=1&&row.verified>=1&&row.phone>=1&&row.sis_login>=1&&row.signin_minutes!==null&&row.evidence>=1&&row.submitted>=1,sector+' registration milestones');
  }
  await operator.goto(origin+'/reports/geography');
  await operator.getByLabel('Report country',{exact:true}).selectOption('GH');
  await operator.getByRole('button',{name:'Greater Accra',exact:true}).click();
  await operator.getByRole('row',{name:/Accra Metropolitan.*2/}).waitFor();

});
