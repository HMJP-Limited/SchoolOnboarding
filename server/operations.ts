import { BadRequestException, ConflictException, ForbiddenException, NotFoundException } from '@nestjs/common';
import { z } from 'zod';
import { type Store, type Database, type Row, id, json, one, demo } from './db';
import { digest, anyOperator, globalOwner, can, requireRole, modules, countryCode, currencyCode, secretRef, schoolStatus, addDays, today, type Actor } from './policy';
import { audit, changed, notify, safeJob } from './events';
import { token } from './auth';
import { applyPayment } from './billing';
import { calculateCredit,nextDocumentNumber } from './tax';
import { supportDeadline } from './support-time';
import { settings } from './settings';

const text=(max=150)=>z.string().trim().min(1).max(max);
const optionalText=(max=150)=>z.string().trim().max(max).default('');
const email=z.email().max(254).transform(value=>value.toLowerCase());
export const countrySchema=z.string().regex(countryCode);
const campusSchema=z.object({name:text(),address:text(500)});
const isoCurrency=z.string().regex(currencyCode).refine(value=>Intl.supportedValuesOf('currency').includes(value),'Use an ISO currency code.');
const optionalUrl=z.union([z.url(),z.literal('')]).default('');
export const marketSchema=z.object({
  code:countrySchema, name:text(), state:z.enum(['draft','pilot','open','paused']),
  currencies:z.array(isoCurrency).min(1).max(20), defaultCurrency:isoCurrency,
  locale:text(35), timezone:text(50).refine(value=>{try{new Intl.DateTimeFormat('en',{timeZone:value});return true;}catch{return false;}}),
  issuer:optionalText(), taxNumber:optionalText(), taxBps:z.number().int().min(0).max(10_000).default(0),
  termsVersion:text(40), termsText:optionalText(8000), verificationRequirements:optionalText(3000),
  graceDays:z.number().int().min(0).max(90).default(7), retentionDays:z.number().int().min(1).max(3650).default(365), pilotEmails:z.array(email).max(500).default([]),
  deployment:z.object({label:text(),region:text(),portalUrl:optionalUrl,webhookUrl:optionalUrl,
    credentialRef:z.string().regex(secretRef), signingRef:z.string().regex(secretRef)}).optional(),
}).refine(market=>market.currencies.includes(market.defaultCurrency),'The default currency must be enabled.');
export const applicationSchema=z.object({
  country:countrySchema,name:text(),legalName:text(),type:text(),address:text(500),city:text(),contactName:text(),email,
  phone:optionalText(40),website:optionalUrl, enrolment:z.number().int().min(0).max(1_000_000),
  modules:z.array(z.enum(modules)).min(1).max(modules.length),campuses:z.array(campusSchema).min(1).max(30),
  termsVersion:text(40),accepted:z.literal(true),
});
export const reviewSchema=z.object({action:z.enum(['approve','reject','needs_info','assign','withdraw']),note:optionalText(2000),owner:optionalText()});
export const ticketSchema=z.object({tenantId:text(),title:text(180),body:text(6500),priority:z.enum(['normal','high','urgent']).default('normal')});
export const inviteSchema=z.object({email,role:z.enum(['school_admin','school_billing','school_support'])});
export const tenantEditSchema=z.object({name:text(),city:text(),address:text(500),contactName:text(),billingAddress:optionalText(500),billingEmail:z.union([email,z.literal('')]).default(''),buyerTaxNumber:optionalText(90),phone:optionalText(40),textOptIn:z.boolean().optional()});
export const approvalSchema=z.object({kind:z.enum(['suspend','restore','trial','archive','non_renew','confirm_transfer','refund','credit','reversal']),
  reason:text(1000),invoiceId:optionalText(),paymentId:optionalText(),reference:optionalText(),amount:z.number().int().positive().max(1_000_000_000_000).optional(),
  days:z.number().int().min(1).max(180).optional(),creditLine:z.number().int().min(0).max(25).optional(),
});

export async function publicMarkets(store: Store) {
  const result=await store.query(`SELECT code,name,state,config FROM countries WHERE state IN ('open','pilot') ORDER BY name`);
  return result.rows.map(row=>({code:row.code,name:row.name,state:row.state,termsVersion:row.config.termsVersion,termsText:row.config.termsText,
    verificationRequirements:row.config.verificationRequirements,locale:row.config.locale}));
}

export async function saveMarket(store: Store, actor: Actor, market: z.infer<typeof marketSchema>, intent?:'create'|'update') {
  requireRole(actor,[]);
  if (['open','pilot'].includes(market.state) && !demo &&
      (!market.termsText || !market.issuer && !await one(store,'SELECT id FROM invoice_profiles WHERE country=$1 AND effective_on<=CURRENT_DATE',[market.code]))) {
    throw new BadRequestException('Set signup terms and an invoice issuer before opening this country.');
  }
  for(const url of [market.deployment?.portalUrl,market.deployment?.webhookUrl]) {
    if (url && new URL(url).protocol!=='https:' && !demo) throw new BadRequestException('Deployment URLs must use HTTPS.');
  }
  if (market.deployment?.webhookUrl && !allowedHost(market.deployment.webhookUrl)) throw new BadRequestException('Webhook host is not approved.');
  const {code,name,state,deployment,...config}=market;
  return store.transaction(async db=>{
    if(intent==='update'&&!await one(db,'SELECT code FROM countries WHERE code=$1 FOR UPDATE',[code]))throw new NotFoundException('Country not found.');
    const result=await db.query(`INSERT INTO countries VALUES($1,$2,$3,$4) ON CONFLICT(code) ${intent==='create'?'DO NOTHING':'DO UPDATE SET name=EXCLUDED.name,state=EXCLUDED.state,config=EXCLUDED.config'} RETURNING code`,
      [code,name,state,json({...config,currencies:[...new Set(config.currencies)]})]);
    if(intent==='create'&&!result.rows.length)throw new ConflictException('This country already exists.');
    if(deployment)await db.query(`INSERT INTO deployments(id,country,label,region,portal_url,webhook_url,credential_ref,signing_ref)
      VALUES($1,$2,$3,$4,$5,$6,$7,$8) ON CONFLICT(country) DO UPDATE
      SET label=EXCLUDED.label,region=EXCLUDED.region,portal_url=EXCLUDED.portal_url,webhook_url=EXCLUDED.webhook_url,credential_ref=EXCLUDED.credential_ref,signing_ref=EXCLUDED.signing_ref`,
      [code.toLowerCase()+'-sms',code,deployment.label,deployment.region,deployment.portalUrl||null,deployment.webhookUrl||null,deployment.credentialRef,deployment.signingRef]);
    await audit(db,actor.email,'country.updated',name+' configuration updated',code);
    return {ok:true};
  });
}

export function allowedHost(url: string) {
  const target=new URL(url);
  return (target.protocol==='https:' || demo && target.protocol==='http:') && !target.username && !target.password &&
    (process.env.APPROVED_INTEGRATION_HOSTS||'').split(',').map(name=>name.trim().toLowerCase()).includes(target.hostname);
}

export async function submitApplication(store: Store, input: z.infer<typeof applicationSchema>) {
  return store.transaction(async db=>{
    const market=await one(db,'SELECT * FROM countries WHERE code=$1 FOR SHARE',[input.country]);
    if (!market || market.state==='paused' || market.state==='draft' ||
      (market.state==='pilot' && !market.config.pilotEmails.includes(input.email))) throw new ForbiddenException('Applications are not open for this address and country.');
    if (market.config.termsVersion!==input.termsVersion) throw new ConflictException('Country terms changed. Reload and review the latest version.');
    const key=id(), verification=token();
    const {name,email,country,termsVersion,...profile}=input;
    await db.query(`INSERT INTO applications(id,country,name,email,status,profile,verification_hash,verification_expires,terms_version)
      VALUES($1,$2,$3,$4,'unverified',$5,$6,now()+interval '2 days',$7)`,
      [key,country,name,email,json({...profile,termsText:market.config.termsText}),digest(verification),termsVersion]);
    await notify(db,'verify:'+key,email,'Verify your school application',
      'Verify your email to send the application for review. '+(process.env.PUBLIC_URL||'http://localhost:3000')+'/verify?token='+encodeURIComponent(verification),country);
    await audit(db,email,'application.received',name+' started an application',country);
    return {id:key, ...(demo?{verificationUrl:'/verify?token='+verification}:{})};
  });
}

export async function verifyApplication(store: Store, value: string) {
  return store.transaction(async db=>{
    const result=await db.query(`UPDATE applications SET verified_at=now(),status='submitted',edit_hash=verification_hash,edit_expires=now()+interval '2 days',verification_hash=NULL,verification_expires=NULL,updated_at=now()
      WHERE verification_hash=$1 AND verification_expires>now() AND status='unverified' RETURNING id,name,country,email`,[digest(value)]);
    const application=result.rows[0];
    if (!application) throw new BadRequestException('This verification link is no longer valid.');
    await audit(db,application.email,'application.submitted',application.name+' applied',application.country);
    return {id:application.id,name:application.name,updateUrl:'/application-update?token='+encodeURIComponent(value)};
  });
}

export async function schoolInvite(db: Database, tenant: Row, address: string, role: string) {
  const key=id(), invite=token();
  const result=await db.query(`INSERT INTO memberships(id,email,country,tenant_id,role,invite_hash,invite_expires)
    VALUES($1,$2,$3,$4,$5,$6,now()+interval '7 days')
    ON CONFLICT(email,country,tenant_id,role) DO UPDATE SET invite_hash=EXCLUDED.invite_hash,invite_expires=EXCLUDED.invite_expires
    WHERE memberships.subject IS NULL AND memberships.revoked_at IS NULL RETURNING id`,[key,address,tenant.country,tenant.id,role,digest(invite)]);
  if (!result.rows.length) throw new ConflictException('This account already has that role.');
  await notify(db,'invite:'+key,address,'Your school portal invitation',
    'Sign in with this email to accept. '+(process.env.PUBLIC_URL||'http://localhost:3000')+'/invite?token='+encodeURIComponent(invite),tenant.country);
  return {ok:true,...(demo?{invitationUrl:'/invite?token='+invite}:{})};
}

export async function reviewApplication(store: Store, actor: Actor, key: string, input: z.infer<typeof reviewSchema>) {
  return store.transaction(async db=>{
    const application=await one(db,'SELECT * FROM applications WHERE id=$1 FOR UPDATE',[key]);
    if (!application) throw new NotFoundException('Application not found.');
    requireRole(actor,['ops'],application.country);
    if (input.action==='approve' && application.status==='approved') {
      const tenant=await one(db,'SELECT id FROM tenants WHERE application_id=$1',[key]);
      return {ok:true,tenantId:tenant?.id};
    }
    if (!application.verified_at || !['submitted','needs_info'].includes(application.status)) throw new ConflictException('This application is not awaiting review.');
    if (['reject','needs_info','withdraw'].includes(input.action) && !input.note) throw new BadRequestException('Add a reason for this decision.');
    let tenantId:string|undefined;
    if (input.action==='approve') {
      if (!application.owner && !input.owner) input.owner=actor.email;
      const deployment=await one(db,'SELECT id FROM deployments WHERE country=$1',[application.country]);
      tenantId=id();
      const duplicates=await one(db,`SELECT id FROM tenants WHERE country=$1 AND lower(name)=lower($2) AND status<>'archived' LIMIT 1`,[application.country,application.name]);
      if (duplicates && !input.note) throw new ConflictException('A school with this name already exists. Record the verification reason to approve.');
      const result=await db.query(`INSERT INTO tenants(id,country,application_id,deployment_id,name,email,status,profile)
        VALUES($1,$2,$3,$4,$5,$6,'pending',$7) RETURNING *`,[tenantId,application.country,key,deployment?.id,application.name,application.email,json(application.profile)]);
      for(const campus of application.profile.campuses) await db.query('INSERT INTO campuses VALUES($1,$2,$3,$4,$5)',[id(),tenantId,application.country,campus.name,campus.address]);
      await schoolInvite(db,result.rows[0],application.email,'school_owner');
      await changed(db,tenantId,'tenant.created');
    }
    const next: Record<string,string>={approve:'approved',reject:'rejected',needs_info:'needs_info',withdraw:'withdrawn',assign:application.status};
    await db.query('UPDATE applications SET status=$2,owner=COALESCE(NULLIF($3,\'\'),owner),note=$4,updated_at=now() WHERE id=$1',[key,next[input.action],input.owner||actor.email,input.note||null]);
    if (input.action==='needs_info') {
      const edit=token();
      await db.query("UPDATE applications SET edit_hash=$2,edit_expires=now()+interval '14 days' WHERE id=$1",[key,digest(edit)]);
      await notify(db,'review:'+id(),application.email,'School application details requested',input.note+'\n\n'+
        (process.env.PUBLIC_URL||'http://localhost:3000')+'/application-update?token='+encodeURIComponent(edit),application.country);
    } else if (input.action==='reject') {
      await notify(db,'review:'+id(),application.email,'School application decision',input.note,application.country);
    }
    await audit(db,actor.email,'application.'+input.action,application.name+(input.note?' · '+input.note:''),application.country,tenantId);
    return {ok:true,tenantId};
  });
}

function scope(actor: Actor, country?: string) {
  const countries=actor.memberships.filter(m=>!m.tenant_id && m.country).map(m=>m.country);
  const all=actor.memberships.some(m=>!m.tenant_id && !m.country);
  const tenants=actor.memberships.filter(m=>m.tenant_id).map(m=>m.tenant_id);
  if (country && !all && !countries.includes(country) && !actor.memberships.some(m=>m.tenant_id && m.country===country)) throw new ForbiddenException('This country is outside your scope.');
  return [all,countries,tenants,country||null];
}

export async function snapshot(store: Store, actor: Actor, country?: string) {
  const values=scope(actor,country);
  const visible='($1::boolean OR country=ANY($2::text[]) OR tenant_id=ANY($3::text[])) AND ($4::text IS NULL OR country=$4)';
  const marketVisible='($1::boolean OR code=ANY($2::text[]) OR code IN (SELECT country FROM tenants WHERE id=ANY($3::text[]))) AND ($4::text IS NULL OR code=$4)';
  const tenantVisible='($1::boolean OR country=ANY($2::text[]) OR id=ANY($3::text[])) AND ($4::text IS NULL OR country=$4)';
  const operator=anyOperator(actor);
  const canSeeFinance=(record: Row)=>can(actor,['finance','ops','school_owner','school_admin','school_billing'],record.country,record.tenant_id);
  const canSeeSupport=(record: Row)=>can(actor,['ops','support','school_owner','school_admin','school_support'],record.country,record.tenant_id);
  const [markets,deployments,applications,tenants,invoices,tickets,activity,agreements,campuses,grants,controls,routes,jobs,approvals,payments,counts,groups]=await Promise.all([
    store.query('SELECT * FROM countries WHERE '+marketVisible+' ORDER BY name',values),
    store.query('SELECT * FROM deployments WHERE country IN (SELECT code FROM countries WHERE '+marketVisible+') ORDER BY country',values),
    operator?store.query(`SELECT ap.*, EXISTS (SELECT 1 FROM tenants t WHERE t.country=ap.country AND lower(t.name)=lower(ap.name)) AS duplicate
      FROM applications ap WHERE ($1::boolean OR ap.country=ANY($2::text[])) AND ($4::text IS NULL OR ap.country=$4) AND $3::text[] IS NOT NULL ORDER BY created_at DESC LIMIT 300`,values):{rows:[]},
    store.query('SELECT * FROM tenants WHERE '+tenantVisible+' ORDER BY created_at DESC,id LIMIT 500',values),
    store.query('SELECT * FROM invoices WHERE '+visible+' ORDER BY created_at DESC,id LIMIT 500',values),
    store.query('SELECT * FROM tickets WHERE '+visible+' ORDER BY created_at DESC LIMIT 400',values),
    operator?store.query('SELECT * FROM audit WHERE '+visible+' ORDER BY created_at DESC LIMIT 50',values):{rows:[]},
    store.query('SELECT * FROM agreements WHERE '+visible+' ORDER BY version DESC LIMIT 500',values),
    store.query('SELECT * FROM campuses WHERE '+visible+' ORDER BY name LIMIT 1000',values),
    store.query('SELECT * FROM grants WHERE '+visible+' ORDER BY module LIMIT 2000',values),
    store.query('SELECT * FROM controls WHERE key IN (\'approvals\',\'outage\')'),
    operator?store.query('SELECT * FROM routes WHERE country IN (SELECT code FROM countries WHERE '+marketVisible+') ORDER BY country,currency,priority',values):{rows:[]},
    operator?store.query('SELECT * FROM jobs WHERE country IN (SELECT code FROM countries WHERE '+marketVisible+') AND (state=\'failed\' OR kind=\'finance\') ORDER BY available_at DESC LIMIT 150',values):{rows:[]},
    operator?store.query('SELECT * FROM approvals WHERE '+visible+' ORDER BY created_at DESC LIMIT 150',values):{rows:[]},
    operator?store.query('SELECT p.*,i.tenant_id,i.number FROM payments p JOIN invoices i ON i.id=p.invoice_id WHERE ($1::boolean OR p.country=ANY($2::text[]) OR i.tenant_id=ANY($3::text[])) AND ($4::text IS NULL OR p.country=$4) ORDER BY p.created_at DESC LIMIT 300',values):{rows:[]},
    store.query('SELECT * FROM student_counts WHERE '+visible+' ORDER BY period DESC,revision DESC LIMIT 500',values),
    store.query('SELECT DISTINCT g.* FROM school_groups g JOIN tenants t ON t.group_id=g.id WHERE ($1::boolean OR t.country=ANY($2::text[]) OR t.id=ANY($3::text[])) AND ($4::text IS NULL OR t.country=$4) ORDER BY g.name',values),
  ]);
  const visibleInvoices=invoices.rows.filter(canSeeFinance);
  const visibleTickets=tickets.rows.filter(canSeeSupport);
  const visiblePayments=payments.rows.filter(p=>can(actor,['finance'],p.country));
  return {
    actor:{ email:actor.email,owner:globalOwner(actor),operator,memberships:actor.memberships,demo },
    countries:markets.rows.map(m=>globalOwner(actor)?m:{...m,config:{...m.config,pilotEmails:undefined}}),
    deployments:deployments.rows.map(d=>globalOwner(actor)?d:{id:d.id,country:d.country,label:d.label,region:d.region}),
    applications:applications.rows.filter(app=>can(actor,['ops'],app.country)).map(({verification_hash,verification_expires,edit_hash,edit_expires,...app})=>app),
    tenants:tenants.rows.map((t):Row=>({...t,effectiveStatus:schoolStatus(t),...(operator||can(actor,['school_owner','school_admin'],t.country,t.id)?{}:{email:undefined,profile:undefined})})),
    invoices:visibleInvoices, tickets:visibleTickets, activity:activity.rows, agreements:agreements.rows.filter(canSeeFinance),
    campuses:campuses.rows, grants:grants.rows, controls:Object.fromEntries(controls.rows.map(r=>[r.key,r.value])),
    routes:globalOwner(actor)?routes.rows.map(({secret_ref,config,...row})=>({...row,secret_ref:secret_ref.startsWith('VAULT_')?'':secret_ref,hasCredential:Boolean(secret_ref),config:{...config,webhookRef:undefined}})):[], jobs:jobs.rows.map(safeJob), approvals:approvals.rows.filter(r=>can(actor,financeAction(r.kind)?['finance']:['ops'],r.country)),payments:visiblePayments.map(({route_snapshot,...row})=>row),
    counts:counts.rows.filter(canSeeFinance),groups:groups.rows,
  };
}

export async function submitTicket(store: Store, actor:Actor, input:z.infer<typeof ticketSchema>) {
  return store.transaction(async db=>{
    const tenant=await one(db,'SELECT * FROM tenants WHERE id=$1',[input.tenantId]);
    if (!tenant || tenant.status==='archived') throw new NotFoundException('School not found.');
    requireRole(actor,['ops','support','school_owner','school_admin','school_support'],tenant.country,tenant.id);
    const key=id();
    const {general}=await settings(db,tenant.country);
    const now=new Date();
    const factor=input.priority==='urgent'?.25:input.priority==='high'?.5:1;
    const response=supportDeadline(now,general.supportReplyHours*factor,general);
    const resolution=supportDeadline(now,general.supportResolutionHours*factor,general);
    await db.query(`INSERT INTO tickets(id,tenant_id,country,title,priority,state,due_at,resolution_due_at,last_activity_at) VALUES($1,$2,$3,$4,$5,'open',$6,$7,now())`,[key,tenant.id,tenant.country,input.title,input.priority,response,resolution]);
    await db.query('INSERT INTO messages(id,ticket_id,tenant_id,country,author,body,internal) VALUES($1,$2,$3,$4,$5,$6,false)',[id(),key,tenant.id,tenant.country,actor.email,input.body]);
    await audit(db,actor.email,'support.opened',tenant.name+' · '+input.title,tenant.country,tenant.id);
    return {id:key};
  });
}

export function financeAction(kind:string) {
  return ['confirm_transfer','refund','credit','reversal'].includes(kind);
}

async function applyApproval(db: Database, row: Row, actor: Actor) {
  const tenant=await one(db,'SELECT * FROM tenants WHERE id=$1 FOR UPDATE',[row.tenant_id]);
  if (!tenant) throw new NotFoundException('School not found.');
  if (tenant.status==='archived') throw new ConflictException('This school is archived.');
  const data=row.payload;
  if (financeAction(row.kind)) {
    const invoice=await one(db,'SELECT * FROM invoices WHERE id=$1 AND tenant_id=$2 FOR UPDATE',[data.invoiceId,tenant.id]);
    if (!invoice || !data.amount || !data.reference) throw new BadRequestException('An invoice, amount and reconciliation reference are required.');
    if (row.kind==='confirm_transfer') {
      const reference=invoice.country+':'+data.reference;
      const existing=await one(db,"SELECT * FROM payments WHERE provider='offline' AND reference=$1 FOR UPDATE",[reference]);
      if(existing && (existing.invoice_id!==invoice.id || existing.state!=='reported')) throw new ConflictException('This bank reference has already been reconciled.');
      const paymentId=existing?.id || id();
      if(!existing) await db.query(`INSERT INTO payments(id,invoice_id,country,provider,reference,currency,amount,state)
        VALUES($1,$2,$3,'offline',$4,$5,$6,'verified')`,[paymentId,invoice.id,invoice.country,reference,invoice.currency,data.amount]);
      await applyPayment(db,invoice.id,{id:paymentId,amount:data.amount,currency:invoice.currency});
    } else if (row.kind==='credit') {
      if (data.amount>Number(invoice.amount)-Number(invoice.allocated)) throw new ConflictException('Credit exceeds the invoice balance.');
      const paymentId=id();
      await db.query(`INSERT INTO payments(id,invoice_id,country,provider,reference,currency,amount,state) VALUES($1,$2,$3,'credit',$4,$5,$6,'verified')`,
        [paymentId,invoice.id,invoice.country,invoice.id+':'+data.reference,invoice.currency,data.amount]);
      const day=today();
      const number=await nextDocumentNumber(db,invoice.country,'credit',invoice.snapshot.creditSeries||invoice.country+'C',day);
      const breakdown=await calculateCredit(db,invoice,data.amount,data.creditLine);
      await db.query('INSERT INTO adjustments(id,payment_id,invoice_id,country,kind,amount,reference,document) VALUES($1,$2,$3,$4,$5,$6,$7,$8)',
        [id(),paymentId,invoice.id,invoice.country,row.kind,data.amount,data.reference,json({number,date:day,amount:data.amount,...breakdown,reason:row.reason})]);
      await applyPayment(db,invoice.id,{id:paymentId,amount:data.amount,currency:invoice.currency});
    } else {
      const payment=await one(db,`SELECT * FROM payments WHERE id=$1 AND invoice_id=$2 AND state='allocated' AND provider<>'credit'`,[data.paymentId,invoice.id]);
      if (!payment) throw new BadRequestException('Select an allocated payment and record the confirmed external adjustment reference.');
      const previous=await one(db,`SELECT COALESCE(SUM(amount),0)::bigint AS total FROM adjustments WHERE payment_id=$1 AND kind IN ('refund','reversal')`,[payment.id]);
      if (data.amount+Number(previous?.total)>Number(payment.amount) || data.amount>Number(invoice.allocated)) throw new ConflictException('Adjustment exceeds the refundable balance.');
      await db.query('INSERT INTO adjustments(id,payment_id,invoice_id,country,kind,amount,reference) VALUES($1,$2,$3,$4,$5,$6,$7)',[id(),payment.id,invoice.id,invoice.country,row.kind,data.amount,data.reference]);
      await db.query(`UPDATE invoices SET allocated=allocated-$2,state=CASE WHEN allocated=$2 THEN 'open' ELSE 'partial' END WHERE id=$1`,[invoice.id,data.amount]);
      if (data.amount+Number(previous?.total)===Number(payment.amount)) await db.query("UPDATE payments SET state='reversed' WHERE id=$1",[payment.id]);
    }
  } else {
    if (row.kind==='suspend') await db.query('UPDATE tenants SET hold=$2 WHERE id=$1',[tenant.id,row.reason]);
    if (row.kind==='restore') {
      await db.query(`UPDATE tenants SET hold=NULL,status=CASE WHEN status='suspended' THEN CASE WHEN access_until IS NULL THEN 'pending' ELSE 'active' END ELSE status END WHERE id=$1`,[tenant.id]);
    }
    if (row.kind==='archive') {
      if(!tenant.exported_at) throw new ConflictException('Export the school account before approving closure.');
      const market=await one(db,'SELECT config FROM countries WHERE code=$1',[tenant.country]);
      await db.query("UPDATE tenants SET status='archived',retain_until=$2 WHERE id=$1",
        [tenant.id,addDays(today(),market?.config.retentionDays??365)]);
    }
    if (row.kind==='non_renew') {
      await db.query("UPDATE agreements SET state='nonrenewing',next_invoice_on=NULL WHERE tenant_id=$1 AND state='accepted'",[tenant.id]);
    }
    if (row.kind==='trial') {
      if (!['pending','trialing'].includes(tenant.status) || !data.days) throw new ConflictException('A trial requires a pending or trial school and a duration.');
      await db.query(`UPDATE tenants SET status='trialing',access_until=$2::date,grace_until=NULL WHERE id=$1`,[tenant.id,addDays(today(),data.days)]);
      for(const module of tenant.profile?.modules || []) await db.query('INSERT INTO grants(tenant_id,country,module) VALUES($1,$2,$3) ON CONFLICT DO NOTHING',[tenant.id,tenant.country,module]);
    }
    await changed(db,tenant.id,'tenant.access.changed');
  }
  await audit(db,actor.email,'approval.applied',tenant.name+' · '+row.kind+' · '+row.reason,tenant.country,tenant.id);
}

export async function requestApproval(store: Store, actor: Actor, tenant: Row, input: z.infer<typeof approvalSchema>, requireReview=false) {
  requireRole(actor,financeAction(input.kind)?['finance']:['ops'],tenant.country);
  return store.transaction(async db=>{
    const configured=(await one(db,"SELECT value FROM controls WHERE key='approvals'"))?.value || 'two_person';
    const mode=requireReview&&configured==='direct'?'two_person':configured;
    const key=id();
    const row={id:key,tenant_id:tenant.id,country:tenant.country,kind:input.kind,reason:input.reason,payload:input};
    await db.query('INSERT INTO approvals(id,tenant_id,country,kind,state,mode,reason,payload,requested_by) VALUES($1,$2,$3,$4,\'pending\',$5,$6,$7,$8)',
      [key,tenant.id,tenant.country,input.kind,mode,input.reason,json(input),actor.subject]);
    if (!requireReview && (mode==='direct' || (mode==='owner' && globalOwner(actor)))) {
      await applyApproval(db,row,actor);
      await db.query("UPDATE approvals SET state='applied',approved_by=$2 WHERE id=$1",[key,actor.subject]);
      return {id:key,state:'applied'};
    }
    await audit(db,actor.email,'approval.requested',tenant.name+' · '+input.kind,tenant.country,tenant.id);
    return {id:key,state:'pending'};
  });
}

export async function decideApproval(store: Store, actor: Actor, key: string, input:{action:'approve'|'reject';overrideReason?:string}) {
  return store.transaction(async db=>{
    const row=await one(db,'SELECT * FROM approvals WHERE id=$1 FOR UPDATE',[key]);
    if(!row) throw new NotFoundException('Request not found.');
    requireRole(actor,financeAction(row.kind)?['finance']:['ops'],row.country);
    if (row.state!=='pending') return {state:row.state};
    if (row.mode==='owner' && !globalOwner(actor)) throw new ForbiddenException('Only the company owner can decide this request.');
    if (row.mode==='two_person' && row.requested_by===actor.subject) {
      if (!globalOwner(actor) || !input.overrideReason) throw new ForbiddenException('A different approver or a reasoned owner override is required.');
      await audit(db,actor.email,'approval.override',input.overrideReason,row.country,row.tenant_id);
    }
    if(input.action==='approve') await applyApproval(db,row,actor);
    const state=input.action==='approve'?'applied':'rejected';
    await db.query('UPDATE approvals SET state=$2,approved_by=$3 WHERE id=$1',[key,state,actor.subject]);
    return {state};
  });
}
