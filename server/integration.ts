import { ConflictException, ForbiddenException, NotFoundException, UnauthorizedException } from '@nestjs/common';
import { z } from 'zod';
import { one, json, type Store, type Row } from './db';
import { digest, evaluateAccess, getTenant, modules, same, schoolStatus } from './policy';
import { header, type Request } from './auth';
import { audit, changed, webhookSignature } from './events';

const moduleSchema=z.enum(modules);
const countSchema=z.object({count:z.number().int().min(0).max(1_000_000),period:z.iso.date(),revision:z.number().int().positive().max(2_000_000_000),observedAt:z.iso.datetime({offset:true})});
async function deployment(req:Request,store:Store,tenant:Row) {
  const current=await one(store,'SELECT * FROM deployments WHERE id=$1 AND country=$2',[tenant.deployment_id,tenant.country]);
  const credential=current && process.env[current.credential_ref];
  const value=header(req,'authorization');
  if(!value?.startsWith('Bearer ')) throw new UnauthorizedException();
  if(!credential || !same(digest(value.slice(7)),digest(credential))) throw new ForbiddenException('Service cannot access this tenant.');
  return current!;
}

export async function integration(req:Request,store:Store,tenantId:string,action:string):Promise<Row> {
  const tenant=await getTenant(store,tenantId);
  const assigned=await deployment(req,store,tenant);
  if(req.method==='GET' && action==='snapshot') {
    const campuses=(await store.query('SELECT id,name FROM campuses WHERE tenant_id=$1 ORDER BY id',[tenant.id])).rows;
    const grants=(await store.query('SELECT module,readiness,enabled FROM grants WHERE tenant_id=$1 ORDER BY module',[tenant.id])).rows;
    return {id:tenant.id,name:tenant.name,country:tenant.country,status:schoolStatus(tenant),revision:tenant.revision,deploymentId:assigned.id,campuses,grants};
  }
  if(req.method!=='POST') throw new NotFoundException();
  if(action==='access-check') {
    const input=z.object({module:moduleSchema,campusId:z.string().max(150).optional()}).parse(req.body);
    if(input.campusId && !await one(store,'SELECT id FROM campuses WHERE id=$1 AND tenant_id=$2',[input.campusId,tenant.id])) throw new ForbiddenException('Campus is outside this tenant.');
    const grant=await one(store,'SELECT * FROM grants WHERE tenant_id=$1 AND module=$2',[tenant.id,input.module]);
    const policy=(await one(store,"SELECT value FROM controls WHERE key='outage'"))?.value||'short';
    return evaluateAccess(tenant,grant,policy);
  }
  if(action==='readiness') {
    const input=z.object({module:moduleSchema,state:z.enum(['pending','ready','failed']),revision:z.number().int().positive().max(2_000_000_000)}).parse(req.body);
    return store.transaction(async db=>{
      const result=await db.query(`UPDATE grants SET readiness=$3,provision_revision=$4 WHERE tenant_id=$1 AND module=$2 AND provision_revision<$4 RETURNING module`,
        [tenant.id,input.module,input.state,input.revision]);
      if(result.rows.length) {
        await changed(db,tenant.id,'tenant.provisioning.changed');
        await audit(db,assigned.id,'module.'+input.state,tenant.name+' · '+input.module,tenant.country,tenant.id);
      }
      return {applied:Boolean(result.rows.length)};
    });
  }
  if(action==='student-counts' || action==='student-counts-webhook') {
    if(action.endsWith('webhook')) {
      const timestamp=header(req,'x-event-timestamp')||'';
      const secret=process.env[assigned.signing_ref];
      const now=Math.floor(Date.now()/1000);
      if(!secret || !req.rawBody || !/^\d+$/.test(timestamp) || Math.abs(now-Number(timestamp))>300 ||
        !same(header(req,'x-event-signature')||'',webhookSignature(secret,timestamp,req.rawBody.toString()))) throw new ForbiddenException('Invalid event signature.');
    }
    const input=countSchema.parse(req.body);
    return store.transaction(async db=>{
      await db.query('SELECT id FROM tenants WHERE id=$1 FOR UPDATE',[tenant.id]);
      if(!await one(db,`SELECT module FROM grants WHERE tenant_id=$1 AND enabled=true AND module='SIS'`,[tenant.id])) throw new ForbiddenException('SIS entitlement is required to report counts.');
      const previous=await one(db,'SELECT * FROM student_counts WHERE tenant_id=$1 AND period=$2 ORDER BY revision DESC LIMIT 1',[tenant.id,input.period]);
      if(previous && previous.revision>=input.revision) {
        if(previous.revision===input.revision && (previous.count!==input.count || previous.source!=='sis')) throw new ConflictException('This revision already contains different values.');
        return {applied:false,revision:previous.revision};
      }
      await db.query('INSERT INTO student_counts VALUES($1,$2,$3,$4,$5,\'sis\',$6,true)',[tenant.id,tenant.country,input.period,input.revision,input.count,input.observedAt]);
      await audit(db,assigned.id,'count.reported',tenant.name+' · '+input.period,tenant.country,tenant.id);
      return {applied:true,revision:input.revision};
    });
  }
  throw new NotFoundException();
}
