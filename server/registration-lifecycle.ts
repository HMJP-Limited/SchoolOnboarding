import {ConflictException,ForbiddenException} from '@nestjs/common';
import {z} from 'zod';
import {one,id,type Database,type Row,type Store} from './db';
import {admissionIdentity,effectivePolicy} from './admission';
import {caseAccess,inviteCaseMember,openDossier,workspaceInput} from './registration';
import {intakeAllowance} from './intake-access';
import {audit,changed,notify} from './events';
import {deleteObject} from './files';
import {type Actor} from './policy';

export async function recoverCase(store:Store,raw:unknown){
  const v=z.object({caseId:z.uuid(),email:z.email().max(254).transform(v=>v.toLowerCase())}).parse(raw);
  return store.transaction(async db=>{
    if(!await intakeAllowance(db,'registration-recovery',v.caseId+v.email,3,3600))return {queued:true};
    const r=await one(db,`SELECT c.*,d.locale,coalesce(m.role,'lead') AS role FROM admission_cases c JOIN registration_dossiers d ON d.case_id=c.id
      LEFT JOIN registration_members m ON m.case_id=c.id AND m.email=$2 WHERE c.id=$1 AND (m.email=$2 OR c.email=$2) AND d.erased_at IS NULL FOR UPDATE OF c`,[v.caseId,v.email]);
    if(r)await inviteCaseMember(db,r,v.email,r.role);
    return {queued:true};
  });
}
export async function networkSchool(store:Store,raw:unknown){
  const v=workspaceInput.extend({country:admissionIdentity.shape.country,institution:admissionIdentity.shape.institution}).parse(raw);
  return store.transaction(async db=>{
    const r=await caseAccess(db,v.token);
    if(r.role!=='lead'||!r.confirmed_at||['revoked','rejected'].includes(r.state)||r.application_id&&await one(db,"SELECT id FROM applications WHERE id=$1 AND status IN ('withdrawn','rejected')",[r.application_id]))throw new ForbiddenException();
    const market=await one(db,'SELECT * FROM countries WHERE code=$1 FOR SHARE',[v.country]);
    if(!market||(await effectivePolicy(db,market)).policy.mode!=='request')throw new ConflictException('Group requests require an enabled request-access country.');
    if(!await intakeAllowance(db,'group-requests',r.email,30,86400))throw new ConflictException('Daily group request limit reached.');
    const network=r.network_id||id(),key=id();
    const child=await one(db,`INSERT INTO admission_cases(id,country,institution,email,state) VALUES($1,$2,$3,$4,'requested') ON CONFLICT DO NOTHING RETURNING *`,[key,v.country,v.institution,r.email]);
    if(!child)throw new ConflictException('This institution already has a pending request.');
    await openDossier(db,child,r.locale);
    await db.query('UPDATE registration_dossiers SET network_id=$1 WHERE case_id IN ($2,$3)',[network,r.id,key]);
    await db.query('INSERT INTO registration_alerts(key) VALUES($1) ON CONFLICT DO NOTHING',['request-tracked:'+key]);
    await audit(db,r.email,'registration.network_requested',network+' · '+key,v.country);
    return {id:key};
  });
}
export const retentionDefaults={rejected:90,withdrawn:90,abandoned:180};
export const registrationPolicy=z.object({rejected:z.number().int().min(1).max(3650),withdrawn:z.number().int().min(1).max(3650),abandoned:z.number().int().min(1).max(3650)});
export async function registrationMetrics(db:Database,actor:Actor){
  const roles=actor.memberships.filter(m=>!m.tenant_id&&['owner','ops'].includes(m.role));if(!roles.length)throw new ForbiddenException();
  return (await db.query(`SELECT c.country,count(*)::int AS requests,count(d.verified_at)::int AS verified,
    count(*) FILTER(WHERE d.invited_at IS NOT NULL OR d.started_at IS NOT NULL OR c.state IN ('invited','started','submitted'))::int AS invited,count(c.application_id)::int AS submitted,
    count(*) FILTER(WHERE a.status='approved')::int AS approved,count(*) FILTER(WHERE c.state='requested' AND d.due_at<now())::int AS overdue
    FROM admission_cases c LEFT JOIN registration_dossiers d ON c.id=d.case_id LEFT JOIN applications a ON a.id=c.application_id
    WHERE $1 OR c.country=ANY($2::text[]) GROUP BY c.country ORDER BY c.country`,[roles.some(m=>!m.country),roles.map(m=>m.country).filter(Boolean)])).rows;
}
async function alert(db:Database,r:Row,key:string,subject:string){
  const recipients=(await db.query(`SELECT DISTINCT email FROM memberships WHERE tenant_id IS NULL AND subject IS NOT NULL AND revoked_at IS NULL
    AND role IN ('ops','owner') AND (country=$1 OR country IS NULL) AND ($2::text IS NULL OR email=$2 OR role='owner')`,[r.country,r.assignee||null])).rows;
  for(const {email} of recipients)await notify(db,key+':'+email,email,subject,r.institution+' · '+r.country+' · '+r.id,r.country);
}
export async function maintainRegistrations(store:Store){
  await store.transaction(async db=>{
    const overdue=(await db.query(`SELECT c.*,d.assignee FROM admission_cases c JOIN registration_dossiers d ON c.id=d.case_id
      WHERE c.state='requested' AND d.verified_at IS NOT NULL AND d.due_at<now() AND NOT EXISTS
      (SELECT 1 FROM registration_alerts WHERE key='overdue:'||c.id||':'||d.due_at::text) ORDER BY d.due_at LIMIT 30 FOR UPDATE OF d SKIP LOCKED`)).rows;
    for(const r of overdue){
      await db.query("INSERT INTO registration_alerts SELECT 'overdue:'||case_id||':'||due_at::text,now() FROM registration_dossiers WHERE case_id=$1 ON CONFLICT DO NOTHING",[r.id]);
      await alert(db,r,'overdue:'+r.id+':'+new Date().toISOString().slice(0,10),'Overdue registration request');
    }
    const stalled=(await db.query(`SELECT t.*,t.name AS institution,g.readiness FROM tenants t JOIN grants g ON g.tenant_id=t.id AND g.module='SIS' AND g.enabled
      WHERE t.status IN ('pending','active','trialing','grace') AND t.created_at<now()-interval '1 day' AND (g.readiness<>'ready' OR t.deployment_id IS NULL)
      AND NOT EXISTS(SELECT 1 FROM registration_alerts WHERE key='handoff:'||t.id||':'||CURRENT_DATE::text)
      ORDER BY t.created_at LIMIT 25 FOR UPDATE OF t SKIP LOCKED`)).rows;
    for(const t of stalled){
      await db.query("INSERT INTO registration_alerts SELECT 'handoff:'||$1::text||':'||CURRENT_DATE::text,now() ON CONFLICT DO NOTHING",[t.id]);
      await alert(db,t,'handoff:'+t.id+':'+new Date().toISOString().slice(0,10),'School SIS handoff needs attention');
      if(t.deployment_id)await changed(db,t.id,'tenant.provisioning.requested');
    }
    const candidates=(await db.query(`SELECT c.*,a.status AS application_state,a.updated_at::text AS application_updated,d.touched_at,d.hold_reason,t.config FROM registration_dossiers d JOIN admission_cases c ON c.id=d.case_id
      JOIN countries t ON t.code=c.country LEFT JOIN applications a ON a.id=c.application_id
      WHERE d.erased_at IS NULL AND d.hold_reason IS NULL AND (a.status IN ('withdrawn','rejected','unverified','needs_info') OR a.id IS NULL AND (c.state<>'requested' OR d.verified_at IS NULL OR (SELECT sender FROM registration_messages WHERE case_id=c.id ORDER BY created_at DESC,id DESC LIMIT 1)='reviewer'))
      AND NOT EXISTS(SELECT 1 FROM admission_payments p WHERE p.case_id=c.id AND (p.state IN ('pending','exception') OR p.state='paid' AND c.policy->>'charge'='deposit' AND p.amount>p.credited+p.refunded))
      AND greatest(c.updated_at,d.touched_at,coalesce(a.updated_at,c.updated_at),coalesce((SELECT max(expires_at)-interval '14 days' FROM application_drafts WHERE admission_id=c.id),c.updated_at))
      < now()-make_interval(days=>coalesce((t.config->'registrationRetention'->>CASE WHEN a.status='withdrawn' THEN 'withdrawn' WHEN a.status='rejected' OR c.state IN ('rejected','revoked') THEN 'rejected' ELSE 'abandoned' END)::integer,
      CASE WHEN a.status IN ('withdrawn','rejected') OR c.state IN ('rejected','revoked') THEN 90 ELSE 180 END))
      ORDER BY c.updated_at LIMIT 25 FOR UPDATE OF c,d SKIP LOCKED`)).rows;
    for(const c of candidates)await eraseRegistration(db,c);
  });
  for(const {object_key} of (await store.query('SELECT object_key FROM registration_erasure_jobs LIMIT 30')).rows){
    if(!await one(store,'SELECT id FROM attachments WHERE object_key=$1',[object_key]))await deleteObject(object_key);
    await store.query('DELETE FROM registration_erasure_jobs WHERE object_key=$1',[object_key]);
  }
}
async function eraseRegistration(db:Database,c:Row){
  if(c.application_id&&!await one(db,'SELECT id FROM applications WHERE id=$1 AND updated_at=$2::timestamptz FOR UPDATE',[c.application_id,c.application_updated]))return;
  await db.query('SELECT erase_registration_case($1)',[c.id]);
}
