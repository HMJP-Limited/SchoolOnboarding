import { createHmac } from 'node:crypto';
import { id, json, type Database, type Row } from './db';
import { schoolStatus } from './policy';

export async function audit(db: Database, actor: string, kind: string, detail: string, country: string|null=null, tenant: string|null=null) {
  await db.query('INSERT INTO audit(id,country,tenant_id,actor,kind,detail) VALUES($1,$2,$3,$4,$5,$6)',[id(),country,tenant,actor,kind,detail]);
}
export async function job(db: Database, kind: string, key: string, payload: object, country: string|null=null) {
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
