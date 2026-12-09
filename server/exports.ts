import { sectorName } from '../shared/education';
import { workbook } from './xlsx';
import { ForbiddenException, NotFoundException, ConflictException } from '@nestjs/common';
import { z } from 'zod';
import { demo, id, json, one, type Row, type Store } from './db';
import { audit,job } from './events';
import { can, type Actor } from './policy';
import { reportFilters,reports } from './reports';
import { pdfDocument,type Section } from './pdf';
import { writeObject,deleteObject } from './files';
import { settings } from './settings';

export const exportSchema=z.object({report:z.enum(['all','operations','finance','support']),format:z.enum(['pdf','xlsx','csv','json']),filters:reportFilters});
const types={pdf:'application/pdf',xlsx:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',csv:'text/csv; charset=utf-8',json:'application/json'};
export async function requestExport(store:Store,actor:Actor,input:z.infer<typeof exportSchema>) {
  await reports(store,actor,input.filters);
  const key=id();
  return store.transaction(async db=>{
    await db.query(`INSERT INTO report_exports(id,subject,country,report,format,filters,state,expires_at)
      VALUES($1,$2,$3,$4,$5,$6,'pending',now()+interval '2 days')`,[key,actor.subject,input.filters.country||null,input.report,input.format,json(input.filters)]);
    await job(db,'report-export','report:'+key,{id:key},input.filters.country||null);
    await audit(db,actor.email,'report.export.queued',input.report+' · '+input.format,input.filters.country||null);
    return {id:key};
  });
}
async function currentOperator(store:Store,subject:string):Promise<Actor> {
  if(demo&&subject==='demo-owner')return {subject,email:'operator@example.test',memberships:[{role:'owner',country:null,tenant_id:null}]};
  if(demo&&subject==='demo-nigeria')return {subject,email:'nigeria@example.test',memberships:[{role:'ops',country:'NG',tenant_id:null}]};
  const result=await store.query('SELECT * FROM effective_memberships WHERE subject=$1 AND tenant_id IS NULL AND revoked_at IS NULL ORDER BY id',[subject]);
  return {subject,email:result.rows[0]?.email||subject,memberships:result.rows};
}
export async function exportStatus(store:Store,actor:Actor) {
  const results=await store.query(`SELECT id,report,format,country,filters,state,error,created_at,expires_at FROM report_exports
    WHERE subject=$1 AND expires_at>now() ORDER BY created_at DESC LIMIT 30`,[actor.subject]);
  return results.rows;
}
export async function fetchExport(store:Store,actor:Actor,key:string) {
  const row=await one(store,`SELECT * FROM report_exports WHERE id=$1 AND subject=$2 AND expires_at>now()`,[key,actor.subject]);
  if(!row)throw new NotFoundException('Export not found.');
  if(row.state!=='ready'||!row.object_key)throw new ConflictException('Export is not ready.');
  const current=await reports(store,actor,row.filters);
  const currentScope=scopeSnapshot(actor,current);
  const previous=row.filters.access;
  if(previous&&(previous.operations.some((country:string)=>!currentScope.operations.includes(country))||
    previous.finance.some((country:string)=>!currentScope.finance.includes(country))))throw new ForbiddenException('Report access changed. Generate a new export.');
  return {object:row.object_key,type:types[row.format as keyof typeof types],filename:'schoolops-'+row.report+'-'+key.slice(0,8)+'.'+row.format};
}
const scopeSnapshot=(operator:Actor,data:Awaited<ReturnType<typeof reports>>)=>{
  const keys=[...new Set(data.operations.map(row=>row.country))].sort();
  return {operations:keys,finance:keys.filter(country=>can(operator,['finance','ops'],country))};
};
function reportSections(data:Awaited<ReturnType<typeof reports>>,report:string):Section[] {
  const all:Record<string,Section[]>={
    operations:[{title:'Operations',headers:['Country','Schools','Active','Applications','Awaiting review','Open tickets','Overdue tickets','Modules ready'],
      rows:data.operations.map(r=>[r.country,r.schools,r.active,r.applications,r.review,r.tickets,r.overdue,r.ready])},
      {title:'Education systems',headers:['Country','Education system','Schools','Assigned to a deployment'],rows:data.educationSystems.map(r=>[r.country,sectorName(r.education_sector),r.schools,r.assigned])},
      {title:'Registration progress by country and sector',headers:['Country','Institution sector','Registrations started','Email verified','Mobile verified','Documents supplied','Application submitted','Repeat requests','School approved','First SIS sign-in'],
        rows:data.registrationFunnel.map(r=>[r.country,r.sector==='unknown'?'Sector not recorded yet':sectorName(r.sector),r.cases,r.verified,r.phone,r.evidence,r.submitted,r.repeat_requests,r.approved,r.sis_login])},
      {title:'Registration stage timing (average minutes)',headers:['Country','Sector','Request to invite','Request to email verification','Submission to mobile verification','Invite to submission','Submission to approval','Approval to SIS sign-in'],
        rows:data.registrationFunnel.map(r=>[r.country,r.sector,r.invite_minutes,r.verification_minutes,r.phone_minutes,r.prepare_minutes,r.review_minutes,r.signin_minutes])},
      {title:'School onboarding funnel',headers:['Country','Received','Verified','Approved','Invited','First sign-in','Activated'],
        rows:data.funnel.map(r=>[r.country,r.submitted,r.verified,r.approved,r.invited,r.first_login,r.activated])}],
    finance:[
      {title:'Invoices and balances',headers:['Country','Currency','Gross billed','Tax','Withholding','Applied','Receivables','Overdue invoices'],
        rows:data.finance.map(r=>[r.country,r.currency,r.gross,r.tax,r.withheld,r.applied,r.receivables,r.overdue])},
      {title:'Cash payments',headers:['Country','Currency','Gross cash collected'],rows:data.cash.map(r=>[r.country,r.currency,r.collected])},
      {title:'Adjustments',headers:['Country','Currency','Type','Amount','Tax'],rows:data.adjustments.map(r=>[r.country,r.currency,r.kind,r.amount,r.tax])},
      {title:'Tax components',headers:['Country','Currency','Tax type','Tax'],rows:data.taxes.map(r=>[r.country,r.currency,r.component,r.tax])},
      {title:'Receivables aging',headers:['Country','Currency','Days overdue','Amount'],rows:data.aging.map(r=>[r.country,r.currency,r.bucket,r.amount])},
    ],
    support:[{title:'Support performance',headers:['Country','Opened','Resolved','First response (min)','Resolution (min)'],
      rows:data.support.map(r=>[r.country,r.opened,r.resolved,r.response_minutes,r.resolution_minutes])}],
  };
  return report==='all'?Object.values(all).flat():all[report];
}
const moneyColumns:Record<string,number[]>={
  'Invoices and balances':[2,3,4,5,6],'Cash payments':[2],'Adjustments':[3,4],
  'Tax components':[3],'Receivables aging':[3],
};
function displayAmounts(sections:Section[], pdf:boolean) {
  return sections.map(section=>({...section,rows:section.rows.map(row=>row.map((value,index)=>{
    if(!moneyColumns[section.title]?.includes(index))return value;
    const numeric=Number(value);
    if(!Number.isSafeInteger(numeric))return value;
    if(!pdf)return numeric;
    const format=new Intl.NumberFormat('en-GB',{style:'currency',currency:String(row[1]),currencyDisplay:'code'});
    return format.format(numeric/10**(format.resolvedOptions().maximumFractionDigits??2));
  }))}));
}
function csvValue(value:unknown) {
  const raw=String(value??'');
  return '"'+(/^[=+@\-\t\r]/.test(raw)?"'"+raw:raw).replaceAll('"','""')+'"';
}
export async function processExport(store:Store,key:string) {
  const row=await one(store,'SELECT * FROM report_exports WHERE id=$1 AND expires_at>now()',[key]);
  if(!row||row.state==='ready')return;
  const operator=await currentOperator(store,row.subject);
  const result=await reports(store,operator,row.filters);
  const sections=reportSections(result,row.report);
  const format=row.format as keyof typeof types;
  const range=[row.filters.from||'Earliest',row.filters.to||'Now'].join(' – ');
  const subtitle=[row.country||'Authorized markets',range,row.filters.currency||'All currencies','Generated '+new Date().toISOString().slice(0,10)].join(' · ');
  const {brand,general}=await settings(store,row.country||'global');
  const logo=brand.logoLight||brand.invoiceLogo;
  const asset=logo?await one(store,"SELECT object_key,content_type FROM brand_assets WHERE id=$1 AND scope IN ($2,'global')",[logo,row.country||'global']):null;
  let bytes:Buffer;
  if(format==='pdf')bytes=await pdfDocument((row.report==='all'?'Company':row.report[0].toUpperCase()+row.report.slice(1))+' report',subtitle,displayAmounts(sections,true),{name:brand.name,identifiers:[general.companyName,general.companyAddress,general.supportEmail,general.phone].filter(Boolean).join(' · '),accent:brand.accent,logoKey:asset?.object_key,logoType:asset?.content_type});
  else if(format==='xlsx'){
    bytes=workbook([{title:'Report details',headers:['Setting','Value'],
      rows:[['Report',row.report],['Scope',row.country||'Authorized markets'],['Period',range],['Amounts','Minor units by invoice currency']]},...displayAmounts(sections,false)]);
  } else if(format==='csv'){
    const flat:[string,...(string|number|null)[]][]=[];
    for(const section of sections){
      flat.push([section.title,...section.headers]);
      for(const cells of section.rows)flat.push([section.title,...cells]);
    }
    bytes=Buffer.from('\uFEFF'+flat.map(cells=>cells.map(csvValue).join(',')).join('\r\n'));
  } else bytes=Buffer.from(JSON.stringify({filters:result.filters,amounts:'minor units',reports:sections},null,2));
  const object=await writeObject('reports',types[format],bytes);
  const saved=await store.transaction(async db=>{
    const updated=await db.query("UPDATE report_exports SET state='ready',object_key=$2,filters=filters||$3::jsonb WHERE id=$1 AND state<>'ready' RETURNING id",
      [key,object,json({access:scopeSnapshot(operator,result)})]);
    if(!updated.rows.length)return false;
    if(row.schedule_id){
      const schedule=await one(db,'SELECT * FROM report_schedules WHERE id=$1 AND enabled',[row.schedule_id]);
      const link=new URL('/reports',process.env.PUBLIC_URL||'http://localhost:3000');
      link.searchParams.set('export',key);
      for(const channel of schedule?.channels||[]){
        await job(db,channel,'report-ready:'+key+':'+channel,{reportId:key,to:channel==='email'?operator.email:schedule!.phone,
          subject:'Your scheduled report is ready',body:'Your '+row.report+' report for '+range+' is ready. Sign in to download within two days: '+link.href},row.country);
      }
    }
    return true;
  });
  if(!saved)await deleteObject(object);
}
