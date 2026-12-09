import {applicationFrench} from './intake';
import {registerOfficialId,openDossier,schoolHandoff,agreementSnapshot} from './registration';
import {registrationPolicy} from './registration-lifecycle';
import {admit,effectivePolicy,resumeKey,findStart} from './admission';
import {geographyLabels} from '../shared/school-registry';
import {answersSchema,pickRules,sectorOptions,validateAnswers} from './intake-rules';
import {createApprovedSchool,resolveSchoolType,schoolTypes} from './school-registry';
import {schoolLocation} from './geography';
import {checkDocuments} from './intake-documents';
import {ensurePlan} from './school-management';
import {applicationPackages,validateSelection} from './packages';
import { BadRequestException, ConflictException, ForbiddenException, NotFoundException } from '@nestjs/common';
import { z } from 'zod';
import { type Store, type Database, type Row, id, json, one, demo } from './db';
import { digest, anyOperator, globalOwner, can, requireRole, modules, countryCode, currencyCode, secretRef, schoolStatus, addDays, today, type Actor } from './policy';
import { audit, changed, notify, safeJob } from './events';
import { dashboardTotals,directory,directoryFilter } from './directories';
import { educationSectors } from '../shared/education';
import { classifyInstitution } from './education';
import { token } from './auth';
import { applyPayment } from './billing';
import { calculateCredit,nextDocumentNumber } from './tax';
import { supportDeadline } from './support-time';
import { settings } from './settings';
import { documentLabels, intakeAllowance, intakeDocuments, sendApplicationLink } from './intake';
import { deleteObject, writeAttachment } from './files';
import { assignSupport,supportTeams } from './support-routing';

const text=(max=150)=>z.string().trim().min(1).max(max);
const optionalText=(max=150)=>z.string().trim().max(max).default('');
const email=z.email().max(254).transform(value=>value.toLowerCase());
export const countrySchema=z.string().regex(countryCode);
const campusSchema=z.object({name:text(),address:text(500)});
const isoCurrency=z.string().regex(currencyCode).refine(value=>Intl.supportedValuesOf('currency').includes(value),'Use an ISO currency code.');
const optionalUrl=z.union([z.url(),z.literal('')]).default('');
export const marketSchema=z.object({
  code:countrySchema, name:text(), onboardingEnabled:z.boolean().optional(), state:z.enum(['draft','pilot','open','paused']),
  currencies:z.array(isoCurrency).min(1).max(20), defaultCurrency:isoCurrency,
  locale:text(35), timezone:text(50).refine(value=>{try{new Intl.DateTimeFormat('en',{timeZone:value});return true;}catch{return false;}}),
  issuer:optionalText(), taxNumber:optionalText(), taxBps:z.number().int().min(0).max(10_000).default(0),
  termsTextFr:optionalText(8000).optional(),dpaTextFr:optionalText(8000).optional(),verificationRequirementsFr:optionalText(3000).optional(),dpaVersion:optionalText(40).optional(),dpaText:optionalText(8000).optional(),registrationRetention:registrationPolicy.optional(),termsVersion:text(40), termsText:optionalText(8000), verificationRequirements:optionalText(3000), requiredDocuments:documentLabels.optional(),
  graceDays:z.number().int().min(0).max(90).default(7), retentionDays:z.number().int().min(1).max(3650).default(365), pilotEmails:z.array(email).max(500).default([]),
  deployment:z.object({label:text(),region:text(),portalUrl:optionalUrl,webhookUrl:optionalUrl,
    credentialRef:z.string().regex(secretRef), signingRef:z.string().regex(secretRef)}).optional(),
}).refine(market=>market.currencies.includes(market.defaultCurrency),'The default currency must be enabled.');
export const applicationSchema=z.object({
  country:countrySchema,name:text(),legalName:text(),type:text(),typeCode:z.string().max(10).optional(),regionCode:z.string().max(16).optional(),districtCode:z.string().max(40).optional(),educationSector:z.enum(educationSectors).optional(),address:text(500),city:text(),contactName:text(),email,
  phone:z.string().trim().regex(/^\+[1-9]\d{6,14}$/,"Use an international mobile number including + and the country code."),website:optionalUrl, enrolment:z.number().int().min(0).max(1_000_000),
  modules:z.array(z.enum(modules)).min(1).max(modules.length),campuses:z.array(campusSchema).min(1).max(30),
  locale:z.enum(['en','fr']).optional(),admissionToken:resumeKey.optional(),confirmSector:z.boolean().optional(),intakeTicket:z.string().max(24000).optional(),answers:answersSchema.optional(),termsVersion:text(40),accepted:z.literal(true),dpaVersion:z.string().max(40).optional(),staged:z.array(z.uuid()).max(5).optional(),documents:intakeDocuments.optional(),draftToken:z.string().max(180).optional(),
});
export const reviewSchema=z.object({action:z.enum(['approve','reject','needs_info','assign','withdraw']),note:optionalText(2000),owner:optionalText()});
export const ticketSchema=z.object({tenantId:text(),title:text(180),body:text(6500),priority:z.enum(['normal','high','urgent']).default('normal'),team:z.enum(supportTeams).optional()});
export const inviteSchema=z.object({email,role:z.enum(['school_admin','school_billing','school_support'])});
export const tenantEditSchema=z.object({name:text(),city:text(),address:text(500),contactName:text(),billingAddress:optionalText(500),billingEmail:z.union([email,z.literal('')]).default(''),buyerTaxNumber:optionalText(90),phone:optionalText(40),textOptIn:z.boolean().optional(),whatsappOptIn:z.boolean().optional()});
export const approvalSchema=z.object({kind:z.enum(['suspend','restore','trial','archive','non_renew','extend_grace','confirm_transfer','refund','credit','reversal']),
  reason:text(1000),invoiceId:optionalText(),paymentId:optionalText(),reference:optionalText(),amount:z.number().int().positive().max(1_000_000_000_000).optional(),
  until:z.iso.date().optional(),days:z.number().int().min(1).max(180).optional(),creditLine:z.number().int().min(0).max(25).optional(),
}).refine(v=>v.kind!=='extend_grace'||Boolean(v.until&&v.until>today()&&v.until<=addDays(today(),90)),'Choose a grace deadline within the next 90 days.');

export async function publicMarkets(store: Store,continuingCountry?:string) {
  const result=await store.query(`SELECT c.code,c.name,c.state,c.config,l.sectors FROM countries c LEFT JOIN launch_scopes l ON l.country=c.code WHERE (c.state IN ('open','pilot') AND coalesce((c.config->>'onboardingEnabled')::boolean,true)) OR c.code=$1 ORDER BY name`,[continuingCountry||null]);
  const types=await schoolTypes(store);
  return Promise.all(result.rows.map(async row=>({admission:(await effectivePolicy(store,row)).policy,types,intake:await sectorOptions(store,row.code),sectors:row.sectors||['k12','higher'],packages:await applicationPackages(store,row.code),code:row.code,name:row.name,state:row.state,termsVersion:row.config.termsVersion,termsText:row.config.termsText,dpaVersion:row.config.dpaVersion,dpaText:row.config.dpaText,
    termsTextFr:row.config.termsTextFr,dpaTextFr:row.config.dpaTextFr,verificationRequirementsFr:row.config.verificationRequirementsFr,verificationRequirements:row.config.verificationRequirements,requiredDocuments:row.config.requiredDocuments||[],locale:row.config.locale})));
}

export async function saveMarket(store: Store, actor: Actor, market: z.infer<typeof marketSchema>, intent?:'create'|'update') {
  requireRole(actor,[]);
  for(const url of [market.deployment?.portalUrl,market.deployment?.webhookUrl]) {
    if (url && new URL(url).protocol!=='https:' && !demo) throw new BadRequestException('Deployment URLs must use HTTPS.');
  }
  if (market.deployment?.webhookUrl && !allowedHost(market.deployment.webhookUrl)) throw new BadRequestException('Webhook host is not approved.');
  const {code,name,state,deployment,...config}=market;
  return store.transaction(async db=>{
    const existingMarket=await one(db,'SELECT state,config FROM countries WHERE code=$1 FOR UPDATE',[code]);
    const {policy}=await effectivePolicy(db,{code,state,config});
    if(policy.charge!=='none'&&!config.currencies.includes(policy.currency))throw new ConflictException('Update the admission charge currency before removing it from this country.');
    config.registrationRetention??=existingMarket?.config.registrationRetention;
    for(const key of ['termsTextFr','dpaTextFr','verificationRequirementsFr'] as const)config[key]??=existingMarket?.config[key]||'';
    if(config.dpaTextFr&&!config.dpaText&&!existingMarket?.config.dpaText)throw new ConflictException('Configure the source data processing agreement.');
    if(existingMarket?.config.termsTextFr&&config.termsTextFr!==existingMarket.config.termsTextFr&&config.termsVersion===existingMarket.config.termsVersion)throw new ConflictException('Update the terms version after editing the French text.');
    if(existingMarket?.config.dpaTextFr&&config.dpaTextFr!==existingMarket.config.dpaTextFr&&config.dpaVersion===existingMarket.config.dpaVersion)throw new ConflictException('Update the DPA version after editing the French text.');
    config.dpaVersion??=existingMarket?.config.dpaVersion||'';
    config.dpaText??=existingMarket?.config.dpaText||'';
    if(Boolean(config.dpaText)!==Boolean(config.dpaVersion))throw new ConflictException('Supply both the DPA text and version.');
    if(existingMarket?.config.dpaText && config.dpaText!==existingMarket.config.dpaText && config.dpaVersion===existingMarket.config.dpaVersion)throw new ConflictException('Publish the changed DPA under a new version.');
    config.onboardingEnabled??=existingMarket?.config.onboardingEnabled??true;
    if(config.onboardingEnabled&&['open','pilot'].includes(state)&&!demo&&
      (!config.termsText||!config.issuer&&!await one(db,'SELECT id FROM invoice_profiles WHERE country=$1 AND effective_on<=CURRENT_DATE',[code])))
      throw new BadRequestException('Set signup terms and an invoice issuer before opening this country.');
    if(existingMarket?.config.termsText && existingMarket.config.termsText!==config.termsText && existingMarket.config.termsVersion===config.termsVersion)throw new ConflictException('Change the terms version when updating registration terms.');
    if(intent==='update'&&!existingMarket)throw new NotFoundException('Country not found.');
    if(state==='open'&&Object.hasOwn(geographyLabels,code)&&existingMarket?.state!=='open')throw new ConflictException('Open this country from its verified launch checklist.');
    if(state==='open'&&await one(db,`SELECT code FROM countries WHERE code=$1 AND state<>'open' AND
      (EXISTS(SELECT 1 FROM launch_reviews WHERE country=$1) OR EXISTS(SELECT 1 FROM launch_scopes WHERE country=$1))`,[code]))
      throw new ConflictException('Open this country from its verified launch checklist.');
    const result=await db.query(`INSERT INTO countries VALUES($1,$2,$3,$4) ON CONFLICT(code) ${intent==='create'?'DO NOTHING':'DO UPDATE SET name=EXCLUDED.name,state=EXCLUDED.state,config=EXCLUDED.config'} RETURNING code`,
      [code,name,state,json({...config,currencies:[...new Set(config.currencies)]})]);
    if(intent==='create'&&!result.rows.length)throw new ConflictException('This country already exists.');
    if(deployment){
      const existing=await one(db,"SELECT * FROM deployments WHERE country=$1 AND education_sector='k12' FOR UPDATE",[code]);
      if(existing&&(existing.portal_url!==(deployment.portalUrl||null)||existing.webhook_url!==(deployment.webhookUrl||null)||
        existing.region!==deployment.region||existing.credential_ref!==deployment.credentialRef||existing.signing_ref!==deployment.signingRef)){
        throw new ConflictException('Use Hosting to change an existing deployment.');
      }
      await db.query(`INSERT INTO deployments(id,country,label,region,portal_url,webhook_url,credential_ref,signing_ref)
      VALUES($1,$2,$3,$4,$5,$6,$7,$8) ON CONFLICT(country,education_sector) DO UPDATE
      SET label=EXCLUDED.label,region=EXCLUDED.region,portal_url=EXCLUDED.portal_url,webhook_url=EXCLUDED.webhook_url,credential_ref=EXCLUDED.credential_ref,signing_ref=EXCLUDED.signing_ref`,
      [code.toLowerCase()+'-sms',code,deployment.label,deployment.region,deployment.portalUrl||null,deployment.webhookUrl||null,deployment.credentialRef,deployment.signingRef]);
    }
    await audit(db,actor.email,'country.updated',name+' configuration updated',code);
    return {ok:true};
  });
}

export function allowedHost(url: string) {
  const target=new URL(url);
  return (target.protocol==='https:' || demo && target.protocol==='http:') && !target.username && !target.password &&
    (process.env.APPROVED_INTEGRATION_HOSTS||'').split(',').map(name=>name.trim().toLowerCase()).includes(target.hostname);
}

export async function submitApplication(store: Store, input: z.infer<typeof applicationSchema>,demoAccount?:string) {
  const objects:string[]=[];
  try {return await store.transaction(async db=>{
    const market=await one(db,'SELECT * FROM countries WHERE code=$1 FOR SHARE',[input.country]);
    if(!market)throw new ForbiddenException('Applications are not open for this country.');
    if(input.admissionToken){
      const started=await findStart(db,input.admissionToken,true);
      if(started.application_id&&started.country===input.country&&started.email===input.email&&started.institution.toLowerCase()===input.legalName.toLowerCase())return {id:started.application_id,mailbox:undefined,verificationUrl:undefined,statusUrl:undefined};
    }
    if (market.config.termsVersion!==input.termsVersion) throw new ConflictException('Country terms changed. Reload and review the latest version.');
    if(market.config.dpaText&&input.dpaVersion!==market.config.dpaVersion)throw new ConflictException('Review and accept the current data processing agreement.');
    const classification=await resolveSchoolType(db,input.type,input.educationSector,input.typeCode);
    const location=schoolLocation(input.country,input.regionCode,input.districtCode);
    await validateSelection(db,input.country,classification.educationSector,input.modules);
    const key=id(), verification=token();
    const {name,email,country,termsVersion,dpaVersion,staged=[],documents:provided=[],draftToken,admissionToken,intakeTicket,confirmSector,answers=[],...profile}=input;
    if(!await intakeAllowance(db,'application',country+':'+email,3,3600))throw new BadRequestException('Too many applications were submitted. Try again later.');
    let pinned,draftRecord;
    if(draftToken){
      const draft=await db.query('DELETE FROM application_drafts WHERE (secret_hash=$1 OR workspace_hash=$1) AND country=$2 AND email=$3 AND expires_at>now() RETURNING intake_snapshot,admission_id',[digest(draftToken),country,email]);
      if(!draft.rows.length)throw new ConflictException('The draft link is expired or the country or email has changed.');
      draftRecord=draft.rows[0];pinned=draftRecord.intake_snapshot;
    }
    let admission=await admit(db,market,{...input,name:input.legalName},draftRecord);
    if(!admission){
      admission=id();
      await db.query("INSERT INTO admission_cases(id,country,institution,email,state,policy) VALUES($1,$2,$3,$4,'started',$5)",[admission,country,input.legalName,email,json(draftRecord?{mode:'open',charge:'none',amount:0,currency:'',terms:''}:(await effectivePolicy(db,market)).policy)]);
      await openDossier(db,{id:admission,country,email,institution:input.legalName},input.locale);
    }
    const documents=[...provided];
    if(staged.length){
      if(!admission)throw new ForbiddenException();
      const files=(await db.query('SELECT * FROM registration_files WHERE case_id=$1 AND clean AND id=ANY($2::text[])',[admission,staged])).rows;
      if(files.length!==staged.length)throw new ConflictException('An uploaded file has changed. Review your documents.');
      for(const f of files)documents.push({label:f.label,filename:f.filename,type:f.mime,data:Buffer.from(f.bytes).toString('base64')});
      intakeDocuments.parse(documents);
    }
    const sector=classification.educationSector;
    if(pinned&&pinned.sector!==sector&&(!confirmSector||!intakeTicket))throw new ConflictException('Review the new education system requirements and confirm the change.');
    const intake=await pickRules(db,country,sector,intakeTicket,pinned);
    validateAnswers(intake,answers);
    const termsText=input.locale==='fr'&&market.config.termsTextFr||market.config.termsText||'';
    const dpaText=input.locale==='fr'&&market.config.dpaTextFr||market.config.dpaText||null;
    const required=intake.rules.documents;
    if(documents.length!==required.length || required.some(doc=>!documents.some(file=>file.label===doc.label)))
      throw new BadRequestException('Attach each document required for this country and education system.');
    await db.query(`INSERT INTO applications(id,country,name,email,status,profile,verification_hash,verification_expires,terms_version)
      VALUES($1,$2,$3,$4,'unverified',$5,$6,now()+interval '2 days',$7)`,
      [key,country,name,email,json({...profile,...location,...classification,intake,answers,termsText}),digest(verification),termsVersion]);
    const approval=admission&&(await one(db,'SELECT signed_agreements FROM registration_dossiers WHERE case_id=$1',[admission]))?.signed_agreements;
    const current=approval&&agreementSnapshot(market.config,approval.locale);
    if(approval&&(current.termsVersion!==approval.termsVersion||current.termsText!==approval.termsText||current.dpaVersion!==approval.dpaVersion||current.dpaText!==approval.dpaText))throw new ConflictException('The agreements have changed. The authorizer must review the new versions.');
    const receipt={reference:key,institution:input.legalName,country,...(approval||{locale:input.locale||'en',signer:input.contactName,email,termsVersion,termsText,dpaVersion:market.config.dpaVersion||null,dpaText})};
    await db.query('INSERT INTO registration_receipts(application_id,receipt,accepted_at) VALUES($1,$2,coalesce($3::timestamptz,now()))',[key,json(receipt),approval?.at||null]);
    if(admission&&input.locale)await db.query('UPDATE registration_dossiers SET locale=$2 WHERE case_id=$1',[admission,input.locale]);
    if(admission)await db.query("UPDATE admission_cases SET state='submitted',application_id=$2,updated_at=now() WHERE id=$1",[admission,key]);
    for(const file of documents){
      const object=await writeAttachment(country,file.type,file.data);
      objects.push(object);
      await db.query('INSERT INTO attachments(id,application_id,country,object_key,filename,content_type,document_label,scanned_at) VALUES($1,$2,$3,$4,$5,$6,$7,now())',
        [id(),key,country,object,file.filename,file.type,file.label]);
    }
    const created=await db.query('INSERT INTO applicant_accounts(id,country,email) VALUES($1,$2,$3) ON CONFLICT(country,email) DO NOTHING RETURNING id',[id(),country,email]);
    const links=await sendApplicationLink(db,{id:key,email,country},verification,true);
    await audit(db,email,'application.received',name+' started an application',country);
    const mailbox=created.rows[0]?.id;
    const ownDemo=demo&&(mailbox||demoAccount&&await one(db,'SELECT id FROM applicant_accounts WHERE id=$1 AND country=$2 AND email=$3',[demoAccount,country,email]));
    return {id:key,...(ownDemo?{...links,mailbox:mailbox as string|undefined}:{})};
  });}catch(error){
    await Promise.allSettled(objects.map(async key=>{
      const linked=await one(store,'SELECT id FROM attachments WHERE object_key=$1',[key]);
      if(!linked)await deleteObject(key);
    }));
    throw error;
  }
}

export async function verifyApplication(store: Store, value: string) {
  return store.transaction(async db=>{
    const app=(await db.query(`UPDATE applications SET verified_at=now(),verification_hash=NULL,verification_expires=NULL,updated_at=now()
      WHERE verification_hash=$1 AND verification_expires>now() AND status='unverified' RETURNING id,name,country,email`,[digest(value)])).rows[0];
    if(!app)throw new BadRequestException('This verification link is no longer valid.');
    await db.query('UPDATE registration_dossiers SET verified_at=coalesce(verified_at,now()) WHERE case_id=(SELECT id FROM admission_cases WHERE application_id=$1 AND email=$2)',[app.id,app.email]);
    const account=(await db.query(`INSERT INTO applicant_accounts(id,country,email) VALUES($1,$2,$3)
      ON CONFLICT(country,email) DO UPDATE SET email=EXCLUDED.email RETURNING id,email,session_version`,[id(),app.country,app.email.toLowerCase()])).rows[0];
    await audit(db,app.email,'application.email_verified',app.name+' verified its contact email',app.country);
    return {id:app.id,account:{id:String(account.id),email:String(account.email),version:Number(account.session_version)},updateUrl:'/onboarding?application='+app.id};
  });
}

export async function schoolInvite(db: Database, tenant: Row, address: string, role: string) {
  const key=id(), invite=token();
  const result=await db.query(`INSERT INTO memberships(id,email,country,tenant_id,role,invite_hash,invite_expires)
    VALUES($1,$2,$3,$4,$5,$6,now()+interval '7 days')
    ON CONFLICT(email,country,tenant_id,role) DO UPDATE SET invite_hash=EXCLUDED.invite_hash,invite_expires=EXCLUDED.invite_expires
    WHERE memberships.subject IS NULL AND memberships.revoked_at IS NULL RETURNING id`,[key,address,tenant.country,tenant.id,role,digest(invite)]);
  if (!result.rows.length) throw new ConflictException('This account already has that role.');
  const fr=tenant.application_id&&await applicationFrench(db,tenant.application_id);
  const inviteUrl='/invite?token='+encodeURIComponent(invite)+(fr?'&lang=fr':'');
  await notify(db,'invite:'+key,address,fr?'Votre invitation au portail scolaire':'Your school portal invitation',
    tenant.name+' · School ID '+(tenant.school_code||tenant.id)+(fr?'\nConnectez-vous avec cette adresse pour accepter. ':'\nSign in with this email to accept. ')+(process.env.PUBLIC_URL||'http://localhost:3000')+inviteUrl,tenant.country);
  if(tenant.application_id && role==='school_owner')await db.query("INSERT INTO onboarding_messages VALUES($1,$2,'invitation')",['invite:'+key,tenant.application_id]);
  return {ok:true,...(demo?{invitationUrl:inviteUrl}:{})};
}

export async function reviewApplication(store: Store, actor: Actor, key: string, input: z.infer<typeof reviewSchema>) {
  return store.transaction(async db=>{
    const application=await one(db,'SELECT * FROM applications WHERE id=$1 FOR UPDATE',[key]);
    if (!application) throw new NotFoundException('Application not found.');
    requireRole(actor,['ops'],application.country);
    if (input.action==='approve' && application.status==='approved') {
      const tenant=await one(db,'SELECT id,school_code FROM tenants WHERE application_id=$1',[key]);
      return {ok:true,tenantId:tenant?.id,schoolCode:tenant?.school_code};
    }
    if (!application.verified_at || !['submitted','needs_info'].includes(application.status)) throw new ConflictException('This application is not awaiting review.');
    if (['reject','needs_info','withdraw'].includes(input.action) && !input.note) throw new BadRequestException('Add a reason for this decision.');
    let tenantId:string|undefined,schoolCode:string|undefined;
    if (input.action==='approve') {
      await checkDocuments(db,application);
      if(!application.mobile_verified_at)throw new ConflictException('The school must verify its mobile number before approval.');
      if(application.status==='needs_info')throw new ConflictException('The school must respond to the outstanding query before approval.');
      if (!application.owner && !input.owner) input.owner=actor.email;
      const sector=application.profile.educationSector||classifyInstitution(application.profile.type||'');
      const market=await one(db,'SELECT state,config FROM countries WHERE code=$1 FOR SHARE',[application.country]);
      if(!market||market.config.onboardingEnabled===false||!['open','pilot'].includes(market.state))throw new ConflictException('Onboarding is disabled for this school in its country.');
      const deployment=await one(db,'SELECT id FROM deployments WHERE country=$1 AND education_sector=$2',[application.country,sector]);
      tenantId=id();
      const duplicates=await one(db,`SELECT id FROM tenants WHERE country=$1 AND lower(name)=lower($2) AND status<>'archived' LIMIT 1`,[application.country,application.name]);
      if (duplicates && !input.note) throw new ConflictException('A school with this name already exists. Record the verification reason to approve.');
      const {intake:registrationRules,answers:registrationAnswers,...schoolProfile}=application.profile;
      const school=await createApprovedSchool(db,application,tenantId,deployment?.id||null,schoolProfile,sector);
      await registerOfficialId(db,key,tenantId,application.country);
      schoolCode=school.school_code;
      for(const campus of application.profile.campuses) await db.query('INSERT INTO campuses VALUES($1,$2,$3,$4,$5)',[id(),tenantId,application.country,campus.name,campus.address]);
      await ensurePlan(db,school);
      await schoolInvite(db,school,application.email,'school_owner');
      await changed(db,tenantId,'tenant.created');
    }
    const next: Record<string,string>={approve:'approved',reject:'rejected',needs_info:'needs_info',withdraw:'withdrawn',assign:application.status};
    await db.query('UPDATE applications SET status=$2,owner=COALESCE(NULLIF($3,\'\'),owner),note=$4,updated_at=now() WHERE id=$1',[key,next[input.action],input.owner||actor.email,input.note||null]);
    const fr=await applicationFrench(db,key);
    if (input.action==='needs_info') {
      await db.query("INSERT INTO application_messages(id,application_id,sender,body) VALUES($1,$2,'reviewer',$3)",[id(),key,input.note]);
      await notify(db,'review:'+id(),application.email,fr?'Précisions requises sur votre demande':'School application details requested',input.note+(fr?'\n\nConnectez-vous pour répondre ou déposer des documents. ':'\n\nSign in to reply or upload documents. ')+
        (process.env.PUBLIC_URL||'http://localhost:3000')+'/onboarding',application.country);
    } else if (input.action==='reject') {
      await notify(db,'review:'+id(),application.email,fr?'Décision sur votre demande':'School application decision',input.note,application.country);
    }
    await audit(db,actor.email,'application.'+input.action,application.name+(input.note?' · '+input.note:''),application.country,tenantId);
    return {ok:true,tenantId,schoolCode};
  });
}

function scope(actor: Actor, country?: string) {
  const countries=actor.memberships.filter(m=>!m.tenant_id && m.country).map(m=>m.country);
  const all=actor.memberships.some(m=>!m.tenant_id && !m.country);
  const tenants=actor.memberships.filter(m=>m.tenant_id).map(m=>m.tenant_id);
  if (country && !all && !countries.includes(country) && !actor.memberships.some(m=>m.tenant_id && m.country===country)) throw new ForbiddenException('This country is outside your scope.');
  return [all,countries,tenants,country||null];
}

export async function snapshot(store: Store, actor: Actor, country?: string, school?:string) {
  const values=scope(actor,country);
  const visible='($1::boolean OR country=ANY($2::text[]) OR tenant_id=ANY($3::text[])) AND ($4::text IS NULL OR country=$4)';
  const marketVisible='($1::boolean OR code=ANY($2::text[]) OR code IN (SELECT country FROM tenants WHERE id=ANY($3::text[]))) AND ($4::text IS NULL OR code=$4)';
  const tenantVisible='($1::boolean OR country=ANY($2::text[]) OR id=ANY($3::text[])) AND ($4::text IS NULL OR country=$4)';
  const recordValues=school?[...values,school]:values;
  const related=visible+(school?' AND tenant_id=$5':'');
  const operator=anyOperator(actor);
  const canSeeFinance=(record: Row)=>can(actor,['finance','ops','school_owner','school_admin','school_billing'],record.country,record.tenant_id);
  const canSeeSupport=(record: Row)=>can(actor,['ops','support','school_owner','school_admin','school_support'],record.country,record.tenant_id);
  const [markets,deployments,applications,tenants,invoices,tickets,activity,agreements,campuses,grants,controls,routes,jobs,approvals,payments,counts,groups,totals,reviewQueue]=await Promise.all([
    store.query('SELECT * FROM countries WHERE '+marketVisible+' ORDER BY name',values),
    store.query('SELECT * FROM deployments WHERE country IN (SELECT code FROM countries WHERE '+marketVisible+') ORDER BY country',values),
    operator?store.query(`SELECT ap.*, EXISTS (SELECT 1 FROM tenants t WHERE t.country=ap.country AND lower(t.name)=lower(ap.name)) AS duplicate
       , EXISTS (SELECT 1 FROM tenants st JOIN memberships m ON m.tenant_id=st.id
        WHERE st.application_id=ap.id AND m.role='school_owner' AND lower(m.email)=lower(ap.email) AND m.subject IS NOT NULL AND m.revoked_at IS NULL) AS owner_joined
      FROM applications ap WHERE ($1::boolean OR ap.country=ANY($2::text[])) AND ($4::text IS NULL OR ap.country=$4) AND $3::text[] IS NOT NULL ORDER BY created_at DESC LIMIT 300`,values):{rows:[]},
    store.query(`SELECT t.*,t.profile->'appearance' AS appearance,
      (SELECT jsonb_object_agg(l.slot,'/api/v1/school-logos/'||l.id) FROM school_logos l WHERE l.tenant_id=t.id AND l.slot IN ('logoLight','logoDark','horizontalLight','horizontalDark','wordmark','favicon')) AS brand_logos,jsonb_build_object(
      'ownerJoined',EXISTS(SELECT 1 FROM memberships m WHERE m.tenant_id=t.id AND m.role='school_owner' AND m.subject IS NOT NULL AND m.revoked_at IS NULL),
      'invitationPending',EXISTS(SELECT 1 FROM memberships m WHERE m.tenant_id=t.id AND m.role='school_owner' AND m.invite_expires>now() AND m.revoked_at IS NULL),
      'agreementAccepted',ag.agreement_id IS NOT NULL,'paymentRequired',COALESCE(ag.payment_required,false),
      'firstPaymentCleared',EXISTS(SELECT 1 FROM invoices i WHERE i.id=(SELECT fi.id FROM invoices fi WHERE fi.agreement_id=ag.agreement_id ORDER BY fi.period LIMIT 1) AND i.state='paid')
      ) AS onboarding FROM tenants t LEFT JOIN LATERAL (
        SELECT a.id AS agreement_id,COALESCE(a.terms->>'paymentTerms','prepaid')='prepaid' AS payment_required
        FROM agreements a WHERE a.tenant_id=t.id AND a.state='accepted' ORDER BY a.version DESC LIMIT 1
      ) ag ON true WHERE `+tenantVisible+(school?' AND t.id=$5':'')+' ORDER BY t.created_at DESC,t.id LIMIT 500',recordValues),
    store.query('SELECT * FROM invoices WHERE '+related+' ORDER BY created_at DESC,id LIMIT 500',recordValues),
    store.query('SELECT * FROM tickets WHERE '+visible+' ORDER BY created_at DESC LIMIT 400',values),
    operator?store.query('SELECT * FROM audit WHERE '+visible+' ORDER BY created_at DESC LIMIT 50',values):{rows:[]},
    store.query('SELECT * FROM agreements WHERE '+related+' ORDER BY version DESC LIMIT 500',recordValues),
    store.query('SELECT * FROM campuses WHERE '+related+' ORDER BY name LIMIT 1000',recordValues),
    store.query('SELECT * FROM grants WHERE '+related+' ORDER BY module LIMIT 2000',recordValues),
    store.query('SELECT * FROM controls WHERE key IN (\'approvals\',\'outage\')'),
    operator?store.query('SELECT * FROM routes WHERE country IN (SELECT code FROM countries WHERE '+marketVisible+') ORDER BY country,currency,priority',values):{rows:[]},
    operator?store.query('SELECT * FROM jobs WHERE country IN (SELECT code FROM countries WHERE '+marketVisible+') AND (state=\'failed\' OR kind=\'finance\') ORDER BY available_at DESC LIMIT 150',values):{rows:[]},
    operator?store.query('SELECT * FROM approvals WHERE '+visible+' ORDER BY created_at DESC LIMIT 150',values):{rows:[]},
    operator?store.query('SELECT p.*,i.tenant_id,i.number FROM payments p JOIN invoices i ON i.id=p.invoice_id WHERE ($1::boolean OR p.country=ANY($2::text[]) OR i.tenant_id=ANY($3::text[])) AND ($4::text IS NULL OR p.country=$4) ORDER BY p.created_at DESC LIMIT 300',values):{rows:[]},
    store.query('SELECT * FROM student_counts WHERE '+related+' ORDER BY period DESC,revision DESC LIMIT 500',recordValues),
    store.query('SELECT DISTINCT g.* FROM school_groups g JOIN tenants t ON t.group_id=g.id WHERE ($1::boolean OR t.country=ANY($2::text[]) OR t.id=ANY($3::text[])) AND ($4::text IS NULL OR t.country=$4) ORDER BY g.name',values),
    dashboardTotals(store,actor,country),
    operator?directory(store,actor,'applications',directoryFilter.parse({country,status:'review',limit:5})):{rows:[]},
  ]);
  const visibleInvoices=invoices.rows.filter(canSeeFinance);
  const visibleTickets=tickets.rows.filter(canSeeSupport);
  const visiblePayments=payments.rows.filter(p=>can(actor,['finance'],p.country));
  return {
    marketOptions:country?(await store.query('SELECT code,name FROM countries WHERE '+marketVisible+' ORDER BY name',scope(actor))).rows:markets.rows.map(m=>({code:m.code,name:m.name})),
    institutionTypes:operator?await schoolTypes(store):[],totals,reviewQueue:reviewQueue.rows,actor:{ ...(await one(store,'SELECT display_name AS "displayName",timezone FROM portal_user_profiles WHERE subject=$1',[actor.subject])),email:actor.email,owner:globalOwner(actor),operator,memberships:actor.memberships,demo },
    countries:markets.rows.map(m=>globalOwner(actor)?m:{...m,config:{...m.config,pilotEmails:undefined}}),
    deployments:deployments.rows.map(d=>globalOwner(actor)?d:{id:d.id,country:d.country,education_sector:d.education_sector,label:d.label,region:d.region,
      portal_url:tenants.rows.some(t=>t.deployment_id===d.id && actor.memberships.some(m=>m.tenant_id===t.id) && ['active','trialing','grace'].includes(schoolStatus(t)) && grants.rows.some(g=>g.tenant_id===t.id&&g.enabled&&g.readiness==='ready'))?d.portal_url:undefined}),
    applications:applications.rows.filter(app=>can(actor,['ops'],app.country)).map(({verification_hash,verification_expires,edit_hash,edit_expires,status_hash,status_expires,...app})=>app),
    tenants:tenants.rows.map((t):Row=>({...t,handoff:schoolHandoff(t,deployments.rows.find(d=>d.id===t.deployment_id&&d.country===t.country&&d.education_sector===t.education_sector),grants.rows.find(g=>g.tenant_id===t.id&&g.module==='SIS')),effectiveStatus:schoolStatus(t),...(operator||can(actor,['school_owner','school_admin'],t.country,t.id)?{}:{email:undefined,profile:undefined})})),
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
    const team=input.team||'General';
    const owner=await assignSupport(db,tenant.country,team);
    await db.query(`INSERT INTO tickets(id,tenant_id,country,title,priority,state,due_at,resolution_due_at,last_activity_at,team,owner)
      VALUES($1,$2,$3,$4,$5,'open',$6,$7,now(),$8,$9)`,[key,tenant.id,tenant.country,input.title,input.priority,response,resolution,team,owner||null]);
    if(owner)await notify(db,'support-assigned:'+key,owner,'New '+team.toLowerCase()+' support request',
      'Open the support ticket: '+(process.env.PUBLIC_URL||'http://localhost:3000').replace(/\/$/,'')+'/support/'+key,tenant.country);
    await db.query('INSERT INTO messages(id,ticket_id,tenant_id,country,author,body,internal) VALUES($1,$2,$3,$4,$5,$6,false)',[id(),key,tenant.id,tenant.country,actor.email,input.body]);
    await audit(db,actor.email,'support.opened',tenant.name+' · '+input.title,tenant.country,tenant.id);
    return {id:key};
  });
}

export function financeAction(kind:string) {
  return ['confirm_transfer','refund','credit','reversal','extend_grace'].includes(kind);
}

async function applyApproval(db: Database, row: Row, actor: Actor) {
  const tenant=await one(db,'SELECT * FROM tenants WHERE id=$1 FOR UPDATE',[row.tenant_id]);
  if (!tenant) throw new NotFoundException('School not found.');
  if (tenant.status==='archived') throw new ConflictException('This school is archived.');
  const data=row.payload;
  if(row.kind==='extend_grace'){
    if(!tenant.access_until||tenant.hold||['suspended','pending'].includes(tenant.status)||!data.until||data.until<=today()||data.until>addDays(today(),90))throw new ConflictException('Choose an eligible subscription and a future grace deadline within 90 days.');
    const deadline=addDays(data.until,1);
    if([tenant.grace_until,tenant.access_until].some(date=>date&&new Date(date)>=new Date(deadline)))throw new ConflictException('The requested date must extend the existing access window.');
    await db.query("UPDATE tenants SET grace_until=$2::date,status=CASE WHEN access_until<=now() THEN 'grace' ELSE status END WHERE id=$1",[tenant.id,deadline]);
    await changed(db,tenant.id,'tenant.grace.extended');
  }else if (financeAction(row.kind)) {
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
      await db.query(`UPDATE tenants SET hold=NULL,activated_at=CASE WHEN status='suspended' AND access_until IS NOT NULL THEN COALESCE(activated_at,now()) ELSE activated_at END,status=CASE WHEN status='suspended' THEN CASE WHEN access_until IS NULL THEN 'pending' ELSE 'active' END ELSE status END WHERE id=$1`,[tenant.id]);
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
      await db.query(`UPDATE tenants SET status='trialing',activated_at=COALESCE(activated_at,now()),access_until=$2::date,grace_until=NULL WHERE id=$1`,[tenant.id,addDays(today(),data.days)]);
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
