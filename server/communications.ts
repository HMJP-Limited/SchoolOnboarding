import { createHmac } from 'node:crypto';
import { BadRequestException, ConflictException, ForbiddenException, NotFoundException } from '@nestjs/common';
import { z } from 'zod';
import { demo,id,json,one,type Database,type Row,type Store } from './db';
import { audit,job,webhookSignature } from './events';
import { countryCode,requireRole,same,secretRef,type Actor } from './policy';
import { credentialValue,storeCredential } from './credentials';
import { header,mobileCode,type Request } from './auth';
import { settings } from './settings';
import {deliveryEndpoint,messagePayload,headerModes} from './custom-messaging';
import { whatsappDrivers,awsDrivers,communicationDrivers,credentialBundle,deliverWithAdapter,emailDrivers,textDrivers } from './messaging-adapters';

const phone=z.string().regex(/^\+[1-9]\d{6,14}$/);
const address=z.union([z.email(),phone]);
const optionalEmail=z.union([z.email(),z.literal('')]).default('');
export const providerSchema=z.object({
  id:z.string().uuid().optional(),country:z.union([z.string().regex(countryCode),z.literal('')]),
  channel:z.enum(['email','text','whatsapp']),driver:z.enum(communicationDrivers),
  name:z.string().trim().min(1).max(90),mode:z.enum(['test','live']),priority:z.number().int().min(0).max(999),
  enabled:z.boolean(),sender:z.string().trim().max(160),replyTo:optionalEmail,
  account:z.string().trim().max(100).default(''),environmentRef:z.string().regex(secretRef).or(z.literal('')).default(''),
  credential:z.string().max(2000).default(''),webhookSecret:z.string().max(2000).default(''),
  testRecipient:address.or(z.literal('')).default(''),credentialExtra:z.string().max(10000).default(''),
  senderName:z.string().trim().max(120).default(''),region:z.string().trim().regex(/^[a-z]{2}(?:-[a-z0-9]+)+-\d$/).or(z.literal('')).default(''),
  configurationSet:z.string().trim().max(100).default(''),apiRegion:z.enum(['global','ng','us','eu']).default('global'),
  verifyToken:z.string().max(256).default(''),
  endpoint:z.string().max(1000).default(''),headerMode:z.enum(headerModes).default('bearer'),
  responseIdPath:z.string().regex(/^[a-zA-Z0-9_-]+(?:\.[a-zA-Z0-9_-]+){0,10}$/).max(160).or(z.literal('')).default(''),
  bodyTemplate:z.string().max(12000).default(''),templateName:z.string().max(160).default(''),
  graphVersion:z.string().max(12).default(''),language:z.string().max(15).default(''),
  textChannel:z.enum(['generic','dnd','whatsapp']).default('generic'),workloadIdentity:z.boolean().default(false),
}).superRefine((p,ctx)=>{
  const issue=(message:string)=>ctx.addIssue({code:'custom',message});
  if(p.channel==='email' && (!emailDrivers.includes(p.driver as typeof emailDrivers[number])||!z.email().safeParse(p.sender).success))issue('An email provider needs a valid sender address.');
  if(p.channel==='text' && !textDrivers.includes(p.driver as typeof textDrivers[number]))issue('Choose a text messaging adapter.');
  if(p.channel==='whatsapp'&&!whatsappDrivers.includes(p.driver as typeof whatsappDrivers[number]))issue('Choose a WhatsApp adapter.');
  if(p.driver==='meta_whatsapp'&&(!/^\d{5,25}$/.test(p.account)||!/^v\d{1,3}\.0$/.test(p.graphVersion)||!/^\w+$/.test(p.templateName)||!/^([a-z]{2,3})(_[A-Z]{2})?$/.test(p.language)))issue('Enter the Meta phone number ID, API version, approved template name and language.');
  if(p.driver==='twilio_whatsapp'&&!/^HX[a-f\d]{32}$/i.test(p.templateName))issue('Enter the approved Twilio Content SID.');
  if(p.driver==='custom_http')try{deliveryEndpoint(p.endpoint);messagePayload(p.bodyTemplate,{});}catch(e){issue(e instanceof Error?e.message:'Invalid HTTP adapter.');}
  if(['twilio','twilio_whatsapp'].includes(p.driver)&&(!/^AC[a-f0-9]{32}$/i.test(p.account)||!phone.safeParse(p.sender).success))issue('Twilio needs an account SID and E.164 sender number.');
  if(['termii','vonage'].includes(p.driver)&&!p.sender)issue('Enter the sender ID registered with the provider.');
  if(['africastalking','google','vonage'].includes(p.driver)&&!p.account)issue('Enter the provider account identifier.');
  if(p.driver==='mailgun'&&!/^[a-z0-9.-]+\.[a-z]{2,}$/i.test(p.account))issue('Enter the verified Mailgun sending domain.');
  if(p.driver==='google'&&p.credential&&!p.credentialExtra)issue('Supply the Google OAuth refresh token and client secret together.');
  if(p.credentialExtra&&!p.credential)issue('Enter a new primary credential to update its paired secret.');
  if(p.credential&&p.environmentRef)issue('Enter a credential or an environment reference.');
  if(awsDrivers.includes(p.driver)&&(!p.region||!p.workloadIdentity&&!p.account))issue('AWS requires a region and an access key ID unless using workload identity.');
  if(p.workloadIdentity&&(!awsDrivers.includes(p.driver)||p.credential||p.environmentRef))issue('Workload identity uses the service runtime credentials.');
  if(p.mode==='test'&&p.enabled&&(!p.testRecipient||!(p.channel==='email'?z.email():phone).safeParse(p.testRecipient).success))issue('An enabled test provider needs an allowlisted test recipient.');
});
export async function saveProvider(store:Store,operator:Actor,input:z.infer<typeof providerSchema>) {
  requireRole(operator,[]);
  return store.transaction(async db=>{
    if(input.country&&!await one(db,'SELECT code FROM countries WHERE code=$1',[input.country]))throw new BadRequestException('Unknown country.');
    const previous=input.id?await one(db,'SELECT * FROM communication_providers WHERE id=$1 FOR UPDATE',[input.id]):undefined;
    if(input.id&&!previous)throw new NotFoundException('Provider not found.');
    if(previous&&['country','driver','channel','mode'].some(key=>previous[key]!==input[key as keyof typeof input]))throw new ConflictException('Create a separate profile for a different market, driver, channel, or environment.');
    if(previous&&input.driver==='custom_http'&&previous.config.endpoint!==input.endpoint&&!input.credential&&!input.environmentRef)
      throw new BadRequestException('Supply credentials for the new endpoint.');
    const ref=input.workloadIdentity?'':input.credential?await storeCredential(db,credentialBundle(input.driver,input.credential,input.credentialExtra)):input.environmentRef||previous?.credential_ref||'';
    const key=input.id||id();
    if(input.enabled&&!demo&&!input.workloadIdentity&&!await credentialValue(db,ref))throw new BadRequestException('Configure provider credentials before enabling this profile.');
    const verifyRef=input.verifyToken?await storeCredential(db,input.verifyToken):previous?.config.verifyRef||'';
    const hook=input.webhookSecret?await storeCredential(db,input.webhookSecret):previous?.config.webhookRef||'';
    await db.query(`INSERT INTO communication_providers(id,country,channel,driver,name,mode,priority,enabled,config,credential_ref)
      VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) ON CONFLICT(id) DO UPDATE SET name=EXCLUDED.name,priority=EXCLUDED.priority,
      enabled=EXCLUDED.enabled,config=EXCLUDED.config,credential_ref=EXCLUDED.credential_ref,updated_at=now()`,
      [key,input.country,input.channel,input.driver,input.name,input.mode,input.priority,input.enabled,
        json({sender:input.sender,replyTo:input.replyTo,account:input.account,testRecipient:input.testRecipient,webhookRef:hook,verifyRef,senderName:input.senderName,
          endpoint:input.endpoint,headerMode:input.headerMode,bodyTemplate:input.bodyTemplate,responseIdPath:input.responseIdPath,templateName:input.templateName,language:input.language,graphVersion:input.graphVersion,region:input.region,configurationSet:input.configurationSet,apiRegion:input.apiRegion,textChannel:input.textChannel,workloadIdentity:input.workloadIdentity}),ref]);
    await audit(db,operator.email,'provider.updated',input.name,input.country||null);
    return {id:key};
  });
}
export async function listProviders(db:Database,actor:Actor) {
  requireRole(actor,[]);
  const rows=await db.query('SELECT * FROM communication_providers ORDER BY country,channel,priority,name');
  const deliveries=await db.query(`SELECT d.id,d.job_id,d.country,d.channel,d.external_id,d.state,d.updated_at,p.name FROM communication_deliveries d
    LEFT JOIN communication_providers p ON p.id=d.provider_id ORDER BY d.updated_at DESC LIMIT 100`);
  return {providers:rows.rows.map(({credential_ref,config,...row})=>({...row,config:{...config,webhookRef:undefined,verifyRef:undefined},
    environmentRef:credential_ref.startsWith('VAULT_')?'':credential_ref,hasCredential:Boolean(credential_ref),hasWebhook:Boolean(config.webhookRef)})),deliveries:deliveries.rows};
}
export async function testProvider(store:Store,actor:Actor,key:string,to:string) {
  requireRole(actor,[]);
  const provider=await one(store,'SELECT * FROM communication_providers WHERE id=$1',[key]);
  if(!provider)throw new NotFoundException('Provider not found.');
  const recipient=(provider.channel==='email'?z.email():phone).parse(to);
  if(provider.mode==='test'&&recipient!==provider.config.testRecipient) throw new ForbiddenException('Use this sandbox profile’s configured test recipient.');
  const marker=id();
  await store.transaction(async db=>{
    await job(db,provider.channel,'provider-test:'+marker,{to:recipient,subject:'SchoolOps delivery test',body:'This is a SchoolOps provider test.',providerId:key},provider.country||null);
    await audit(db,actor.email,'provider.test.queued',provider.name,provider.country||null);
  });
  return {id:marker};
}
function emailHtml(branding:Row,body:string,origin:string) {
  const escape=(s:string)=>s.replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]!));
  const formatted=escape(body).replace(/https?:\/\/[^\s<>]+/g,href=>'<a href="'+href+'">'+href+'</a>').replaceAll('\n','<br>');
  return '<div style="font:15px Arial;color:#213630;padding:20px"><div style="border-bottom:2px solid '+branding.accent+';padding:8px 0 12px">'+
    (branding.logoLight?'<img src="'+escape(origin+'/api/v1/brand/assets/'+branding.logoLight)+'" alt="'+escape(branding.name)+'" width="120"/>':escape(branding.name))+
    '</div><p style="line-height:1.6">'+formatted+'</p></div>';
}
const root=()=>process.env.PUBLIC_URL?.replace(/\/$/,'')||'http://localhost:3000';
export async function sendCommunication(store:Store,row:Row) {
  const country=row.country||'';
  const p=row.payload;
  if(await one(store,"SELECT id FROM communication_deliveries WHERE job_id=$1 AND state IN ('accepted','delivered','simulated','bounced','undeliverable')",[row.id]))return;
  const provider=p.providerId?await one(store,'SELECT * FROM communication_providers WHERE id=$1',[p.providerId]):await one(store,`SELECT * FROM communication_providers
    WHERE country IN ($1,'') AND channel=$2 AND enabled=true AND mode='live' ORDER BY (country=$1) DESC,priority,id LIMIT 1`,[country,row.kind]);
  const channel=row.kind;
  const {brand}=await settings(store,country||'global');
  const deliver=async (state:string,external:string|null=null,error:string|null=null)=>store.query(`INSERT INTO communication_deliveries(id,job_id,country,provider_id,channel,external_id,state,error)
    VALUES($1,$2,$3,$4,$5,$6,$7,$8) ON CONFLICT(job_id) DO UPDATE SET provider_id=EXCLUDED.provider_id,external_id=EXCLUDED.external_id,
    state=EXCLUDED.state,error=EXCLUDED.error,updated_at=now() WHERE communication_deliveries.state NOT IN ('delivered','bounced','undeliverable')`,
    [id(),row.id,row.country,provider?.id||null,channel,external,state,error]);
  if(p.reportId){
    const report=await one(store,"SELECT id FROM report_exports WHERE id=$1 AND state='ready' AND expires_at>now()",[p.reportId]);
    if(!report)return;
  }
  let body=p.body;
  if(channel==='text'&&p.challenge){
    const active=await one(store,'SELECT application_id FROM application_phone_challenges WHERE application_id=$1 AND nonce=$2 AND phone=$3 AND expires_at>now() AND attempts<5',[p.applicationId,p.challenge,p.to]);
    if(!active)return;
    body=p.locale==='fr'?'Votre code de vérification SchoolOps est '+mobileCode(p.challenge)+'. Il expire dans 10 minutes.':'Your SchoolOps mobile verification code is '+mobileCode(p.challenge)+'. It expires in 10 minutes.';
  }
  if(demo) {await deliver('simulated');return;}
  try {
    if(p.providerId&&!provider)throw new Error('Provider no longer exists');
    const secret=provider?await credentialValue(store,provider.credential_ref):process.env.SMTP_URL;
    if(provider?.mode==='test'&&p.to!==provider.config.testRecipient)throw new Error('Sandbox recipient is outside its allowlist');
    const selected=provider||(channel==='email'?{driver:'smtp',config:{sender:process.env.SMTP_FROM}}:null);
    if(!selected)throw new Error('No transport for this channel');
    const external=await deliverWithAdapter(selected,secret,{to:p.to,subject:p.subject||'',body,
      html:channel==='email'?emailHtml(brand,p.body,root()):'',
      replyTo:p.replyTo||provider?.config.replyTo||undefined});
    await deliver('accepted',external);
  } catch(error) {
    await deliver('retrying',null,'Delivery provider reported an error');
    throw error;
  }
}
export async function verifyMessagingSubscription(store:Store,key:string,params:URLSearchParams) {
  const provider=await one(store,"SELECT config FROM communication_providers WHERE id=$1 AND driver='meta_whatsapp'",[key]);
  const secret=provider?.config.verifyRef?await credentialValue(store,provider.config.verifyRef):undefined;
  const challenge=params.get('hub.challenge');
  if(!secret||!challenge||challenge.length>256||params.get('hub.mode')!=='subscribe'||!same(secret,params.get('hub.verify_token')||''))throw new ForbiddenException();
  return challenge;
}
async function saveReceipt(db:Database,key:string,external:string,state:string) {
  await db.query(`UPDATE communication_deliveries SET state=$3,updated_at=now() WHERE provider_id=$1 AND external_id=$2
    AND (state NOT IN ('delivered','bounced','undeliverable') OR state='delivered' AND $3='bounced')`,[key,external,state]);
}
export async function communicationWebhook(store:Store,key:string,req:Request) {
  const provider=await one(store,'SELECT * FROM communication_providers WHERE id=$1',[key]);
  if(!provider)throw new NotFoundException();
  const payload=req.body as Record<string,unknown>;
  let external:string,state:string;
  if(provider.driver==='meta_whatsapp'){
    const secret=await credentialValue(store,provider.config.webhookRef);
    if(!secret||!req.rawBody||!same(header(req,'x-hub-signature-256')||'','sha256='+createHmac('sha256',secret).update(req.rawBody).digest('hex')))throw new ForbiddenException();
    const change=z.object({value:z.object({metadata:z.object({phone_number_id:z.string()}).optional(),
      statuses:z.array(z.object({id:z.string(),status:z.string()})).optional()})});
    const event=z.object({entry:z.array(z.object({changes:z.array(change)}))}).parse(payload);
    for(const entry of event.entry)for(const {value} of entry.changes){
      if(value.metadata?.phone_number_id!==provider.config.account)continue;
      for(const receipt of value.statuses||[]){
        const mapped=({read:'delivered',delivered:'delivered',failed:'undeliverable',sent:'accepted'} as Record<string,string>)[receipt.status];
        if(mapped)await saveReceipt(store,key,receipt.id,mapped);
      }
    }
    return {ok:true};
  } else if(provider.driver==='custom_http'){
    const timestamp=header(req,'x-event-timestamp')||'';
    const secret=await credentialValue(store,provider.config.webhookRef);
    if(!secret||!req.rawBody||!/^\d{10}$/.test(timestamp)||Math.abs(Date.now()/1000-Number(timestamp))>300||
      !same(header(req,'x-event-signature')||'',webhookSignature(secret,timestamp,req.rawBody.toString())))throw new ForbiddenException();
    const receipt=z.object({id:z.string().min(1).max(256),status:z.enum(['accepted','delivered','bounced','undeliverable'])}).parse(payload);
    external=receipt.id;state=receipt.status;
  } else if(['twilio','twilio_whatsapp'].includes(provider.driver)) {
    const secret=await credentialValue(store,provider.credential_ref);
    const uri=root()+'/api/v1/communications/webhook/'+key;
    const fields=Object.keys(payload||{}).sort().map(field=>field+String(payload[field])).join('');
    const signature=secret?createHmac('sha1',secret).update(uri+fields).digest('base64'):'';
    if(!signature||!same(header(req,'x-twilio-signature')||'',signature))throw new ForbiddenException();
    external=String(payload.MessageSid||'');
    state=payload.MessageStatus==='delivered'?'delivered':['failed','undelivered'].includes(String(payload.MessageStatus))?'undeliverable':'accepted';
  } else if(provider.driver==='postmark'){
    await requireMailWebhook(store,provider,req);
    external=String(payload.MessageID||'');
    state=payload.RecordType==='Delivery'?'delivered':payload.RecordType==='Bounce'?'bounced':'accepted';
  } else throw new NotFoundException();
  if(!external)throw new BadRequestException('Delivery reference is required.');
  await saveReceipt(store,key,external,state);
  return {ok:true};
}
export async function requireMailWebhook(db:Database,provider:Row,req:Request) {
  const secret=await credentialValue(db,provider.config.webhookRef);
  const expected=secret?'Basic '+Buffer.from('schoolops:'+secret).toString('base64'):'';
  if(!secret||!same(header(req,'authorization')||'',expected))throw new ForbiddenException();
}
