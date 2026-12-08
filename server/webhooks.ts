import {randomBytes} from 'node:crypto';
import {BadRequestException,ConflictException,NotFoundException} from '@nestjs/common';
import {z} from 'zod';
import {webhookTopics} from '../shared/webhook-topics';
import {id,json,one,type Database,type Row,type Store} from './db';
import {audit} from './events';
import {credentialValue,storeCredential} from './credentials';
import {operatorScope} from './hosting';
import {requireRole,type Actor} from './policy';
import {allowedHost} from './operations';

const topics=z.array(z.enum(['*',...webhookTopics])).min(1).max(webhookTopics.length).refine(a=>new Set(a).size===a.length&&(!a.includes('*')||a.length===1),'Select all events or individual events.');
const url=z.url().max(1800);
export const newEndpoint=z.object({deployment:z.string().min(1).max(150),name:z.string().trim().min(1).max(120),url,topics});
export const editEndpoint=z.object({name:newEndpoint.shape.name,url,topics,paused:z.boolean(),revision:z.number().int().nonnegative()});
export const rotateInput=z.object({revision:z.number().int().nonnegative()});
export const endpointFilter=z.object({country:z.string().regex(/^[A-Z]{2}$/).optional()});
const primary=(key:string)=>key.startsWith('primary:');
const secret=()=>randomBytes(32).toString('base64url');
function checkUrl(value:string){
  const target=new URL(value);
  if(target.protocol!=='https:'||target.search||target.hash||!allowedHost(value))throw new BadRequestException('Use an HTTPS URL on an approved integration host, without credentials, query parameters or fragments.');
}
async function load(db:Database,actor:Actor,key:string,manage:boolean){
  const r=primary(key)?await one(db,`SELECT id AS deployment_id,country,education_sector,label,webhook_url AS url,webhook_paused AS paused,
    signing_ref,webhook_previous_ref AS previous_ref,webhook_previous_until AS previous_until,webhook_revision AS revision FROM deployments WHERE id=$1`+(manage?' FOR UPDATE':''),[key.slice(8)]):
    await one(db,'SELECT e.*,d.country,d.education_sector FROM webhook_endpoints e JOIN deployments d ON d.id=e.deployment_id WHERE e.id=$1'+(manage?' FOR UPDATE OF e':''),[key]);
  if(!r)throw new NotFoundException('Webhook endpoint not found.');
  requireRole(actor,manage?[]:['ops','support','finance'],r.country);return r;
}
export async function webhookDesk(db:Database,actor:Actor,filter:z.infer<typeof endpointFilter>){
  const scope=operatorScope(actor);
  if(filter.country)requireRole(actor,['ops','support','finance'],filter.country);
  const args=[scope.global,scope.countries,filter.country||null];
  const rows=await db.query(`WITH endpoints AS (
    SELECT 'primary:'||id AS id,id AS deployment,country,education_sector,label AS name,webhook_url AS url,webhook_paused AS paused,
      '["*"]'::jsonb AS topics,webhook_revision AS revision,webhook_previous_until AS overlap_until,true AS primary_endpoint,NULL::timestamptz AS retired_at FROM deployments
    UNION ALL SELECT e.id,d.id,d.country,d.education_sector,e.label,e.url,e.paused,e.topics,e.revision,e.previous_until,false,e.retired_at
      FROM webhook_endpoints e JOIN deployments d ON d.id=e.deployment_id
  ), counts AS (SELECT coalesce(webhook_endpoint,'primary:'||(payload->>'deploymentId')) AS endpoint,
    count(*) FILTER(WHERE state='pending')::int queued,count(*) FILTER(WHERE state='failed')::int failed,count(*) FILTER(WHERE state='delivered')::int delivered
    FROM jobs WHERE kind='webhook' AND ($1::boolean OR country=ANY($2::text[])) AND ($3::text IS NULL OR country=$3) GROUP BY 1)
    SELECT e.*,coalesce(c.queued,0) queued,coalesce(c.failed,0) failed,coalesce(c.delivered,0) delivered FROM endpoints e LEFT JOIN counts c ON c.endpoint=e.id
    WHERE ($1::boolean OR e.country=ANY($2::text[])) AND ($3::text IS NULL OR e.country=$3) ORDER BY country,education_sector,primary_endpoint DESC,name`,args);
  return {endpoints:rows.rows,topics:webhookTopics,manage:scope.owner};
}
export async function createEndpoint(store:Store,actor:Actor,v:z.infer<typeof newEndpoint>){
  requireRole(actor,[]);checkUrl(v.url);
  return store.transaction(async db=>{
    const d=await load(db,actor,'primary:'+v.deployment,true);
    const count=await one(db,'SELECT count(*)::int AS total FROM webhook_endpoints WHERE deployment_id=$1 AND retired_at IS NULL',[v.deployment]);
    if(count!.total>=25)throw new BadRequestException('A deployment supports up to 25 subscriptions.');
    if(d.url===v.url||await one(db,'SELECT id FROM webhook_endpoints WHERE deployment_id=$1 AND url=$2 AND retired_at IS NULL',[v.deployment,v.url]))throw new ConflictException('Destination already configured for this deployment.');
    const key=id(),value=secret();
    await db.query('INSERT INTO webhook_endpoints(id,deployment_id,label,url,topics,signing_ref) VALUES($1,$2,$3,$4,$5,$6)',[key,v.deployment,v.name,v.url,json(v.topics),await storeCredential(db,value)]);
    await audit(db,actor.email,'webhook.endpoint_created',key+' · '+v.name,d.country);
    return {id:key,secret:value};
  });
}
export async function changeEndpoint(store:Store,actor:Actor,key:string,action:'edit'|'rotate'|'test'|'retire',raw:unknown){
  return store.transaction(async db=>{
    const d=await load(db,actor,key,true);
    if(d.retired_at)throw new ConflictException('This endpoint has been retired.');
    if(action==='test'){
      if(!d.url||d.paused)throw new ConflictException('Configure and enable this endpoint before testing.');
      const recent=await one(db,`SELECT id FROM jobs WHERE kind='webhook' AND coalesce(webhook_endpoint,'primary:'||(payload->>'deploymentId'))=$1 AND payload->>'type'='integration.test' AND (payload->>'at')::timestamptz>now()-interval '15 seconds'`,[key]);
      if(recent)throw new ConflictException('A test event was just queued.');
      const event=id();
      const payload={id:event,type:'integration.test',at:new Date().toISOString(),country:d.country,deploymentId:d.deployment_id,educationSector:d.education_sector};
      await db.query("INSERT INTO jobs(id,country,kind,key,payload,webhook_endpoint,webhook_destination) VALUES($1,$2,'webhook',$3,$4,$5,$6)",[id(),d.country,'integration-test:'+event,json(payload),primary(key)?null:key,d.url]);
      await audit(db,actor.email,'webhook.test_queued',key,d.country);return {id:event};
    }
    const rev=rotateInput.parse(raw).revision;if(rev!==d.revision)throw new ConflictException('Endpoint changed. Reload before continuing.');
    if(action==='retire'){
      if(primary(key)||!d.paused)throw new ConflictException('Pause an additional subscription before retiring it.');
      const running=await one(db,"SELECT id FROM jobs WHERE webhook_endpoint=$1 AND state='running' AND claimed_at>now()-interval '2 minutes' LIMIT 1",[key]);
      if(running)throw new ConflictException('A delivery is finishing. Retry retirement after it completes.');
      await db.query("UPDATE webhook_endpoints SET retired_at=now(),revision=revision+1,updated_at=now() WHERE id=$1",[key]);
      await db.query("UPDATE jobs SET state='cancelled',error='Endpoint retired',claimed_at=NULL WHERE webhook_endpoint=$1 AND state IN ('running','pending')",[key]);
      await audit(db,actor.email,'webhook.endpoint_retired',key,d.country);
      return {ok:true};
    }
    if(action==='edit'){
      const v=editEndpoint.parse(raw);checkUrl(v.url);
      let issued:string|undefined;
      if(primary(key)){
        if(v.topics.length!==1||v.topics[0]!=='*')throw new BadRequestException('The primary SIS endpoint receives all tenant events.');
        if(await one(db,'SELECT id FROM webhook_endpoints WHERE deployment_id=$1 AND url=$2 AND retired_at IS NULL',[d.deployment_id,v.url]))throw new ConflictException('This destination already has a subscription.');
        const moved=!!d.url&&d.url!==v.url;
        if(moved||!await credentialValue(db,d.signing_ref))issued=secret();
        await db.query(`UPDATE deployments SET webhook_url=$2,webhook_paused=$3,webhook_revision=webhook_revision+1,
          signing_ref=coalesce($4,signing_ref),webhook_previous_ref=CASE WHEN $5 THEN NULL ELSE webhook_previous_ref END,
          webhook_previous_until=CASE WHEN $5 THEN NULL ELSE webhook_previous_until END WHERE id=$1`,
          [d.deployment_id,v.url,v.paused,issued?await storeCredential(db,issued):null,moved]);
      }else{
        if(d.url!==v.url)throw new BadRequestException('Create a new subscription for a different destination, then pause the previous subscription.');
        await db.query('UPDATE webhook_endpoints SET label=$2,topics=$3,paused=$4,revision=revision+1,updated_at=now() WHERE id=$1',[key,v.name,json(v.topics),v.paused]);
      }
      await audit(db,actor.email,'webhook.endpoint_updated',key+(v.paused?' · paused':' · enabled'),d.country);return {ok:true,...issued?{secret:issued}:{}};
    }
    if(d.previous_ref&&new Date(d.previous_until).getTime()>Date.now())throw new ConflictException('The previous key is still in its 24-hour rotation window.');
    const value=secret(),ref=await storeCredential(db,value);
    if(primary(key))await db.query("UPDATE deployments SET webhook_previous_ref=signing_ref,webhook_previous_until=now()+interval '24 hours',signing_ref=$2,webhook_revision=webhook_revision+1 WHERE id=$1",[d.deployment_id,ref]);
    else await db.query("UPDATE webhook_endpoints SET previous_ref=signing_ref,previous_until=now()+interval '24 hours',signing_ref=$2,revision=revision+1,updated_at=now() WHERE id=$1",[key,ref]);
    await audit(db,actor.email,'webhook.secret_rotated',key,d.country);return {id:key,secret:value};
  });
}
export async function outboundEndpoint(db:Database,row:Row){
  return row.webhook_endpoint?one(db,`SELECT e.url AS webhook_url,e.signing_ref,e.previous_ref,e.previous_until,e.paused FROM webhook_endpoints e
    JOIN deployments d ON d.id=e.deployment_id WHERE e.id=$1 AND d.id=$2 AND d.country=$3`,[row.webhook_endpoint,row.payload.deploymentId,row.country]):
    one(db,'SELECT webhook_url,signing_ref,webhook_previous_ref AS previous_ref,webhook_previous_until AS previous_until,webhook_paused AS paused FROM deployments WHERE id=$1 AND country=$2',[row.payload.deploymentId,row.country]);
}
