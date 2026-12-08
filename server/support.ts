import { createHmac } from 'node:crypto';
import { ForbiddenException, NotFoundException, BadRequestException } from '@nestjs/common';
import { z } from 'zod';
import { id, one, type Database, type Row, type Store } from './db';
import { audit, notify, job } from './events';
import { can, anyOperator, requireRole, same, type Actor } from './policy';
import { settings } from './settings';
import { requireMailWebhook } from './communications';
import type { Request } from './auth';
import { supportTeams } from './support-routing';

export const supportRoles=['ops','support','school_owner','school_admin','school_support'];
export const teams=supportTeams;
export const replySchema=z.object({body:z.string().trim().min(1).max(6500),internal:z.boolean().default(false),draftId:z.string().uuid().optional()});
export const supportUpdate=z.object({state:z.enum(['open','in_progress','waiting_school','resolved']),owner:z.string().trim().max(180),
  priority:z.enum(['normal','high','urgent']),team:z.enum(teams).default('General')});
export const contentSchema=z.object({id:z.uuid().optional(),country:z.string().regex(/^([A-Z]{2})?$/),kind:z.enum(['article','template']),
  title:z.string().trim().min(1).max(160),body:z.string().trim().min(1).max(12000),published:z.boolean()});
export const searchSchema=z.object({country:z.string().regex(/^[A-Z]{2}$/).optional(),q:z.string().max(180).default(''),
  state:z.enum(['all','open','in_progress','waiting_school','resolved']).default('all'),team:z.enum(teams).optional(),
  owner:z.string().max(180).optional(),offset:z.coerce.number().int().min(0).max(1_000_000).default(0),
  limit:z.coerce.number().int().min(1).max(100).default(30)});

export async function searchTickets(db:Database,actor:Actor,input:z.infer<typeof searchSchema>) {
  const staff=actor.memberships.filter(m=>!m.tenant_id&&['owner','ops','support'].includes(m.role));
  const global=staff.some(m=>!m.country), countries=staff.filter(m=>m.country).map(m=>m.country);
  const tenants=actor.memberships.filter(m=>m.tenant_id&&supportRoles.includes(m.role)).map(m=>m.tenant_id);
  if(input.country&&!global&&!countries.includes(input.country)&&!actor.memberships.some(m=>m.country===input.country&&tenants.includes(m.tenant_id)))throw new ForbiddenException('Country is outside your support scope.');
  const rows=await db.query(`SELECT t.*,s.name AS school_name FROM tickets t JOIN tenants s ON s.id=t.tenant_id AND s.country=t.country
    WHERE ($1::boolean OR t.country=ANY($2::text[]) OR t.tenant_id=ANY($3::text[]))
    AND ($4::text IS NULL OR t.country=$4) AND ($5='all' OR t.state=$5)
    AND ($6::text IS NULL OR t.team=$6) AND ($7::text IS NULL OR COALESCE(t.owner,'')=$7)
    AND ($8='' OR t.title ILIKE '%'||$8||'%' OR s.name ILIKE '%'||$8||'%' OR EXISTS
      (SELECT 1 FROM messages m WHERE m.ticket_id=t.id AND (NOT m.internal OR $1 OR t.country=ANY($2::text[])) AND m.body ILIKE '%'||$8||'%'))
    ORDER BY COALESCE(t.last_activity_at,t.created_at) DESC,t.id LIMIT $9 OFFSET $10`,
    [global,countries,tenants,input.country||null,input.state,input.team||null,input.owner??null,input.q,input.limit+1,input.offset]);
  return {items:rows.rows.slice(0,input.limit),hasMore:rows.rows.length>input.limit};
}
export async function ticketDetails(db:Database,actor:Actor,key:string) {
  const ticket=await one(db,'SELECT * FROM tickets WHERE id=$1',[key]);
  if(!ticket)throw new NotFoundException('Ticket not found.');
  requireRole(actor,supportRoles,ticket.country,ticket.tenant_id);
  const staff=can(actor,['ops','support'],ticket.country);
  const [messages,attachments,drafts]=await Promise.all([
    db.query('SELECT id,author,body,internal,created_at FROM messages WHERE ticket_id=$1 AND (NOT internal OR $2) ORDER BY created_at,id',[key,staff]),
    db.query('SELECT id,filename,content_type,internal FROM attachments WHERE ticket_id=$1 AND (NOT internal OR $2) ORDER BY filename',[key,staff]),
    db.query('SELECT id,body,created_at FROM support_drafts WHERE ticket_id=$1 AND subject=$2 ORDER BY created_at DESC LIMIT 10',[key,actor.subject]),
  ]);
  return {ticket,messages:messages.rows,attachments:attachments.rows,drafts:drafts.rows};
}
function replyAddress(ticket:Row) {
  const key=process.env.SUPPORT_REPLY_SECRET,domain=process.env.SUPPORT_REPLY_DOMAIN;
  if(!key||!domain||!/^[a-z0-9.-]+$/i.test(domain))return undefined;
  return 'support+'+ticket.id+'.'+createHmac('sha256',key).update(ticket.id).digest('hex').slice(0,16)+'@'+domain;
}
export async function tenantText(db:Database,tenant:Row,key:string,body:string) {
  const {general}=await settings(db,tenant.country);
  if(!/^\+[1-9]\d{6,14}$/.test(tenant.profile?.phone||''))return;
  if(general.whatsappNotifications&&tenant.profile.whatsappOptIn===true)await job(db,'whatsapp','whatsapp:'+key,{to:tenant.profile.phone,body},tenant.country);
  if(general.textNotifications&&tenant.profile.textOptIn===true)await job(db,'text','text:'+key,{to:tenant.profile.phone,body},tenant.country);
}
export async function postReply(store:Store,actor:Actor,key:string,input:z.infer<typeof replySchema>) {
  return store.transaction(async db=>{
    const ticket=await one(db,'SELECT * FROM tickets WHERE id=$1 FOR UPDATE',[key]);
    if(!ticket)throw new NotFoundException('Ticket not found.');
    requireRole(actor,supportRoles,ticket.country,ticket.tenant_id);
    const staff=can(actor,['ops','support'],ticket.country);
    if(input.internal&&!staff)throw new ForbiddenException('Internal notes are for support operators.');
    const message=id();
    await db.query('INSERT INTO messages(id,ticket_id,tenant_id,country,author,body,internal) VALUES($1,$2,$3,$4,$5,$6,$7)',[message,key,ticket.tenant_id,ticket.country,actor.email,input.body,input.internal]);
    if(input.draftId)await db.query('DELETE FROM support_drafts WHERE id=$1 AND ticket_id=$2 AND subject=$3',[input.draftId,key,actor.subject]);
    await db.query(`UPDATE tickets SET last_activity_at=now(),first_response_at=CASE WHEN $2 AND NOT $3 THEN COALESCE(first_response_at,now()) ELSE first_response_at END,
      state=CASE WHEN NOT $2 AND state IN ('resolved','waiting_school') THEN 'open' WHEN $2 AND NOT $3 AND state='open' THEN 'in_progress' ELSE state END,
      resolved_at=CASE WHEN NOT $2 THEN NULL ELSE resolved_at END WHERE id=$1`,[key,staff,input.internal]);
    if(staff&&!input.internal){
      const tenant=await one(db,'SELECT * FROM tenants WHERE id=$1',[ticket.tenant_id]);
      const {general}=await settings(db,ticket.country);
      const link=(process.env.PUBLIC_URL||'http://localhost:3000')+'/support/'+key;
      if(general.supportEmailUpdates)await notify(db,'support:'+message,tenant!.email,'Reply to '+ticket.title,
        input.body+'\n\nView the conversation: '+link,ticket.country,{replyTo:replyAddress(ticket)});
      await tenantText(db,tenant!,'support:'+message,'SchoolOps support has replied. View the ticket: '+link);
    }
    await audit(db,actor.email,input.internal?'support.note':'support.reply',ticket.title,ticket.country,ticket.tenant_id);
    return {id:message};
  });
}
export async function updateTicket(store:Store,actor:Actor,key:string,input:z.infer<typeof supportUpdate>) {
  return store.transaction(async db=>{
    const ticket=await one(db,'SELECT * FROM tickets WHERE id=$1 FOR UPDATE',[key]);
    if(!ticket)throw new NotFoundException('Ticket not found.');
    requireRole(actor,['ops','support'],ticket.country);
    if(input.owner&&input.owner.toLowerCase()!==actor.email.toLowerCase()&&!await one(db,`SELECT id FROM effective_memberships WHERE lower(email)=lower($1) AND tenant_id IS NULL AND revoked_at IS NULL
      AND (country IS NULL OR country=$2) AND role IN ('owner','ops','support') LIMIT 1`,[input.owner,ticket.country]))throw new BadRequestException('Choose a support operator assigned to this country.');
    await db.query(`UPDATE tickets SET state=$2,owner=NULLIF($3,''),priority=$4,team=$5,last_activity_at=now(),
      resolved_at=CASE WHEN $2='resolved' THEN COALESCE(resolved_at,now()) ELSE NULL END WHERE id=$1`,
      [key,input.state,input.owner,input.priority,input.team]);
    await audit(db,actor.email,'support.updated',ticket.title,ticket.country,ticket.tenant_id);
    return {ok:true};
  });
}
export async function saveDraft(store:Store,actor:Actor,key:string,body:string) {
  const ticket=await one(store,'SELECT * FROM tickets WHERE id=$1',[key]);
  if(!ticket)throw new NotFoundException('Ticket not found.');
  requireRole(actor,['ops','support'],ticket.country);
  const draft=id();
  await store.transaction(async db=>{
    await db.query('INSERT INTO support_drafts(id,ticket_id,tenant_id,country,subject,body) VALUES($1,$2,$3,$4,$5,$6)',[draft,key,ticket.tenant_id,ticket.country,actor.subject,body]);
    await audit(db,actor.email,'support.reply_drafted',ticket.title,ticket.country,ticket.tenant_id);
  });
  return {id:draft,ticketId:key};
}
export async function inboundReply(store:Store,key:string,req:Request) {
  const provider=await one(store,"SELECT * FROM communication_providers WHERE id=$1 AND channel='email' AND driver='postmark'",[key]);
  if(!provider)throw new NotFoundException();
  await requireMailWebhook(store,provider,req);
  const data=z.object({From:z.email(),ToFull:z.array(z.object({Email:z.email()})).min(1).max(40),
    MessageID:z.string().min(1).max(240),StrippedTextReply:z.string().max(100_000).optional(),TextBody:z.string().max(100_000).optional()}).parse(req.body);
  const destination=data.ToFull.map(a=>a.Email.toLowerCase()).find(a=>/^support\+[a-z\d-]+\.[a-f\d]+@/.test(a));
  const keyMatch=destination?.match(/^support\+([a-z\d-]+)\.[a-f\d]+@/);
  if(!destination||!keyMatch)throw new BadRequestException('Include the ticket reply address.');
  return store.transaction(async db=>{
    const ticket=await one(db,'SELECT * FROM tickets WHERE id=$1 FOR UPDATE',[keyMatch[1]]);
    const expected=ticket&&replyAddress(ticket);
    if(!ticket||!expected||!same(expected.toLowerCase(),destination)||provider.country&&provider.country!==ticket.country)throw new ForbiddenException();
    const school=await one(db,'SELECT * FROM tenants WHERE id=$1 AND country=$2',[ticket.tenant_id,ticket.country]);
    const sender=data.From.toLowerCase();
    if(sender!==school?.email?.toLowerCase()&&!await one(db,`SELECT id FROM effective_memberships WHERE tenant_id=$1 AND country=$2 AND lower(email)=$3
      AND subject IS NOT NULL AND revoked_at IS NULL AND role IN ('school_owner','school_admin','school_support') LIMIT 1`,[ticket.tenant_id,ticket.country,sender]))throw new ForbiddenException('Sender is outside this school.');
    const body=(data.StrippedTextReply||data.TextBody||'').trim().slice(0,6500);
    if(!body)throw new BadRequestException('The reply is empty.');
    const inserted=await db.query(`INSERT INTO messages(id,ticket_id,tenant_id,country,author,body,internal,inbound_ref)
      VALUES($1,$2,$3,$4,$5,$6,false,$7) ON CONFLICT(inbound_ref) DO NOTHING RETURNING id`,[id(),ticket.id,ticket.tenant_id,ticket.country,sender,body,key+':'+data.MessageID]);
    if(inserted.rows.length){
      await db.query(`UPDATE tickets SET last_activity_at=now(),state=CASE WHEN state IN ('resolved','waiting_school') THEN 'open' ELSE state END,resolved_at=NULL WHERE id=$1`,[ticket.id]);
      await audit(db,sender,'support.email_reply',ticket.title,ticket.country,ticket.tenant_id);
    }
    return {ok:true};
  });
}
export async function contentList(db:Database,actor:Actor,country?:string) {
  const staff=anyOperator(actor);
  if(country&&!actor.memberships.some(m=>!m.country||m.country===country))throw new ForbiddenException();
  const codes=actor.memberships.flatMap(m=>m.country?[m.country]:[]);
  const all=actor.memberships.some(m=>!m.country&&!m.tenant_id);
  return (await db.query(`SELECT * FROM support_content WHERE (country='' OR ($1::text IS NULL OR country=$1) AND ($2 OR country=ANY($3::text[])))
    AND ($4 OR published AND kind='article') ORDER BY kind,title LIMIT 200`,[country||null,all,codes,staff])).rows;
}
export async function saveContent(store:Store,actor:Actor,input:z.infer<typeof contentSchema>) {
  requireRole(actor,input.country?['ops','support']:[],input.country||undefined);
  return store.transaction(async db=>{
    if(input.id){
      const old=await one(db,'SELECT country FROM support_content WHERE id=$1 FOR UPDATE',[input.id]);
      if(!old||old.country!==input.country)throw new NotFoundException('Support content not found.');
    }else if(input.country&&!await one(db,'SELECT code FROM countries WHERE code=$1',[input.country]))throw new BadRequestException('Unknown country.');
    const key=input.id||id();
    await db.query(`INSERT INTO support_content(id,country,kind,title,body,published) VALUES($1,$2,$3,$4,$5,$6)
      ON CONFLICT(id) DO UPDATE SET kind=EXCLUDED.kind,title=EXCLUDED.title,body=EXCLUDED.body,published=EXCLUDED.published,updated_at=now()`,
      [key,input.country,input.kind,input.title,input.body,input.published]);
    await audit(db,actor.email,'support.content.updated',input.title,input.country||null);
    return {id:key};
  });
}
export async function escalateTickets(store:Store) {
  await store.transaction(async db=>{
    const rows=await db.query(`UPDATE tickets SET escalated_at=now() WHERE id IN (
      SELECT id FROM tickets WHERE state<>'resolved' AND escalated_at IS NULL AND (
      (first_response_at IS NULL AND due_at<now()) OR resolution_due_at<now()) FOR UPDATE SKIP LOCKED LIMIT 40) RETURNING *`);
    for(const ticket of rows.rows){
      await audit(db,'scheduler','support.sla_escalated',ticket.title,ticket.country,ticket.tenant_id);
      const {general}=await settings(db,ticket.country);
      if(general.supportEmail)await notify(db,'support-escalation:'+ticket.id,general.supportEmail,'Support deadline exceeded','Review ticket '+ticket.id+' in SchoolOps.',ticket.country);
    }
  });
}
