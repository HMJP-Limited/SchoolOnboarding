// Run with node --import tsx. Credentials stay in the provisioning process.
import { readConnections } from '../server/identity-connections';

type Entry = Record<string,any>;
async function provision() {
  const alias=process.argv[2];
  const connection=readConnections().providers.find(p=>p.alias===alias);
  if(!connection)throw new Error('Choose a configured alias from OIDC_CONNECTIONS.');
  const {OIDC_ISSUER,KC_ADMIN_TOKEN,BROKER_CLIENT_ID,BROKER_CLIENT_SECRET}=process.env;
  if(!OIDC_ISSUER||!KC_ADMIN_TOKEN||!BROKER_CLIENT_ID||!BROKER_CLIENT_SECRET)throw new Error('Set OIDC_ISSUER, KC_ADMIN_TOKEN, BROKER_CLIENT_ID and BROKER_CLIENT_SECRET.');
  const issuer=new URL(OIDC_ISSUER);
  if(issuer.protocol!=='https:'&&!(issuer.protocol==='http:'&&['127.0.0.1','localhost'].includes(issuer.hostname)))throw new Error('Configure an HTTPS identity issuer.');
  if(!/\/realms\/[\w.-]+\/?$/.test(issuer.pathname)||issuer.search||issuer.hash||issuer.username||issuer.password)throw new Error('Expected a realm issuer URL.');
  const base=issuer.origin+issuer.pathname.replace(/\/realms\//,'/admin/realms/').replace(/\/$/,'');
  async function admin(path:string,method='GET',body?:unknown) {
    const response=await fetch(base+path,{method,headers:{authorization:'Bearer '+KC_ADMIN_TOKEN,'content-type':'application/json'},
      body:body===undefined?undefined:JSON.stringify(body),redirect:'error',signal:AbortSignal.timeout(15000)});
    if(!response.ok)throw new Error('Keycloak '+method+' '+path+' returned '+response.status+'.');
    if(method==='GET')return response.json();
  }
  async function flow(name:string,steps:string[]) {
    const flows:Entry[]=await admin('/authentication/flows');
    const path='/authentication/flows/'+encodeURIComponent(name)+'/executions';
    if(!flows.some(f=>f.alias===name))await admin('/authentication/flows','POST',{alias:name,providerId:'basic-flow',topLevel:true,builtIn:false});
    let executions:Entry[]=await admin(path);
    if(executions.some(e=>!steps.includes(e.providerId)))throw new Error('Unexpected execution in '+name+'. Review the flow in Keycloak.');
    for(const [index,provider] of steps.entries()){
      if(!executions.some(e=>e.providerId===provider)){
        await admin(path+'/execution','POST',{provider,priority:(index+1)*10});
        executions=await admin(path);
      }
      const entry=executions.find(e=>e.providerId===provider)!;
      if(entry.requirement!=='REQUIRED')await admin(path,'PUT',{...entry,requirement:'REQUIRED'});
    }
    const actual:Entry[]=await admin(path);
    if(actual.length!==steps.length||actual.some((e,i)=>e.providerId!==steps[i]||e.requirement!=='REQUIRED'))throw new Error('Unexpected execution order or requirement in '+name+'.');
  }
  const first='SchoolOps first corporate login', post='SchoolOps broker MFA';
  await flow(first,['idp-review-profile','idp-create-user-if-unique']);
  await flow(post,['auth-otp-form']);
  const clientIds=new Set([process.env.OIDC_CLIENT_ID||'school-portal',process.env.OIDC_MCP_CLIENT_ID].filter(Boolean));
  for(const clientId of clientIds){
    const clients:Entry[]=await admin('/clients?clientId='+encodeURIComponent(clientId!));
    const client=clients.find(c=>c.clientId===clientId);
    if(!client)throw new Error('Realm client not found: '+clientId);
    const path='/clients/'+client.id+'/protocol-mappers/models';
    const existing:Entry[]=await admin(path);
    for(const [name,type,extra] of [
      ['schoolops_idp','oidc-usersessionmodel-note-mapper',{'user.session.note':'identity_provider'}],
      ['schoolops_identity_version','oidc-hardcoded-claim-mapper',{'claim.value':'1'}]
    ] as const){
      const mapper={name,protocol:'openid-connect',protocolMapper:type,config:{'claim.name':name,'jsonType.label':'String','id.token.claim':'true','access.token.claim':'true',...extra}};
      const current=existing.find(m=>m.name===name);
      if(current)await admin(path+'/'+current.id,'PUT',{...mapper,id:current.id});
      else await admin(path,'POST',mapper);
    }
  }
  const realm=await admin('');
  const actions:Entry[]=await admin('/authentication/required-actions');
  if(!realm.verifyEmail||!actions.some(a=>a.alias==='VERIFY_EMAIL'&&a.enabled)||!actions.some(a=>a.alias==='CONFIGURE_TOTP'&&a.enabled))throw new Error('Enable realm email verification and the Verify Email and Configure OTP required actions.');
  const path='/identity-provider/instances';
  const providers:Entry[]=await admin(path);
  const old=providers.find(p=>p.alias===alias);
  if(old && (old.providerId!==connection.provider||old.firstBrokerLoginFlowAlias!==first))throw new Error('This alias belongs to another connection. Review it before migration.');
  const body={alias,displayName:connection.label,providerId:connection.provider,enabled:true,trustEmail:false,storeToken:false,
    firstBrokerLoginFlowAlias:first,postBrokerLoginFlowAlias:post,config:{clientId:BROKER_CLIENT_ID,clientSecret:BROKER_CLIENT_SECRET,syncMode:'IMPORT',
      ...(connection.provider==='google'?{hostedDomain:connection.organization||''}:{tenantId:connection.organization||'organizations'})}};
  await admin(path+(old?'/'+encodeURIComponent(alias):''),old?'PUT':'POST',body);
  console.log('Configured '+connection.label+'. Register this provider callback: '+issuer.href.replace(/\/$/,'')+'/broker/'+alias+'/endpoint');
}
provision().catch(error=>{console.error(error.message);process.exitCode=1;});
