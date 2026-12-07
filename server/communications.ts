import nodemailer from 'nodemailer';
import { createHmac } from 'node:crypto';
import { BadGatewayException, BadRequestException, ConflictException, ForbiddenException, NotFoundException } from '@nestjs/common';
import { z } from 'zod';
import { demo,id,json,one,type Database,type Row,type Store } from './db';
import { audit,job } from './events';
import { countryCode,requireRole,same,secretRef,type Actor } from './policy';
import { credentialValue,storeCredential } from './credentials';
import { header,type Request } from './auth';
import { settings } from './settings';

const phone=z.string().regex(/^\+[1-9]\d{6,14}$/);
const address=z.union([z.email(),phone]);
const optionalEmail=z.union([z.email(),z.literal('')]).default('');
export const providerSchema=z.object({
  id:z.string().uuid().optional(),country:z.union([z.string().regex(countryCode),z.literal('')]),
  channel:z.enum(['email','text']),driver:z.enum(['smtp','postmark','twilio']),
  name:z.string().trim().min(1).max(90),mode:z.enum(['test','live']),priority:z.number().int().min(0).max(999),
  enabled:z.boolean(),sender:z.string().trim().max(160),replyTo:optionalEmail,
  account:z.string().trim().max(100).default(''),environmentRef:z.string().regex(secretRef).or(z.literal('')).default(''),
  credential:z.string().max(2000).default(''),webhookSecret:z.string().max(2000).default(''),
  testRecipient:address.or(z.literal('')).default(''),
}).superRefine((p,ctx)=>{
  const issue=(message:string)=>ctx.addIssue({code:'custom',message});
  if(p.channel==='email' && (!['smtp','postmark'].includes(p.driver)||!z.email().safeParse(p.sender).success))issue('An email provider needs a valid sender address.');
  if(p.channel==='text' && (p.driver!=='twilio'||!/^AC[a-f0-9]{32}$/i.test(p.account)||!phone.safeParse(p.sender).success))issue('Twilio needs an account SID and E.164 sender number.');
  if(p.mode==='test'&&p.enabled&&(!p.testRecipient||!(p.channel==='email'?z.email():phone).safeParse(p.testRecipient).success))issue('An enabled test provider needs an allowlisted test recipient.');
});
export async function saveProvider(store:Store,operator:Actor,input:z.infer<typeof providerSchema>) {
  requireRole(operator,[]);
  return store.transaction(async db=>{
    if(input.country&&!await one(db,'SELECT code FROM countries WHERE code=$1',[input.country]))throw new BadRequestException('Unknown country.');
    const previous=input.id?await one(db,'SELECT * FROM communication_providers WHERE id=$1 FOR UPDATE',[input.id]):undefined;
    if(input.id&&!previous)throw new NotFoundException('Provider not found.');
    if(previous&&['country','driver','channel','mode'].some(key=>previous[key]!==input[key as keyof typeof input]))throw new ConflictException('Create a separate profile for a different market, driver, channel, or environment.');
    const ref=input.credential?await storeCredential(db,input.credential):input.environmentRef||previous?.credential_ref||'';
    const key=input.id||id();
    if(input.enabled&&!demo&&!await credentialValue(db,ref))throw new BadRequestException('Configure provider credentials before enabling this profile.');
    const hook=input.webhookSecret?await storeCredential(db,input.webhookSecret):previous?.config.webhookRef||'';
    await db.query(`INSERT INTO communication_providers(id,country,channel,driver,name,mode,priority,enabled,config,credential_ref)
      VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) ON CONFLICT(id) DO UPDATE SET name=EXCLUDED.name,priority=EXCLUDED.priority,
      enabled=EXCLUDED.enabled,config=EXCLUDED.config,credential_ref=EXCLUDED.credential_ref,updated_at=now()`,
      [key,input.country,input.channel,input.driver,input.name,input.mode,input.priority,input.enabled,
        json({sender:input.sender,replyTo:input.replyTo,account:input.account,testRecipient:input.testRecipient,webhookRef:hook}),ref]);
    await audit(db,operator.email,'provider.updated',input.name,input.country||null);
    return {id:key};
  });
}
export async function listProviders(db:Database,actor:Actor) {
  requireRole(actor,[]);
  const rows=await db.query('SELECT * FROM communication_providers ORDER BY country,channel,priority,name');
  const deliveries=await db.query(`SELECT d.id,d.country,d.channel,d.external_id,d.state,d.updated_at,p.name FROM communication_deliveries d
    LEFT JOIN communication_providers p ON p.id=d.provider_id ORDER BY d.updated_at DESC LIMIT 100`);
  return {providers:rows.rows.map(({credential_ref,config,...row})=>({...row,config:{...config,webhookRef:undefined},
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
  if(demo) {await deliver('simulated');return;}
  try {
    if(p.providerId&&!provider)throw new Error('Provider no longer exists');
    const secret=provider?await credentialValue(store,provider.credential_ref):process.env.SMTP_URL;
    if(!secret)throw new Error('Provider credentials are unavailable');
    if(provider?.mode==='test'&&p.to!==provider.config.testRecipient)throw new Error('Sandbox recipient is outside its allowlist');
    const sender=provider?.config.sender||process.env.SMTP_FROM;
    if(!sender)throw new Error('Sender is unavailable');
    let external:string;
    if(channel==='email'&&(!provider||provider.driver==='smtp')){
      const options=new URL(secret);
      if(!['smtp:','smtps:'].includes(options.protocol))throw new Error('Set an SMTP connection URL');
      options.searchParams.set('connectionTimeout','10000');
      options.searchParams.set('greetingTimeout','10000');
      options.searchParams.set('socketTimeout','15000');
      const smtp=nodemailer.createTransport(options.toString());
      const response=await smtp.sendMail({from:sender,to:p.to,subject:p.subject,text:p.body,html:emailHtml(brand,p.body,root()),
        messageId:'<'+row.id+'@'+new URL(root()).hostname+'>',replyTo:p.replyTo||provider?.config.replyTo||undefined});
      external=response.messageId;
    } else if(provider?.driver==='postmark'){
      const res=await fetch('https://api.postmarkapp.com/email',{method:'POST',redirect:'error',signal:AbortSignal.timeout(10_000),
        headers:{'content-type':'application/json','X-Postmark-Server-Token':secret},
        body:JSON.stringify({From:sender,To:p.to,Subject:p.subject,TextBody:p.body,HtmlBody:emailHtml(brand,p.body,root()),
          ReplyTo:p.replyTo||provider.config.replyTo||undefined,Metadata:{delivery:row.id}})});
      const response=await res.json();
      if(!res.ok||response.ErrorCode!==0||!response.MessageID)throw new BadGatewayException('Postmark rejected delivery.');
      external=response.MessageID;
    } else if(provider?.driver==='twilio'){
      const target='https://api.twilio.com/2010-04-01/Accounts/'+provider.config.account+'/Messages.json';
      const res=await fetch(target,{method:'POST',redirect:'error',signal:AbortSignal.timeout(10_000),
        headers:{authorization:'Basic '+Buffer.from(provider.config.account+':'+secret).toString('base64')},
        body:new URLSearchParams({From:sender,To:p.to,Body:p.body,StatusCallback:root()+'/api/v1/communications/webhook/'+provider.id})});
      const response=await res.json();
      if(!res.ok||!response.sid)throw new BadGatewayException('Twilio rejected delivery.');
      external=response.sid;
    } else throw new Error('No transport for this channel');
    await deliver('accepted',external);
  } catch(error) {
    await deliver('retrying',null,'Delivery provider reported an error');
    throw error;
  }
}
export async function communicationWebhook(store:Store,key:string,req:Request) {
  const provider=await one(store,'SELECT * FROM communication_providers WHERE id=$1',[key]);
  if(!provider)throw new NotFoundException();
  const payload=req.body as Record<string,unknown>;
  let external:string,state:string;
  if(provider.driver==='twilio') {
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
  await store.query(`UPDATE communication_deliveries SET state=$3,updated_at=now() WHERE provider_id=$1 AND external_id=$2
    AND (state NOT IN ('delivered','bounced','undeliverable') OR state='delivered' AND $3='bounced')`,[key,external,state]);
  return {ok:true};
}
export async function requireMailWebhook(db:Database,provider:Row,req:Request) {
  const secret=await credentialValue(db,provider.config.webhookRef);
  const expected=secret?'Basic '+Buffer.from('schoolops:'+secret).toString('base64'):'';
  if(!secret||!same(header(req,'authorization')||'',expected))throw new ForbiddenException();
}
