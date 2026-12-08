import { BadRequestException, ConflictException, NotFoundException } from '@nestjs/common';
import { z } from 'zod';
import { demo,id,one,type Database,type Store,type Row } from './db';
import { token } from './auth';
import { audit,job } from './events';
import { digest,getTenant,requireRole,type Actor } from './policy';

export const companyRoles=['owner','ops','finance','support'] as const;
export const schoolRoles=['school_owner','school_admin','school_billing','school_support'] as const;
const allRoles=[...companyRoles,...schoolRoles] as const;
export const teamInviteSchema=z.object({
  emails:z.array(z.email().max(254).transform(value=>value.toLowerCase())).min(1).max(30),
  role:z.enum(allRoles),country:z.string().regex(/^[A-Z]{2}$/).nullable().default(null),
});
export const memberActionSchema=z.discriminatedUnion('action',[
  z.object({action:z.literal('resend')}),z.object({action:z.literal('revoke')}),
  z.object({action:z.literal('change_role'),role:z.enum(allRoles),country:z.string().regex(/^[A-Z]{2}$/).nullable().default(null)}),
]);
const match='tenant_id IS NOT DISTINCT FROM $1::text';
async function authorize(db:Database,actor:Actor,tenantId?:string) {
  if(!tenantId){requireRole(actor,[]);return;}
  const tenant=await getTenant(db,tenantId);
  requireRole(actor,['school_owner'],tenant.country,tenant.id);
  return tenant;
}
function validateRole(role:string,tenant?:Row,country?:string|null) {
  if(tenant){
    if(!schoolRoles.includes(role as typeof schoolRoles[number]))throw new BadRequestException('Choose a school role.');
    return tenant.country;
  }
  if(!companyRoles.includes(role as typeof companyRoles[number]))throw new BadRequestException('Choose a company role.');
  if(role==='owner'&&country)throw new BadRequestException('Company owners have company-wide access.');
  return country||null;
}
function status(row:Row) {
  if(row.revoked_at)return 'revoked';
  if(row.subject)return 'active';
  if(row.invite_hash)return new Date(row.invite_expires).getTime()>Date.now()?'invited':'expired';
  return 'awaiting_sign_in';
}
function member(row:Row) {
  return {id:row.id,role:row.role,country:row.country,email:row.email,status:status(row),
    created_at:row.created_at,invite_expires:row.invite_expires,revoked_at:row.revoked_at,me:false};
}
async function lockTeam(db:Database,tenant?:Row) {
  if(tenant)await db.query('SELECT id FROM tenants WHERE id=$1 FOR UPDATE',[tenant.id]);
  else await db.query('SELECT pg_advisory_xact_lock(49610531)');
}
async function assertCountry(db:Database,country:string|null) {
  if(country&&!await one(db,'SELECT code FROM countries WHERE code=$1',[country]))throw new BadRequestException('Country not found.');
}
export async function teamMembers(store:Store,actor:Actor,tenantId?:string) {
  const tenant=await authorize(store,actor,tenantId);
  const rows=await store.query(`SELECT m.*,p.display_name,p.job_title,r.employee_code,r.department,r.manager_email,r.induction_at,r.reviewed_at
    FROM memberships m LEFT JOIN portal_user_profiles p ON p.subject=m.subject LEFT JOIN staff_records r ON m.tenant_id IS NULL AND r.email=m.email
    WHERE m.tenant_id IS NOT DISTINCT FROM $1::text ORDER BY m.created_at DESC,m.email`,[tenant?.id||null]);
  return {members:rows.rows.map(r=>({...member(r),display_name:r.display_name,job_title:r.job_title,
    ...tenant?{}:{employee_code:r.employee_code,department:r.department,manager_email:r.manager_email,induction_at:r.induction_at,reviewed_at:r.reviewed_at},
    me:r.subject===actor.subject||r.email===actor.email})),
    team:tenant?{id:tenant.id,name:tenant.name,country:tenant.country}:null};
}
export async function invitation(db:Database,row:Row,tenant?:Row) {
  const value=token();
  await db.query('UPDATE memberships SET subject=NULL,revoked_at=NULL,invite_hash=$2,invite_expires=now()+interval \'7 days\' WHERE id=$1',[row.id,digest(value)]);
  const path='/invite?token='+encodeURIComponent(value);
  const link=(process.env.PUBLIC_URL||'http://localhost:3000').replace(/\/$/,'')+path;
  const key='team-invite:'+id();
  await job(db,'email',key,{to:row.email,subject:tenant?'Your invitation to '+tenant.name:'Your SchoolOps staff invitation',
    body:'An administrator invited you to SchoolOps. Sign in with '+row.email+' to accept: '+link},row.country||null);
  if(tenant?.application_id&&row.role==='school_owner')await db.query("INSERT INTO onboarding_messages VALUES($1,$2,'invitation')",[key,tenant.application_id]);
  return demo?path:undefined;
}
export async function inviteTeam(store:Store,actor:Actor,input:z.infer<typeof teamInviteSchema>,tenantId?:string) {
  return store.transaction(async db=>{
    const tenant=await authorize(db,actor,tenantId);
    await lockTeam(db,tenant);
    const country=validateRole(input.role,tenant,input.country);
    await assertCountry(db,country);
    const queued:{email:string;invitationUrl?:string}[]=[];
    const existing:string[]=[];
    for(const email of new Set(input.emails)){
      const row=await one(db,`SELECT * FROM memberships WHERE ${match} AND email=$2 AND role=$3 AND country IS NOT DISTINCT FROM $4::text FOR UPDATE`,
        [tenant?.id||null,email,input.role,country]);
      if(row&&!['expired','revoked'].includes(status(row))){existing.push(email);continue;}
      const entry=row||(await db.query('INSERT INTO memberships(id,email,country,tenant_id,role) VALUES($1,$2,$3,$4,$5) RETURNING *',
        [id(),email,country,tenant?.id||null,input.role])).rows[0];
      const invitationUrl=await invitation(db,entry,tenant);
      await audit(db,actor.email,'team.invited',email+' · '+input.role,country,tenant?.id||null);
      queued.push({email,invitationUrl});
    }
    return {queued,existing};
  });
}
async function protectOwner(db:Database,row:Row,tenant?:Row) {
  if(row.revoked_at||row.role!==(tenant?'school_owner':'owner'))return;
  const another=await one(db,`SELECT id FROM memberships WHERE ${match} AND role=$2 AND id<>$3 AND revoked_at IS NULL
     AND subject IS NOT NULL LIMIT 1`,[tenant?.id||null,row.role,row.id]);
  if(!another)throw new ConflictException('Keep at least one active owner. Invite another owner and have them accept first.');
}
export async function manageMember(store:Store,actor:Actor,key:string,input:z.infer<typeof memberActionSchema>,tenantId?:string) {
  return store.transaction(async db=>{
    const tenant=await authorize(db,actor,tenantId);
    await lockTeam(db,tenant);
    const row=await one(db,'SELECT * FROM memberships WHERE '+match+' AND id=$2 FOR UPDATE',[tenant?.id||null,key]);
    if(!row)throw new NotFoundException('Team member not found.');
    if(input.action==='resend'){
      if(row.subject&&!row.revoked_at)throw new ConflictException('This member already has access.');
      const invitationUrl=await invitation(db,row,tenant);
      await audit(db,actor.email,'team.invitation.renewed',row.email,row.country,tenant?.id||null);
      return {ok:true,invitationUrl};
    }
    if(input.action==='revoke'){
      if(!row.revoked_at){
        if(row.subject||row.invite_hash===null)await protectOwner(db,row,tenant);
        await db.query('DELETE FROM access_group_members WHERE member_id=$1',[key]);
        await db.query('UPDATE memberships SET revoked_at=now(),invite_hash=NULL,invite_expires=NULL WHERE id=$1',[key]);
        await db.query('UPDATE support_permissions SET revoked_at=now(),revoked_by=$2 WHERE member_id=$1 AND revoked_at IS NULL',[key,actor.email]);
        await audit(db,actor.email,'team.revoked',row.email+' · '+row.role,row.country,tenant?.id||null);
      }
      return {ok:true};
    }
    if(row.revoked_at)throw new ConflictException('Send a new invitation to restore a revoked member.');
    const country=validateRole(input.role,tenant,input.country);
    await assertCountry(db,country);
    if(row.role!==input.role)await protectOwner(db,row,tenant);
    const duplicate=await one(db,`SELECT id FROM memberships WHERE ${match} AND email=$2 AND role=$3 AND country IS NOT DISTINCT FROM $4::text AND id<>$5`,
      [tenant?.id||null,row.email,input.role,country,key]);
    if(duplicate)throw new ConflictException('This email already has an entry with that role and scope.');
    if(row.role!==input.role||row.country!==country)await db.query('DELETE FROM access_group_members WHERE member_id=$1',[key]);
    if(row.role!==input.role||row.country!==country)await db.query('UPDATE support_permissions SET revoked_at=now(),revoked_by=$2 WHERE member_id=$1 AND revoked_at IS NULL',[key,actor.email]);
    await db.query('UPDATE memberships SET role=$2,country=$3 WHERE id=$1',[key,input.role,country]);
    await audit(db,actor.email,'team.role.changed',row.email+' · '+row.role+' to '+input.role,country,tenant?.id||null);
    return {ok:true};
  });
}

const groupRoles=['ops','finance','support','school_admin','school_billing','school_support'] as const;
export const accessGroupInput=z.discriminatedUnion('action',[
  z.object({action:z.literal('save'),id:z.string().max(180).optional(),revision:z.number().int().positive().optional(),
    name:z.string().trim().min(1).max(100),role:z.enum(groupRoles),country:z.string().regex(/^[A-Z]{2}$/).nullable(),
    members:z.array(z.string().min(1).max(180)).max(1000)}),
  z.object({action:z.literal('remove'),id:z.string().min(1).max(180),revision:z.number().int().positive()})
]);
export async function accessGroups(db:Database,actor:Actor,tenantId?:string){
  await authorize(db,actor,tenantId);
  return (await db.query(`SELECT g.*,coalesce(array_agg(m.member_id ORDER BY m.member_id) FILTER (WHERE m.member_id IS NOT NULL),'{}') AS members
    FROM access_groups g LEFT JOIN access_group_members m ON m.group_id=g.id
    WHERE g.tenant_id IS NOT DISTINCT FROM $1::text GROUP BY g.id ORDER BY lower(g.name),g.id`,[tenantId||null])).rows;
}
async function expireRemovedSupportAccess(db:Database,members:string[]){
  await db.query(`UPDATE support_permissions p SET revoked_at=now(),revoked_by='Access group change'
    WHERE p.member_id=ANY($1::text[]) AND p.revoked_at IS NULL AND NOT EXISTS (
      SELECT 1 FROM effective_memberships e JOIN tenants t ON t.id=p.tenant_id
      WHERE e.id=p.member_id AND e.subject=p.grantee_subject AND e.role='support' AND (e.country IS NULL OR e.country=t.country))`,[members]);
}
export async function changeAccessGroup(store:Store,actor:Actor,input:z.infer<typeof accessGroupInput>,tenantId?:string){
  return store.transaction(async db=>{
    const tenant=await authorize(db,actor,tenantId);
    await lockTeam(db,tenant);
    const key=input.id||id();
    const previous=input.id?await one(db,'SELECT * FROM access_groups WHERE id=$1 AND tenant_id IS NOT DISTINCT FROM $2::text FOR UPDATE',[key,tenant?.id||null]):undefined;
    if(input.id&&!previous)throw new NotFoundException('Access group not found.');
    if(previous&&previous.revision!==input.revision)throw new ConflictException('This group changed. Reload it before saving.');
    const priorMembers=previous?(await db.query('SELECT member_id FROM access_group_members WHERE group_id=$1',[key])).rows.map(row=>row.member_id as string):[];
    if(input.action==='remove'){
      await db.query('DELETE FROM access_groups WHERE id=$1',[key]);
      await expireRemovedSupportAccess(db,priorMembers);
      await audit(db,actor.email,'access_group.removed',previous!.name,previous!.country,tenantId||null);
      return {id:key};
    }
    const country=validateRole(input.role,tenant,input.country);
    await assertCountry(db,country);
    const members=[...new Set(input.members)];
    const eligible=await db.query(`SELECT id FROM memberships WHERE id=ANY($1::text[]) AND revoked_at IS NULL
      AND tenant_id IS NOT DISTINCT FROM $2::text AND (country IS NULL OR $3::text IS NULL OR country=$3) FOR UPDATE`,[members,tenantId||null,country]);
    if(eligible.rows.length!==members.length)throw new BadRequestException('Choose current team members in this group’s country scope.');
    if(previous)await db.query('UPDATE access_groups SET name=$2,role=$3,country=$4,revision=revision+1 WHERE id=$1',[key,input.name,input.role,country]);
    else await db.query('INSERT INTO access_groups(id,tenant_id,name,role,country) VALUES($1,$2,$3,$4,$5)',[key,tenantId||null,input.name,input.role,country]);
    await db.query('DELETE FROM access_group_members WHERE group_id=$1',[key]);
    if(members.length)await db.query('INSERT INTO access_group_members(group_id,member_id) SELECT $1,unnest($2::text[])',[key,members]);
    await expireRemovedSupportAccess(db,priorMembers);
    await audit(db,actor.email,'access_group.saved',input.name+' · '+input.role+' · '+members.length+' members',country,tenantId||null);
    return {id:key,revision:(previous?.revision||0)+1};
  });
}
