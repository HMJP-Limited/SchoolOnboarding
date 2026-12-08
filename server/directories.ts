import { ForbiddenException } from '@nestjs/common';
import { z } from 'zod';
import { educationSectors } from '../shared/education';
import { type Database } from './db';
import { anyOperator, type Actor } from './policy';

import {workMetrics} from './work-queue';

export const directoryKinds=['schools','applications','invoices','readiness','notifications'] as const;
export const directoryFilter=z.object({
  country:z.string().regex(/^[A-Z]{2}$/).optional(),search:z.string().max(160).default(''),status:z.string().max(40).default(''),
  sector:z.enum([...educationSectors,'unclassified']).optional(),offset:z.coerce.number().int().min(0).default(0),
  limit:z.coerce.number().int().min(1).max(500).default(30),
});
const effectiveStatus=`CASE WHEN t.status='archived' THEN 'archived' WHEN t.hold IS NOT NULL OR t.status='suspended' THEN 'suspended'
  WHEN t.status='pending' THEN 'pending' WHEN t.access_until<=now() THEN CASE WHEN t.grace_until>now() THEN 'grace' ELSE 'expired' END ELSE t.status END`;
function visibility(actor:Actor,roles:string[]|undefined,country?:string){
  const allowed=actor.memberships.filter(m=>!roles||roles.includes(m.role));
  return [allowed.some(m=>!m.country&&!m.tenant_id),allowed.filter(m=>!m.tenant_id&&m.country).map(m=>m.country),
    allowed.filter(m=>m.tenant_id).map(m=>m.tenant_id),country||null];
}
const scope=(market:string,tenant:string)=>`($1::boolean OR ${market}=ANY($2::text[]) OR ${tenant}=ANY($3::text[])) AND ($4::text IS NULL OR ${market}=$4)`;
const billingRoles=['owner','ops','finance','school_owner','school_admin','school_billing'];
const supportRoles=['owner','ops','support','school_owner','school_admin','school_support'];
export async function dashboardTotals(db:Database,actor:Actor,country?:string){
  const [schools,review,tickets,balances,invoices,modules,delivery,events,work]=await Promise.all([
    db.query(`SELECT t.country,${effectiveStatus} AS state,count(*)::int AS count FROM tenants t WHERE ${scope('t.country','t.id')} GROUP BY 1,2`,visibility(actor,undefined,country)),
    db.query(`SELECT count(*)::int AS count FROM applications a WHERE a.status IN ('submitted','needs_info') AND ${scope('a.country','NULL::text')}`,visibility(actor,['owner','ops'],country)),
    db.query(`SELECT count(*)::int AS count,count(*) FILTER(WHERE priority<>'normal')::int AS urgent FROM tickets WHERE state<>'resolved' AND ${scope('country','tenant_id')}`,visibility(actor,supportRoles,country)),
    db.query(`SELECT currency,sum(amount-allocated)::text AS balance FROM invoices WHERE ${scope('country','tenant_id')} GROUP BY currency ORDER BY currency`,visibility(actor,billingRoles,country)),
    db.query(`SELECT count(*)::int AS n FROM invoices WHERE amount>allocated AND due_on<CURRENT_DATE AND ${scope('country','tenant_id')}`,visibility(actor,billingRoles,country)),
    db.query(`SELECT count(*)::int AS n FROM grants g JOIN tenants t ON t.id=g.tenant_id WHERE g.enabled AND g.readiness<>'ready' AND ${scope('t.country','t.id')}`,visibility(actor,['owner','ops'],country)),
    db.query(`SELECT kind,count(*)::int AS n FROM jobs WHERE state='failed' AND kind IN ('email','text','whatsapp','webhook') AND ${scope('country','NULL::text')} GROUP BY kind`,visibility(actor,['owner','ops'],country)),
    db.query(`SELECT e.tenant_id,t.name,e.module,e.kind,e.summary,e.occurred_at,e.event_id FROM module_events e JOIN tenants t ON t.id=e.tenant_id WHERE ${scope('e.country','e.tenant_id')} ORDER BY e.received_at DESC,e.event_id LIMIT 8`,visibility(actor,['owner','ops','support'],country)),
    anyOperator(actor)?workMetrics(db,actor,country):undefined,
  ]);
  const byCountry:Record<string,number>={},byState:Record<string,number>={};
  let total=0;
  for(const row of schools.rows){total+=row.count;byCountry[row.country]=(byCountry[row.country]||0)+row.count;byState[row.state]=(byState[row.state]||0)+row.count;}
  return {work,overdueInvoices:invoices.rows[0].n,modulesPending:modules.rows[0].n,failedDeliveries:delivery.rows,moduleEvents:events.rows,schools:total,byCountry,byState,review:review.rows[0].count,tickets:tickets.rows[0].count,urgent:tickets.rows[0].urgent,balances:balances.rows};
}

export async function directory(db:Database,actor:Actor,kind:typeof directoryKinds[number],input:z.infer<typeof directoryFilter>){
  if(kind==='applications'&&!anyOperator(actor))throw new ForbiddenException('Operations access required.');
  if(['readiness','notifications'].includes(kind)&&!actor.memberships.some(m=>!m.tenant_id&&['owner','ops'].includes(m.role)))throw new ForbiddenException('Operations access required.');
  const roles=['readiness','notifications'].includes(kind)?['owner','ops']:kind==='invoices'?billingRoles:kind==='applications'?['owner','ops']:undefined;
  const operator=anyOperator(actor);
  const queries={
    readiness:`SELECT g.tenant_id AS id,t.name,g.country,g.module,g.readiness,t.created_at FROM grants g JOIN tenants t ON t.id=g.tenant_id
      WHERE g.enabled AND g.readiness<>'ready' AND ${scope('t.country','t.id')} AND $5='' AND $6='' AND $7=''
      ORDER BY t.name,t.id,g.module LIMIT $8 OFFSET $9`,
    notifications:`SELECT id,country,kind,state,attempts,available_at AS created_at FROM jobs WHERE kind IN ('email','text','whatsapp') AND state='failed'
      AND ${scope('country','NULL::text')} AND $5='' AND $6='' AND $7='' ORDER BY available_at DESC,id LIMIT $8 OFFSET $9`,
    schools:`SELECT t.id,t.school_code,t.name,t.country,t.group_id,t.created_at,t.education_sector,${effectiveStatus} AS "effectiveStatus",
      jsonb_build_object('city',t.profile->>'city') AS profile FROM tenants t WHERE ${scope('t.country','t.id')}
      AND strpos(lower(t.school_code||' '||t.name||' '||COALESCE(t.profile->>'city','')),lower($5))>0 AND ($6='' OR ${effectiveStatus}=$6)
      AND ($7='' OR coalesce(t.education_sector,'unclassified')=$7)`,
    applications:`SELECT a.id,a.name,a.country,a.email,a.profile,a.owner,a.status,a.note,a.verified_at,a.mobile_verified_at,a.created_at,
      EXISTS(SELECT 1 FROM tenants t WHERE t.country=a.country AND lower(t.name)=lower(a.name)) AS duplicate,
      EXISTS(SELECT 1 FROM tenants t JOIN memberships m ON m.tenant_id=t.id WHERE t.application_id=a.id AND m.role='school_owner'
        AND lower(m.email)=lower(a.email) AND m.subject IS NOT NULL AND m.revoked_at IS NULL) AS owner_joined
      FROM applications a WHERE ${scope('a.country','NULL::text')} AND strpos(lower(a.name||' '||a.email),lower($5))>0
      AND ($6='' OR a.status=$6 OR $6='review' AND a.status IN ('submitted','needs_info')) AND $7::text=''`,
    invoices:`SELECT i.*,t.name AS school_name FROM invoices i JOIN tenants t ON t.id=i.tenant_id WHERE ${scope('i.country','i.tenant_id')}
      AND strpos(lower(i.number||' '||t.name),lower($5))>0 AND ($6='' OR i.state=$6 OR $6='overdue' AND i.amount>i.allocated AND i.due_on<CURRENT_DATE) AND $7::text=''`,
  };
  const values=[...visibility(actor,roles,input.country),input.search,input.status,input.sector||'',input.limit+1,input.offset];
  const result=await db.query(queries[kind]+(['readiness','notifications'].includes(kind)?'':' ORDER BY created_at DESC,id LIMIT $8 OFFSET $9'),values);
  return {rows:result.rows.slice(0,input.limit).map(row=>kind==='schools'&&!operator&&!actor.memberships.some(m=>m.tenant_id===row.id&&['school_owner','school_admin'].includes(m.role))?{...row,profile:undefined}:row),
    hasMore:result.rows.length>input.limit};
}
