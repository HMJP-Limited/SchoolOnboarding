import { BadRequestException, ConflictException, NotFoundException } from '@nestjs/common';
import { z } from 'zod';
import { id, json, one, type Database, type Row } from './db';
import { addDays, currencyCode, modules, nextPeriod, today } from './policy';
import { changed, notify } from './events';

const minor=z.number().int().min(0).max(1_000_000_000_000);
export const dateSchema=z.iso.date();
export const agreementSchema=z.object({
  model:z.enum(['fixed','per_student','custom']), currency:z.string().regex(currencyCode), interval:z.enum(['monthly','annual']),
  amount:minor, addOns:z.array(z.object({label:z.string().trim().min(1).max(140),amount:minor})).max(25).default([]),
  modules:z.array(z.enum(modules)).min(1).max(modules.length), paymentTerms:z.enum(['prepaid','credit']).default('prepaid'),
  dueDays:z.number().int().min(0).max(90).default(0), effectiveOn:dateSchema, studentLimit:z.number().int().positive().optional(),
});

export async function agreementDraft(db: Database, tenant: Row, input: z.infer<typeof agreementSchema>) {
  const country=await one(db,'SELECT config FROM countries WHERE code=$1',[tenant.country]);
  if (!country?.config.currencies.includes(input.currency)) throw new BadRequestException('Currency is not enabled for this country.');
  if (!country.config.issuer) throw new BadRequestException('Configure the country invoice issuer first.');
  if (input.paymentTerms==='credit' && input.dueDays<1) throw new BadRequestException('Credit terms require a due period.');
  await db.query('SELECT id FROM tenants WHERE id=$1 FOR UPDATE',[tenant.id]);
  const previous=await one(db,'SELECT COALESCE(MAX(version),0)::int AS version FROM agreements WHERE tenant_id=$1',[tenant.id]);
  const key=id();
  const terms={...input,issuer:country.config.issuer,taxNumber:country.config.taxNumber,taxBps:country.config.taxBps,
    termsVersion:country.config.termsVersion,termsText:country.config.termsText,graceDays:country.config.graceDays};
  await db.query(`INSERT INTO agreements(id,tenant_id,country,version,terms,state,effective_on)
    VALUES($1,$2,$3,$4,$5,'offered',$6)`,[key,tenant.id,tenant.country,previous!.version+1,json(terms),input.effectiveOn]);
  await notify(db,'agreement:'+key,tenant.email,'School agreement ready','An agreement is ready to review in the school portal.',tenant.country);
  return {id:key};
}

export async function acceptAgreement(db: Database, tenant: Row, agreementId: string, subject: string) {
  await db.query('SELECT id FROM tenants WHERE id=$1 FOR UPDATE',[tenant.id]);
  const row=await one(db,'SELECT * FROM agreements WHERE id=$1 AND tenant_id=$2 FOR UPDATE',[agreementId,tenant.id]);
  if (!row) throw new NotFoundException('Agreement not found.');
  if (row.state==='accepted') return {ok:true};
  if (row.state!=='offered') throw new ConflictException('This agreement is no longer available.');
  if (row.effective_on < today()) throw new ConflictException('Ask operations to update the agreement effective date.');
  await db.query(`UPDATE agreements SET state='superseded' WHERE tenant_id=$1 AND state='offered' AND id<>$2`,[tenant.id,row.id]);
  await db.query(`UPDATE agreements SET state='accepted',accepted_at=now(),accepted_by=$2,next_invoice_on=effective_on WHERE id=$1`,[row.id,subject]);
  return {ok:true};
}

export async function applyAgreement(db: Database, agreement: Row, tenant: Row) {
  await db.query(`UPDATE agreements SET state='superseded',next_invoice_on=NULL WHERE tenant_id=$1 AND state='accepted' AND version<$2`,[tenant.id,agreement.version]);
  await db.query('UPDATE grants SET enabled=false WHERE tenant_id=$1 AND NOT(module=ANY($2::text[]))',[tenant.id,agreement.terms.modules]);
  for(const module of agreement.terms.modules) {
    await db.query(`INSERT INTO grants(tenant_id,country,module) VALUES($1,$2,$3)
      ON CONFLICT(tenant_id,module) DO UPDATE SET enabled=true`,[tenant.id,tenant.country,module]);
  }
  await changed(db,tenant.id,'tenant.entitlements.changed');
}

export async function issueInvoice(db: Database, agreement: Row, tenant: Row, period: string) {
  const existing=await one(db,'SELECT id FROM invoices WHERE agreement_id=$1 AND period=$2',[agreement.id,period]);
  if (existing) return existing.id;
  const terms=agreement.terms;
  const count=terms.model==='per_student'?await one(db,`SELECT * FROM student_counts
    WHERE tenant_id=$1 AND period=$2 AND approved=true ORDER BY revision DESC LIMIT 1`,[tenant.id,period]):null;
  if (terms.model==='per_student' && (!count || (terms.studentLimit && count.count>terms.studentLimit))) {
    throw new ConflictException('Finance must approve an eligible student count for this period.');
  }
  const base=terms.amount*(count?.count ?? 1);
  const lines=[{label:terms.model==='per_student'?'Per-student licence':'School licence',amount:base},...terms.addOns];
  const subtotal=lines.reduce((sum,line)=>sum+line.amount,0);
  if (!Number.isSafeInteger(subtotal) || subtotal>1_000_000_000_000) throw new ConflictException('Invoice amount exceeds the supported limit.');
  const tax=Math.round(subtotal*Number(terms.taxBps||0)/10_000);
  const total=subtotal+tax;
  const key=id();
  const due=addDays(period,terms.dueDays);
  const end=nextPeriod(period,terms.interval,Number(String(agreement.effective_on).slice(8,10)));
  const number=tenant.country+'-'+period.slice(0,4)+'-'+key.slice(0,13).toUpperCase();
  await db.query(`INSERT INTO invoices(id,tenant_id,country,agreement_id,currency,amount,state,number,period,service_end,due_on,snapshot)
    VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)`,
    [key,tenant.id,tenant.country,agreement.id,terms.currency,total,total===0?'paid':'open',number,period,end,due,
      json({issuer:terms.issuer,taxNumber:terms.taxNumber,schoolName:tenant.name,billingAddress:tenant.profile?.billingAddress||tenant.profile?.address,
        termsVersion:terms.termsVersion,agreementVersion:agreement.version,count:count?{quantity:count.count,revision:count.revision,source:count.source}:null,lines,tax})]);
  await db.query('UPDATE agreements SET next_invoice_on=$2 WHERE id=$1 AND next_invoice_on=$3',[agreement.id,end,period]);
  if (total===0 || terms.paymentTerms==='credit') {
    await grantCoverage(db,tenant,period,total===0?end:addDays(due,1),terms.graceDays,terms.paymentTerms==='credit'&&total>0);
  } else if (tenant.status==='active' && tenant.access_until && new Date(tenant.access_until).getTime()<=new Date(period+'T00:00:00Z').getTime()) {
    await db.query(`UPDATE tenants SET grace_until=GREATEST(COALESCE(grace_until,access_until),$2::date) WHERE id=$1`,[tenant.id,addDays(period,terms.graceDays??7)]);
    await changed(db,tenant.id,'tenant.access.changed');
  }
  await notify(db,'invoice:'+key,tenant.email,'Invoice '+number,'There is a new invoice in your school portal.',tenant.country);
  return key;
}

async function grantCoverage(db: Database, tenant: Row, period: string, end: string, graceDays: number, credit: boolean) {
  if (period>today() || end<=today()) return;
  await db.query(`UPDATE tenants SET status=CASE WHEN status IN ('archived','suspended') THEN status ELSE 'active' END,
    grace_until=CASE WHEN access_until IS NULL OR access_until <= $2::date THEN $3::date ELSE grace_until END,
    access_until=GREATEST(COALESCE(access_until,$2::date),$2::date) WHERE id=$1`,
    [tenant.id,end,credit?addDays(end,graceDays??7):null]);
  await changed(db,tenant.id,'tenant.access.changed');
}

export async function applyPayment(db: Database, invoiceId: string, payment: {id:string; amount:number; currency:string; detail?:string}) {
  const invoice=await one(db,'SELECT * FROM invoices WHERE id=$1 FOR UPDATE',[invoiceId]);
  if (!invoice) throw new NotFoundException('Invoice not found.');
  const row=await one(db,'SELECT * FROM payments WHERE id=$1 AND invoice_id=$2 FOR UPDATE',[payment.id,invoice.id]);
  if (!row) throw new NotFoundException('Payment not found.');
  if (['allocated','exception','reversed'].includes(row.state)) return row.state;
  const remaining=Number(invoice.amount)-Number(invoice.allocated);
  if (payment.currency!==invoice.currency || payment.amount>remaining || payment.amount<=0 || (row.route_id && Number(row.amount)!==payment.amount)) {
    await db.query(`UPDATE payments SET state='exception',detail=$2 WHERE id=$1`,[row.id,payment.detail||'Amount or currency needs reconciliation']);
    return 'exception';
  }
  await db.query(`UPDATE payments SET state='allocated',amount=$2,detail=$3 WHERE id=$1`,[row.id,payment.amount,payment.detail||null]);
  const fullyPaid=remaining===payment.amount;
  await db.query(`UPDATE invoices SET allocated=allocated+$2,state=$3 WHERE id=$1`,[invoice.id,payment.amount,fullyPaid?'paid':'partial']);
  const agreement=await one(db,'SELECT * FROM agreements WHERE id=$1',[invoice.agreement_id]);
  const tenant=await one(db,'SELECT * FROM tenants WHERE id=$1',[invoice.tenant_id]);
  if (fullyPaid && agreement && tenant && ['accepted','nonrenewing'].includes(agreement.state)) {
    await grantCoverage(db,tenant,String(invoice.period),String(invoice.service_end),agreement.terms.graceDays,false);
    await notify(db,'receipt:'+row.id,tenant.email,'Payment received','A payment was applied to invoice '+invoice.number+'.',invoice.country);
  }
  return 'allocated';
}
