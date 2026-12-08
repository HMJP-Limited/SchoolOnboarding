import {alertTicketTeam,eligibleAgents,ticketEvent} from './ticket-team';
import { createHash,createHmac } from 'node:crypto';
import { ForbiddenException, NotFoundException, ConflictException, BadRequestException } from '@nestjs/common';
import { z } from 'zod';
import { id, one, type Database, type Row, type Store } from './db';
import { audit, notify, job } from './events';
import { can, anyOperator, requireRole, same, type Actor } from './policy';
import { settings } from './settings';
import { requireMailWebhook } from './communications';
import type { Request } from './auth';
import {writeAttachment,deleteObject,media} from './files';
import { supportTeams } from './support-routing';

export const supportRoles=['ops','support','school_owner','school_admin','school_support'];
export const teams=supportTeams;
const draftFiles=z.array(z.object({filename:z.string().trim().min(1).max(180),type:z.enum(media),data:z.string().min(1).max(2_800_000)})).max(5).refine(files=>files.reduce((n,f)=>n+Buffer.from(f.data,'base64').length,0)<=2*1024*1024,'Attachments must total 2 MB or less.');
export const replySchema=z.object({files:draftFiles.optional(),body:z.string().trim().min(1).max(6500),internal:z.boolean().default(false),draftId:z.string().uuid().optional(),clientId:z.uuid().optional(),outcome:z.enum(['in_progress','waiting_school','resolved']).optional(),format:z.enum(['plain','markdown']).optional()});
export const supportUpdate=z.object({state:z.enum(['open','in_progress','waiting_school','resolved']),owner:z.string().trim().max(180),revision:z.number().int().nonnegative().optional(),
  priority:z.enum(['normal','high','urgent']),team:z.enum(teams).default('General')});
export const contentSchema=z.object({id:z.uuid().optional(),country:z.string().regex(/^([A-Z]{2})?$/),kind:z.enum(['article','template']),
  title:z.string().trim().min(1).max(160),body:z.string().trim().min(1).max(12000),published:z.boolean()});
export const searchSchema=z.object({country:z.string().regex(/^[A-Z]{2}$/).optional(),q:z.string().max(180).default(''),
  state:z.enum(['all','unresolved','priority','open','in_progress','waiting_school','resolved']).default('all'),team:z.enum(teams).optional(),
  participating:z.enum(['me']).optional(),owner:z.string().max(180).optional(),offset:z.coerce.number().int().min(0).max(1_000_000).default(0),
  limit:z.coerce.number().int().min(1).max(100).default(30)});

export async function searchTickets(db:Database,actor:Actor,input:z.infer<typeof searchSchema>) {
  const staff=actor.memberships.filter(m=>!m.tenant_id&&['owner','ops','support'].includes(m.role));
  const global=staff.some(m=>!m.country), countries=staff.filter(m=>m.country).map(m=>m.country);
  const tenants=actor.memberships.filter(m=>m.tenant_id&&supportRoles.includes(m.role)).map(m=>m.tenant_id);
  if(input.country&&!global&&!countries.includes(input.country)&&!actor.memberships.some(m=>m.country===input.country&&tenants.includes(m.tenant_id)))throw new ForbiddenException('Country is outside your support scope.');
  const rows=await db.query(`SELECT t.*,s.name AS school_name FROM tickets t JOIN tenants s ON s.id=t.tenant_id AND s.country=t.country
    WHERE ($1::boolean OR t.country=ANY($2::text[]) OR t.tenant_id=ANY($3::text[]))
    AND ($4::text IS NULL OR t.country=$4) AND ($5='all' OR t.state=$5 OR t.state<>'resolved' AND ($5='unresolved' OR $5='priority' AND t.priority<>'normal'))
    AND ($6::text IS NULL OR t.team=$6) AND ($7::text IS NULL OR COALESCE(t.owner,'')=$7)
    AND ($8='' OR t.title ILIKE '%'||$8||'%' OR s.name ILIKE '%'||$8||'%' OR EXISTS
      (SELECT 1 FROM messages m WHERE m.ticket_id=t.id AND (NOT m.internal OR $1 OR t.country=ANY($2::text[])) AND m.body ILIKE '%'||$8||'%'))
    AND (NOT $11::boolean OR ((lower(t.owner)=$12 OR EXISTS(SELECT 1 FROM ticket_collaborators cc WHERE cc.ticket_id=t.id AND cc.email=$12)) AND ($1 OR t.country=ANY($2::text[]))))
    ORDER BY COALESCE(t.last_activity_at,t.created_at) DESC,t.id LIMIT $9 OFFSET $10`,
    [global,countries,tenants,input.country||null,input.state,input.team||null,input.owner??null,input.q,input.limit+1,input.offset,input.participating==='me',actor.email.toLowerCase()]);
  return {items:rows.rows.slice(0,input.limit),hasMore:rows.rows.length>input.limit};
}
export async function ticketDetails(db:Database,actor:Actor,key:string) {
  const ticket=await one(db,'SELECT * FROM tickets WHERE id=$1',[key]);
  if(!ticket)throw new NotFoundException('Ticket not found.');
  requireRole(actor,supportRoles,ticket.country,ticket.tenant_id);
  const staff=can(actor,['ops','support'],ticket.country);
  const [messages,attachments,drafts]=await Promise.all([
    db.query('SELECT id,author,body,internal,format,created_at FROM messages WHERE ticket_id=$1 AND (NOT internal OR $2) ORDER BY created_at,id',[key,staff]),
    db.query('SELECT id,filename,content_type,internal,message_id FROM attachments WHERE ticket_id=$1 AND (NOT internal OR $2) ORDER BY filename',[key,staff]),
    db.query('SELECT id,body,internal,format,created_at,jsonb_array_length(files) AS attachment_count FROM support_drafts WHERE ticket_id=$1 AND subject=$2 AND (NOT internal OR $3) ORDER BY created_at DESC LIMIT 10',[key,actor.subject,staff]),
  ]);
  const team=staff?{agents:await eligibleAgents(db,ticket.country),collaborators:(await db.query('SELECT email,added_at FROM ticket_collaborators WHERE ticket_id=$1 ORDER BY email',[key])).rows,
    activity:(await db.query('SELECT actor,action,detail,created_at FROM ticket_activity WHERE ticket_id=$1 ORDER BY created_at DESC,id DESC LIMIT 100',[key])).rows}:undefined;
  return {ticket,team,messages:messages.rows,attachments:attachments.rows,drafts:drafts.rows};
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
  const objects:string[]=[];
  const filesHash=input.files?.length?createHash('sha256').update(JSON.stringify(input.files)).digest('hex'):null;
  try{return await store.transaction(async db=>{
    const ticket=await one(db,'SELECT * FROM tickets WHERE id=$1 FOR UPDATE',[key]);
    if(!ticket)throw new NotFoundException('Ticket not found.');
    requireRole(actor,supportRoles,ticket.country,ticket.tenant_id);
    const staff=can(actor,['ops','support'],ticket.country);
    if(input.internal&&!staff)throw new ForbiddenException('Internal notes are for support operators.');
    if(input.outcome&&(!staff||input.internal))throw new ForbiddenException('Only a public staff reply can set the ticket status.');
    const token=input.clientId?createHash('sha256').update(JSON.stringify([actor.subject,input.clientId])).digest('hex'):null;
    if(token){
      const prior=await one(db,'SELECT * FROM messages WHERE ticket_id=$1 AND client_key=$2',[key,token]);
      if(prior){
        if((prior.files_hash||null)!==filesHash||prior.body!==input.body||prior.internal!==input.internal||prior.format!==(input.format||'plain')||prior.reply_outcome!==(input.outcome||null))throw new ConflictException('This reply reference has already been used.');
        return {id:prior.id};
      }
    }
    let files=input.files;
    if(input.draftId){
      const draft=await one(db,'DELETE FROM support_drafts WHERE id=$1 AND ticket_id=$2 AND subject=$3 AND internal=$4 RETURNING id,files',[input.draftId,key,actor.subject,input.internal]);
      if(!draft)throw new ConflictException('This draft is unavailable for the selected audience.');
      files??=draft.files;
    }
    const message=id();
    await db.query(`INSERT INTO messages(id,ticket_id,tenant_id,country,author,body,internal,format,client_key,reply_outcome,files_hash)
      VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)`,[message,key,ticket.tenant_id,ticket.country,actor.email,input.body,input.internal,input.format||'plain',token,input.outcome||null,filesHash]);
    for(const file of files||[]){
      const object=await writeAttachment(ticket.country,file.type,file.data);objects.push(object);
      await db.query('INSERT INTO attachments(id,ticket_id,tenant_id,country,object_key,filename,content_type,internal,scanned_at,message_id) VALUES($1,$2,$3,$4,$5,$6,$7,$8,now(),$9)',[id(),key,ticket.tenant_id,ticket.country,object,file.filename,file.type,input.internal,message]);
    }
    await db.query(`UPDATE tickets SET last_activity_at=now(),first_response_at=CASE WHEN $2 AND NOT $3 THEN COALESCE(first_response_at,now()) ELSE first_response_at END,
      state=CASE WHEN $4::text IS NOT NULL THEN $4 WHEN NOT $2 AND state IN ('resolved','waiting_school') THEN 'open' WHEN $2 AND NOT $3 AND state='open' THEN 'in_progress' ELSE state END,
      resolved_at=CASE WHEN $4='resolved' THEN coalesce(resolved_at,now()) WHEN $4 IS NOT NULL OR NOT $2 THEN NULL ELSE resolved_at END,
      routing_revision=routing_revision+CASE WHEN NOT $3 THEN 1 ELSE 0 END WHERE id=$1`,[key,staff,input.internal,input.outcome||null]);
    if(input.outcome)await ticketEvent(db,ticket,actor.email,'status',input.outcome);
    if(staff&&!input.internal){
      const tenant=await one(db,'SELECT * FROM tenants WHERE id=$1',[ticket.tenant_id]);
      const {general}=await settings(db,ticket.country);
      const link=(process.env.PUBLIC_URL||'http://localhost:3000')+'/support/'+key;
      if(general.supportEmailUpdates)await notify(db,'support:'+message,tenant!.email,'Reply to '+ticket.title,
        input.body+'\n\nView the conversation: '+link,ticket.country,{replyTo:replyAddress(ticket)});
      await tenantText(db,tenant!,'support:'+message,'SchoolOps support has replied. View the ticket: '+link);
    }
    await alertTicketTeam(db,ticket,actor.email,message,input.internal?'Internal ticket note':'Ticket reply');
    await audit(db,actor.email,input.internal?'support.note':'support.reply',ticket.title,ticket.country,ticket.tenant_id);
    return {id:message};
  });}catch(error){
    for(const object of objects)if(!await one(store,'SELECT id FROM attachments WHERE object_key=$1',[object]))await deleteObject(object);
    throw error;
  }
}
export async function updateTicket(store:Store,actor:Actor,key:string,input:z.infer<typeof supportUpdate>) {
  return store.transaction(async db=>{
    await db.query('SELECT pg_advisory_xact_lock_shared(49610531)');
    const ticket=await one(db,'SELECT * FROM tickets WHERE id=$1 FOR UPDATE',[key]);
    if(!ticket)throw new NotFoundException('Ticket not found.');
    requireRole(actor,['ops','support'],ticket.country);
    if(input.revision!==undefined&&input.revision!==ticket.routing_revision)throw new ConflictException('Ticket routing changed. Reload before saving.');
    const owner=input.owner.toLowerCase();
    if(owner&&!(await eligibleAgents(db,ticket.country)).some(a=>a.email===owner))throw new BadRequestException('Choose an active support operator assigned to this country.');
    await db.query(`UPDATE tickets SET state=$2,owner=NULLIF($3,''),priority=$4,team=$5,last_activity_at=now(),routing_revision=routing_revision+1,
      resolved_at=CASE WHEN $2='resolved' THEN COALESCE(resolved_at,now()) ELSE NULL END WHERE id=$1`,
      [key,input.state,owner,input.priority,input.team]);
    if(owner)await db.query('DELETE FROM ticket_collaborators WHERE ticket_id=$1 AND email=$2',[key,owner]);
    await ticketEvent(db,ticket,actor.email,'updated',[input.state,input.priority,input.team,owner||'Unassigned'].join(' · '));
    if(owner!==(ticket.owner||'').toLowerCase())await alertTicketTeam(db,{...ticket,owner},actor.email,id(),'Ticket reassigned',ticket.owner?[ticket.owner]:[]);
    await audit(db,actor.email,'support.updated',ticket.title,ticket.country,ticket.tenant_id);
    return {ok:true};
  });
}
export const draftInput=z.object({files:draftFiles.optional(),body:z.string().trim().min(1).max(6500),id:z.uuid().optional(),internal:z.boolean().optional(),format:z.enum(['plain','markdown']).optional()});
export async function saveDraft(store:Store,actor:Actor,key:string,body:string,options:Omit<z.infer<typeof draftInput>,'body'>={}){
  return store.transaction(async db=>{
    const ticket=await one(db,'SELECT * FROM tickets WHERE id=$1 FOR UPDATE',[key]);if(!ticket)throw new NotFoundException();
    requireRole(actor,supportRoles,ticket.country,ticket.tenant_id);
    if(options.internal&&!can(actor,['ops','support'],ticket.country))throw new ForbiddenException();
    const draft=options.id||id();
    const written=await one(db,`INSERT INTO support_drafts(id,ticket_id,tenant_id,country,subject,body,internal,format,files) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9)
      ON CONFLICT(id) DO UPDATE SET body=excluded.body,files=coalesce(excluded.files,support_drafts.files),internal=excluded.internal,format=excluded.format,created_at=now()
      WHERE support_drafts.subject=excluded.subject AND support_drafts.ticket_id=excluded.ticket_id AND support_drafts.internal=excluded.internal RETURNING id`,[draft,key,ticket.tenant_id,ticket.country,actor.subject,body,options.internal||false,options.format||'plain',options.files?JSON.stringify(options.files):null]);
    if(!written)throw new NotFoundException();
    await audit(db,actor.email,'support.reply_drafted',ticket.title,ticket.country,ticket.tenant_id);
    return {id:draft,ticketId:key};
  });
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
      await alertTicketTeam(db,ticket,sender,inserted.rows[0].id,'School replied by email');
      await audit(db,sender,'support.email_reply',ticket.title,ticket.country,ticket.tenant_id);
    }
    return {ok:true};
  });
}
export async function contentList(db:Database,actor:Actor,country?:string) {
  if(country&&!actor.memberships.some(m=>!m.country||m.country===country))throw new ForbiddenException();
  const codes=actor.memberships.flatMap(m=>m.country?[m.country]:[]);
  const all=actor.memberships.some(m=>!m.country&&!m.tenant_id);
  const grants=actor.memberships.filter(m=>!m.tenant_id&&['owner','ops','support'].includes(m.role));
  const globalSupport=grants.some(m=>!m.country),supportCountries=grants.flatMap(m=>m.country?[m.country]:[]);
  return (await db.query(`SELECT * FROM support_content WHERE (country='' OR ($1::text IS NULL OR country=$1) AND ($2 OR country=ANY($3::text[])))
    AND (published AND kind='article' OR $4 OR country=ANY($5::text[]) OR country='' AND $6)
    ORDER BY kind,title LIMIT 200`,[country||null,all,codes,globalSupport,supportCountries,grants.length>0])).rows;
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
