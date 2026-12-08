import { NotFoundException } from '@nestjs/common';
import {settings} from './settings';
import { z } from 'zod';
import { one, type Store } from './db';
import { requireRole, type Actor } from './policy';
import { pdfDocument, type Section } from './pdf';

const roles=['finance','ops','school_owner','school_admin','school_billing'];
export async function invoiceDocument(store:Store,actor:Actor,key:string,kind:'invoice'|'receipt'|'credit',reference?:string) {
  const invoice=await one(store,'SELECT * FROM invoices WHERE id=$1',[key]);
  if(!invoice)throw new NotFoundException('Invoice not found.');
  requireRole(actor,roles,invoice.country,invoice.tenant_id);
  const snapshot=invoice.snapshot;
  const money=(value:unknown)=>new Intl.NumberFormat('en-GB',{style:'currency',currency:invoice.currency,currencyDisplay:'code'})
    .format(Number(value||0)/10**(new Intl.NumberFormat('en',{style:'currency',currency:invoice.currency}).resolvedOptions().maximumFractionDigits??2));
  let number=invoice.number;
  const title={invoice:'Invoice',receipt:'Payment receipt',credit:'Credit note'}[kind];
  const issuer=String(snapshot.issuer||'SchoolOps');
  const customer=String(snapshot.schoolName||(await one(store,'SELECT name FROM tenants WHERE id=$1',[invoice.tenant_id]))?.name||'School');
  const sections:Section[]=[{title:'Billing details',headers:['Issuer','Bill to'],rows:[
    [issuer,customer],[snapshot.issuerAddress||'—',snapshot.billingAddress||'—'],[snapshot.taxNumber||'—',snapshot.buyerTaxNumber||'—'],
    [snapshot.contactEmail||'—',snapshot.billingEmail||'—'],
  ]}];
  if(kind==='invoice'){
    sections.unshift({title:'Invoice summary',headers:['Issued','Due','Status at export','Balance at export'],
      rows:[[new Date(invoice.created_at).toISOString().slice(0,10),String(invoice.due_on),invoice.state,money(Number(invoice.amount)-Number(invoice.allocated))]]});
    sections.push({title:'Invoice lines',headers:['Description','Qty','Tax treatment','Net','Tax','Total'],rows:(snapshot.lines||[]).map((line:any)=>[
      line.label,line.quantity??1,line.treatment||'—',money(line.net??line.amount),money(line.tax),money(line.amount),
    ])}, {title:'Invoice totals',headers:['Detail','Amount'],rows:[
      ['Subtotal',money(snapshot.subtotal??(Number(invoice.amount)-Number(snapshot.tax||0)))],['Discount',money(snapshot.discount)],
      ...Object.entries(snapshot.taxComponents||{Tax:snapshot.tax||0}).map(([label,amount])=>[label,money(amount)]),
      ['Gross',money(snapshot.gross??invoice.amount)],['Withholding',money(snapshot.withheld)],['Invoice amount due',money(invoice.amount)],
    ]});
    if(snapshot.paymentInstructions||snapshot.footer)sections.push({title:'Payment instructions',headers:['Instruction'],rows:[[snapshot.paymentInstructions||''],[snapshot.footer||'']]});
  } else {
    const record=kind==='receipt'?await one(store,`SELECT * FROM payments WHERE id=$1 AND invoice_id=$2 AND provider<>'credit' AND state IN ('allocated','reversed')`,[reference,key]):
      await one(store,"SELECT * FROM adjustments WHERE id=$1 AND invoice_id=$2 AND kind='credit'",[reference,key]);
    if(!record)throw new NotFoundException(title+' not found.');
    number=record.document?.number || invoice.number+'-'+record.id.slice(0,8);
    if(kind==='credit'&&record.document?.lines?.length){
      sections.push({title:'Credited invoice lines',headers:['Description','Tax treatment','Net','Tax','Gross','Applied'],
        rows:record.document.lines.map((line:any)=>[line.label,line.treatment||'—',money(line.net),money(line.tax),money(line.gross),money(line.applied)])});
    }
    sections.push({title:'Transaction',headers:['Detail','Value'],rows:[
      ['Original invoice',invoice.number],['Reference',record.reference],['Date',record.document?.date||String(record.created_at).slice(0,10)],
      ['Amount',money(record.amount)],...(kind==='credit'?[['Credited tax',money(record.document?.tax)],['Reason',record.document?.reason||'Account credit']]:[]),
    ]});
  }
  const brand=snapshot.brand||(await settings(store,invoice.country)).brand;
  const logo=brand.invoiceLogo||brand.logoLight;
  const asset=logo?await one(store,'SELECT object_key,content_type FROM brand_assets WHERE id=$1 AND scope IN ($2,\'global\')',[logo,invoice.country]):null;
  const bytes=await pdfDocument(title+' '+number,kind==='invoice'?invoice.country+' · '+invoice.currency+' · Due '+invoice.due_on:invoice.country+' · '+invoice.currency,sections,
    {verificationUrl:kind==='invoice'?new URL('/invoice-verification/'+invoice.verification_token,process.env.PUBLIC_URL||'http://localhost:3000').href:undefined,
      identifiers:[issuer,snapshot.taxNumber&&'Tax ID '+snapshot.taxNumber,snapshot.contactEmail].filter(Boolean).join(' · '),name:brand.name||issuer,accent:brand.accent,logoKey:asset?.object_key,logoType:asset?.content_type});
  return {bytes,filename:number.replace(/[^a-z\d-]/gi,'-')+'.pdf'};
}

export async function verifyInvoice(store:Store,token:string) {
  if(!z.uuid().safeParse(token).success)throw new NotFoundException('Invoice verification record not found.');
  const row=await one(store,`SELECT i.number,i.currency,i.state,i.amount::text,i.allocated::text,
    (i.amount-i.allocated)::text AS balance,i.created_at::date::text AS issued,i.due_on::text AS due,
    coalesce(i.snapshot->>'issuer','SchoolOps') AS issuer,coalesce(i.snapshot->>'schoolName',t.name) AS school
    FROM invoices i JOIN tenants t ON t.id=i.tenant_id WHERE i.verification_token=$1`,[token]);
  if(!row)throw new NotFoundException('Invoice verification record not found.');
  return row;
}
