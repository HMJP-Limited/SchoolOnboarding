import {outboundEndpoint} from './webhooks';
import { randomBytes } from 'node:crypto';
import { BadRequestException, ConflictException, ForbiddenException, NotFoundException, UnauthorizedException } from '@nestjs/common';
import { z } from 'zod';
import { demo,id,one,type Store,type Row,type Database } from './db';
import { header,type Request } from './auth';
import { allowedHost } from './operations';
import { credentialValue } from './credentials';
import { audit,job,webhookSignature } from './events';
import { digest,requireRole,same,type Actor } from './policy';
import { hostingCatalog,operatorScope } from './hosting';

export const deploymentScopes=['tenant:read','readiness:write','counts:write','events:write'] as const;
export const issueCredentialSchema=z.object({
  label:z.string().trim().min(1).max(120),scopes:z.array(z.enum(deploymentScopes)).min(1).max(deploymentScopes.length),
  expiresInDays:z.number().int().min(1).max(365),
});
type Scope=typeof deploymentScopes[number];

export async function authenticateDeployment(req:Request,store:Database,assigned:Row|undefined,scope?:Scope) {
  const value=header(req,'authorization');
  if(!value?.startsWith('Bearer '))throw new UnauthorizedException('Provide a deployment bearer credential.');
  if(!assigned)throw new ForbiddenException('Service cannot access this tenant.');
  const token=value.slice(7);
  if(token.startsWith('sms1.')){
    if(token.length>180)throw new ForbiddenException('Invalid service credential.');
    const credential=await one(store,`SELECT * FROM deployment_credentials WHERE deployment_id=$1 AND token_hash=$2 AND revoked_at IS NULL
      AND expires_at>now()`,[assigned.id,digest(token)]);
    if(!credential||scope&&!credential.scopes.includes(scope))throw new ForbiddenException('Service credential lacks this deployment or scope.');
    await store.query(`UPDATE deployment_credentials SET last_used_at=now() WHERE id=$1
      AND (last_used_at IS NULL OR last_used_at<now()-interval '1 minute')`,[credential.id]);
    return credential.scopes as Scope[];
  }
  const legacy=await credentialValue(store,assigned.credential_ref);
  if(!legacy||!same(digest(token),digest(legacy)))throw new ForbiddenException('Service cannot access this tenant.');
  return [...deploymentScopes];
}
export async function deploymentIdentity(store:Store,req:Request,key:string) {
  const assigned=await one(store,'SELECT * FROM deployments WHERE id=$1',[key]);
  const scopes=await authenticateDeployment(req,store,assigned);
  return {deploymentId:assigned!.id,country:assigned!.country,educationSector:assigned!.education_sector,scopes,version:'v1'};
}
async function deploymentAccess(db:Database,actor:Actor,key:string,manage=false) {
  const assigned=await one(db,'SELECT * FROM deployments WHERE id=$1',[key]);
  if(!assigned)throw new NotFoundException('Deployment not found.');
  requireRole(actor,manage?[]:['ops','support','finance'],assigned.country);
  return assigned;
}
export async function issueDeploymentCredential(store:Store,actor:Actor,key:string,input:z.infer<typeof issueCredentialSchema>) {
  return store.transaction(async db=>{
    const placement=await deploymentAccess(db,actor,key,true);
    const credentialId=id();
    const value='sms1.'+credentialId+'.'+randomBytes(32).toString('base64url');
    const scopes=[...new Set(input.scopes)];
    const result=await db.query(`INSERT INTO deployment_credentials(id,deployment_id,label,token_hash,scopes,expires_at)
      VALUES($1,$2,$3,$4,$5,now()+($6::int*interval '1 day')) RETURNING id,label,scopes,expires_at`,
      [credentialId,key,input.label,digest(value),scopes,input.expiresInDays]);
    await audit(db,actor.email,'integration.credential.issued',input.label,placement.country);
    return {...result.rows[0],id:credentialId,token:value};
  });
}
export async function revokeDeploymentCredential(store:Store,actor:Actor,key:string,credentialId:string) {
  return store.transaction(async db=>{
    const placement=await deploymentAccess(db,actor,key,true);
    const result=await db.query(`UPDATE deployment_credentials SET revoked_at=COALESCE(revoked_at,now())
      WHERE id=$1 AND deployment_id=$2 RETURNING label`,[credentialId,key]);
    if(!result.rows.length)throw new NotFoundException('Credential not found.');
    await audit(db,actor.email,'integration.credential.revoked',result.rows[0].label,placement.country);
    return {ok:true};
  });
}

export const deliveryFilters=z.object({
  country:z.string().regex(/^[A-Z]{2}$/).optional(),state:z.enum(['pending','running','delivered','failed','cancelled']).optional(),
  deployment:z.string().max(120).optional(),endpoint:z.string().max(180).optional(),q:z.string().trim().max(120).optional(),offset:z.coerce.number().int().min(0).max(100000).default(0),
});
export async function integrationOverview(store:Store,actor:Actor,filter:z.infer<typeof deliveryFilters>) {
  const scope=operatorScope(actor);
  if(filter.country&&!scope.global&&!scope.countries.includes(filter.country))throw new ForbiddenException('Country is outside your scope.');
  const parameters=[scope.global,scope.countries,filter.country||null,filter.deployment||null,filter.endpoint||null,filter.q||''];
  const condition=`j.kind='webhook' AND ($1::boolean OR j.country=ANY($2::text[]))
    AND ($3::text IS NULL OR j.country=$3) AND ($4::text IS NULL OR j.payload->>'deploymentId'=$4)
    AND ($5::text IS NULL OR coalesce(j.webhook_endpoint,'primary:'||(j.payload->>'deploymentId'))=$5)
    AND ($6='' OR j.payload->>'id'=$6 OR j.payload->>'type' ILIKE '%'||$6||'%')`;
  const [catalog,events,totals,credentials]=await Promise.all([
    hostingCatalog(store,actor),
    store.query(`SELECT j.id,j.country,j.state,j.attempts,j.available_at,coalesce(j.webhook_endpoint,'primary:'||(j.payload->>'deploymentId')) AS endpoint,j.payload->>'type' AS topic,
      j.payload->>'id' AS event_id,j.payload->>'deploymentId' AS deployment_id, latest.created_at AS last_attempt_at,
      latest.http_status,latest.duration_ms,latest.state AS outcome
      FROM jobs j LEFT JOIN LATERAL (SELECT created_at,http_status,duration_ms,state FROM integration_attempts a
        WHERE a.job_id=j.id ORDER BY a.created_at DESC LIMIT 1) latest ON true
      WHERE ${condition} AND ($7::text IS NULL OR j.state=$7)
      ORDER BY COALESCE(latest.created_at,j.available_at) DESC,j.id LIMIT 26 OFFSET $8`,[...parameters,filter.state||null,filter.offset]),
    store.query(`SELECT j.state,COUNT(*)::int AS total FROM jobs j WHERE ${condition} GROUP BY j.state`,parameters),
    scope.owner&&filter.deployment?store.query(`SELECT id,label,scopes,issued_at,expires_at,last_used_at,revoked_at
      FROM deployment_credentials WHERE deployment_id=$1 ORDER BY issued_at DESC LIMIT 100`,[filter.deployment]):Promise.resolve({rows:[]}),
  ]);
  return {placements:catalog.placements.filter(row=>!filter.country||row.country===filter.country),deliveries:events.rows.slice(0,25),
    hasMore:events.rows.length>25,totals:Object.fromEntries(totals.rows.map(row=>[row.state,row.total])),credentials:credentials.rows};
}
export async function deliveryHistory(store:Store,actor:Actor,key:string) {
  const row=await one(store,`SELECT id,country,payload,available_at,webhook_destination,coalesce(webhook_endpoint,'primary:'||(payload->>'deploymentId')) AS endpoint,payload->>'deploymentId' AS deployment_id,payload->>'type' AS topic,state
    FROM jobs WHERE id=$1 AND kind='webhook'`,[key]);
  if(!row)throw new NotFoundException('Delivery not found.');
  requireRole(actor,['ops','support','finance'],row.country);
  const attempts=await store.query(`SELECT id,attempt,state,http_status,duration_ms,detail,created_at FROM integration_attempts
    WHERE job_id=$1 ORDER BY created_at DESC LIMIT 50`,[key]);
  return {event:row,attempts:attempts.rows};
}
export async function queueTestWebhook(store:Store,actor:Actor,key:string) {
  return store.transaction(async db=>{
    const placement=await deploymentAccess(db,actor,key,true);
    await db.query('SELECT id FROM deployments WHERE id=$1 FOR UPDATE',[key]);
    if(!placement.webhook_url&&!demo)throw new BadRequestException('Configure a webhook URL before testing delivery.');
    if(await one(db,`SELECT id FROM jobs WHERE kind='webhook' AND payload->>'deploymentId'=$1
      AND payload->>'type'='integration.test' AND available_at>now()-interval '15 seconds'`,[key]))throw new ConflictException('A connection test was just queued.');
    const event=id();
    await job(db,'webhook','integration-test:'+event,{id:event,type:'integration.test',at:new Date().toISOString(),deploymentId:key,educationSector:placement.education_sector,country:placement.country},placement.country);
    await audit(db,actor.email,'integration.test.queued',placement.label,placement.country);
    return {id:event};
  });
}
export async function replayDelivery(store:Store,actor:Actor,key:string) {
  return store.transaction(async db=>{
    const delivery=await one(db,"SELECT country,webhook_endpoint FROM jobs WHERE id=$1 AND kind='webhook'",[key]);if(!delivery)throw new NotFoundException('Delivery not found.');
    requireRole(actor,['ops'],delivery.country);
    if(delivery.webhook_endpoint&&(await one(db,'SELECT retired_at FROM webhook_endpoints WHERE id=$1 FOR SHARE',[delivery.webhook_endpoint]))?.retired_at)throw new ConflictException('This subscription has been retired.');
    const current=await one(db,"SELECT * FROM jobs WHERE id=$1 AND kind='webhook' FOR UPDATE",[key]);
    if(!current)throw new NotFoundException('Delivery not found.');
    if(!['failed','delivered'].includes(current.state))throw new ConflictException('This delivery is already queued or in progress.');
    await db.query("UPDATE jobs SET state='pending',attempts=0,claimed_at=NULL,available_at=now(),error=NULL WHERE id=$1",[key]);
    await audit(db,actor.email,'integration.delivery.replayed',current.payload.type,current.country);
    return {ok:true};
  });
}
export async function deliverIntegrationWebhook(store:Store,row:Row) {
  const start=Date.now();
  const delivery=id(), deploymentId=String(row.payload.deploymentId||'');
  const assigned=await outboundEndpoint(store,row);
  if(assigned?.paused)throw new PausedDelivery();
  let status:number|null=null;
  let state='failed',detail='Delivery failed';
  try{
    if(row.webhook_destination!=null&&row.webhook_destination!==(assigned?.webhook_url||''))throw new PermanentDelivery('Webhook endpoint has changed since this event was queued');
    if(!assigned?.webhook_url){
      if(!demo)throw new Error('Webhook endpoint is not configured');
      state='simulated';detail='Simulated in demo';
      return;
    }
    const secret=await credentialValue(store,assigned.signing_ref);
    if(!secret||!allowedHost(assigned.webhook_url))throw new Error('Webhook host or signing credential is unavailable');
    const timestamp=String(Math.floor(Date.now()/1000)),body=JSON.stringify(row.payload);
    const previous=assigned.previous_ref&&Date.parse(assigned.previous_until)>Date.now()?await credentialValue(store,assigned.previous_ref):null;
    const response=await fetch(assigned.webhook_url,{method:'POST',body,redirect:'error',signal:AbortSignal.timeout(10_000),
      headers:{'content-type':'application/json','x-event-id':row.payload.id,'x-event-timestamp':timestamp,
        'x-event-signature':webhookSignature(secret,timestamp,body),...(previous?{'x-event-signature-previous':webhookSignature(previous,timestamp,body)}:{}),'x-delivery-id':delivery,'x-event-version':'1'}});
    status=response.status;
    await response.body?.cancel();
    if(!response.ok){
      const message='Webhook returned HTTP '+status;
      if(status>=400&&status<500&&![408,409,425,429].includes(status))throw new PermanentDelivery(message);
      const retry=response.headers.get('retry-after');
      const seconds=retry?(/^\d+$/.test(retry)?Number(retry):(Date.parse(retry)-Date.now())/1000):0;
      throw new RetryDelivery(message,Number.isFinite(seconds)?Math.max(0,Math.min(86400,Math.ceil(seconds))):0);
    }
    state='delivered';detail='Endpoint accepted the event';
  }catch(error){
    detail=error instanceof Error&&/^Webhook (endpoint|host|returned)/.test(error.message)?error.message:'Endpoint request failed or timed out';
    if(error instanceof PermanentDelivery||error instanceof RetryDelivery)throw error;
    throw new Error(detail);
  }finally{
    await store.query(`INSERT INTO integration_attempts(id,job_id,country,deployment_id,attempt,state,http_status,duration_ms,detail)
      VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9)`,[delivery,row.id,row.country,deploymentId,row.attempts,state,status,Date.now()-start,detail]);
  }
}

export class PermanentDelivery extends Error {}
export class PausedDelivery extends Error {}
export class RetryDelivery extends Error {constructor(message:string,readonly seconds:number){super(message);}}
