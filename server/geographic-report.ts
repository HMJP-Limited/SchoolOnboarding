import {BadRequestException} from '@nestjs/common';
import {z} from 'zod';
import type {Database} from './db';
import type {Actor} from './policy';
import {markets,inMarkets} from './management-access';
import {districts,regions} from './geography';

export const geographicFilter=z.object({
  country:z.string().regex(/^[A-Z]{2}$/),region:z.string().regex(/^(?:[A-Z]{2}|[0-9]{3})$/).optional(),
  from:z.iso.date().optional(),to:z.iso.date().optional()
}).refine(q=>!q.from||!q.to||q.from<=q.to,'End date must follow start date.');
export async function geographicReport(db:Database,actor:Actor,filter:z.infer<typeof geographicFilter>){
  const {country,region,from,to}=filter;
  const scope=markets(actor,['owner','finance','ops','support'],country);
  const options=regions(country);
  if(region&&!options.some(r=>r.code===region))throw new BadRequestException('Invalid state or region.');
  const areas=region?districts(country,region):options;
  const grouping=region?"t.profile->>'districtCode'":"t.profile->>'regionCode'";
  const eligible=`SELECT t.id,${grouping} AS area FROM tenants t WHERE ${inMarkets('t.country')}
    AND ($4::text IS NULL OR t.profile->>'regionCode'=$4)`;
  const params=[...scope,region||null];
  const counts=await db.query(`SELECT area,count(*)::int AS schools FROM (${eligible}) t GROUP BY area`,params);
  const canFinance=actor.memberships.some(m=>!m.tenant_id&&(!m.country||m.country===country)&&['owner','ops','finance'].includes(m.role));
  const finance=canFinance?await db.query(`WITH schools AS (${eligible}), ledger AS (
    SELECT t.area,i.currency,i.created_at::date AS day,i.amount AS billed,0::bigint AS cash,0::bigint AS returned
      FROM schools t JOIN invoices i ON i.tenant_id=t.id
    UNION ALL SELECT t.area,p.currency,coalesce((p.document->>'date')::date,p.created_at::date),0,p.amount,0
      FROM schools t JOIN invoices i ON i.tenant_id=t.id JOIN payments p ON p.invoice_id=i.id
      WHERE p.state IN ('allocated','reversed') AND p.provider<>'credit'
    UNION ALL SELECT t.area,i.currency,a.created_at::date,0,0,a.amount
      FROM schools t JOIN invoices i ON i.tenant_id=t.id JOIN adjustments a ON a.invoice_id=i.id
      WHERE a.kind IN ('refund','reversal'))
    SELECT area,currency,sum(billed)::text AS billed,sum(cash)::text AS collected,sum(returned)::text AS returned,
      (sum(cash)-sum(returned))::text AS net FROM ledger
      WHERE ($5::date IS NULL OR day>=$5::date) AND ($6::date IS NULL OR day<=$6::date)
      GROUP BY area,currency ORDER BY area,currency`,[...params,from||null,to||null]):{rows:[]};
  const labels=new Map(areas.map(a=>[a.code,a.name]));
  for(const row of counts.rows)if(!labels.has(row.area))labels.set(row.area,row.area||'Location unrecorded');
  return {regions:options,canFinance,areas:[...labels].map(([code,name])=>({code,name,
    schools:counts.rows.find(r=>r.area===code)?.schools||0,money:finance.rows.filter(r=>r.area===code)}))};
}
