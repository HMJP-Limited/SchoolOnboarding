import {BadRequestException,ConflictException,ForbiddenException,NotFoundException} from '@nestjs/common';
import {z} from 'zod';
import {one,type Database,type Store} from './db';
import {ticketEvent,eligibleAgents,alertTicketTeam} from './ticket-team';
import {audit} from './events';
import {requireRole,type Actor} from './policy';

const short=z.string().trim().max(100);
const timezone=z.string().max(80).refine(v=>{try{new Intl.DateTimeFormat('en',{timeZone:v});return true;}catch{return false;}},'Choose a valid time zone.');
export const profileInput=z.object({displayName:short.min(1),jobTitle:short,timezone,ticketUpdates:z.boolean(),revision:z.number().int().nonnegative()});
export const staffInput=z.object({employeeCode:z.string().trim().max(50),department:short,manager:z.union([z.email().max(254),z.literal('')]),startDate:z.union([z.iso.date(),z.literal('')]),inducted:z.boolean(),revision:z.number().int().nonnegative()});
function signedIn(actor:Actor){if(actor.applicantId||!actor.memberships.length)throw new ForbiddenException();}
export async function myProfile(db:Database,actor:Actor){
  signedIn(actor);
  const p=await one(db,'SELECT * FROM portal_user_profiles WHERE subject=$1',[actor.subject]);
  return {email:actor.email,displayName:p?.display_name||'',jobTitle:p?.job_title||'',timezone:p?.timezone||'UTC',ticketUpdates:p?.ticket_updates??true,revision:p?.revision||0,
    memberships:actor.memberships.map(m=>({role:m.role,country:m.country,tenant:m.tenant_id})),broker:actor.broker||null};
}
export async function saveMyProfile(store:Store,actor:Actor,v:z.infer<typeof profileInput>){
  signedIn(actor);
  return store.transaction(async db=>{
    await db.query('SELECT pg_advisory_xact_lock(hashtext($1))',['profile:'+actor.subject]);
    const p=await myProfile(db,actor);if(v.revision!==p.revision)throw new ConflictException('Your profile changed. Reload before saving.');
    await db.query(`INSERT INTO portal_user_profiles(subject,display_name,job_title,timezone,ticket_updates) VALUES($1,$2,$3,$4,$5) ON CONFLICT(subject)
      DO UPDATE SET display_name=excluded.display_name,job_title=excluded.job_title,timezone=excluded.timezone,ticket_updates=excluded.ticket_updates,revision=portal_user_profiles.revision+1,updated_at=now()`,
      [actor.subject,v.displayName,v.jobTitle,v.timezone,v.ticketUpdates]);
    await audit(db,actor.email,'profile.updated','Personal profile and preferences');
    return myProfile(db,actor);
  });
}
async function staffMember(db:Database,key:string){
  const m=await one(db,'SELECT email FROM memberships WHERE id=$1 AND tenant_id IS NULL',[key]);
  if(!m)throw new NotFoundException('Company staff entry not found.');
  return m;
}
export async function staffDetail(db:Database,actor:Actor,key:string){
  requireRole(actor,[]);
  const {email}=await staffMember(db,key);
  const [record,access,managers,work,profile]=await Promise.all([one(db,'SELECT * FROM staff_records WHERE email=$1',[email]),
    db.query(`SELECT role,country,subject IS NOT NULL AS accepted,revoked_at,invite_expires,'Direct' AS source FROM memberships WHERE email=$1 AND tenant_id IS NULL
      UNION ALL SELECT g.role,coalesce(g.country,m.country),true,NULL,NULL,g.name FROM memberships m JOIN access_group_members gm ON gm.member_id=m.id JOIN access_groups g ON g.id=gm.group_id
      WHERE m.email=$1 AND m.tenant_id IS NULL AND g.tenant_id IS NULL AND m.subject IS NOT NULL AND m.revoked_at IS NULL AND (g.country IS NULL OR m.country IS NULL OR m.country=g.country)
      ORDER BY country,role`,[email]),
    db.query('SELECT DISTINCT email FROM effective_memberships WHERE tenant_id IS NULL AND subject IS NOT NULL AND revoked_at IS NULL AND email<>$1 ORDER BY email',[email]),
    db.query("SELECT id,title,state,priority,country FROM tickets WHERE state<>'resolved' AND (lower(owner)=$1 OR EXISTS(SELECT 1 FROM ticket_collaborators c WHERE c.ticket_id=tickets.id AND c.email=$1)) ORDER BY last_activity_at DESC LIMIT 50",[email]),
    one(db,"SELECT display_name,job_title FROM portal_user_profiles p JOIN memberships m ON m.subject=p.subject WHERE m.email=$1 AND m.tenant_id IS NULL AND m.revoked_at IS NULL LIMIT 1",[email])]);
  return {email,profile,record,access:access.rows,managers:managers.rows.map(m=>m.email),work:work.rows};
}
export async function manageStaff(store:Store,actor:Actor,key:string,raw:z.infer<typeof staffInput>|{review:true}){
  requireRole(actor,[]);
  return store.transaction(async db=>{
    await db.query('SELECT pg_advisory_xact_lock(49610531)');
    const {email}=await staffMember(db,key);
    const current=await one(db,'SELECT * FROM staff_records WHERE email=$1 FOR UPDATE',[email]);
    if('review' in raw){
      await db.query('INSERT INTO staff_records(email,reviewed_at,reviewed_by) VALUES($1,now(),$2) ON CONFLICT(email) DO UPDATE SET reviewed_at=now(),reviewed_by=$2,revision=staff_records.revision+1',[email,actor.email]);
    }else{
      if(raw.revision!==(current?.revision||0))throw new ConflictException('Staff record changed. Reload before saving.');
      const manager=raw.manager.toLowerCase();
      if(manager){
        if(!await one(db,'SELECT 1 FROM effective_memberships WHERE email=$1 AND subject IS NOT NULL AND tenant_id IS NULL AND revoked_at IS NULL',[manager]))throw new BadRequestException('Choose an active company manager.');
        if(await one(db,`WITH RECURSIVE chain(email) AS (SELECT $1::text UNION SELECT r.manager_email FROM staff_records r JOIN chain c ON c.email=r.email WHERE r.manager_email IS NOT NULL) SELECT 1 FROM chain WHERE email=$2`,[manager,email]))throw new BadRequestException('This manager would create a reporting cycle.');
      }
      if(raw.employeeCode&&await one(db,'SELECT email FROM staff_records WHERE lower(employee_code)=lower($1) AND email<>$2',[raw.employeeCode,email]))throw new ConflictException('Staff number already in use.');
      await db.query(`INSERT INTO staff_records(email,employee_code,department,manager_email,start_date,induction_at) VALUES($1,NULLIF($2,''),$3,NULLIF($4,''),$5,CASE WHEN $6 THEN now() END)
        ON CONFLICT(email) DO UPDATE SET employee_code=excluded.employee_code,department=excluded.department,manager_email=excluded.manager_email,start_date=excluded.start_date,
        induction_at=CASE WHEN $6 THEN coalesce(staff_records.induction_at,now()) END,revision=staff_records.revision+1`,[email,raw.employeeCode,raw.department,manager,raw.startDate||null,raw.inducted]);
    }
    await audit(db,actor.email,'review' in raw?'staff.access_reviewed':'staff.directory_updated',email);
    return {ok:true};
  });
}

export const offboardInput=z.object({reason:z.string().trim().min(3).max(600),successor:z.union([z.email(),z.literal('')]),confirmEmail:z.email()});
export async function offboardStaff(store:Store,actor:Actor,key:string,v:z.infer<typeof offboardInput>){
  requireRole(actor,[]);
  return store.transaction(async db=>{
    await db.query('SELECT pg_advisory_xact_lock(49610531)');
    const {email}=await staffMember(db,key);
    if(email!==v.confirmEmail.toLowerCase()||email===actor.email.toLowerCase())throw new BadRequestException('Confirm another staff member’s email.');
    const grants=(await db.query('SELECT id,role FROM memberships WHERE email=$1 AND tenant_id IS NULL AND revoked_at IS NULL FOR UPDATE',[email])).rows;
    if(!grants.length)return {revoked:0,handedOff:0};
    if(grants.some(m=>m.role==='owner')&&!await one(db,"SELECT id FROM memberships WHERE role='owner' AND email<>$1 AND subject IS NOT NULL AND revoked_at IS NULL AND tenant_id IS NULL AND country IS NULL",[email]))throw new ConflictException('Keep another active company owner.');
    const successor=v.successor.toLowerCase();
    const tickets=(await db.query("SELECT * FROM tickets WHERE lower(owner)=$1 AND state<>'resolved' ORDER BY id FOR UPDATE",[email])).rows;
    if(successor){
      if(successor===email)throw new BadRequestException('Choose a different successor.');
      for(const country of new Set(tickets.map(t=>t.country)))if(!(await eligibleAgents(db,country)).some(m=>m.email===successor))throw new BadRequestException('The successor needs support access in '+country+'.');
    }
    await db.query('DELETE FROM access_group_members WHERE member_id=ANY($1::text[])',[grants.map(m=>m.id)]);
    await db.query('UPDATE memberships SET revoked_at=now(),invite_hash=NULL,invite_expires=NULL WHERE id=ANY($1::text[])',[grants.map(m=>m.id)]);
    const removed=await db.query('DELETE FROM ticket_collaborators WHERE email=$1 RETURNING ticket_id',[email]);
    for(const row of removed.rows){
      await db.query('UPDATE tickets SET routing_revision=routing_revision+1 WHERE id=$1',[row.ticket_id]);
      await ticketEvent(db,{id:row.ticket_id},actor.email,'remove',email+' · Staff offboarding');
    }
    await db.query('UPDATE support_routing_rules SET owner=NULL WHERE lower(owner)=$1',[email]);
    await db.query('UPDATE staff_records SET manager_email=NULL,revision=revision+1 WHERE manager_email=$1',[email]);
    for(const ticket of tickets){
      await db.query("UPDATE tickets SET owner=NULLIF($2,''),routing_revision=routing_revision+1,last_activity_at=now() WHERE id=$1",[ticket.id,successor]);
      await db.query('DELETE FROM ticket_collaborators WHERE ticket_id=$1 AND email=$2',[ticket.id,successor]);
      await ticketEvent(db,ticket,actor.email,'offboarding',email+' → '+(successor||'Unassigned queue'));
      await alertTicketTeam(db,{...ticket,owner:successor},actor.email,'offboard:'+grants[0].id+':'+ticket.id,'Ticket reassigned');
    }
    await audit(db,actor.email,'staff.offboarded',email+' · '+grants.length+' grants · '+tickets.length+' tickets · '+v.reason);
    return {revoked:grants.length,handedOff:tickets.length};
  });
}
