import { ForbiddenException } from '@nestjs/common';
import { anyOperator, type Actor } from './policy';
import type { Store } from './db';

export async function reports(store:Store,operator:Actor,selected?:string) {
  if(!anyOperator(operator)) throw new ForbiddenException('Reports are for company operators.');
  const roles=operator.memberships.filter(m=>!m.tenant_id);
  const all=roles.some(m=>!m.country);
  const countryAccess=roles.filter(m=>m.country).map(m=>m.country);
  if(selected && !all && !countryAccess.includes(selected)) throw new ForbiddenException('This country is outside your scope.');
  const finance=roles.filter(m=>['owner','finance','ops'].includes(m.role));
  const financeAll=finance.some(m=>!m.country);
  const financeCountries=finance.filter(m=>m.country).map(m=>m.country);
  const [ops,amounts,adjustments]=await Promise.all([
    store.query(`SELECT c.code AS country,
      (SELECT COUNT(*)::int FROM tenants t WHERE t.country=c.code) AS schools,
      (SELECT COUNT(*)::int FROM tenants t WHERE t.country=c.code AND t.status='active' AND t.hold IS NULL AND (t.access_until IS NULL OR t.access_until>now())) AS active,
      (SELECT COUNT(*)::int FROM applications a WHERE a.country=c.code AND a.status IN ('submitted','needs_info')) AS review,
      (SELECT COUNT(*)::int FROM tickets t WHERE t.country=c.code AND t.state<>'resolved') AS tickets,
      (SELECT COUNT(*)::int FROM tickets t WHERE t.country=c.code AND t.state<>'resolved' AND t.due_at<now()) AS overdue,
      (SELECT COUNT(*)::int FROM grants g WHERE g.country=c.code AND g.enabled AND g.readiness='ready') AS ready
      FROM countries c WHERE ($1::boolean OR c.code=ANY($2::text[])) AND ($3::text IS NULL OR c.code=$3) ORDER BY c.name`,[all,countryAccess,selected||null]),
    store.query(`SELECT country,currency,SUM(amount)::text AS billed,SUM(allocated)::text AS applied,
      SUM(amount-allocated)::text AS receivables,COUNT(*) FILTER(WHERE state IN ('open','partial') AND due_on<CURRENT_DATE)::int AS overdue
      FROM invoices WHERE ($1::boolean OR country=ANY($2::text[])) AND ($3::text IS NULL OR country=$3)
      GROUP BY country,currency ORDER BY country,currency`,[financeAll,financeCountries,selected||null]),
    store.query(`SELECT a.country,i.currency,a.kind,SUM(a.amount)::text AS amount FROM adjustments a JOIN invoices i ON i.id=a.invoice_id
      WHERE ($1::boolean OR a.country=ANY($2::text[])) AND ($3::text IS NULL OR a.country=$3)
      GROUP BY a.country,i.currency,a.kind ORDER BY a.country,i.currency,a.kind`,[financeAll,financeCountries,selected||null]),
  ]);
  return {operations:ops.rows,finance:amounts.rows,adjustments:adjustments.rows};
}
