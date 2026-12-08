import {BadRequestException, ForbiddenException, NotFoundException} from '@nestjs/common';
import {z} from 'zod';
import {id,json,type Store} from './db';
import {addDays,anyOperator,today,type Actor} from './policy';
import {audit,job} from './events';
import {reportFilters,reports} from './reports';

const cadence=z.enum(['daily','weekly','monthly','quarterly','semiannual','annual','custom']);
export const scheduleInput=z.object({
  report:z.enum(['all','operations','finance','support']),format:z.enum(['pdf','xlsx','csv','json']),
  country:reportFilters.shape.country,currency:reportFilters.shape.currency,periodStart:z.iso.date(),
  cadence,intervalDays:z.number().int().min(1).max(3660).default(7),
  channels:z.array(z.enum(['email','text','whatsapp'])).min(1).max(3),
  phone:z.string().regex(/^\+[1-9]\d{6,14}$/).optional(),phoneConsent:z.boolean().default(false),
}).refine(s=>!s.channels.some(c=>c!=='email')||(s.phone&&s.phoneConsent),'Confirm consent and enter the receiving phone number.');

export function nextBoundary(start:string,frequency:z.infer<typeof cadence>,days:number,anchor:number){
  if(frequency==='daily'||frequency==='weekly'||frequency==='custom')return addDays(start,frequency==='daily'?1:frequency==='weekly'?7:days);
  const date=new Date(start+'T00:00:00Z');
  const month=date.getUTCMonth()+{monthly:1,quarterly:3,semiannual:6,annual:12}[frequency];
  const end=new Date(Date.UTC(date.getUTCFullYear(),month+1,0));
  end.setUTCDate(Math.min(anchor,end.getUTCDate()));
  return end.toISOString().slice(0,10);
}
export async function createSchedule(store:Store,actor:Actor,input:z.infer<typeof scheduleInput>){
  await reports(store,actor,{country:input.country,currency:input.currency});
  const anchor=Number(input.periodStart.slice(-2));
  const next=nextBoundary(input.periodStart,input.cadence,input.intervalDays,anchor);
  if(next<today())throw new BadRequestException('Choose a first reporting period that ends today or later.');
  const key=id();
  await store.transaction(async db=>{
    await db.query(`INSERT INTO report_schedules(id,subject,country,report,format,currency,cadence,interval_days,anchor_day,period_start,next_run,channels,phone)
      VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)`,[key,actor.subject,input.country||null,input.report,input.format,input.currency||null,
      input.cadence,input.intervalDays,anchor,input.periodStart,next,json([...new Set(input.channels)]),input.phone||null]);
    await audit(db,actor.email,'report.schedule.created',input.report+' · '+input.cadence,input.country||null);
  });
  return {id:key,nextRun:next};
}
export async function schedules(store:Store,actor:Actor){
  if(!anyOperator(actor))throw new ForbiddenException();
  return (await store.query('SELECT id,country,currency,report,format,cadence,interval_days,channels,next_run,enabled FROM report_schedules WHERE subject=$1 ORDER BY created_at DESC',[actor.subject])).rows;
}
export async function stopSchedule(store:Store,actor:Actor,key:string){
  if(!anyOperator(actor))throw new ForbiddenException();
  return store.transaction(async db=>{
    const result=await db.query('UPDATE report_schedules SET enabled=false WHERE id=$1 AND subject=$2 RETURNING country',[key,actor.subject]);
    if(!result.rows.length)throw new NotFoundException();
    await audit(db,actor.email,'report.schedule.stopped',key,result.rows[0].country);
    return {ok:true};
  });
}
export async function queueDueReports(store:Store,day=today()){
  await store.transaction(async db=>{
    const {rows}=await db.query('SELECT * FROM report_schedules WHERE enabled AND next_run<=$1 ORDER BY next_run LIMIT 25 FOR UPDATE SKIP LOCKED',[day]);
    for(const schedule of rows){
      const key=id();
      const filters={from:schedule.period_start,to:addDays(schedule.next_run,-1),country:schedule.country||undefined,currency:schedule.currency||undefined};
      await db.query(`INSERT INTO report_exports(id,subject,country,report,format,filters,state,expires_at,schedule_id)
        VALUES($1,$2,$3,$4,$5,$6,'pending',now()+interval '2 days',$7)`,[key,schedule.subject,schedule.country,schedule.report,schedule.format,json(filters),schedule.id]);
      await job(db,'report-export','report:'+key,{id:key},schedule.country);
      await db.query('UPDATE report_schedules SET period_start=next_run,next_run=$2 WHERE id=$1',[schedule.id,
        nextBoundary(schedule.next_run,schedule.cadence,schedule.interval_days,schedule.anchor_day)]);
    }
  });
}
