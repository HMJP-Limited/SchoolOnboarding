import {ForbiddenException} from '@nestjs/common';
import {z} from 'zod';
import type {Store} from './db';
import type {Actor} from './policy';
import {registrationStages,type RegistrationStage} from '../shared/registration-progress';

const stages=Object.keys(registrationStages) as [RegistrationStage,...RegistrationStage[]];
export const progressFilters=z.object({
  country:z.string().regex(/^[A-Z]{2}$/).optional(),sector:z.enum(['k12','higher','unknown']).optional(),
  from:z.iso.date().optional(),to:z.iso.date().optional(),stage:z.enum(stages),offset:z.coerce.number().int().min(0).max(1000000).default(0),
}).refine(v=>!v.from||!v.to||v.from<=v.to,'End date must follow start date.');

const cohort=`WITH cohort AS (
  SELECT c.id,c.institution,c.country,c.created_at AS opened,d.invited_at,a.created_at AS submitted,t.created_at AS approved,
    coalesce(t.education_sector,a.profile->>'educationSector',draft.sector,'unknown') AS sector,
    least(d.verified_at,a.verified_at) AS verified,a.mobile_verified_at AS phone,
    EXISTS(SELECT 1 FROM registration_files f WHERE f.case_id=c.id AND f.clean)
      OR EXISTS(SELECT 1 FROM attachments f WHERE f.application_id=a.id) AS evidence,
    EXISTS(SELECT 1 FROM intake_file_decisions fd JOIN attachments f ON f.id=fd.file_id
      WHERE f.application_id=a.id AND fd.decision='replace' GROUP BY f.document_label HAVING count(*)>1) AS repeat_requests,
    (SELECT min(e.occurred_at) FROM module_events e WHERE e.tenant_id=t.id AND e.module='SIS' AND e.kind='sign_in'
      AND e.occurred_at BETWEEN t.created_at AND now()) AS sis_login,d.erased_at IS NULL AND d.case_id IS NOT NULL AS has_dossier
  FROM admission_cases c LEFT JOIN registration_dossiers d ON d.case_id=c.id
  LEFT JOIN applications a ON a.id=c.application_id LEFT JOIN tenants t ON t.application_id=a.id
  LEFT JOIN LATERAL (SELECT ad.fields->>'educationSector' AS sector FROM application_drafts ad
    WHERE ad.admission_id=c.id AND ad.fields->>'educationSector' IN ('k12','higher') ORDER BY ad.expires_at DESC,ad.id LIMIT 1) draft ON true
  WHERE ($1::boolean OR c.country=ANY($2::text[])) AND ($3::text IS NULL OR c.country=$3)
    AND ($4::date IS NULL OR c.created_at >= $4::date) AND ($5::date IS NULL OR c.created_at < $5::date+interval '1 day')
)`;
const conditions:Record<RegistrationStage,string>={cases:'true',verified:'verified IS NOT NULL',phone:'phone IS NOT NULL',
  evidence:'evidence',submitted:'submitted IS NOT NULL',repeat_requests:'repeat_requests',approved:'approved IS NOT NULL',sis_login:'sis_login IS NOT NULL'};
const durations={invite_minutes:['opened','invited_at'],verification_minutes:['opened','verified'],phone_minutes:['submitted','phone'],
  prepare_minutes:['invited_at','submitted'],review_minutes:['submitted','approved'],signin_minutes:['approved','sis_login']};
export function registrationProgress(db:Store,args:unknown[]){
  const counts=stages.map(k=>`count(*) FILTER (WHERE ${conditions[k]})::int AS ${k}`);
  const times=Object.entries(durations).map(([k,[start,end]])=>`round(avg(extract(epoch FROM (${end}-${start}))) FILTER (WHERE ${end}>=${start})/60)::int AS ${k}`);
  return db.query(cohort+' SELECT country,sector,'+[...counts,...times].join(',')+' FROM cohort GROUP BY country,sector ORDER BY country,sector',args);
}
export async function progressCases(db:Store,actor:Actor,f:z.infer<typeof progressFilters>){
  const roles=actor.memberships.filter(m=>!m.tenant_id&&['ops','owner'].includes(m.role));
  const global=roles.some(m=>!m.country),countries=roles.map(m=>m.country).filter(Boolean);
  if(!roles.length||f.country&&!global&&!countries.includes(f.country))throw new ForbiddenException();
  const result=await db.query(cohort+` SELECT id,institution,country,sector,has_dossier FROM cohort WHERE ${conditions[f.stage]}
    AND ($6::text IS NULL OR sector=$6) ORDER BY opened DESC,id LIMIT 51 OFFSET $7`,
    [global,countries,f.country||null,f.from||null,f.to||null,f.sector||null,f.offset]);
  return {items:result.rows.slice(0,50),more:result.rows.length>50};
}
