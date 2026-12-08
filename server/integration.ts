import { ConflictException, ForbiddenException, NotFoundException } from '@nestjs/common';
import { z } from 'zod';
import { one, type Database, type Store, type Row } from './db';
import { evaluateAccess, modules, same, schoolStatus } from './policy';
import { header, type Request } from './auth';
import { audit, changed, webhookSignature } from './events';
import { authenticateDeployment } from './integration-operations';
import { credentialValue } from './credentials';

const moduleSchema=z.enum(modules);
const countSchema=z.object({count:z.number().int().min(0).max(1_000_000),period:z.iso.date(),revision:z.number().int().positive().max(2_000_000_000),observedAt:z.iso.datetime({offset:true})});
export async function integration(req:Request,store:Store,tenantId:string,action:string):Promise<Row> {
  return store.transaction(db=>handleIntegration(req,db,tenantId,action));
}
async function handleIntegration(req:Request,db:Database,tenantId:string,action:string):Promise<Row>{
  const lock=action==='snapshot'||action==='access-check'?'FOR SHARE':'FOR UPDATE';
  const tenant=await one(db,'SELECT * FROM tenants WHERE id=$1 '+lock,[tenantId]);
  if(!tenant)throw new NotFoundException('School not found.');
  const assigned=await one(db,'SELECT * FROM deployments WHERE id=$1 AND country=$2',[tenant.deployment_id,tenant.country]);
  const scope=action==='readiness'?'readiness:write':action.startsWith('student-counts')?'counts:write':'tenant:read';
  await authenticateDeployment(req,db,assigned,scope);
  if(req.method==='GET' && action==='snapshot') {
    const campuses=(await db.query('SELECT id,name FROM campuses WHERE tenant_id=$1 ORDER BY id',[tenant.id])).rows;
    const grants=(await db.query('SELECT module,readiness,enabled FROM grants WHERE tenant_id=$1 ORDER BY module',[tenant.id])).rows;
    return {id:tenant.id,name:tenant.name,country:tenant.country,educationSector:tenant.education_sector,institutionType:tenant.profile.type,status:schoolStatus(tenant),revision:tenant.revision,deploymentId:assigned!.id,campuses,grants};
  }
  if(req.method!=='POST') throw new NotFoundException();
  if(action==='access-check') {
    const input=z.object({module:moduleSchema,campusId:z.string().max(150).optional()}).parse(req.body);
    if(input.campusId && !await one(db,'SELECT id FROM campuses WHERE id=$1 AND tenant_id=$2',[input.campusId,tenant.id])) throw new ForbiddenException('Campus is outside this tenant.');
    const grant=await one(db,'SELECT * FROM grants WHERE tenant_id=$1 AND module=$2',[tenant.id,input.module]);
    const policy=(await one(db,"SELECT value FROM controls WHERE key='outage'"))?.value||'short';
    return evaluateAccess(tenant,grant,policy);
  }
  if(action==='readiness') {
    const input=z.object({module:moduleSchema,state:z.enum(['pending','ready','failed']),revision:z.number().int().positive().max(2_000_000_000)}).parse(req.body);
    const result=await db.query(`UPDATE grants SET readiness=$3,provision_revision=$4 WHERE tenant_id=$1 AND module=$2 AND provision_revision<$4 RETURNING module`,
      [tenant.id,input.module,input.state,input.revision]);
    if(result.rows.length) {
      await changed(db,tenant.id,'tenant.provisioning.changed');
      await audit(db,assigned!.id,'module.'+input.state,tenant.name+' · '+input.module,tenant.country,tenant.id);
    }
    return {applied:Boolean(result.rows.length)};
  }
  if(action==='student-counts' || action==='student-counts-webhook') {
    if(action.endsWith('webhook')) {
      const timestamp=header(req,'x-event-timestamp')||'';
      const secret=await credentialValue(db,assigned!.signing_ref);
      const now=Math.floor(Date.now()/1000);
      if(!secret || !req.rawBody || !/^\d+$/.test(timestamp) || Math.abs(now-Number(timestamp))>300 ||
        !same(header(req,'x-event-signature')||'',webhookSignature(secret,timestamp,req.rawBody.toString()))) throw new ForbiddenException('Invalid event signature.');
    }
    const input=countSchema.parse(req.body);
    if(!await one(db,`SELECT module FROM grants WHERE tenant_id=$1 AND enabled=true AND module='SIS'`,[tenant.id])) throw new ForbiddenException('SIS entitlement is required to report counts.');
    const previous=await one(db,'SELECT * FROM student_counts WHERE tenant_id=$1 AND period=$2 ORDER BY revision DESC LIMIT 1',[tenant.id,input.period]);
    if(previous && previous.revision>=input.revision) {
      if(previous.revision===input.revision && (previous.count!==input.count || previous.source!=='sis')) throw new ConflictException('This revision already contains different values.');
      return {applied:false,revision:previous.revision};
    }
    await db.query('INSERT INTO student_counts VALUES($1,$2,$3,$4,$5,\'sis\',$6,true)',[tenant.id,tenant.country,input.period,input.revision,input.count,input.observedAt]);
    await audit(db,assigned!.id,'count.reported',tenant.name+' · '+input.period,tenant.country,tenant.id);
    return {applied:true,revision:input.revision};
  }
  throw new NotFoundException();
}
