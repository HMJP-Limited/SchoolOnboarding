import { createHmac } from 'node:crypto';
import { id, json, type Database, type Row } from './db';
import { schoolStatus } from './policy';

export async function audit(db: Database, actor: string, kind: string, detail: string, country: string|null=null, tenant: string|null=null) {
  await db.query('INSERT INTO audit(id,country,tenant_id,actor,kind,detail) VALUES($1,$2,$3,$4,$5,$6)',[id(),country,tenant,actor,kind,detail]);
}
export async function job(db: Database, kind: string, key: string, payload: object, country: string|null=null) {
  if(kind==='webhook'){
    const event=payload as {deploymentId:string;type:string};
    await db.query(`WITH targets AS (
      SELECT NULL::text AS endpoint,d.webhook_url AS url FROM deployments d WHERE d.id=$4 AND d.country=$1
      UNION ALL SELECT e.id,e.url FROM (SELECT id,url,topics,deployment_id FROM webhook_endpoints WHERE deployment_id=$4 AND retired_at IS NULL FOR SHARE) e JOIN deployments d ON d.id=e.deployment_id
        WHERE d.id=$4 AND d.country=$1 AND $5::text<>'integration.test' AND (e.topics ? '*' OR e.topics ? $5::text))
      INSERT INTO jobs(id,country,kind,key,payload,webhook_endpoint,webhook_destination)
      SELECT gen_random_uuid()::text,$1,'webhook',$2||coalesce(':'||endpoint,''),$3::jsonb,endpoint,coalesce(url,'') FROM targets ON CONFLICT(key) DO NOTHING`,
      [country,key,json(payload),event.deploymentId,event.type]);
    return;
  }
  await db.query('INSERT INTO jobs(id,country,kind,key,payload) VALUES($1,$2,$3,$4,$5) ON CONFLICT(key) DO NOTHING',[id(),country,kind,key,json(payload)]);
}
export async function changed(db: Database, tenantId: string, kind: string) {
  const tenant=(await db.query('UPDATE tenants SET revision=revision+1 WHERE id=$1 RETURNING *',[tenantId])).rows[0];
  if (!tenant) return;
  const payload = {
    id:id(), type:kind, at:new Date().toISOString(), tenantId:tenant.id, schoolCode:tenant.school_code, country:tenant.country,
    deploymentId:tenant.deployment_id, educationSector:tenant.education_sector, revision:tenant.revision, status:schoolStatus(tenant),
  };
  if (tenant.deployment_id) await job(db,'webhook',tenant.id+':'+tenant.revision,payload,tenant.country);
}
export function webhookSignature(secret: string, timestamp: string, body: string) {
  return createHmac('sha256',secret).update(timestamp+'.'+body).digest('hex');
}
export async function notify(db: Database, key: string, to: string, subject: string, body: string, country: string, extra: {replyTo?:string;registrationCaseId?:string} = {}) {
  await job(db,'email',key,{to,subject,body,...extra},country);
}
export function safeJob(row: Row) {
  return {id:row.id,country:row.country,kind:row.kind,state:row.state,attempts:row.attempts,available_at:row.available_at,
    topic:row.kind==='webhook'?row.payload?.type:row.kind==='email'?row.payload?.subject:row.key.split(':')[0]};
}
