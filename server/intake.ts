import {stagedFiles} from './registration';
import {admit,resumeKey} from './admission';
import {publicLink,intakeAllowance} from './intake-access';
export {publicLink,intakeAllowance} from './intake-access';
import {pickRules,answersSchema,displaySnapshot} from './intake-rules';
import {knownSector} from '../shared/education';
import { BadRequestException, ConflictException, ForbiddenException, NotFoundException } from '@nestjs/common';
import { z } from 'zod';
import { demo, id, json, one, type Database, type Row, type Store } from './db';
import { audit, notify } from './events';
import { token } from './auth';
import { can, digest, requireRole, type Actor } from './policy';
import { media } from './files';
import { invitation } from './team';

const country = z.string().regex(/^[A-Z]{2}$/);
const email = z.email().max(254).transform(value=>value.toLowerCase());
export const linkSchema = z.object({token:z.string().min(1).max(180)});
export const documentLabels = z.array(z.string().trim().min(1).max(100)).max(5)
  .refine(values=>new Set(values.map(value=>value.toLowerCase())).size===values.length,'Document names must be unique.');
export const intakeDocuments = z.array(z.object({
  label:z.string().trim().min(1).max(100), filename:z.string().trim().min(1).max(180),
  type:z.enum(media), data:z.string().min(1).max(2_800_000),
})).max(5).refine(files=>files.reduce((sum,file)=>sum+Buffer.byteLength(file.data,'base64'),0)<=2*1024*1024,'Application documents must total 2 MB or less.');
export const intakeRecoverySchema = z.object({country,email});
const name = /^(name|legalName|type|typeCode|regionCode|districtCode|educationSector|city|address|contactName|phone|website|enrolment|modules|campusCount|campus(?:Name|Address)(?:[0-9]|[12][0-9]))$/;
export const draftSchema = intakeRecoverySchema.extend({
  token:linkSchema.shape.token.optional(),admissionToken:resumeKey.optional(),
  confirmSector:z.boolean().optional(),intakeTicket:z.string().max(24000).optional(), answers:answersSchema.optional(),fields:z.record(z.string().regex(name),z.union([z.string().max(500),z.array(z.string().max(60)).max(4)])).refine(fields=>Object.keys(fields).length<=75),
});

export async function saveIntakeDraft(store:Store,input:z.infer<typeof draftSchema>):Promise<{saved?:boolean;queued?:boolean;draftUrl?:string;mailbox?:string}> {
  return store.transaction(async db=>{
    const market=await one(db,'SELECT * FROM countries WHERE code=$1 FOR SHARE',[input.country]);
    const sector=input.fields.educationSector||knownSector(String(input.fields.type||''));
    const previous=input.token&&await one(db,'SELECT id,intake_snapshot,admission_id FROM application_drafts WHERE (secret_hash=$1 OR workspace_hash=$1) AND country=$2 AND email=$3 AND expires_at>now() FOR UPDATE',[digest(input.token),input.country,input.email]);
    if(input.token&&!previous)throw new NotFoundException('The draft link is expired or the country or email has changed.');
    const admission=await admit(db,market,{...input,name:String(input.fields.legalName||input.fields.name||'')},previous||undefined);
    const pinned=previous?previous.intake_snapshot:null;
    if(pinned&&sector&&pinned.sector!==sector&&(!input.confirmSector||!input.intakeTicket))
      throw new ConflictException('Review the new education system requirements and confirm the change.');
    const snap=sector==='k12'||sector==='higher'?await pickRules(db,input.country,sector,input.intakeTicket,pinned):pinned;
    const fields={...input.fields,answers:input.answers||[]};
    if(input.token){
      const result=await db.query(`UPDATE application_drafts SET fields=$4,intake_snapshot=$5,expires_at=now()+interval '14 days'
        WHERE (secret_hash=$1 OR workspace_hash=$1) AND country=$2 AND email=$3 AND expires_at>now() RETURNING id`,
        [digest(input.token),input.country,input.email,json(fields),snap?json(snap):null]);
      if(!result.rows.length)throw new NotFoundException('The draft link is expired or the country or email has changed.');
      return {saved:true};
    }
    if(!await intakeAllowance(db,'draft',input.country+':'+input.email,3,3600))return {queued:true};
    const secret=token(),key=id(),path='/apply?draft='+encodeURIComponent(secret);
    await db.query("INSERT INTO application_drafts(id,country,email,secret_hash,fields,intake_snapshot,admission_id,expires_at) VALUES($1,$2,$3,$4,$5,$6,$7,now()+interval '14 days') ON CONFLICT(admission_id) WHERE admission_id IS NOT NULL DO UPDATE SET secret_hash=excluded.secret_hash,fields=excluded.fields,intake_snapshot=excluded.intake_snapshot,expires_at=excluded.expires_at",
      [key,input.country,input.email,digest(secret),json(fields),snap?json(snap):null,admission]);
    const created=await db.query('INSERT INTO applicant_accounts(id,country,email) VALUES($1,$2,$3) ON CONFLICT(country,email) DO NOTHING RETURNING id',[id(),input.country,input.email]);
    await notify(db,'application-draft:'+key,input.email,'Continue your school application',
      'Use this link to resume your draft on any device. It expires after 14 days.\n\n'+publicLink(path)+'\n\nSign in to your applicant account: '+publicLink('/onboarding'),input.country);
    return {queued:true,...(demo?{draftUrl:path,mailbox:created.rows[0]?.id as string|undefined}:{})};
  });
}

export async function readIntakeDraft(db:Database,secret:string):Promise<Row> {
  const draft=await one(db,`SELECT d.country,d.email,d.fields,d.intake_snapshot,d.admission_id,c.institution AS "registeredInstitution"
    FROM application_drafts d LEFT JOIN admission_cases c ON c.id=d.admission_id
    WHERE (d.secret_hash=$1 OR d.workspace_hash=$1) AND d.expires_at>now()`,[digest(secret)]);
  if(!draft)throw new NotFoundException('This draft link has expired.');
  if(draft.intake_snapshot)draft.fields.intake=displaySnapshot(draft.intake_snapshot);
  return {...draft,tracked:!!draft.admission_id&&!!await one(db,'SELECT case_id FROM registration_dossiers WHERE case_id=$1',[draft.admission_id]),files:draft.admission_id?await stagedFiles(db,draft.admission_id):[]};
}

export async function applicationFrench(db:Database,key:string){
  const record=await one(db,`SELECT coalesce(d.locale,r.receipt->>'locale','en') AS locale FROM applications a LEFT JOIN admission_cases c ON c.application_id=a.id LEFT JOIN registration_dossiers d ON d.case_id=c.id LEFT JOIN registration_receipts r ON r.application_id=a.id WHERE a.id=$1`,[key]);
  return record?.locale==='fr';
}
export async function sendApplicationLink(db:Database,application:Row,verification?:string,initial=false) {
  const fr=await applicationFrench(db,application.id),language=fr?'&lang=fr':'';
  const status=token(),statusUrl='/application-status?token='+encodeURIComponent(status)+language;
  await db.query("UPDATE applications SET status_hash=$2,status_expires=now()+interval '90 days' WHERE id=$1",[application.id,digest(status)]);
  const verificationUrl=verification?'/verify?token='+encodeURIComponent(verification)+language:undefined;
  const kind=verification?'verification':'status';
  const key=(verification?'verify:':'application-status:')+application.id+(initial?'':':'+id());
  const additional=fr?'\n\nGérer votre demande : '+publicLink('/onboarding?lang=fr'):'\n\nManage your application: '+publicLink('/onboarding');
  const body=verificationUrl&&fr?'\n\nConfirmez votre adresse puis votre numéro de téléphone : '+publicLink(verificationUrl):verificationUrl?'\n\nVerify your email to access your applicant account and confirm your mobile number. '+publicLink(verificationUrl):'';
  await notify(db,key,application.email,fr?'Votre demande d’inscription':verification?'Verify your school application':'Your school application status',
    (fr?'Suivre votre demande : ':'Track your application: ')+publicLink(statusUrl)+body+additional,application.country);
  await db.query('INSERT INTO onboarding_messages VALUES($1,$2,$3)',[key,application.id,kind]);
  return {verificationUrl,statusUrl};
}

async function resend(db:Database,app:Row) {
  if(app.verified_at || app.status!=='unverified')return sendApplicationLink(db,app);
  const verification=token();
  await db.query("UPDATE applications SET verification_hash=$2,verification_expires=now()+interval '2 days' WHERE id=$1",[app.id,digest(verification)]);
  return sendApplicationLink(db,app,verification);
}

export async function recoverIntake(store:Store,input:z.infer<typeof intakeRecoverySchema>) {
  return store.transaction(async db=>{
    if(!await intakeAllowance(db,'recover',input.country+':'+input.email,3,3600))return {queued:true};
    const app=await one(db,'SELECT * FROM applications WHERE country=$1 AND lower(email)=$2 ORDER BY created_at DESC,id DESC LIMIT 1 FOR UPDATE',
      [input.country,input.email]);
    if(app)await resend(db,app);
    return {queued:true};
  });
}

export async function intakeStatus(db:Database,secret:string) {
  const application=await one(db,`SELECT a.id,a.name,a.country,a.status,a.created_at,a.updated_at,t.id AS tenant_id,t.school_code,
      (a.status IN ('unverified','submitted','needs_info')) AS can_update,
      CASE WHEN t.id IS NULL THEN NULL ELSE EXISTS(SELECT 1 FROM memberships m WHERE m.tenant_id=t.id AND m.role='school_owner' AND m.subject IS NOT NULL AND m.revoked_at IS NULL) END AS owner_joined
      FROM applications a LEFT JOIN tenants t ON t.application_id=a.id WHERE a.status_hash=$1 AND a.status_expires>now()`,[digest(secret)]);
  if(!application)throw new NotFoundException('This status link has expired. Request a fresh link.');
  const {tenant_id,...result}=application;
  return result;
}

export async function intakeDelivery(db:Database,actor:Actor,key:string) {
  const app=await one(db,'SELECT id,country FROM applications WHERE id=$1',[key]);
  if(!app)throw new NotFoundException('Application not found.');
  requireRole(actor,['ops'],app.country);
  const messages=await db.query(`SELECT k.kind,j.available_at,COALESCE(d.state,CASE WHEN j.state='delivered' THEN 'accepted' ELSE j.state END) AS state
    FROM onboarding_messages k JOIN jobs j ON j.key=k.job_key LEFT JOIN communication_deliveries d ON d.job_id=j.id
    WHERE k.application_id=$1 ORDER BY j.available_at DESC LIMIT 20`,[key]);
  return messages.rows;
}

export async function resendIntakeAsOperator(store:Store,actor:Actor,key:string,kind:'verification'|'status'|'invitation') {
  return store.transaction(async db=>{
    const app=await one(db,'SELECT * FROM applications WHERE id=$1 FOR UPDATE',[key]);
    if(!app)throw new NotFoundException('Application not found.');
    if(!can(actor,['ops'],app.country))throw new ForbiddenException();
    if(kind==='verification' && (app.verified_at || app.status!=='unverified'))throw new BadRequestException('The email for this application has already been verified.');
    if(!await intakeAllowance(db,'operator-resend',kind+':'+key,3,3600))throw new BadRequestException('Too many messages were requested. Try again later.');
    if(kind==='verification')await resend(db,app);
    else if(kind==='status')await sendApplicationLink(db,app);
    else {
      const tenant=await one(db,'SELECT * FROM tenants WHERE application_id=$1 FOR UPDATE',[key]);
      const owner=tenant&&await one(db,"SELECT * FROM memberships WHERE tenant_id=$1 AND email=$2 AND role='school_owner' AND revoked_at IS NULL FOR UPDATE",[tenant.id,app.email]);
      if(!owner||owner.subject)throw new BadRequestException('There is no outstanding primary-owner invitation.');
      const invitationUrl=await invitation(db,owner,tenant);
      await audit(db,actor.email,'application.link_resent',kind,app.country,tenant.id);
      return {ok:true,invitationUrl};
    }
    await audit(db,actor.email,'application.link_resent',kind,app.country);
    return {ok:true};
  });
}
