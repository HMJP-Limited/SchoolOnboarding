import {applicationFiles} from './intake-documents';
import {validateSignature,writeObject,deleteObject} from './files';
import {createHash,randomBytes} from 'node:crypto';
import {BadRequestException,ConflictException,ForbiddenException,NotFoundException} from '@nestjs/common';
import {z} from 'zod';
import {id,json,one,type Database,type Row,type Store} from './db';
import {audit,notify} from './events';
import {digest,requireRole,evaluateAccess,type Actor} from './policy';
import {publicLink,intakeAllowance} from './intake-access';
import {scanDocument} from './document-scan';

const text=(max:number)=>z.string().trim().min(1).max(max);
const email=z.email().max(254).transform(v=>v.toLowerCase());
const locale=z.enum(['en','fr']);
const role=z.enum(['prepare','upload','authorize']);
export const workspaceInput=z.object({token:z.string().regex(/^[a-f0-9]{64}$/)});
const registration=z.object({authority:text(120),number:text(100)});
const fields=z.object({contactName:text(150),city:text(150),address:text(500),phone:z.string().regex(/^\+[1-9]\d{6,14}$/)}).partial();
export const verifyInstitution=registration.extend({source:text(500),method:z.enum(['official_register','independent_callback','authority_confirmation']),contact:text(200),finding:text(1500)});
export const reviewSettings=z.object({assignee:email,deadline:z.iso.date()});
export const retentionHold=z.object({reason:z.string().trim().max(1000).describe('A reason places a hold. An empty string releases it.')});
export const caseNote=z.object({message:text(3000)});
const normalize=(v:string)=>v.normalize('NFKC').toUpperCase().replace(/[\s.-]/g,'');
export const newCaseToken=()=>randomBytes(32).toString('hex');
export const caseKeyHash=(value:string)=>digest('registration-workspace:'+value);
const language=(r:Row,en:string,fr:string)=>r.locale==='fr'?fr:en;

export async function inviteCaseMember(db:Database,r:Row,address:string,level:string){
  const token=newCaseToken();
  await db.query(`INSERT INTO registration_members(case_id,email,role,secret,expires_at) VALUES($1,$2,$3,$4,now()+interval '14 days')
    ON CONFLICT(case_id,email) DO UPDATE SET secret=excluded.secret,expires_at=excluded.expires_at,role=excluded.role,confirmed_at=NULL`,[r.id,address,level,caseKeyHash(token)]);
  await notify(db,'registration-access:'+id(),address,language(r,'Your private registration workspace','Votre espace privé d’inscription'),
    r.institution+' · '+r.id+'\n'+language(r,'Confirm your email and open your case within 14 days.','Confirmez votre adresse et ouvrez votre dossier sous 14 jours.')+'\n'+publicLink('/registration'+(r.locale==='fr'?'?lang=fr':'')+'#key='+token),r.country,{registrationCaseId:r.id});
}
export async function openDossier(db:Database,row:Row,lang='en',refresh=false){
  const fresh=await one(db,'INSERT INTO registration_dossiers(case_id,locale) VALUES($1,$2) ON CONFLICT DO NOTHING RETURNING *',[row.id,lang]);
  if(fresh&&row.state==='started')await db.query('UPDATE registration_dossiers SET started_at=now() WHERE case_id=$1',[row.id]);
  const dossier=fresh||await one(db,'SELECT * FROM registration_dossiers WHERE case_id=$1',[row.id]);
  if(!dossier!.erased_at&&(fresh||refresh||!await one(db,"SELECT email FROM registration_members WHERE case_id=$1 AND role='lead'",[row.id])))await inviteCaseMember(db,{...row,...dossier},row.email,'lead');
}
export async function caseAccess(db:Database,key:string){
  const r=await one(db,`SELECT c.*,d.locale,d.verified_at,d.assignee,d.prepared,d.evidence,d.authority,d.registry_number,d.due_at,d.hold_reason,d.network_id,d.claimed_school,d.signed_agreements,
    m.email AS visitor,m.role,m.confirmed_at FROM registration_members m JOIN admission_cases c ON c.id=m.case_id
    JOIN registration_dossiers d ON d.case_id=c.id WHERE m.secret=$1 AND m.expires_at>now() AND d.erased_at IS NULL FOR UPDATE OF c,m,d`,[caseKeyHash(key)]);
  if(!r)throw new ForbiddenException('This private link has expired. / Ce lien privé a expiré.');
  return r;
}
export async function handoff(db:Database,app:string){
  const t=await one(db,`SELECT t.*,d.portal_url,d.region,g.enabled,g.readiness FROM tenants t
    LEFT JOIN deployments d ON d.id=t.deployment_id AND d.country=t.country AND d.education_sector=t.education_sector
    LEFT JOIN grants g ON g.tenant_id=t.id AND g.module='SIS' WHERE t.application_id=$1`,[app]);
  if(!t)return null;
  return schoolHandoff(t,t,t);
}
export function schoolHandoff(t:Row,deployment:Row|undefined,grant:Row|undefined){
  const access=evaluateAccess(t,grant,'live');
  const route=deployment?.portal_url;
  return {country:t.country,sector:t.education_sector,region:deployment?.region,state:!route?'awaiting_route':!grant?.enabled?'awaiting_entitlement':grant.readiness!=='ready'?(grant.readiness==='failed'?'failed':'provisioning'):access.allowed?'ready':'awaiting_activation',launch:route&&access.allowed?route:null};
}
export function agreementSnapshot(config:Row,locale:string){
  return {termsVersion:config.termsVersion,termsText:locale==='fr'&&config.termsTextFr||config.termsText||'',dpaVersion:config.dpaVersion||null,dpaText:locale==='fr'&&config.dpaTextFr||config.dpaText||null};
}
async function view(db:Database,r:Row){
  const lead=r.role==='lead',canEdit=lead||r.role==='prepare';
  const app=r.application_id&&await one(db,'SELECT status,profile,edit_revision FROM applications WHERE id=$1',[r.application_id]);
  const config=(await one(db,'SELECT config FROM countries WHERE code=$1',[r.country]))!.config;
  const agreements=agreementSnapshot(config,r.locale);
  return {agreements:lead||r.role==='authorize'?agreements:undefined,authorization:r.signed_agreements?{signer:r.signed_agreements.signer,at:r.signed_agreements.at}:null,id:r.id,institution:r.institution,country:r.country,state:app?.status||r.state,due:r.due_at,locale:r.locale,role:r.role,claimedSchool:r.claimed_school,
    verified:Boolean(r.verified_at),authority:r.authority,number:r.registry_number,prepared:canEdit?(app?Object.fromEntries(Object.keys(fields.shape).map(k=>[k,app.profile[k]])):r.prepared):undefined,revision:app?.edit_revision,reviewed:!!r.evidence,
    messages:(await db.query('SELECT body,created_at,sender FROM registration_messages WHERE case_id=$1 ORDER BY created_at,id',[r.id])).rows,
    members:lead?(await db.query('SELECT email,role,confirmed_at FROM registration_members WHERE case_id=$1 ORDER BY role,email',[r.id])).rows:[],
    files:await stagedFiles(db,r.id),receipt:lead||r.role==='authorize'?r.application_id&&(await one(db,'SELECT receipt,accepted_at FROM registration_receipts WHERE application_id=$1',[r.application_id])):null,
    network:lead&&!r.operator&&r.network_id?(await db.query(`SELECT c.id,c.institution,c.country,coalesce(a.status,c.state) AS state FROM admission_cases c
      JOIN registration_dossiers d ON d.case_id=c.id LEFT JOIN applications a ON a.id=c.application_id
      WHERE d.network_id=$1 AND c.email=$2 AND d.erased_at IS NULL ORDER BY c.institution`,[r.network_id,r.email])).rows:[],
    handoff:lead&&r.application_id?await handoff(db,r.application_id):null};
}
export async function stagedFiles(db:Database,key:string){
  return (await db.query('SELECT id,label,filename,mime,size,checksum,octet_length(bytes) AS received,clean FROM registration_files WHERE case_id=$1 ORDER BY label',[key])).rows;
}
export async function stage(db:Database,r:Row,raw:unknown){
  const v=z.object({label:text(100),filename:text(180),mime:z.enum(['application/pdf','image/jpeg','image/png']),size:z.number().int().min(1).max(2097152),checksum:z.string().regex(/^[a-f0-9]{64}$/),
    offset:z.number().int().nonnegative(),chunk:z.base64().max(90000)}).parse(raw);
  const bytes=Buffer.from(v.chunk,'base64');
  if(!bytes.length||bytes.length>65536||v.offset+bytes.length>v.size)throw new BadRequestException('Invalid upload chunk.');
  let file=await one(db,'SELECT * FROM registration_files WHERE case_id=$1 AND label=$2 FOR UPDATE',[r.id,v.label]);
  if(!file||file.checksum!==v.checksum){
    if(v.offset!==0)throw new ConflictException('Restart this file at offset zero.');
    const total=await one(db,'SELECT coalesce(sum(size),0) AS total,count(*) AS count FROM registration_files WHERE case_id=$1 AND label<>$2',[r.id,v.label]);
    if(Number(total!.total)+v.size>2097152||Number(total!.count)>=5)throw new BadRequestException('Up to five documents totalling 2 MB.');
    file=await one(db,`INSERT INTO registration_files(id,case_id,label,filename,mime,size,checksum) VALUES($1,$2,$3,$4,$5,$6,$7)
      ON CONFLICT(case_id,label) DO UPDATE SET id=excluded.id,filename=excluded.filename,mime=excluded.mime,size=excluded.size,checksum=excluded.checksum,linked_attachment=NULL,bytes=''::bytea,clean=false RETURNING *`,[id(),r.id,v.label,v.filename,v.mime,v.size,v.checksum]);
  }
  const prior=Buffer.from(file!.bytes);
  if(v.offset<prior.length&&prior.subarray(v.offset,v.offset+bytes.length).equals(bytes))return {id:file!.id,received:prior.length,clean:file!.clean};
  if(v.offset!==prior.length||file!.size!==v.size||file!.mime!==v.mime)throw new ConflictException('Refresh the upload progress.');
  const combined=Buffer.concat([prior,bytes]),complete=combined.length===v.size;
  if(complete){
    if(createHash('sha256').update(combined).digest('hex')!==v.checksum)throw new ConflictException('File checksum mismatch.');
    validateSignature(v.mime,combined);
    await scanDocument(combined);
  }
  await db.query('UPDATE registration_files SET bytes=$2,clean=$3 WHERE id=$1',[file!.id,combined,complete]);
  return {id:file!.id,received:combined.length,clean:complete};
}
async function postMessage(db:Database,r:Row,sender:string,message:string){
  await db.query('INSERT INTO registration_messages(id,case_id,sender,body) VALUES($1,$2,$3,$4)',[id(),r.id,sender,message]);
  const address=sender==='reviewer'?r.email:r.assignee;
  const recipients=address?[address]:(await db.query("SELECT DISTINCT email FROM memberships WHERE tenant_id IS NULL AND subject IS NOT NULL AND revoked_at IS NULL AND role IN ('ops','owner') AND (country=$1 OR country IS NULL)",[r.country])).rows.map(m=>m.email);
  for(const to of recipients)await notify(db,'case-message:'+id(),to,language(r,'Registration correspondence','Message concernant votre inscription'),r.institution+'\n'+message,r.country,{registrationCaseId:r.id});
}
export async function schoolCase(store:Store,action:string,raw:unknown):Promise<Row>{
  const {token}=workspaceInput.parse(raw);
  let object:string|undefined;
  try{return await store.transaction(async db=>{
    const r=await caseAccess(db,token);
    if(action==='open'){
      if(!r.confirmed_at){
        await db.query('UPDATE registration_members SET confirmed_at=now() WHERE secret=$1',[caseKeyHash(token)]);
        if(r.role==='lead'){await db.query('UPDATE registration_dossiers SET verified_at=coalesce(verified_at,now()) WHERE case_id=$1',[r.id]);r.verified_at=true;}
      }
      return view(db,r);
    }
    if(!r.confirmed_at)throw new ForbiddenException();
    if(action==='status')return view(db,r);
    const app=r.application_id?await one(db,'SELECT * FROM applications WHERE id=$1 FOR UPDATE',[r.application_id]):undefined;
    if(['revoked','rejected'].includes(r.state)||app&&['approved','withdrawn','rejected'].includes(app.status))throw new ConflictException('This case is closed.');
    const allow=(...roles:string[])=>{if(!roles.includes(r.role))throw new ForbiddenException();};
    if(action==='message'){
      if(!await intakeAllowance(db,'case-messages',r.id,50,86400))throw new ConflictException('Daily correspondence limit reached.');
      await postMessage(db,r,r.visitor,caseNote.parse(raw).message);
    }else if(action==='prepare'){
      allow('lead','prepare');
      const v=z.object({fields,revision:z.number().int().nonnegative().optional()}).parse(raw);
      if(app){
        if(!app.verified_at||app.edit_revision!==v.revision)throw new ConflictException('Refresh the verified application before editing.');
        const changedPhone=v.fields.phone&&v.fields.phone!==app.profile.phone;
        await db.query('UPDATE applications SET profile=profile||$2::jsonb,edit_revision=edit_revision+1,updated_at=now(),mobile_verified_at=CASE WHEN $3 THEN NULL ELSE mobile_verified_at END WHERE id=$1',[app.id,json(v.fields),!!changedPhone]);
        if(changedPhone)await db.query('DELETE FROM application_phone_challenges WHERE application_id=$1',[app.id]);
        await audit(db,r.visitor,'application.corrected',r.id,r.country);
      }else await db.query('UPDATE registration_dossiers SET prepared=prepared || $2::jsonb WHERE case_id=$1',[r.id,json(v.fields)]);
    }else if(action==='authorize'){
      allow('lead','authorize');
      if(app)throw new ConflictException('The signed application has already been submitted.');
      const v=z.object({signer:text(150),termsVersion:text(40),dpaVersion:z.string().max(40).nullable(),accepted:z.literal(true)}).parse(raw);
      const config=(await one(db,'SELECT config FROM countries WHERE code=$1 FOR SHARE',[r.country]))!.config;
      const terms=agreementSnapshot(config,r.locale);
      if(terms.termsVersion!==v.termsVersion||terms.dpaVersion!==v.dpaVersion)throw new ConflictException('Refresh and review the current agreements.');
      await db.query('UPDATE registration_dossiers SET signed_agreements=$2 WHERE case_id=$1',[r.id,json({...terms,signer:v.signer,email:r.visitor,locale:r.locale,at:new Date().toISOString()})]);
      await audit(db,r.visitor,'registration.authorized',r.id,r.country);
    }else if(action==='request-claim'){
      allow('lead','authorize');
      const v=z.object({schoolCode:text(80)}).parse(raw);
      await db.query('UPDATE registration_dossiers SET claimed_school=$2 WHERE case_id=$1',[r.id,v.schoolCode]);
      await postMessage(db,r,r.visitor,'Existing school claim / Établissement existant · '+v.schoolCode);
    }else if(action==='declare'){
      allow('lead','authorize');if(r.evidence)throw new ConflictException('The reviewed declaration is locked.');
      const v=registration.parse(raw);await db.query('UPDATE registration_dossiers SET authority=$2,registry_number=$3 WHERE case_id=$1',[r.id,v.authority,v.number]);
    }else if(action==='upload'){
      allow('lead','upload');
      if(app&&!app.verified_at)throw new ConflictException('Confirm the application email first.');
      const result=await stage(db,r,raw);
      if(result.clean&&app){
        const file=(await one(db,'SELECT * FROM registration_files WHERE id=$1',[result.id]))!;
        if(!file.linked_attachment){
          if(!await intakeAllowance(db,'applicant-upload',app.id,50,86400))throw new BadRequestException('Daily document upload limit reached.');
          const prior=await one(db,'SELECT id FROM attachments f WHERE application_id=$1 AND document_label=$2 AND NOT EXISTS(SELECT 1 FROM attachments n WHERE n.replaces_id=f.id)',[app.id,file.label]);
          object=await writeObject(r.country,file.mime,Buffer.from(file.bytes));
          const attachment=id();
          await db.query('INSERT INTO attachments(id,application_id,country,object_key,filename,content_type,document_label,replaces_id,scanned_at) VALUES($1,$2,$3,$4,$5,$6,$7,$8,now())',[attachment,app.id,r.country,object,file.filename,file.mime,file.label,prior?.id||null]);
          await db.query('UPDATE registration_files SET linked_attachment=$2 WHERE id=$1',[file.id,attachment]);
          await audit(db,r.visitor,'application.document_added',r.id+' · '+file.label,r.country);
        }
      }
      await db.query('UPDATE registration_dossiers SET touched_at=now() WHERE case_id=$1',[r.id]);
      return result;
    }else if(action==='invite'||action==='remove'||action==='transfer'){
      allow('lead');const {address}=z.object({address:email}).parse(raw);
      if(address===r.email)throw new BadRequestException('Choose another email address.');
      await db.query("UPDATE registration_dossiers SET signed_agreements=NULL WHERE case_id=$1 AND signed_agreements->>'email'=$2",[r.id,address]);
      if(action==='invite'){
        const count=await one(db,'SELECT count(*) AS total FROM registration_members WHERE case_id=$1',[r.id]);
        if(Number(count!.total)>=15||!await intakeAllowance(db,'case-invites',r.id,20,86400))throw new BadRequestException('Invitation limit reached.');
        await inviteCaseMember(db,r,address,z.object({role}).parse(raw).role);
      }else if(action==='remove')await db.query('DELETE FROM registration_members WHERE case_id=$1 AND email=$2',[r.id,address]);
      else{

        const replacement=await one(db,"SELECT * FROM registration_members WHERE case_id=$1 AND email=$2 AND confirmed_at IS NOT NULL AND role='authorize' AND expires_at>now()",[r.id,address]);
        if(!replacement)throw new ConflictException('The new lead must first accept an authorizer invitation.');
        await db.query('DELETE FROM registration_members WHERE case_id=$1 AND email=$2',[r.id,r.email]);
        await db.query('UPDATE registration_dossiers SET network_id=NULL,evidence=NULL,signed_agreements=NULL WHERE case_id=$1',[r.id]);
        const resume=randomBytes(32).toString('hex');
        await db.query('UPDATE admission_cases SET email=$2,invite_hash=NULL,resume_hash=$3,state=CASE WHEN state=\'invited\' THEN \'requested\' ELSE state END WHERE id=$1',[r.id,address,r.state==='started'?digest('admission-resume:'+resume):null]);
        await db.query('DELETE FROM application_drafts WHERE admission_id=$1',[r.id]);
        if(app){
          await db.query('INSERT INTO applicant_accounts(id,country,email) VALUES($1,$2,$3) ON CONFLICT(country,email) DO NOTHING',[id(),r.country,address]);
          await db.query("UPDATE applications SET email=$2,verified_at=now(),mobile_verified_at=NULL,verification_hash=NULL,status_hash=NULL,edit_hash=NULL,edit_revision=edit_revision+1,updated_at=now() WHERE id=$1",[app.id,address]);
          await db.query('DELETE FROM application_phone_challenges WHERE application_id=$1',[app.id]);
        }
        await inviteCaseMember(db,r,address,'lead');
        if(r.state==='started')await notify(db,'registration-transfer:'+id(),address,'Registration / Inscription',publicLink('/apply#resume='+resume),r.country,{registrationCaseId:r.id});
        await notify(db,'former-lead:'+id(),r.email,'Registration handover / Transfert du dossier',r.institution+' → '+address,r.country,{registrationCaseId:r.id});
      }
      await audit(db,r.visitor,'registration.'+action,r.id+' · '+address,r.country);
    }else if(action==='reuse'){
      allow('lead');if(r.application_id)throw new ConflictException('This case was submitted.');
      const v=z.object({source:text(100),label:text(100)}).parse(raw);
      const file=await one(db,`SELECT f.* FROM registration_files f JOIN registration_dossiers d ON d.case_id=f.case_id JOIN admission_cases c ON c.id=d.case_id
        WHERE f.case_id=$1 AND f.label=$2 AND f.clean AND c.email=$3 AND d.network_id=$4 AND d.erased_at IS NULL`,[v.source,v.label,r.email,r.network_id]);
      if(!file)throw new NotFoundException();
      const bytes=Buffer.from(file.bytes);
      for(let offset=0;offset<bytes.length;offset+=65536)await stage(db,r,{...file,offset,chunk:bytes.subarray(offset,offset+65536).toString('base64')});
    }else if(action==='language'){
      await db.query('UPDATE registration_dossiers SET locale=$2 WHERE case_id=$1',[r.id,z.object({locale}).parse(raw).locale]);
    }else throw new NotFoundException();
    await db.query('UPDATE registration_dossiers SET touched_at=now() WHERE case_id=$1',[r.id]);
    return {ok:true};
  });}catch(error){if(object&&!await one(store,'SELECT id FROM attachments WHERE object_key=$1',[object]))await deleteObject(object);throw error;}
}

export async function operatorCase(store:Store,actor:Actor,key:string,action:string,raw:unknown):Promise<Row>{
  return store.transaction(async db=>{
    const r=await one(db,`SELECT c.*,d.* FROM admission_cases c JOIN registration_dossiers d ON d.case_id=c.id WHERE c.id=$1 AND d.erased_at IS NULL FOR UPDATE`,[key]);
    if(!r)throw new NotFoundException();
    requireRole(actor,['ops'],r.country);
    if(action==='read'){
      const matches=(await db.query(`SELECT t.id,t.name,t.school_code FROM tenants t LEFT JOIN school_registry_evidence e ON e.tenant_id=t.id
        WHERE t.country=$1 AND (regexp_replace(lower(t.name),'[^[:alnum:]]','','g')=regexp_replace(lower($2),'[^[:alnum:]]','','g') OR e.authority=$3 AND e.number=$4 OR t.school_code=$5) ORDER BY t.name LIMIT 25`,[r.country,r.institution,normalize(r.authority||''),normalize(r.registry_number||''),r.claimed_school||null])).rows;
      return {...await view(db,{...r,role:'lead',operator:true}),applicationId:r.application_id,applicationMessages:r.application_id?(await db.query('SELECT body,sender,created_at FROM application_messages WHERE application_id=$1 ORDER BY created_at,id',[r.application_id])).rows:[],
        applicationFiles:r.application_id?await applicationFiles(db,r.application_id):[],assignee:r.assignee,evidence:r.evidence,hold:r.hold_reason,matches};
    }
    if(action==='verify'){
      if(!r.verified_at||r.application_id&&await one(db,"SELECT id FROM applications WHERE id=$1 AND status IN ('approved','withdrawn','rejected')",[r.application_id]))throw new ConflictException('Verify the lead email and use an active case.');
      const v=verifyInstitution.parse(raw);
      if(!normalize(v.authority)||!normalize(v.number))throw new BadRequestException('Enter the registry and identifier.');
      await db.query('UPDATE registration_dossiers SET authority=$2,registry_number=$3,evidence=$4 WHERE case_id=$1',[key,v.authority,v.number,json({...v,reviewer:actor.email,at:new Date().toISOString()})]);
    }else if(action==='assign'){
      const v=reviewSettings.parse(raw);
      if(!await one(db,"SELECT id FROM memberships WHERE email=$1 AND role IN ('ops','owner') AND subject IS NOT NULL AND revoked_at IS NULL AND tenant_id IS NULL AND (country IS NULL OR country=$2)",[v.assignee,r.country]))throw new BadRequestException('Choose an active reviewer for this country.');
      await db.query('UPDATE registration_dossiers SET assignee=$2,due_at=$3 WHERE case_id=$1',[key,v.assignee,v.deadline+'T23:59:59Z']);
    }else if(action==='message')await postMessage(db,r,'reviewer',caseNote.parse(raw).message);
    else if(action==='hold'){requireRole(actor,[]);await db.query('UPDATE registration_dossiers SET hold_reason=NULLIF($2,\'\') WHERE case_id=$1',[key,retentionHold.parse(raw).reason]);}
    else if(action==='claim'){
      if(!r.evidence||!r.verified_at||['rejected','revoked'].includes(r.state))throw new ConflictException('Verify the active claimant first.');
      if(r.application_id&&await one(db,"SELECT id FROM applications WHERE id=$1 AND status IN ('approved','rejected','withdrawn') FOR UPDATE",[r.application_id]))throw new ConflictException('The application has already closed.');
      const v=z.object({tenantId:text(100)}).parse(raw);
      const school=await one(db,'SELECT * FROM tenants WHERE id=$1 AND country=$2',[v.tenantId,r.country]);
      if(!school)throw new NotFoundException();
      const registered=await one(db,'SELECT tenant_id FROM school_registry_evidence WHERE country=$1 AND authority=$2 AND number=$3',[r.country,normalize(r.authority),normalize(r.registry_number)]);
      if(registered?.tenant_id!==school.id&&(!r.claimed_school||school.school_code!==r.claimed_school)&&school.name.toLowerCase().replace(/[^\p{L}\p{N}]/gu,'')!==r.institution.toLowerCase().replace(/[^\p{L}\p{N}]/gu,''))throw new ConflictException('Choose a school that matches the claim.');
      if(r.application_id)await db.query("UPDATE applications SET status='withdrawn',note='Referred to existing school ownership',updated_at=now() WHERE id=$1",[r.application_id]);
      const owners=(await db.query("SELECT DISTINCT email FROM memberships WHERE tenant_id=$1 AND role='school_owner' AND subject IS NOT NULL AND revoked_at IS NULL",[school.id])).rows;
      if(!owners.length)throw new ConflictException('An existing school owner must be available to authorize access.');
      for(const owner of owners)await notify(db,'claim:'+key+':'+owner.email,owner.email,'School account claim / Demande de rattachement',r.institution+' · '+r.email+'\nReview the representative and invite them from your school’s Team page if authorized.',r.country,{registrationCaseId:r.id});
      await db.query("UPDATE admission_cases SET state='revoked',note='Referred to existing school ownership',updated_at=now() WHERE id=$1",[key]);
      await postMessage(db,r,'reviewer','Your request was referred to the registered school owner. / Votre demande a été transmise au responsable de l’établissement.');
    }else throw new NotFoundException();
    await audit(db,actor.email,'registration.'+action,key,r.country);
    return {ok:true};
  });
}
export async function registerOfficialId(db:Database,application:string,tenant:string,country:string){
  const r=await one(db,'SELECT d.* FROM registration_dossiers d JOIN admission_cases c ON c.id=d.case_id WHERE c.application_id=$1 FOR UPDATE OF d',[application]);
  if(!r||!r.requires_check)return; // Historical applications retain their original approval rules.
  if(!r.evidence||!r.verified_at)throw new ConflictException('Complete the independent institution and representative check before approval.');
  const inserted=await one(db,'INSERT INTO school_registry_evidence VALUES($1,$2,$3,$4) ON CONFLICT DO NOTHING RETURNING number',[country,normalize(r.authority),normalize(r.registry_number),tenant]);
  if(!inserted)throw new ConflictException('This registry identifier is already assigned. Review the existing school claim.');
}

