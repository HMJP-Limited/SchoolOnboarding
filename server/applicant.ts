import {caseKeyHash,handoff,newCaseToken} from './registration';
import {knownSector} from '../shared/education';
import {schoolLocation} from './geography';
import {resolveSchoolType,schoolTypes} from './school-registry';
import {applicationFiles} from './intake-documents';
import {answersSchema,pickRules,sectorOptions,validateAnswers} from './intake-rules';
import {applicationPackages,validateSelection} from './packages';
import { BadRequestException, ConflictException, ForbiddenException, NotFoundException, UnauthorizedException } from '@nestjs/common';
import { z } from 'zod';
import { demo, id, json, one, type Database, type Row, type Store } from './db';
import { mobileCode, token } from './auth';
import { audit, job, notify } from './events';
import { digest, same, type Actor } from './policy';
import { intakeAllowance, intakeRecoverySchema, publicLink } from './intake';
import { applicationSchema } from './operations';
import { deleteObject, media, writeAttachment } from './files';

export const corrections=applicationSchema.pick({name:true,legalName:true,type:true,typeCode:true,regionCode:true,districtCode:true,educationSector:true,city:true,address:true,contactName:true,website:true,enrolment:true,modules:true,campuses:true}).extend({answers:answersSchema.optional(),intakeTicket:z.string().max(24000).optional(),confirmSector:z.boolean().optional(),revision:z.number().int().nonnegative()});
export const mobileNumber=applicationSchema.shape.phone;
export const upload=z.object({label:z.string().trim().min(1).max(100),replace:z.string().max(180).optional(),queryId:z.string().max(180).optional(),explanation:z.string().trim().max(4000).optional(),filename:z.string().trim().min(1).max(180),type:z.enum(media),data:z.string().min(1).max(2_800_000)});
const owned=`FROM applications a JOIN applicant_accounts c ON c.country=a.country AND c.email=lower(a.email)
  WHERE c.email=$1 AND c.id=$2`;
function identity(user:Actor){
  if(!user.applicantId)throw new UnauthorizedException('Sign in to your applicant account.');
  return [user.email.toLowerCase(),user.applicantId];
}
async function application(db:Database,user:Actor,key:string,edit=false){
  const app=await one(db,'SELECT a.* '+owned+' AND a.id=$3'+(edit?' FOR UPDATE OF a':''),[...identity(user),key]);
  if(!app)throw new NotFoundException('Application not found.');
  if(edit&&!['unverified','submitted','needs_info'].includes(app.status))throw new ConflictException('This application is closed for changes.');
  if(edit&&!app.verified_at)throw new ForbiddenException('Verify your application email first.');
  return app;
}
export const applicantLogin=intakeRecoverySchema.extend({locale:z.enum(['en','fr']).optional(),next:z.string().regex(/^\/onboarding(?:\/[a-z-]+)?(?:\?application=[\w-]+)?$/).max(250).optional()});
async function registrationCases(db:Database,country:string,email:string){
  return (await db.query(`SELECT c.id,c.institution,c.country FROM admission_cases c JOIN registration_dossiers d ON d.case_id=c.id JOIN registration_members m ON m.case_id=c.id
    WHERE c.country=$1 AND m.email=$2 AND d.erased_at IS NULL AND c.state NOT IN ('revoked','rejected') ORDER BY c.created_at DESC`,[country,email])).rows;
}
export async function applicantCases(db:Database,user:Actor){
  const [email,account]=identity(user);
  const member=await one(db,'SELECT country FROM applicant_accounts WHERE id=$1 AND email=$2',[account,email]);
  return member?registrationCases(db,member.country,email):[];
}
export async function openApplicantCase(store:Store,user:Actor,key:string){
  const [email,account]=identity(user);
  return store.transaction(async db=>{
    const secret=newCaseToken();
    const row=await one(db,`UPDATE registration_members m SET secret=$4,expires_at=now()+interval '14 days' FROM admission_cases c JOIN registration_dossiers d ON d.case_id=c.id JOIN applicant_accounts a ON a.country=c.country
      WHERE m.case_id=c.id AND c.id=$3 AND a.id=$2 AND a.email=$1 AND m.email=a.email AND d.erased_at IS NULL AND c.state NOT IN ('revoked','rejected') RETURNING m.case_id`,[email,account,key,caseKeyHash(secret)]);
    if(!row)throw new NotFoundException('Registration case unavailable.');
    return {token:secret};
  });
}
export async function requestAccess(store:Store,input:z.infer<typeof applicantLogin>,demoAccount?:string){
  return store.transaction(async db=>{
    if(!await intakeAllowance(db,'applicant-login',input.country+':'+input.email,4,900))return {queued:true};
    let account=await one(db,'SELECT id FROM applicant_accounts WHERE country=$1 AND email=$2',[input.country,input.email]);
    if(!account&&(await registrationCases(db,input.country,input.email)).length){
      account=await one(db,'INSERT INTO applicant_accounts(id,country,email) VALUES($1,$2,$3) ON CONFLICT(country,email) DO UPDATE SET email=excluded.email RETURNING id',[id(),input.country,input.email]);
    }
    if(account){
      const secret=token();
      await db.query("DELETE FROM applicant_signins WHERE expires_at<=now()");
      await db.query("INSERT INTO applicant_signins VALUES($1,$2,now()+interval '15 minutes')",[digest(secret),account.id]);
      const path='/onboarding?access='+secret+(input.locale==='fr'?'&lang=fr':'')+(input.next&&input.next!=='/onboarding'?'&next='+encodeURIComponent(input.next):'');
      await notify(db,'applicant-login:'+id(),input.email,input.locale==='fr'?'Connexion à votre dossier scolaire':'Sign in to your school application',(input.locale==='fr'?'Ouvrez votre espace avec ce lien à usage unique sous 15 minutes. ':'Open your applicant workspace using this single-use link within 15 minutes. ')+publicLink(path),input.country);
      if(demo&&demoAccount===account.id)return {queued:true,demoLink:path};
    }
    return {queued:true};
  });
}
export async function useAccess(store:Store,secret:string){
  return store.transaction(async db=>{
    const access=await one(db,'DELETE FROM applicant_signins WHERE secret_hash=$1 AND expires_at>now() RETURNING account_id',[digest(secret)]);
    if(!access)throw new UnauthorizedException('This link has expired or was already used. Request another sign-in email.');
    const account=await one(db,'SELECT id,country,email,session_version FROM applicant_accounts WHERE id=$1',[access.account_id]);
    await db.query('UPDATE applications SET verified_at=now(),verification_hash=NULL,verification_expires=NULL WHERE country=$1 AND lower(email)=$2 AND verified_at IS NULL',[account!.country,account!.email]);
    await db.query("UPDATE registration_dossiers d SET verified_at=coalesce(d.verified_at,now()) FROM admission_cases c WHERE c.id=d.case_id AND c.application_id IS NOT NULL AND c.email=$1 AND c.country=$2",[account!.email,account!.country]);
    return {id:String(account!.id),email:String(account!.email),version:Number(account!.session_version)};
  });
}
export async function applicantDestination(db:Database,id:string){
  const account=await one(db,'SELECT country,email FROM applicant_accounts WHERE id=$1',[id]);
  if(!account)return '/onboarding';
  const applications=(await db.query('SELECT id,status FROM applications WHERE country=$1 AND lower(email)=$2 ORDER BY created_at DESC LIMIT 2',[account.country,account.email])).rows;
  let destination='/onboarding';
  if(applications.length===1){
    const app=applications[0];
    const joined=app.status==='approved'&&await one(db,"SELECT m.id FROM tenants t JOIN memberships m ON m.tenant_id=t.id WHERE t.application_id=$1 AND m.email=$2 AND m.subject IS NOT NULL AND m.revoked_at IS NULL",[app.id,account.email]);
    destination=joined?'/sign-in':(app.status==='needs_info'?'/onboarding/messages':'/onboarding')+'?application='+encodeURIComponent(app.id);
  }else if(!applications.length&&await one(db,'SELECT id FROM application_drafts WHERE country=$1 AND email=$2 AND expires_at>now()',[account.country,account.email]))destination='/onboarding/drafts';
  if(!applications.length&&destination==='/onboarding'){
    const cases=await registrationCases(db,account.country,account.email);
    if(cases.length===1)destination='/registration?case='+encodeURIComponent(cases[0].id);
  }
  return destination;
}
const accountScope='email=$1 AND id=$2';
export async function applicantAccounts(db:Database,user:Actor){
  return (await db.query('SELECT id,email,country,display_name,job_title,created_at FROM applicant_accounts WHERE '+accountScope+' ORDER BY country',identity(user))).rows;
}
export const applicantProfile=z.object({displayName:z.string().trim().min(1).max(100),jobTitle:z.string().trim().max(100)});
export async function saveApplicantProfile(store:Store,user:Actor,key:string,input:z.infer<typeof applicantProfile>){
  return store.transaction(async db=>{
    const account=await one(db,'UPDATE applicant_accounts SET display_name=$4,job_title=$5 WHERE '+accountScope+' AND id=$3 RETURNING country',[...identity(user),key,input.displayName,input.jobTitle]);
    if(!account)throw new NotFoundException('Account not found.');
    await audit(db,user.email,'applicant.profile_updated','Applicant profile updated',account.country);
    return {ok:true};
  });
}
export async function endApplicantSessions(store:Store,user:Actor,key:string){
  return store.transaction(async db=>{
    const account=await one(db,'UPDATE applicant_accounts SET session_version=session_version+1 WHERE '+accountScope+' AND id=$3 RETURNING country',[...identity(user),key]);
    if(!account)throw new NotFoundException('Account not found.');
    await db.query('DELETE FROM applicant_signins WHERE account_id=$1',[key]);
    await audit(db,user.email,'applicant.sessions_ended','Applicant signed out all email-link sessions',account.country);
    return {ok:true,endedCurrent:user.applicantId===key};
  });
}
export async function applicantList(db:Database,user:Actor){
  return (await db.query('SELECT a.id,a.country,a.name,a.status '+owned+' ORDER BY a.created_at DESC',identity(user))).rows;
}
const ownedDrafts=`FROM application_drafts d JOIN applicant_accounts c ON c.country=d.country AND c.email=d.email
  WHERE c.email=$1 AND c.id=$2 AND d.expires_at>now()`;
export async function workspaceDrafts(db:Database,user:Actor){
  return (await db.query("SELECT d.id,d.country,d.fields->>'name' AS name,d.expires_at "+ownedDrafts+' ORDER BY d.expires_at DESC',identity(user))).rows;
}
export async function resumeDraft(db:Database,user:Actor,key:string){
  const secret=token();
  const draft=await one(db,'UPDATE application_drafts SET workspace_hash=$4 WHERE id IN (SELECT d.id '+ownedDrafts+' AND d.id=$3) RETURNING id',[...identity(user),key,digest(secret)]);
  if(!draft)throw new NotFoundException('Draft not found.');
  return {url:'/apply?draft='+encodeURIComponent(secret)};
}
export async function thread(db:Database,key:string){
  return (await db.query('SELECT id,sender,body,created_at FROM application_messages WHERE application_id=$1 ORDER BY created_at,id',[key])).rows;
}
export async function applicantDetail(db:Database,user:Actor,key:string){
  const a=await application(db,user,key);
  const files=(await applicationFiles(db,key)).filter(f=>!f.superseded).map(({reviewer,...file})=>file);
  const school=a.status==='approved'?await one(db,'SELECT school_code FROM tenants WHERE application_id=$1',[key]):undefined;
  const review=await one(db,`SELECT c.id,d.due_at,u.display_name FROM admission_cases c JOIN applications a ON a.id=c.application_id
    LEFT JOIN registration_dossiers d ON d.case_id=c.id LEFT JOIN LATERAL (SELECT p.display_name FROM portal_user_profiles p JOIN memberships m ON m.subject=p.subject
      WHERE lower(m.email)=lower(coalesce(nullif(d.assignee,''),a.owner)) AND m.revoked_at IS NULL AND m.tenant_id IS NULL AND (m.country IS NULL OR m.country=c.country)
      ORDER BY p.updated_at DESC LIMIT 1) u ON true
    WHERE c.application_id=$1`,[key]);
  return {registrationCase:review?.id,reviewer:review?.display_name||null,reviewDue:review?.due_at||null,handoff:await handoff(db,key),receipt:await one(db,'SELECT receipt,accepted_at FROM registration_receipts WHERE application_id=$1',[key]),schoolCode:school?.school_code,types:await schoolTypes(db),intakes:await sectorOptions(db,a.country),packages:await applicationPackages(db,a.country),id:a.id,name:a.name,country:a.country,email:a.email,profile:a.profile,status:a.status,revision:a.edit_revision,
    emailVerified:!!a.verified_at,mobileVerified:!!a.mobile_verified_at,files,messages:await thread(db,key)};
}
export async function correctApplication(store:Store,user:Actor,key:string,input:z.infer<typeof corrections>){
  return store.transaction(async db=>{
    const a=await application(db,user,key,true);
    const {revision,name,answers,intakeTicket,confirmSector,...fields}=input;
    const classification=await resolveSchoolType(db,fields.type,fields.educationSector,fields.typeCode,a.profile);
    const sector=classification.educationSector;
    const location=schoolLocation(a.country,fields.regionCode??a.profile.regionCode,fields.districtCode??a.profile.districtCode);
    await validateSelection(db,a.country,sector,fields.modules);
    if(a.edit_revision!==revision)throw new ConflictException('The details have changed. Refresh and review the latest version.');
    const changed=sector!==(a.profile.educationSector||knownSector(a.profile.type||''));
    if(changed&&(!confirmSector||!intakeTicket))throw new ConflictException('Review the new education system requirements and confirm the change.');
    const intake=changed?await pickRules(db,a.country,sector,intakeTicket):a.profile.intake;
    const responses=answers??(changed?[]:a.profile.answers||[]);
    if(intake)validateAnswers(intake,responses);
    await db.query('UPDATE applications SET name=$2,profile=profile||$3::jsonb,updated_at=now(),edit_revision=edit_revision+1 WHERE id=$1',[key,name,json({...fields,...classification,...location,...(intake?{intake,answers:responses}:{})})]);
    await audit(db,user.email,'application.corrected',name+' updated its registration details',a.country);
    return {ok:true};
  });
}
async function correctionAlreadySent(db:Database,applicationId:string,queryId:string,hash:string){
  const previous=await one(db,'SELECT reply_hash FROM application_messages WHERE application_id=$1 AND reply_to=$2',[applicationId,queryId]);
  if(previous?.reply_hash&&previous.reply_hash!==hash)throw new ConflictException('This review query already has a different response. Refresh to see the submitted correction.');
  return !!previous;
}
export async function respond(store:Store,user:Actor,key:string,body:string,queryId:string){
  return store.transaction(async db=>{
    const a=await application(db,user,key,true);
    const hash=digest(JSON.stringify(['reply',body]));
    if(await correctionAlreadySent(db,key,queryId,hash))return {ok:true};
    return submitCorrection(db,user,a,queryId,body,hash);
  });
}
async function submitCorrection(db:Database,user:Actor,a:Row,queryId:string,body:string,hash:string){
  const query=await one(db,"SELECT id FROM application_messages WHERE application_id=$1 AND sender='reviewer' ORDER BY created_at DESC,id DESC LIMIT 1",[a.id]);
  if(a.status!=='needs_info'||query?.id!==queryId)throw new ConflictException('Refresh to view the current review query.');
  if((await applicationFiles(db,a.id)).some(f=>!f.superseded&&f.decision==='replace'))throw new ConflictException('Upload all requested replacements before sending your correction.');
  await db.query("INSERT INTO application_messages(id,application_id,sender,body,reply_to,reply_hash) VALUES($1,$2,'school',$3,$4,$5)",[id(),a.id,body,queryId,hash]);
  await db.query("UPDATE applications SET status='submitted',note=NULL,updated_at=now() WHERE id=$1",[a.id]);
  await audit(db,user.email,'application.responded',a.name+' responded to the review team',a.country);
  return {ok:true};
}
export async function saveDocument(store:Store,user:Actor,key:string,input:z.infer<typeof upload>){
  let object:string|undefined;
  try{return await store.transaction(async db=>{
    const a=await application(db,user,key,true);
    const hash=input.queryId?digest(JSON.stringify(['document',input.replace||'',input.label,input.explanation||'',input.filename,input.type,digest(input.data)])):'';
    if(input.queryId&&await correctionAlreadySent(db,key,input.queryId,hash))return {ok:true};
    let label=input.label;
    if(input.replace){
      const previous=await one(db,`SELECT document_label FROM attachments f WHERE id=$1 AND application_id=$2
        AND NOT EXISTS(SELECT 1 FROM attachments n WHERE n.replaces_id=f.id)`,[input.replace,key]);
      if(!previous)throw new ConflictException('Choose a current document from this application.');
      label=previous.document_label||label;
    }
    if(!input.replace&&(await applicationFiles(db,key)).some(f=>!f.superseded&&f.document_label===label))throw new ConflictException('Use Replace for an existing document.');
    if(!await intakeAllowance(db,'applicant-upload',key,50,86400))throw new BadRequestException('Daily document upload limit reached.');
    object=await writeAttachment(a.country,input.type,input.data);
    await db.query('INSERT INTO attachments(id,application_id,country,object_key,filename,content_type,document_label,replaces_id,scanned_at) VALUES($1,$2,$3,$4,$5,$6,$7,$8,now())',
      [id(),key,a.country,object,input.filename,input.type,label,input.replace||null]);
    if(input.queryId)await submitCorrection(db,user,a,input.queryId,input.explanation||input.filename,hash);
    await audit(db,user.email,input.replace?'application.document_replaced':'application.document_added',a.name+' · '+label,a.country);
    return {ok:true};
  });}catch(error){
    if(object&&!await one(store,'SELECT id FROM attachments WHERE object_key=$1',[object]))await deleteObject(object);
    throw error;
  }
}
export async function applicantFile(db:Database,user:Actor,key:string,fileId:string){
  await application(db,user,key);
  const file=await one(db,'SELECT * FROM attachments WHERE application_id=$1 AND id=$2',[key,fileId]);
  if(!file)throw new NotFoundException('Document not found.');
  return file;
}
export async function requestMobile(store:Store,user:Actor,key:string,phone:string){
  return store.transaction(async db=>{
    const a=await application(db,user,key,true);
    if(!demo&&!await one(db,"SELECT id FROM communication_providers WHERE country IN ($1,'') AND enabled AND channel='text' AND mode='live' LIMIT 1",[a.country]))
      throw new ConflictException('SMS verification is temporarily unavailable. Please try again later.');
    if(!await intakeAllowance(db,'mobile-cooldown',key,1,60)||!await intakeAllowance(db,'mobile-hour',key,5,3600)||!await intakeAllowance(db,'mobile-recipient',phone,5,3600))
      throw new BadRequestException('Please wait before requesting another code.');
    const nonce=token();
    await db.query(`INSERT INTO application_phone_challenges VALUES($1,$2,$3,now()+interval '10 minutes',0)
      ON CONFLICT(application_id) DO UPDATE SET nonce=EXCLUDED.nonce,phone=EXCLUDED.phone,expires_at=EXCLUDED.expires_at,attempts=0`,[key,nonce,phone]);
    await job(db,'text','mobile-code:'+id(),{to:phone,applicationId:key,challenge:nonce,locale:a.profile.locale},a.country);
    return {sent:true,...(demo?{demoCode:mobileCode(nonce)}:{})};
  });
}
export async function verifyMobile(store:Store,user:Actor,key:string,code:string){
  const ok=await store.transaction(async db=>{
    const a=await application(db,user,key,true);
    const c=await one(db,'UPDATE application_phone_challenges SET attempts=attempts+1 WHERE application_id=$1 AND expires_at>now() AND attempts<5 RETURNING nonce,phone',[key]);
    if(!c||!same(code,mobileCode(c.nonce)))return false;
    await db.query(`UPDATE applications SET profile=profile||$2::jsonb,mobile_verified_at=now(),updated_at=now(),edit_revision=edit_revision+1,
      status=CASE WHEN status='unverified' THEN 'submitted' ELSE status END WHERE id=$1`,[key,json({phone:c.phone})]);
    await db.query('DELETE FROM application_phone_challenges WHERE application_id=$1',[key]);
    await audit(db,user.email,'application.mobile_verified',a.name+' verified its mobile number',a.country);
    return true;
  });
  if(!ok)throw new BadRequestException('Incorrect or expired code. Try again or request a new code.');
  return {ok:true};
}
