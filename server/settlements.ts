import { BadRequestException, ConflictException, ForbiddenException, NotFoundException } from '@nestjs/common';
import { z } from 'zod';
import { id, one, type Store } from './db';
import { audit } from './events';
import { requireRole, type Actor } from './policy';

const text=z.string().trim().min(1).max(150);
const currency=z.string().regex(/^[A-Z]{3}$/);
const minor=z.number().int().min(0).max(1_000_000_000_000);
export const settlementImport=z.object({
  country:z.string().regex(/^[A-Z]{2}$/),source:text,
  rows:z.array(z.object({
    payout:text,reference:text,date:z.iso.date(),currency,gross:minor.min(1),fees:minor,
  }).refine(row=>row.fees<=row.gross,'Fees must be smaller than or equal to gross.')).min(1).max(300),
});
export const settlementReview=z.object({note:z.string().trim().min(3).max(600)});
export async function importSettlements(store:Store,actor:Actor,input:z.infer<typeof settlementImport>) {
  requireRole(actor,['finance'],input.country);
  return store.transaction(async db=>{
    const market=await one(db,'SELECT config FROM countries WHERE code=$1',[input.country]);
    if(!market)throw new NotFoundException('Country not found.');
    if(input.source!=='bank'&&!await one(db,"SELECT id FROM payment_accounts WHERE id=$1 AND country=$2 AND mode='live'",[input.source,input.country]))
      throw new BadRequestException('Choose a live merchant account for this country.');
    let imported=0;
    for(const row of [...input.rows].sort((a,b)=>a.reference.localeCompare(b.reference))){
      if(!market.config.currencies.includes(row.currency))throw new BadRequestException('Currency '+row.currency+' is outside this country configuration.');
      const saved=await db.query(`INSERT INTO settlement_rows(id,country,source,payout_reference,transaction_reference,settled_on,currency,gross,fees)
        VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9) ON CONFLICT(country,source,transaction_reference) DO NOTHING RETURNING id`,
        [id(),input.country,input.source,row.payout,row.reference,row.date,row.currency,row.gross,row.fees]);
      if(saved.rows.length){imported++;continue;}
      const identical=await one(db,`SELECT id FROM settlement_rows WHERE country=$1 AND source=$2 AND transaction_reference=$3
        AND payout_reference=$4 AND settled_on=$5 AND currency=$6 AND gross=$7 AND fees=$8`,
        [input.country,input.source,row.reference,row.payout,row.date,row.currency,row.gross,row.fees]);
      if(!identical)throw new ConflictException('A settlement was already imported with different values for reference '+row.reference+'.');
    }
    if(imported)await audit(db,actor.email,'settlements.imported',imported+' lines for '+input.source,input.country);
    return {imported,duplicates:input.rows.length-imported};
  });
}
export async function settlements(store:Store,actor:Actor,country?:string,selectedCurrency?:string) {
  const roles=actor.memberships.filter(r=>!r.tenant_id&&['owner','finance'].includes(r.role));
  if(!roles.length)throw new ForbiddenException('Settlement reconciliation requires finance access.');
  if(country)requireRole(actor,['finance'],country);
  const access=[roles.some(r=>!r.country),roles.map(r=>r.country).filter(Boolean),country||null] as const;
  const scope=(alias:string)=>`($1::boolean OR ${alias}.country=ANY($2::text[])) AND ($3::text IS NULL OR ${alias}.country=$3)`;
  const [accounts,rows,exceptions]=await Promise.all([
    store.query(`SELECT a.id,a.country,a.provider,a.name AS label FROM payment_accounts a WHERE ${scope('a')} AND mode='live' ORDER BY a.country,a.provider,a.id`,[...access]),
    store.query(`SELECT s.*,s.gross-s.fees AS net,p.payment_count,p.invoice_number,
      CASE WHEN s.reviewed_by IS NOT NULL THEN 'reviewed' WHEN p.payment_count=0 THEN 'unmatched' WHEN p.payment_count>1 THEN 'ambiguous'
      WHEN p.currency<>s.currency OR p.amount<>s.gross THEN 'mismatch' WHEN p.state<>'allocated' THEN p.state ELSE 'matched' END AS state
      FROM settlement_rows s LEFT JOIN LATERAL (
        SELECT COUNT(*)::int AS payment_count,MAX(i.number) AS invoice_number,MAX(m.currency) AS currency,MAX(m.amount) AS amount,MAX(m.state) AS state
        FROM payments m JOIN invoices i ON i.id=m.invoice_id LEFT JOIN routes r ON r.id=m.route_id
        WHERE m.country=s.country AND (
          (s.source='bank' AND m.provider='offline' AND (m.reference=s.transaction_reference OR m.reference=s.country||':'||s.transaction_reference))
          OR (s.source<>'bank' AND m.provider<>'offline' AND CASE WHEN m.route_snapshot IS NULL THEN r.account_id ELSE m.route_snapshot->>'account_id' END=s.source AND m.reference=s.transaction_reference)
        )
      ) p ON true WHERE ${scope('s')} AND ($4::text IS NULL OR s.currency=$4)
      ORDER BY s.settled_on DESC,s.created_at DESC,s.id LIMIT 300`,[...access,selectedCurrency||null]),
    store.query(`SELECT p.id,p.country,p.currency,p.provider,p.reference,p.amount,p.state,p.created_at,i.number AS invoice_number,
      CASE WHEN p.route_snapshot IS NULL THEN r.account_id ELSE p.route_snapshot->>'account_id' END AS account_id
      FROM payments p JOIN invoices i ON i.id=p.invoice_id LEFT JOIN routes r ON r.id=p.route_id
      WHERE ${scope('p')} AND ($4::text IS NULL OR p.currency=$4) AND p.state IN ('pending','reported','failed','exception')
      ORDER BY p.created_at DESC,p.id LIMIT 150`,[...access,selectedCurrency||null])
  ]);
  return {accounts:accounts.rows,rows:rows.rows,exceptions:exceptions.rows};
}
export async function reviewSettlement(store:Store,actor:Actor,key:string,note:string) {
  return store.transaction(async db=>{
    const row=await one(db,'SELECT * FROM settlement_rows WHERE id=$1 FOR UPDATE',[key]);
    if(!row)throw new NotFoundException('Settlement not found.');
    requireRole(actor,['finance'],row.country);
    if(row.reviewed_by)throw new ConflictException('This settlement was already reviewed.');
    await db.query('UPDATE settlement_rows SET reviewed_by=$2,review_note=$3 WHERE id=$1',[key,actor.email,note]);
    await audit(db,actor.email,'settlement.reviewed',row.transaction_reference+' · '+note,row.country);
    return {ok:true};
  });
}
