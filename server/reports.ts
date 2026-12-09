import { ForbiddenException } from '@nestjs/common';
import { z } from 'zod';
import { anyOperator, type Actor } from './policy';
import type { Store } from './db';

export const reportFilters=z.object({country:z.string().regex(/^[A-Z]{2}$/).optional(),from:z.iso.date().optional(),to:z.iso.date().optional(),
  currency:z.string().regex(/^[A-Z]{3}$/).optional()}).refine(q=>!q.from||!q.to||q.from<=q.to,'End date must follow start date.');
export type ReportFilters=z.infer<typeof reportFilters>;
export async function reports(store:Store,operator:Actor,selection?:string|ReportFilters) {
  if(!anyOperator(operator)) throw new ForbiddenException('Reports are for company operators.');
  const filter=reportFilters.parse(typeof selection==='string'?{country:selection}:selection||{});
  const roles=operator.memberships.filter(m=>!m.tenant_id);
  const all=roles.some(m=>!m.country);
  const countryAccess=roles.filter(m=>m.country).map(m=>m.country);
  const selected=filter.country||null;
  if(selected&&!all&&!countryAccess.includes(selected))throw new ForbiddenException('This country is outside your scope.');
  const finance=roles.filter(m=>['owner','finance','ops'].includes(m.role));
  const financeAll=finance.some(m=>!m.country);
  const financeCountries=finance.filter(m=>m.country).map(m=>m.country);
  const periods=[filter.from||null,filter.to||null];
  const financialArgs=[financeAll,financeCountries,selected,...periods,filter.currency||null];
  const conditions=(alias:string,date:string)=>`($1::boolean OR ${alias}.country=ANY($2::text[])) AND ($3::text IS NULL OR ${alias}.country=$3)
    AND ($4::date IS NULL OR ${date}>=$4::date) AND ($5::date IS NULL OR ${date}<$5::date+interval '1 day')
    AND ($6::text IS NULL OR ${alias}.currency=$6)`;
  const [ops,amounts,adjustments,cash,taxes,support,aging,funnel,sectors,registrations]=await Promise.all([
    store.query(`SELECT c.code AS country,
      (SELECT COUNT(*)::int FROM tenants t WHERE t.country=c.code) AS schools,
      (SELECT COUNT(*)::int FROM tenants t WHERE t.country=c.code AND t.status='active' AND t.hold IS NULL AND (t.access_until IS NULL OR t.access_until>now())) AS active,
      (SELECT COUNT(*)::int FROM applications a WHERE a.country=c.code AND a.status IN ('submitted','needs_info')) AS review,
      (SELECT COUNT(*)::int FROM applications a WHERE a.country=c.code AND ($4::date IS NULL OR a.created_at>=$4::date) AND ($5::date IS NULL OR a.created_at<$5::date+interval '1 day')) AS applications,
      (SELECT COUNT(*)::int FROM tickets t WHERE t.country=c.code AND t.state<>'resolved') AS tickets,
      (SELECT COUNT(*)::int FROM tickets t WHERE t.country=c.code AND t.state<>'resolved' AND (t.first_response_at IS NULL AND t.due_at<now() OR t.resolution_due_at<now())) AS overdue,
      (SELECT COUNT(*)::int FROM grants g WHERE g.country=c.code AND g.enabled AND g.readiness='ready') AS ready
      FROM countries c WHERE ($1::boolean OR c.code=ANY($2::text[])) AND ($3::text IS NULL OR c.code=$3) ORDER BY c.name`,[all,countryAccess,selected,...periods]),
    store.query(`SELECT i.country,i.currency,SUM(i.amount)::text AS billed,SUM(COALESCE((i.snapshot->>'gross')::bigint,i.amount))::text AS gross,
      SUM(i.allocated)::text AS applied,SUM(i.amount-i.allocated)::text AS receivables,
      SUM(COALESCE((i.snapshot->>'tax')::bigint,0))::text AS tax,SUM(COALESCE((i.snapshot->>'withheld')::bigint,0))::text AS withheld,
      COUNT(*) FILTER(WHERE i.state IN ('open','partial') AND i.due_on<CURRENT_DATE)::int AS overdue
      FROM invoices i WHERE ${conditions('i','i.created_at')} GROUP BY i.country,i.currency ORDER BY i.country,i.currency`,financialArgs),
    store.query(`SELECT a.country,i.currency,a.kind,SUM(a.amount)::text AS amount,SUM(COALESCE((a.document->>'tax')::bigint,0))::text AS tax
      FROM adjustments a JOIN invoices i ON i.id=a.invoice_id WHERE ${conditions('i','a.created_at')}
      GROUP BY a.country,i.currency,a.kind ORDER BY a.country,i.currency,a.kind`,financialArgs),
    store.query(`SELECT p.country,p.currency,SUM(p.amount)::text AS collected FROM payments p
      WHERE ${conditions('p',"COALESCE((p.document->>'date')::date,p.created_at::date)")} AND p.state IN ('allocated','reversed')
      AND p.provider<>'credit' GROUP BY p.country,p.currency ORDER BY p.country,p.currency`,financialArgs),
    store.query(`SELECT i.country,i.currency,d.key AS component,SUM(d.value::bigint)::text AS tax
      FROM invoices i CROSS JOIN LATERAL jsonb_each_text(COALESCE(i.snapshot->'taxComponents',
      jsonb_build_object('Tax',COALESCE((i.snapshot->>'tax')::bigint,0)))) d
      WHERE ${conditions('i','i.created_at')} GROUP BY i.country,i.currency,d.key ORDER BY i.country,i.currency,d.key`,financialArgs),
    store.query(`SELECT t.country,COUNT(*)::int AS opened,COUNT(t.resolved_at)::int AS resolved,
      ROUND(AVG(EXTRACT(EPOCH FROM(t.first_response_at-t.created_at)))/60)::int AS response_minutes,
      ROUND(AVG(EXTRACT(EPOCH FROM(t.resolved_at-t.created_at)))/60)::int AS resolution_minutes
      FROM tickets t WHERE ($1::boolean OR t.country=ANY($2::text[])) AND ($3::text IS NULL OR t.country=$3)
      AND ($4::date IS NULL OR t.created_at>=$4::date) AND ($5::date IS NULL OR t.created_at<$5::date+interval '1 day')
      GROUP BY t.country ORDER BY t.country`,[all,countryAccess,selected,...periods]),
    store.query(`SELECT country,currency,bucket,SUM(balance)::text AS amount FROM (
      SELECT i.country,i.currency,i.amount-i.allocated AS balance,CASE
        WHEN i.due_on>=CURRENT_DATE THEN 'current' WHEN CURRENT_DATE-i.due_on<=30 THEN '1–30'
        WHEN CURRENT_DATE-i.due_on<=60 THEN '31–60' WHEN CURRENT_DATE-i.due_on<=90 THEN '61–90' ELSE '91+' END AS bucket
      FROM invoices i WHERE ${conditions('i','i.created_at')} AND i.amount>i.allocated
      ) a GROUP BY country,currency,bucket ORDER BY country,currency,bucket`,financialArgs),
    store.query(`SELECT c.code AS country,COUNT(a.id)::int AS submitted,
      COUNT(a.verified_at)::int AS verified,COUNT(t.id)::int AS approved,
      COUNT(t.id) FILTER(WHERE EXISTS(SELECT 1 FROM memberships m WHERE m.tenant_id=t.id AND m.role='school_owner'))::int AS invited,
      COUNT(t.id) FILTER(WHERE EXISTS(SELECT 1 FROM memberships m WHERE m.tenant_id=t.id AND m.role='school_owner' AND (m.first_seen_at IS NOT NULL OR m.subject IS NOT NULL)))::int AS first_login,
      COUNT(t.id) FILTER(WHERE t.activated_at IS NOT NULL OR t.status IN ('active','trialing','grace'))::int AS activated
      FROM countries c LEFT JOIN applications a ON a.country=c.code
        AND ($4::date IS NULL OR a.created_at>=$4::date) AND ($5::date IS NULL OR a.created_at<$5::date+interval '1 day')
      LEFT JOIN tenants t ON t.application_id=a.id
      WHERE ($1::boolean OR c.code=ANY($2::text[])) AND ($3::text IS NULL OR c.code=$3) GROUP BY c.code,c.name ORDER BY c.name`,
      [all,countryAccess,selected,...periods]),
    store.query(`SELECT country,education_sector,count(*)::int AS schools,count(deployment_id)::int AS assigned
      FROM tenants WHERE ($1::boolean OR country=ANY($2::text[])) AND ($3::text IS NULL OR country=$3)
      GROUP BY country,education_sector ORDER BY country,education_sector`,[all,countryAccess,selected]),
    store.query(`WITH cohort AS (
      SELECT c.id,c.country,coalesce(t.education_sector,a.profile->>'educationSector',draft.sector,'unknown') AS sector,
        (d.verified_at IS NOT NULL OR a.verified_at IS NOT NULL) AS verified,
        EXISTS(SELECT 1 FROM registration_files f WHERE f.case_id=c.id AND f.clean) OR
          EXISTS(SELECT 1 FROM attachments f WHERE f.application_id=a.id) AS evidence,
        a.id IS NOT NULL AS submitted,t.id IS NOT NULL AS approved
      FROM admission_cases c LEFT JOIN registration_dossiers d ON d.case_id=c.id
      LEFT JOIN applications a ON a.id=c.application_id LEFT JOIN tenants t ON t.application_id=a.id
      LEFT JOIN LATERAL (SELECT ad.fields->>'educationSector' AS sector FROM application_drafts ad
        WHERE ad.admission_id=c.id AND ad.fields->>'educationSector' IN ('k12','higher') ORDER BY ad.expires_at DESC,ad.id LIMIT 1) draft ON true
      WHERE ($1::boolean OR c.country=ANY($2::text[])) AND ($3::text IS NULL OR c.country=$3)
        AND ($4::date IS NULL OR c.created_at >= $4::date) AND ($5::date IS NULL OR c.created_at < $5::date+interval '1 day')
    ) SELECT country,sector,count(*)::int AS cases,count(*) FILTER(WHERE verified)::int AS verified,
      count(*) FILTER(WHERE evidence)::int AS evidence,count(*) FILTER(WHERE submitted)::int AS submitted,
      count(*) FILTER(WHERE approved)::int AS approved FROM cohort GROUP BY country,sector ORDER BY country,sector`,
      [all,countryAccess,selected,...periods]),
  ]);
  return {registrationFunnel:registrations.rows,educationSystems:sectors.rows,filters:filter,operations:ops.rows,finance:amounts.rows,adjustments:adjustments.rows,cash:cash.rows,taxes:taxes.rows,support:support.rows,aging:aging.rows,funnel:funnel.rows};
}
