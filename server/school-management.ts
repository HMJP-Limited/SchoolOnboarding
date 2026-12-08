import {BadRequestException,ConflictException,ForbiddenException,NotFoundException} from '@nestjs/common';
import {z} from 'zod';
import {id,json,one,type Database,type Row,type Store} from './db';
import {audit} from './events';
import {can,modules,schoolStatus,type Actor} from './policy';
import {eligibleMember,key,market,note,ops,requireMarket,schoolAuthority,sector,service,staffOptions,tenantRow} from './management-access';

const basics=['Import pupil and guardian records','Invite school staff','Train administrators and teachers','Verify enabled modules'];
const higher=['Import faculties, programmes and students','Invite faculty and registry staff','Train registry and academic administrators','Verify programme and module setup'];
export const templateInput=z.object({country:market,sector,steps:z.array(z.string().trim().min(1).max(140)).min(1).max(30)});
export async function implementationTemplate(db:Database,country:string,sector:string){
  return (await one(db,'SELECT steps FROM implementation_templates WHERE country=$1 AND sector=$2',[country,sector]))?.steps||(sector==='higher'?higher:basics);
}
export async function saveTemplate(store:Store,actor:Actor,input:z.infer<typeof templateInput>){
  requireMarket(actor,ops,input.country);
  return store.transaction(async db=>{
    await db.query(`INSERT INTO implementation_templates VALUES($1,$2,$3) ON CONFLICT(country,sector) DO UPDATE SET steps=EXCLUDED.steps`,[input.country,input.sector,json(input.steps)]);
    await audit(db,actor.email,'implementation.template',input.sector,input.country);
    return {ok:true};
  });
}
export async function ensurePlan(db:Database,tenant:Row){
  if(await one(db,'SELECT id FROM implementation_steps WHERE tenant_id=$1 AND archived_at IS NULL LIMIT 1',[tenant.id]))return;
  await db.query('SELECT id FROM tenants WHERE id=$1 FOR UPDATE',[tenant.id]);
  if(await one(db,'SELECT id FROM implementation_steps WHERE tenant_id=$1 AND archived_at IS NULL LIMIT 1',[tenant.id]))return;
  const steps=[...await implementationTemplate(db,tenant.country,tenant.education_sector),'School go-live sign-off'];
  for(const [position,label] of steps.entries())await db.query('INSERT INTO implementation_steps(id,tenant_id,position,label,signoff) VALUES($1,$2,$3,$4,$5)',[id(),tenant.id,position,label,position===steps.length-1]);
}
function schoolOrOps(actor:Actor,tenant:Row){
  if(!schoolAuthority(actor,tenant.id,tenant.country))requireMarket(actor,ops,tenant.country);
}
export async function implementation(store:Store,actor:Actor,tenantId:string){
  return store.transaction(async db=>{
    const t=await tenantRow(db,tenantId);schoolOrOps(actor,t);
    await ensurePlan(db,t);
    const adoption=await one(db,`SELECT (SELECT count(*)::int FROM memberships WHERE tenant_id=$1 AND revoked_at IS NULL) AS invitations,
      (SELECT count(*)::int FROM memberships WHERE tenant_id=$1 AND revoked_at IS NULL AND (first_seen_at IS NOT NULL OR subject IS NOT NULL)) AS joined,
      (SELECT count(*)::int FROM grants WHERE tenant_id=$1 AND enabled) AS enabled,
      (SELECT count(*)::int FROM grants WHERE tenant_id=$1 AND enabled AND readiness='ready') AS ready,
      (SELECT min(occurred_at) FROM module_events WHERE tenant_id=$1 AND kind='activity') AS first_activity`,[t.id]);
    return {adoption,steps:(await db.query('SELECT * FROM implementation_steps WHERE tenant_id=$1 AND archived_at IS NULL ORDER BY position',[t.id])).rows,
      canManage:can(actor,ops,t.country),canSign:schoolAuthority(actor,t.id,t.country),sector:t.education_sector,country:t.country};
  });
}
export async function finishStep(store:Store,actor:Actor,tenantId:string,stepId:string,comment:string){
  return store.transaction(async db=>{
    const t=await tenantRow(db,tenantId,true);
    const step=await one(db,'SELECT * FROM implementation_steps WHERE id=$1 AND tenant_id=$2 AND archived_at IS NULL',[stepId,t.id]);
    if(!step)throw new NotFoundException();
    if(step.signoff){
      if(!schoolAuthority(actor,t.id,t.country))throw new ForbiddenException('School owner or administrator sign-off required.');
      if(await one(db,'SELECT id FROM implementation_steps WHERE tenant_id=$1 AND archived_at IS NULL AND NOT signoff AND completed_at IS NULL',[t.id]))throw new ConflictException('Complete each implementation step first.');
    }else requireMarket(actor,ops,t.country);
    if(!step.completed_at){
      await db.query('UPDATE implementation_steps SET completed_at=now(),completed_by=$2,note=$3 WHERE id=$1',[step.id,actor.email,comment]);
      await audit(db,actor.email,step.signoff?'implementation.live':'implementation.step',step.label,t.country,t.id);
    }
    return {ok:true};
  });
}
export const entryInput=z.object({kind:z.enum(['milestone','training','escalation','follow-up']),note,dueOn:z.iso.date().optional()})
 .refine(v=>v.kind!=='follow-up'||Boolean(v.dueOn),'Choose a follow-up date.');
export async function successAccount(db:Database,actor:Actor,tenantId:string){
  const t=await tenantRow(db,tenantId);requireMarket(actor,service,t.country);
  const manager=await one(db,`SELECT a.manager_id,m.email FROM success_accounts a JOIN effective_memberships m ON m.id=a.manager_id WHERE a.tenant_id=$1 AND (m.country IS NULL OR m.country=$2) AND m.role=ANY($3::text[])`,[t.id,t.country,service]);
  const evidence=await one(db,`SELECT t.created_at<=now()-interval '14 days' AND NOT EXISTS(SELECT 1 FROM memberships m WHERE m.tenant_id=t.id AND (m.first_seen_at IS NOT NULL OR m.subject IS NOT NULL)) AS dormant,
    (SELECT count(*)::int FROM tickets WHERE tenant_id=t.id AND state<>'resolved' AND priority IN ('urgent','high')) AS urgent FROM tenants t WHERE t.id=$1`,[t.id]);
  const timeline=await db.query(`SELECT id,kind,note,due_on,completed_at,author,created_at FROM success_entries WHERE tenant_id=$1
    UNION ALL SELECT id,kind,detail,NULL,NULL,actor,created_at FROM audit WHERE tenant_id=$1 AND (kind LIKE 'implementation.%' OR kind LIKE 'support.%' OR kind='tenant.created') AND kind NOT LIKE 'support.access.%' ORDER BY created_at DESC`,[t.id]);
  return {manager,evidence,timeline:timeline.rows,staff:await staffOptions(db,t.country,service)};
}
export async function successChange(store:Store,actor:Actor,tenantId:string,action:string,input:unknown){
  return store.transaction(async db=>{
    const t=await tenantRow(db,tenantId,true);requireMarket(actor,service,t.country);
    if(action==='manager'){
      const {member}=z.object({member:key.nullable()}).parse(input);
      if(member)await eligibleMember(db,member,t.country,service);
      await db.query('INSERT INTO success_accounts VALUES($1,$2) ON CONFLICT(tenant_id) DO UPDATE SET manager_id=EXCLUDED.manager_id',[t.id,member]);
    }else if(action==='entry'){
      const e=entryInput.parse(input);
      await db.query('INSERT INTO success_entries(id,tenant_id,kind,note,due_on,author) VALUES($1,$2,$3,$4,$5,$6)',[id(),t.id,e.kind,e.note,e.dueOn||null,actor.email]);
    }else if(action==='complete'){
      const {entry}=z.object({entry:key}).parse(input);
      const result=await db.query('UPDATE success_entries SET completed_at=coalesce(completed_at,now()) WHERE id=$1 AND tenant_id=$2 AND due_on IS NOT NULL RETURNING id',[entry,t.id]);
      if(!result.rows.length)throw new NotFoundException();
    }else throw new NotFoundException();
    await audit(db,actor.email,'success.'+action,t.name,t.country,t.id);
    return {ok:true};
  });
}
const supportStaff=['support'];
export async function permissions(db:Database,actor:Actor,tenantId:string){
  const t=await tenantRow(db,tenantId);
  const admin=schoolAuthority(actor,t.id,t.country);
  if(!admin)requireMarket(actor,['support'],t.country);
  const rows=await db.query(`SELECT p.*,m.email,(p.expires_at>now() AND p.revoked_at IS NULL AND m.revoked_at IS NULL AND m.subject=p.grantee_subject AND EXISTS(SELECT 1 FROM effective_memberships e WHERE e.id=m.id AND e.role='support' AND (e.country IS NULL OR e.country=$4))) AS active FROM support_permissions p
    JOIN memberships m ON m.id=p.member_id WHERE p.tenant_id=$1 AND ($2::boolean OR m.subject=$3) ORDER BY p.created_at DESC`,[t.id,admin,actor.subject,t.country]);
  const history=await db.query('SELECT * FROM inspection_log WHERE permission_id=ANY($1::text[]) ORDER BY created_at DESC',[rows.rows.map(r=>r.id)]);
  return {admin,grants:rows.rows,history:history.rows,staff:admin?await staffOptions(db,t.country,supportStaff):[],modules:(await db.query('SELECT module FROM grants WHERE tenant_id=$1 AND enabled ORDER BY module',[t.id])).rows.map(r=>r.module)};
}
export const consentInput=z.object({member:key,module:z.enum(modules).nullable(),reason:note,hours:z.number().int().min(1).max(168)});
export async function permissionAction(store:Store,actor:Actor,tenantId:string,action:string,input:unknown){
  return store.transaction(async db=>{
    const t=await tenantRow(db,tenantId,true);
    if(action==='grant'){
      if(!schoolAuthority(actor,t.id,t.country))throw new ForbiddenException('School authorization required.');
      const p=consentInput.parse(input);const grantee=await eligibleMember(db,p.member,t.country,supportStaff);
      if(p.module&&!await one(db,'SELECT module FROM grants WHERE tenant_id=$1 AND module=$2 AND enabled',[t.id,p.module]))throw new BadRequestException('Select an enabled school module.');
      const permission=id();
      await db.query(`INSERT INTO support_permissions(id,tenant_id,member_id,module,reason,granted_by,grantee_subject,expires_at)
        VALUES($1,$2,$3,$4,$5,$6,$8,now()+$7::int*interval '1 hour')`,[permission,t.id,p.member,p.module,p.reason,actor.email,p.hours,grantee.subject]);
      await audit(db,actor.email,'support.access.granted',p.reason,t.country,t.id);
      return {id:permission};
    }
    const {permission}=z.object({permission:key}).parse(input);
    const p=await one(db,'SELECT * FROM support_permissions WHERE id=$1 AND tenant_id=$2 FOR UPDATE',[permission,t.id]);
    if(!p)throw new NotFoundException();
    if(action==='revoke'){
      if(!schoolAuthority(actor,t.id,t.country))throw new ForbiddenException('School authorization required.');
      await db.query('UPDATE support_permissions SET revoked_at=coalesce(revoked_at,now()),revoked_by=coalesce(revoked_by,$2) WHERE id=$1',[p.id,actor.email]);
      await audit(db,actor.email,'support.access.revoked',p.reason,t.country,t.id);return {ok:true};
    }
    if(action!=='inspect')throw new NotFoundException();
    const member=await eligibleMember(db,p.member_id,t.country,supportStaff);
    if(member.subject!==actor.subject||p.grantee_subject!==actor.subject||p.revoked_at||new Date(p.expires_at).getTime()<=Date.now())throw new ForbiddenException('Access is unavailable or expired.');
    const grants=await db.query('SELECT module,enabled,readiness,provision_revision FROM grants WHERE tenant_id=$1 AND ($2::text IS NULL OR module=$2 AND enabled)',[t.id,p.module]);
    if(p.module&&!grants.rows.length)throw new ForbiddenException('Module access ended.');
    const events=await db.query('SELECT module,kind,summary,occurred_at FROM module_events WHERE tenant_id=$1 AND ($2::text IS NULL OR module=$2) ORDER BY occurred_at DESC LIMIT 25',[t.id,p.module]);
    await db.query('INSERT INTO inspection_log(id,permission_id,actor,action) VALUES($1,$2,$3,$4)',[id(),p.id,actor.email,'Read diagnostics · '+(p.module||'all modules')]);
    return {name:t.name,status:schoolStatus(t),modules:grants.rows,events:events.rows,expires:p.expires_at};
  });
}
