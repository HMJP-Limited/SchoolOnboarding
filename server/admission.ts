import {openDossier} from './registration';
import {randomBytes} from 'node:crypto';
import {BadRequestException,ConflictException,ForbiddenException,NotFoundException} from '@nestjs/common';
import {z} from 'zod';
import {freeAdmission,type AdmissionPolicy} from '../shared/admission';
import {id,json,one,type Database,type Store,type Row} from './db';
import {audit,notify} from './events';
import {digest,requireRole,type Actor} from './policy';
import {intakeAllowance,publicLink} from './intake-access';

const country=z.string().regex(/^[A-Z]{2}$/);
const email=z.email().max(254).transform(v=>v.toLowerCase());
const institution=z.string().trim().min(1).max(150);
export const admissionIdentity=z.object({country,email,institution});
export const admissionRequest=admissionIdentity.extend({locale:z.enum(['en','fr']).optional()});
export const resumeKey=z.string().regex(/^[a-zA-Z0-9_-]{32,128}$/);
export const beginInput=admissionRequest.extend({resume:resumeKey});
export const redeemInput=z.object({code:z.string().trim().min(8).max(100),resume:resumeKey});
export const policySchema=z.object({mode:z.enum(['open','request','invite','allowlist','paused']),charge:z.enum(['none','deposit','fee']),
  amount:z.number().int().nonnegative().max(1_000_000_000_000).describe('Integer minor units. Use zero with no charge, or a positive amount with a deposit or fee.'),currency:z.string().max(3),terms:z.string().trim().max(2000)})
  .refine(p=>p.charge==='none'||p.amount>0&&/^[A-Z]{3}$/.test(p.currency)&&p.terms.length>0,'Enter the charge in minor units, its currency and the terms.');
export const savePolicyInput=z.object({scope:z.union([country,z.literal('global')]),policy:policySchema.nullable().describe('Complete replacement policy. Use null to clear the override at this scope.'),revision:z.number().int().nonnegative().describe('Current revision of this exact scope from get_admission_policies, including a reset row. Use 0 only when no row exists.'),
  emails:z.array(email).max(500).optional().describe('Country only. Omit to preserve the approved list, or provide its complete replacement. An empty list clears it.')});
export const decisionInput=z.object({action:z.enum(['approve','reject','revoke','reissue']),reason:z.string().trim().max(1000).default('')});
const unavailable=()=>new ForbiddenException('Applications are not open for this address and country.');
const modeFor=(m:Row):AdmissionPolicy=>({...freeAdmission,mode:m.state==='pilot'?'allowlist':freeAdmission.mode});
export async function effectivePolicy(db:Database,market:Row){
  const own=await one(db,"SELECT * FROM admission_policies WHERE scope IN ($1,'global') AND policy<>'null'::jsonb ORDER BY (scope=$1) DESC LIMIT 1",[market.code]);
  const policy:AdmissionPolicy=own?.policy||modeFor(market);
  const closed=market.config.onboardingEnabled===false||!['open','pilot'].includes(market.state);
  return {configuredPolicy:policy,policy:{...policy,...(closed?{mode:'paused' as const}:{})},source:own?.scope||(market.state==='pilot'?'country launch settings':'built-in default'),closed};
}
export async function policyDesk(db:Database,actor:Actor){
  requireRole(actor,[]);
  const policies=(await db.query('SELECT * FROM admission_policies ORDER BY scope')).rows;
  const countries=(await db.query('SELECT * FROM countries ORDER BY name')).rows;
  const changes=(await db.query("SELECT actor,detail,created_at FROM audit WHERE kind='admission.policy' ORDER BY created_at DESC,id DESC LIMIT 20")).rows;
  const company=policies.find(row=>row.scope==='global');
  const companyDefault={policy:company?.policy||freeAdmission,revision:company?.revision||0,source:company?.policy?'global':'built-in default'};
  return {defaultPolicy:freeAdmission,companyDefault,policies,changes,countries:await Promise.all(countries.map(async m=>({code:m.code,name:m.name,currencies:m.config.currencies,
    emails:m.config.pilotEmails||[],...await effectivePolicy(db,m)})))};
}
export async function savePolicy(store:Store,actor:Actor,input:z.infer<typeof savePolicyInput>){
  requireRole(actor,[]);
  return store.transaction(async db=>{
    await db.query('SELECT pg_advisory_xact_lock(49610671)');
    const old=await one(db,'SELECT * FROM admission_policies WHERE scope=$1 FOR UPDATE',[input.scope]);
    if((old?.revision||0)!==input.revision)throw new ConflictException('Policy changed. Reload before saving.');
    const markets=(await db.query('SELECT * FROM countries WHERE $1=\'global\' OR code=$1 ORDER BY code FOR UPDATE',[input.scope])).rows;
    if(!markets.length&&input.scope!=='global')throw new NotFoundException('Unknown country.');
    if(input.scope==='global'&&input.emails)throw new BadRequestException('Manage approved emails per country.');
    const policy=input.policy?.charge==='none'?{...freeAdmission,mode:input.policy.mode}:input.policy;
    if(policy){
      for(const market of markets){
        if(input.scope==='global'&&await one(db,"SELECT scope FROM admission_policies WHERE scope=$1 AND policy<>'null'::jsonb",[market.code]))continue;
        if(policy.charge!=='none'&&!market.config.currencies.includes(policy.currency))throw new BadRequestException('Configure a supported currency or a country override for '+market.name+'.');
      }
    }else{
      const inherited=await one(db,"SELECT policy FROM admission_policies WHERE scope='global'");
      if(input.scope!=='global'&&inherited?.policy?.charge&&inherited.policy.charge!=='none'&&!markets[0].config.currencies.includes(inherited.policy.currency))
        throw new BadRequestException('The inherited currency is unavailable in this country.');
    }
    await db.query(`INSERT INTO admission_policies(scope,policy,changed_by) VALUES($1,$2,$3) ON CONFLICT(scope)
      DO UPDATE SET policy=excluded.policy,revision=admission_policies.revision+1,changed_by=excluded.changed_by,changed_at=now()`,[input.scope,json(policy),actor.email]);
    if(input.emails)await db.query("UPDATE countries SET config=jsonb_set(config,'{pilotEmails}',$2::jsonb) WHERE code=$1",[input.scope,json([...new Set(input.emails)])]);
    await audit(db,actor.email,'admission.policy',input.scope+' · revision '+(input.revision+1)+' · '+(policy?[policy.mode,policy.charge,...(policy.charge==='none'?[]:[policy.currency+' '+policy.amount+' minor units',policy.terms])].join(' · '):'inherit'),input.scope==='global'?null:input.scope);
    return {ok:true};
  });
}
async function marketPolicy(db:Database,code:string){
  const market=await one(db,'SELECT * FROM countries WHERE code=$1 FOR SHARE',[code]);
  if(!market)throw unavailable();
  return {market,...await effectivePolicy(db,market)};
}
const codeHash=(value:string)=>digest('admission-code:'+value.replace(/[-\s]/g,'').toUpperCase());
const passHash=(value:string)=>digest('admission-resume:'+value);
export async function findStart(db:Database,secret:string,lock=false){
  const row=await one(db,'SELECT * FROM admission_cases WHERE resume_hash=$1'+(lock?' FOR UPDATE':''),[passHash(secret)]);
  if(!row)throw new ForbiddenException('Invalid registration resume key.');
  return row;
}
function sameIdentity(row:Row,input:z.infer<typeof admissionIdentity>){
  return row.country===input.country&&row.email===input.email&&row.institution.toLowerCase()===input.institution.trim().toLowerCase();
}
async function sendInvite(db:Database,row:Row,actor:string){
  const {market,policy}=await marketPolicy(db,row.country);
  if(policy.mode==='paused'||policy.mode==='allowlist'&&!(market.config.pilotEmails||[]).includes(row.email))throw unavailable();
  const code=randomBytes(16).toString('hex').toUpperCase().match(/.{4}/g)!.join('-');
  await db.query("UPDATE admission_cases SET state='invited',invite_hash=$2,policy=$3,expires_at=now()+interval '14 days',updated_at=now() WHERE id=$1",[row.id,codeHash(code),json(policy)]);
  await db.query('UPDATE registration_dossiers SET invited_at=coalesce(invited_at,now()) WHERE case_id=$1',[row.id]);
  const french=(await one(db,'SELECT locale FROM registration_dossiers WHERE case_id=$1',[row.id]))?.locale==='fr';
  await notify(db,'admission-invite:'+id(),row.email,(french?'Invitation à inscrire ':'Invitation to register ')+row.institution,
    (french?'Commencez votre inscription sous 14 jours. Votre code à usage unique est ':'Start your registration within 14 days. Your single-use code is ')+code+'\n'+publicLink('/apply?country='+row.country+'#invite='+code),row.country,{registrationCaseId:row.id});
  await audit(db,actor,'admission.invited',row.institution,row.country);
  return {id:row.id,code};
}
async function pending(db:Database,input:z.infer<typeof admissionIdentity>){
  const fresh=await one(db,`INSERT INTO admission_cases(id,country,institution,email,state) VALUES($1,$2,$3,$4,'requested') ON CONFLICT DO NOTHING RETURNING *`,[id(),input.country,input.institution,input.email]);
  return fresh||await one(db,"SELECT * FROM admission_cases WHERE country=$1 AND email=$2 AND lower(institution)=lower($3) AND state IN ('requested','invited') FOR UPDATE",[input.country,input.email,input.institution]);
}
export async function requestAdmission(store:Store,input:z.infer<typeof admissionRequest>){
  return store.transaction(async db=>{
    const {market,policy}=await marketPolicy(db,input.country);
    if(!await intakeAllowance(db,'admission-request',input.country+input.email,3,3600))return {queued:true};
    if(policy.mode==='paused'||policy.mode==='invite'||policy.mode==='allowlist'&&!(market.config.pilotEmails||[]).includes(input.email))return {queued:true};
    const row=await pending(db,input);
    if(row){await openDossier(db,row,input.locale);if(policy.mode==='request')await db.query('INSERT INTO registration_alerts(key) VALUES($1) ON CONFLICT DO NOTHING',['request-tracked:'+row.id]);}
    if(row&&policy.mode!=='request'&&(row.state==='requested'||Date.parse(row.expires_at)<=Date.now()))await sendInvite(db,row,'Registration');
    return {queued:true};
  });
}
export async function issueAdmission(store:Store,actor:Actor,input:z.infer<typeof admissionIdentity>){
  requireRole(actor,['ops'],input.country);
  return store.transaction(async db=>{const {policy}=await marketPolicy(db,input.country);
    if(policy.mode==='paused')throw unavailable();
    const row=await pending(db,input);if(!row)throw new ConflictException('Refresh the queue and try again.');
    await openDossier(db,row);
    const tracking=await one(db,'SELECT verified_at FROM registration_dossiers WHERE case_id=$1',[row.id]);
    if(row.state==='requested'&&!tracking?.verified_at&&await one(db,"SELECT key FROM registration_alerts WHERE key=$1",['request-tracked:'+row.id]))throw new ConflictException('The requester must confirm their email first.');
    return sendInvite(db,row,actor.email);});
}
export async function decideAdmission(store:Store,actor:Actor,key:string,input:z.infer<typeof decisionInput>){
  return store.transaction(async db=>{
    const r=await one(db,'SELECT * FROM admission_cases WHERE id=$1 FOR UPDATE',[key]);if(!r)throw new NotFoundException();
    requireRole(actor,['ops'],r.country);
    const expected=['approve','reject'].includes(input.action)?'requested':'invited';
    if(r.state!==expected)throw new ConflictException('This admission has already changed.');
    if(input.action==='approve'&&await one(db,'SELECT case_id FROM registration_dossiers WHERE case_id=$1 AND requires_check AND verified_at IS NULL',[key]))throw new ConflictException('The requester must confirm their email first.');
    if(input.action==='approve'||input.action==='reissue')return sendInvite(db,r,actor.email);
    if(!input.reason)throw new BadRequestException('Record a reason.');
    const state=input.action==='reject'?'rejected':'revoked';
    await db.query('UPDATE admission_cases SET state=$2,note=$3,invite_hash=NULL,updated_at=now() WHERE id=$1',[key,state,input.reason]);
    await notify(db,'admission-decision:'+key,r.email,'Registration request update',r.institution+': '+input.reason,r.country,{registrationCaseId:r.id});
    await audit(db,actor.email,'admission.'+state,key+' · '+input.reason,r.country);return {id:key};
  });
}
export async function beginOpen(store:Store,input:z.infer<typeof beginInput>){
  return store.transaction(async db=>{
    const existing=await one(db,'SELECT * FROM admission_cases WHERE resume_hash=$1',[passHash(input.resume)]);
    if(existing){
      if(!sameIdentity(existing,input))throw new ConflictException('This resume key belongs to another institution.');
      return {id:existing.id};
    }
    const {policy}=await marketPolicy(db,input.country);
    if(policy.mode!=='open'||policy.charge!=='none')throw unavailable();
    if(!await intakeAllowance(db,'admission-open',input.country+input.email,8,3600))throw new BadRequestException('Try again later.');
    const key=id();await db.query("INSERT INTO admission_cases(id,country,institution,email,state,policy,resume_hash) VALUES($1,$2,$3,$4,'started',$5,$6)",[key,input.country,input.institution,input.email,json(policy),passHash(input.resume)]);await openDossier(db,{...input,id:key},input.locale);return {id:key};
  });
}
export async function redeemAdmission(store:Store,input:z.infer<typeof redeemInput>){
  return store.transaction(async db=>{
    const row=await one(db,'SELECT * FROM admission_cases WHERE invite_hash=$1 FOR UPDATE',[codeHash(input.code)]);
    if(row?.resume_hash===passHash(input.resume))return {id:row.id};
    if(!row||row.state!=='invited'||Date.parse(row.expires_at)<=Date.now())throw new ForbiddenException('This invitation is invalid, expired or already used.');
    const {closed}=await marketPolicy(db,row.country);
    if(closed)throw unavailable();
    const policy=row.policy;
    await db.query("UPDATE admission_cases SET state='started',policy=$2,resume_hash=$3,updated_at=now() WHERE id=$1",[row.id,json(policy),passHash(input.resume)]);
    await db.query('UPDATE registration_dossiers SET started_at=coalesce(started_at,now()) WHERE case_id=$1',[row.id]);
    await notify(db,'admission-resume:'+row.id,row.email,'Resume registration for '+row.institution,'Keep this private link to continue registration and check your payment.\n'+publicLink('/apply#resume='+input.resume),row.country,{registrationCaseId:row.id});
    await audit(db,row.email,'admission.redeemed',row.id,row.country);return {id:row.id};
  });
}
export async function admit(db:Database,market:Row|undefined,input:{country:string;email:string;name:string;admissionToken?:string},draft?:Row){
  if(!market||market.config.onboardingEnabled===false||!['open','pilot'].includes(market.state))throw unavailable();
  const row=draft?.admission_id?await one(db,'SELECT * FROM admission_cases WHERE id=$1 FOR UPDATE',[draft.admission_id]):
    input.admissionToken?await findStart(db,input.admissionToken,true):undefined;
  if(row){
    if(!sameIdentity(row,{...input,institution:input.name})||row.state!=='started')throw new ForbiddenException('Registration is already submitted or belongs to another institution.');
    if(row.policy.charge!=='none'&&!await one(db,"SELECT reference FROM admission_payments WHERE case_id=$1 AND state='paid' AND refunded=0 FOR UPDATE",[row.id]))throw new ForbiddenException('Complete the registration payment first.');
    return row.id as string;
  }
  if(draft)return null; // Valid server-issued drafts created before admission policies.
  const {policy}=await effectivePolicy(db,market);
  if(policy.mode!=='open'||policy.charge!=='none')throw unavailable();
  return null;
}
export const queueFilter=z.object({country:country.optional(),q:z.string().trim().max(150).optional(),view:z.enum(['mine','overdue','replied','waiting']).optional(),state:z.enum(['requested','invited','started','submitted','revoked','rejected']).optional(),offset:z.coerce.number().int().min(0).max(1000000).default(0)});
export const reviewerViewInput=z.discriminatedUnion('action',[
  z.object({action:z.literal('save'),name:z.string().trim().min(1).max(60),filters:queueFilter.omit({offset:true})}),
  z.object({action:z.literal('remove'),name:z.string().trim().min(1).max(60)})
]);
export async function reviewerViews(db:Database,actor:Actor,input?:z.infer<typeof reviewerViewInput>){
  const roles=actor.memberships.filter(m=>!m.tenant_id&&['owner','ops','finance'].includes(m.role));
  if(!roles.length)throw new ForbiddenException();
  const allowed=(c?:string)=>!c||roles.some(r=>!r.country||r.country===c);
  if(input?.action==='save'){
    if(!allowed(input.filters.country))throw new ForbiddenException();
    await db.query('INSERT INTO reviewer_views VALUES($1,$2,$3) ON CONFLICT(subject,name) DO UPDATE SET filters=EXCLUDED.filters',
      [actor.subject,input.name,json(input.filters)]);
  }else if(input)await db.query('DELETE FROM reviewer_views WHERE subject=$1 AND name=$2',[actor.subject,input.name]);
  const rows=await db.query('SELECT name,filters FROM reviewer_views WHERE subject=$1 ORDER BY name',[actor.subject]);
  return rows.rows.filter(row=>allowed(row.filters.country));
}
export async function admissionQueue(db:Database,actor:Actor,filter:z.infer<typeof queueFilter>){
  const roles=actor.memberships.filter(m=>!m.tenant_id&&['owner','ops','finance'].includes(m.role));
  if(!roles.length||filter.country&&!roles.some(r=>!r.country||r.country===filter.country))throw new ForbiddenException();
  return (await db.query(`SELECT count(*) OVER()::int AS matched,c.id,c.country,c.institution,c.email,c.state,c.note,c.expires_at,c.updated_at,c.policy,c.application_id,coalesce(last_note.at,a.updated_at,d.invited_at,c.created_at) AS waiting_since,
    CASE WHEN d.erased_at IS NULL THEN d.case_id END AS dossier,d.verified_at,d.due_at,coalesce(nullif(d.assignee,''),a.owner) AS assignee,p.reference,p.state AS payment_state,p.currency,p.amount,p.credited,p.refunded,p.refund_reference,p.reported_amount,p.reported_currency FROM admission_cases c LEFT JOIN registration_dossiers d ON d.case_id=c.id LEFT JOIN LATERAL
    (SELECT * FROM admission_payments WHERE case_id=c.id ORDER BY created_at DESC LIMIT 1) p ON true
    LEFT JOIN applications a ON a.id=c.application_id
    LEFT JOIN LATERAL (SELECT timestamped.* FROM (
      SELECT sender='reviewer' AS staff,created_at AS at,id FROM registration_messages WHERE case_id=c.id
      UNION ALL SELECT sender='reviewer',created_at,id FROM application_messages WHERE application_id=c.application_id
    ) timestamped ORDER BY at DESC,id DESC LIMIT 1) last_note ON true
    WHERE ($1::boolean OR c.country=ANY($2::text[])) AND ($3::text IS NULL OR c.country=$3) AND ($5::text IS NULL OR c.state=$5)
      AND ($6='' OR strpos(lower(concat_ws(' ',c.institution,c.email,c.id,p.reference,d.assignee,a.owner)),lower($6))>0)
      AND ($7::text IS NULL OR (d.erased_at IS NULL AND c.state NOT IN ('revoked','rejected')
        AND coalesce(a.status,'') NOT IN ('approved','withdrawn','rejected') AND CASE $7
          WHEN 'mine' THEN lower(coalesce(nullif(d.assignee,''),a.owner))=lower($8)
          WHEN 'overdue' THEN d.due_at<now()
          WHEN 'replied' THEN last_note.staff=false
          WHEN 'waiting' THEN last_note.staff=true OR (last_note.staff IS NULL AND (a.status='needs_info' OR c.state='invited'))
        END))
      ORDER BY CASE WHEN $7='overdue' THEN d.due_at END ASC,
        CASE WHEN $7 IN ('replied','waiting','mine') THEN coalesce(last_note.at,a.updated_at,d.invited_at,c.created_at) END ASC,
        c.updated_at DESC,c.id LIMIT 51 OFFSET $4`,
    [roles.some(r=>!r.country),roles.map(r=>r.country).filter(Boolean),filter.country||null,filter.offset,filter.state||null,filter.q||'',filter.view||null,actor.email])).rows;
}
