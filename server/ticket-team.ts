import {BadRequestException,ConflictException,NotFoundException} from '@nestjs/common';
import {z} from 'zod';
import {id,one,type Database,type Row,type Store} from './db';
import {audit,notify} from './events';
import {requireRole,type Actor} from './policy';
import {publicLink} from './intake-access';

export const assignmentInput=z.object({
  action:z.enum(['claim','assign','release','add','remove','leave']),
  email:z.email().max(254).transform(value=>value.toLowerCase()).optional(),
  reason:z.string().trim().max(700).default(''),revision:z.number().int().nonnegative(),
});
export async function eligibleAgents(db:Database,country:string){
  return (await db.query(`SELECT DISTINCT lower(m.email) AS email,coalesce(p.display_name,'') AS name FROM effective_memberships m
    LEFT JOIN portal_user_profiles p ON p.subject=m.subject WHERE m.tenant_id IS NULL AND m.revoked_at IS NULL AND m.subject IS NOT NULL
    AND m.role IN ('owner','ops','support') AND (m.country IS NULL OR m.country=$1) ORDER BY email`,[country])).rows;
}
export async function ticketEvent(db:Database,ticket:Row,actor:string,action:string,detail:string){
  await db.query('INSERT INTO ticket_activity(id,ticket_id,actor,action,detail) VALUES($1,$2,$3,$4,$5)',[id(),ticket.id,actor,action,detail]);
}
export async function alertTicketTeam(db:Database,t:Row,actor:string,event:string,summary:string,extra:string[]=[]){
  const recipients=await db.query(`SELECT DISTINCT m.email FROM effective_memberships m LEFT JOIN portal_user_profiles p ON p.subject=m.subject
    WHERE m.tenant_id IS NULL AND m.subject IS NOT NULL AND m.revoked_at IS NULL AND m.role IN ('owner','ops','support') AND (m.country IS NULL OR m.country=$2)
    AND (m.email=lower($3) OR m.email=ANY($4::text[]) OR EXISTS(SELECT 1 FROM ticket_collaborators c WHERE c.ticket_id=$1 AND c.email=m.email))
    AND m.email<>lower($5) AND coalesce(p.ticket_updates,true)`,[t.id,t.country,t.owner||'',extra,actor]);
  for(const r of recipients.rows)await notify(db,'ticket-team:'+event+':'+r.email,r.email,summary+' · '+t.title,publicLink('/support/'+encodeURIComponent(t.id)),t.country);
}
export async function assignTicket(store:Store,actor:Actor,key:string,v:z.infer<typeof assignmentInput>){
  return store.transaction(async db=>{
    await db.query('SELECT pg_advisory_xact_lock_shared(49610531)');
    const t=await one(db,'SELECT * FROM tickets WHERE id=$1 FOR UPDATE',[key]);if(!t)throw new NotFoundException('Ticket not found.');
    requireRole(actor,['ops','support'],t.country);
    if(t.routing_revision!==v.revision)throw new ConflictException('Ticket assignment changed. Refresh before continuing.');
    const self=actor.email.toLowerCase(),target=['claim','release','leave'].includes(v.action)?self:v.email;
    if(!target)throw new BadRequestException('Choose a staff member.');
    const owner=t.owner?.toLowerCase(),previous=t.owner;
    if(['add','assign','claim'].includes(v.action)&&!(await eligibleAgents(db,t.country)).some(a=>a.email===target))throw new BadRequestException('Choose an active support operator for this country.');
    if(v.action==='claim'&&owner&&owner!==self)throw new ConflictException('Another agent owns this ticket. Use handoff instead.');
    if(v.action==='release'&&owner!==self)throw new ConflictException('Only the assigned agent can release this ticket.');
    if((v.action==='assign'&&owner&&owner!==target||v.action==='release')&&!v.reason)throw new BadRequestException('Add a handoff note for the next agent.');
    if(v.action==='add'){
      if(target===owner)throw new BadRequestException('This person already owns the ticket.');
      const result=await one(db,'INSERT INTO ticket_collaborators(ticket_id,email,added_by) VALUES($1,$2,$3) ON CONFLICT DO NOTHING RETURNING email',[key,target,self]);if(!result)return {ok:true};
    }else if(v.action==='leave'||v.action==='remove'){
      const result=await one(db,'DELETE FROM ticket_collaborators WHERE ticket_id=$1 AND email=$2 RETURNING email',[key,target]);if(!result)return {ok:true};
    }else{
      const next=v.action==='release'?null:target;
      if(next===owner)return {ok:true};
      await db.query('UPDATE tickets SET owner=$2 WHERE id=$1',[key,next]);t.owner=next;
      if(next)await db.query('DELETE FROM ticket_collaborators WHERE ticket_id=$1 AND email=$2',[key,next]);
    }
    const detail=[v.action==='assign'&&previous?previous+' → '+target:target,v.reason].filter(Boolean).join(' · ');
    await db.query('UPDATE tickets SET routing_revision=routing_revision+1,last_activity_at=now() WHERE id=$1',[key]);
    await ticketEvent(db,t,self,v.action,detail);await audit(db,self,'support.team.'+v.action,key+' · '+detail,t.country,t.tenant_id);
    await alertTicketTeam(db,t,self,id(),'Ticket team updated',[target,...(previous?[previous]:[])]);
    return {ok:true};
  });
}
