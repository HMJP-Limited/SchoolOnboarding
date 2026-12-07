import 'reflect-metadata';
import { All, BadRequestException, Controller, Module, NotFoundException, Req, Res } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { z, ZodError } from 'zod';
import { demo, id, json, one, Store } from './db';
import { actor, assertSafeOrigin, demoSession, finishLogin, logout, redeemInvite, session, startLogin, type Request, type Response } from './auth';
import { addDays, anyOperator, can, getTenant, requireRole, today } from './policy';
import { applicationSchema, approvalSchema, countrySchema, decideApproval, inviteSchema, marketSchema, publicMarkets, requestApproval, reviewApplication, reviewSchema, saveMarket,
  schoolInvite, snapshot, submitApplication, submitTicket, tenantEditSchema, ticketSchema, verifyApplication } from './operations';
import { acceptAgreement, agreementDraft, agreementSchema } from './billing';
import { audit, changed, notify } from './events';
import { checkout, interswitchForm, paymentWebhook, reconcile, routeSchema, saveRoute } from './payments';
import { integration } from './integration';
import { media, readAttachment, writeAttachment } from './files';
import { seed } from './seed';
import { reports } from './reports';
import { editSchema, readApplicationUpdate, saveApplicationUpdate } from './application-updates';
import { startWorker } from './worker';

let store:Store;
const short=z.string().trim().min(1).max(180);
const content=z.string().trim().min(1).max(6500);
const applicationFileSchema=z.object({filename:short,type:z.enum(media),data:z.string().max(2_800_000)});

async function handle(req:Request,res:Response) {
  res.setHeader('Cache-Control','no-store');
  const url=new URL(req.originalUrl,'http://internal');
  const path=url.pathname.split('/').filter(Boolean).slice(1).map(decodeURIComponent);
  const method=req.method;
  if(method==='POST' && path[0]==='v1' && path[1]==='payments' && path[2]==='interswitch-return' && path[3]) {
    const data=z.object({txnref:short}).parse(req.body);
    res.redirect('/checkout-return?route='+encodeURIComponent(path[3])+'&reference='+encodeURIComponent(data.txnref));
    return;
  }
  assertSafeOrigin(req);
  if(method==='GET' && path.join('/')==='health') return {status:'ok'};
  if(path[0]==='auth') {
    if(method==='GET' && path[1]==='login') return startLogin(req,res);
    if(method==='GET' && path[1]==='callback') return finishLogin(req,res,store);
    if(method==='POST' && path[1]==='logout') return logout(res);
    if(method==='POST' && path[1]==='demo') return demoSession(z.object({role:short}).parse(req.body).role,res);
    if(method==='GET' && path[1]==='session') {
      const user=await session(req,store);
      return {signedIn:Boolean(user),demo};
    }
  }
  if(path[0]!=='v1') throw new NotFoundException();
  const [,area,key,action,next]=path;
  if(area==='markets' && method==='GET') return publicMarkets(store);
  if(area==='apply' && method==='POST' && !key) return submitApplication(store,applicationSchema.parse(req.body));
  if(area==='apply' && method==='POST' && key==='details') return readApplicationUpdate(store,z.object({token:short}).parse(req.body).token);
  if(area==='apply' && method==='POST' && key==='update') return saveApplicationUpdate(store,editSchema.parse(req.body));
  if(area==='apply' && method==='POST' && key==='verify') return verifyApplication(store,z.object({token:short}).parse(req.body).token);
  if(area==='payments' && key==='webhook' && action && method==='POST') return paymentWebhook(store,action,req);
  if(area==='sms' && key && action) return integration(req,store,key,action);
  const user=await actor(req,store);
  if(area==='reports' && method==='GET') return reports(store,user,url.searchParams.get('country')?countrySchema.parse(url.searchParams.get('country')):undefined);
  if(area==='dashboard' && method==='GET') return snapshot(store,user,url.searchParams.get('country')?countrySchema.parse(url.searchParams.get('country')):undefined);
  if(area==='invite' && method==='POST') return redeemInvite(store,user,z.object({token:short}).parse(req.body).token);
  if(area==='countries' && method==='POST') return saveMarket(store,user,marketSchema.parse(req.body));
  if(area==='routes' && method==='POST') return saveRoute(store,user,routeSchema.parse(req.body));
  if(area==='applications' && key && action==='files' && method==='GET') {
    const app=await one(store,'SELECT country FROM applications WHERE id=$1',[key]);
    if(!app) throw new NotFoundException();
    requireRole(user,['ops'],app.country);
    return (await store.query('SELECT id,filename,content_type FROM attachments WHERE application_id=$1 ORDER BY filename',[key])).rows;
  }
  if(area==='applications' && key && action==='review' && method==='POST') return reviewApplication(store,user,key,reviewSchema.parse(req.body));
  if(area==='tickets' && !key && method==='POST') return submitTicket(store,user,ticketSchema.parse(req.body));
  if(area==='controls' && method==='POST') {
    requireRole(user,[]);
    const data=z.discriminatedUnion('key',[
      z.object({key:z.literal('approvals'),value:z.enum(['two_person','direct','owner'])}),
      z.object({key:z.literal('outage'),value:z.enum(['live','short','long'])}),
    ]).parse(req.body);
    return store.transaction(async db=>{
      await db.query('UPDATE controls SET value=$2 WHERE key=$1',[data.key,json(data.value)]);
      await audit(db,user.email,'control.updated',data.key+' · '+data.value);
      return {ok:true};
    });
  }
  if(area==='jobs' && key && method==='POST') {
    const row=await one(store,'SELECT * FROM jobs WHERE id=$1',[key]);
    if(!row) throw new NotFoundException();
    requireRole(user,['ops'],row.country);
    if(row.kind!=='webhook' && row.kind!=='email') throw new BadRequestException('This task requires finance review.');
    await store.query(`UPDATE jobs SET state='pending',attempts=0,available_at=now() WHERE id=$1 AND state='failed'`,[key]);
    await audit(store,user.email,'delivery.replayed',row.kind,row.country);
    return {ok:true};
  }
  if(area==='groups' && method==='POST') {
    requireRole(user,[]);
    const input=z.object({name:short,tenants:z.array(short).min(1).max(50)}).parse(req.body);
    return store.transaction(async db=>{
      const group=id();
      await db.query('INSERT INTO school_groups VALUES($1,$2)',[group,input.name]);
      for(const tenant of [...new Set(input.tenants)]) {
        const row=await getTenant(db,tenant);
        await db.query('UPDATE tenants SET group_id=$2 WHERE id=$1',[row.id,group]);
        await audit(db,user.email,'school.grouped',row.name+' · '+input.name,row.country,row.id);
      }
      return {id:group};
    });
  }
  if(area==='staff' && method==='POST') {
    requireRole(user,[]);
    const input=z.object({email:z.email().transform(s=>s.toLowerCase()),role:z.enum(['ops','finance','support']),country:countrySchema.nullable()}).parse(req.body);
    const result=await store.query('INSERT INTO memberships(id,email,country,role) VALUES($1,$2,$3,$4) ON CONFLICT DO NOTHING RETURNING id',[id(),input.email,input.country,input.role]);
    if(input.country) await audit(store,user.email,'staff.granted',input.email+' · '+input.role,input.country);
    return {ok:true,id:result.rows[0]?.id};
  }
  if(area==='approvals' && key && method==='POST') return decideApproval(store,user,key,z.object({action:z.enum(['approve','reject']),overrideReason:short.optional()}).parse(req.body));
  if(area==='payments' && key==='interswitch-form' && method==='POST') {
    const input=z.object({route:short,reference:short}).parse(req.body);
    return interswitchForm(store,user,input.route,input.reference);
  }
  if(area==='payments' && key==='reconcile' && method==='POST') {
    const input=z.object({route:short,reference:short,transaction:short.optional()}).parse(req.body);
    return reconcile(store,input.route,input.reference,user,input.transaction);
  }
  if(area==='invoices' && key && action==='checkout' && method==='POST') return checkout(store,user,key,z.object({method:z.enum(['card','bank_transfer','mobile_money'])}).parse(req.body).method);
  if(area==='invoices' && key && action==='transfer' && method==='POST') {
    const invoice=await one(store,'SELECT * FROM invoices WHERE id=$1',[key]);
    if(!invoice) throw new NotFoundException();
    requireRole(user,['finance','school_owner','school_admin','school_billing'],invoice.country,invoice.tenant_id);
    const input=z.object({reference:short,amount:z.number().int().positive().max(1_000_000_000_000)}).parse(req.body);
    return store.transaction(async db=>{
      const result=await db.query(`INSERT INTO payments(id,invoice_id,country,provider,reference,currency,amount,state)
        VALUES($1,$2,$3,'offline',$4,$5,$6,'reported') ON CONFLICT DO NOTHING RETURNING id`,
        [id(),invoice.id,invoice.country,invoice.country+':'+input.reference,invoice.currency,input.amount]);
      if(!result.rows.length) throw new BadRequestException('This transfer reference is already recorded.');
      await audit(db,user.email,'payment.reported',invoice.number,invoice.country,invoice.tenant_id);
      return {ok:true,id:result.rows[0].id};
    });
  }
  if(area==='tenants' && key) {
    const tenant=await getTenant(store,key);
    if(action==='export' && method==='POST') {
      requireRole(user,['ops','school_owner'],tenant.country,tenant.id);
      return store.transaction(async db=>{
        const tables=['campuses','grants','agreements','student_counts','invoices','tickets'];
        const records=Object.fromEntries(await Promise.all(tables.map(async table=>[table,(await db.query('SELECT * FROM '+table+' WHERE tenant_id=$1',[tenant.id])).rows])));
        await db.query('UPDATE tenants SET exported_at=now() WHERE id=$1',[tenant.id]);
        await audit(db,user.email,'school.exported',tenant.name,tenant.country,tenant.id);
        return {tenant,records};
      });
    }
    if(tenant.status==='archived') throw new BadRequestException('This school account is archived.');
    if(action==='profile' && method==='POST') {
      requireRole(user,['ops','school_owner','school_admin'],tenant.country,tenant.id);
      const input=tenantEditSchema.parse(req.body);
      return store.transaction(async db=>{
        await db.query('UPDATE tenants SET name=$2,profile=profile||$3::jsonb WHERE id=$1',[key,input.name,json(input)]);
        await changed(db,key,'tenant.updated');
        await audit(db,user.email,'school.updated',input.name,tenant.country,key);
        return {ok:true};
      });
    }
    if(action==='campuses' && method==='POST') {
      requireRole(user,['ops','school_owner','school_admin'],tenant.country,tenant.id);
      const input=z.object({name:short,address:content}).parse(req.body);
      return store.transaction(async db=>{
        await db.query('INSERT INTO campuses VALUES($1,$2,$3,$4,$5)',[id(),key,tenant.country,input.name,input.address]);
        await changed(db,key,'tenant.campus.changed');
        return {ok:true};
      });
    }
    if(action==='invite' && method==='POST') {
      requireRole(user,['ops','school_owner'],tenant.country,tenant.id);
      const input=inviteSchema.parse(req.body);
      return store.transaction(db=>schoolInvite(db,tenant,input.email,input.role));
    }
    if(action==='agreements' && method==='POST') {
      if(next) {
        requireRole(user,['school_owner'],tenant.country,tenant.id);
        return store.transaction(db=>acceptAgreement(db,tenant,next,user.subject));
      }
      requireRole(user,['finance'],tenant.country);
      return store.transaction(db=>agreementDraft(db,tenant,agreementSchema.parse(req.body)));
    }
    if(action==='approvals' && method==='POST') return requestApproval(store,user,tenant,approvalSchema.parse(req.body));
    if(action==='counts' && method==='POST') {
      requireRole(user,['finance','school_owner','school_admin','school_billing'],tenant.country,tenant.id);
      const input=z.object({period:z.iso.date(),count:z.number().int().min(0).max(1_000_000),approve:z.boolean().default(false)}).parse(req.body);
      const approved=input.approve && can(user,['finance'],tenant.country);
      return store.transaction(async db=>{
        await db.query('SELECT id FROM tenants WHERE id=$1 FOR UPDATE',[key]);
        const previous=await one(db,'SELECT MAX(revision)::int AS revision FROM student_counts WHERE tenant_id=$1 AND period=$2',[key,input.period]);
        await db.query('INSERT INTO student_counts VALUES($1,$2,$3,$4,$5,$6,now(),$7)',
          [key,tenant.country,input.period,(previous?.revision||0)+1,input.count,approved?'finance':'school',approved]);
        await audit(db,user.email,approved?'count.approved':'count.reported',tenant.name+' · '+input.period,tenant.country,key);
        return {ok:true,approved};
      });
    }
  }
  if(area==='tickets' && key) {
    const ticket=await one(store,'SELECT * FROM tickets WHERE id=$1',[key]);
    if(!ticket) throw new NotFoundException();
    requireRole(user,['ops','support','school_owner','school_admin','school_support'],ticket.country,ticket.tenant_id);
    const staff=can(user,['ops','support'],ticket.country);
    if(method==='GET' && !action) {
      const messages=(await store.query('SELECT * FROM messages WHERE ticket_id=$1 AND (internal=false OR $2) ORDER BY created_at',[key,staff])).rows;
      const attachments=(await store.query('SELECT id,filename,content_type,internal FROM attachments WHERE ticket_id=$1 AND (internal=false OR $2) ORDER BY filename',[key,staff])).rows;
      return {ticket,messages,attachments};
    }
    if(method==='POST' && action==='reply') {
      const input=z.object({body:content,internal:z.boolean().default(false)}).parse(req.body);
      if(input.internal && !staff) throw new BadRequestException('Internal notes are for staff.');
      return store.transaction(async db=>{
        const message=id();
        await db.query('INSERT INTO messages(id,ticket_id,tenant_id,country,author,body,internal) VALUES($1,$2,$3,$4,$5,$6,$7)',[message,key,ticket.tenant_id,ticket.country,user.email,input.body,input.internal]);
        if(staff && !input.internal) {
          const tenant=await getTenant(db,ticket.tenant_id);
          await notify(db,'support:'+message,tenant.email,'Reply to '+ticket.title,'Read the latest reply in your school portal.',ticket.country);
        }
        return {ok:true};
      });
    }
    if(method==='POST' && action==='update') {
      requireRole(user,['ops','support'],ticket.country);
      const input=z.object({state:z.enum(['open','in_progress','resolved']),owner:z.string().max(180),priority:z.enum(['normal','high','urgent'])}).parse(req.body);
      await store.query('UPDATE tickets SET state=$2,owner=$3,priority=$4 WHERE id=$1',[key,input.state,input.owner,input.priority]);
      await audit(store,user.email,'support.updated',ticket.title,ticket.country,ticket.tenant_id);
      return {ok:true};
    }
    if(method==='POST' && action==='attachment') {
      const input=applicationFileSchema.extend({internal:z.boolean().default(false)}).parse(req.body);
      if(input.internal && !staff) throw new BadRequestException('Internal files are for staff.');
      const object=await writeAttachment(ticket.country,input.type,input.data);
      const file=id();
      await store.query('INSERT INTO attachments(id,ticket_id,tenant_id,country,object_key,filename,content_type,internal) VALUES($1,$2,$3,$4,$5,$6,$7,$8)',[file,key,ticket.tenant_id,ticket.country,object,input.filename,input.type,input.internal]);
      return {id:file};
    }
  }
  if(area==='attachments' && key && method==='GET') {
    const file=await one(store,'SELECT * FROM attachments WHERE id=$1',[key]);
    if(!file) throw new NotFoundException();
    const roles=file.ticket_id?file.internal?['ops','support']:['ops','support','school_owner','school_admin','school_support']:['ops'];
    requireRole(user,roles,file.country,file.tenant_id||undefined);
    res.setHeader('Content-Type',file.content_type);
    res.setHeader('Content-Disposition',"attachment; filename*=UTF-8''"+encodeURIComponent(file.filename));
    res.setHeader('X-Content-Type-Options','nosniff');
    res.send(await readAttachment(file.object_key));
    return;
  }
  throw new NotFoundException();
}

@Controller('api')
class ApiController {
  @All('{*any}')
  async route(@Req() req:Request,@Res() res:Response) {
    try {
      const value=await handle(req,res);
      if(value!==undefined) res.json(value);
    } catch(error) {
      if(error instanceof ZodError) throw new BadRequestException(error.issues.map(issue=>issue.path.join('.')+': '+issue.message).join(' · '));
      if(typeof error==='object' && error && 'code' in error && error.code==='23505') throw new BadRequestException('A matching record already exists.');
      throw error;
    }
  }
}

@Module({controllers:[ApiController]})
class PortalModule {}

async function bootstrap() {
  if(!demo && (!process.env.AUTH_SECRET || process.env.AUTH_SECRET.length<32 || !process.env.OIDC_ISSUER || !process.env.PUBLIC_URL || !process.env.BOOTSTRAP_OWNER_EMAIL)) {
    throw new Error('Configure AUTH_SECRET, OIDC_ISSUER, PUBLIC_URL, and BOOTSTRAP_OWNER_EMAIL before starting.');
  }
  store=await Store.open();
  await seed(store,demo);
  const app=await NestFactory.create<NestExpressApplication>(PortalModule,{rawBody:true,bodyParser:false});
  app.useBodyParser('json',{limit:'3mb'});
  app.useBodyParser('urlencoded',{extended:false,limit:'16kb'});
  await app.listen(Number(process.env.API_PORT||4000),process.env.API_HOST||'127.0.0.1');
  if(demo || process.env.RUN_INLINE_WORKER==='true') startWorker(store);
}

void bootstrap();
