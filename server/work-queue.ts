import {ConflictException,NotFoundException} from '@nestjs/common';
import {z} from 'zod';
import {one,type Database,type Store} from './db';
import {audit,job} from './events';
import {type Actor} from './policy';
import {eligibleMember,finance,key,markets,ops,requireMarket,service,staffOptions} from './management-access';

const roles=(source:string)=>['invoice','renewal'].includes(source)?finance:['success','adoption','module'].includes(source)?service:ops;
export async function reconcileTasks(store:Store){
  await store.transaction(async db=>{
    await db.query('SELECT pg_advisory_xact_lock(49610512)');
    await db.query(`UPDATE management_tasks t SET closed_at=now() WHERE closed_at IS NULL AND NOT EXISTS
      (SELECT 1 FROM management_signals s WHERE s.source=t.source AND s.source_key=t.source_key)`);
    await db.query(`INSERT INTO management_tasks(id,source,source_key,country,tenant_id,title,href,due_on)
      SELECT gen_random_uuid()::text,source,source_key,country,tenant_id,title,href,CURRENT_DATE+CASE WHEN source='application' THEN 2 ELSE 1 END
      FROM management_signals s WHERE NOT EXISTS(SELECT 1 FROM management_tasks t WHERE t.source=s.source AND t.source_key=s.source_key AND closed_at IS NULL)
      ON CONFLICT DO NOTHING`);
    await db.query(`UPDATE management_tasks t SET assignee=NULL WHERE closed_at IS NULL AND assignee IN
      (SELECT id FROM memberships WHERE revoked_at IS NOT NULL)`);
    const overdue=await db.query(`UPDATE management_tasks SET escalated_at=now() WHERE closed_at IS NULL AND due_on<CURRENT_DATE AND escalated_at IS NULL RETURNING *`);
    for(const t of overdue.rows){
      await audit(db,'scheduler','work.escalated',t.title,t.country,t.tenant_id);
      const recipient=t.escalates_to&&await one(db,'SELECT email FROM effective_memberships WHERE id=$1 AND tenant_id IS NULL AND (country IS NULL OR country=$2) AND role=ANY($3::text[])',[t.escalates_to,t.country,roles(t.source)]);
      if(recipient)await job(db,'email','escalate:'+t.id+':'+t.due_on,{to:recipient.email,subject:'Overdue operations task',body:t.title+' is overdue. Open the management work queue.'},t.country);
    }
  });
}
const workScope=`($1::text IS NULL OR t.country=$1) AND EXISTS(SELECT 1 FROM jsonb_array_elements($2::jsonb) m
  WHERE (m->>'country' IS NULL OR m->>'country'=t.country) AND (m->'sources') ? t.source)`;
function workParams(actor:Actor,country?:string){
  const sources=['application','invoice','module','delivery','success','adoption','renewal','document'];
  const allowed=actor.memberships.filter(m=>!m.tenant_id).map(m=>({country:m.country,sources:sources.filter(s=>roles(s).includes(m.role))}));
  return [country||null,JSON.stringify(allowed)];
}
export async function workMetrics(db:Database,actor:Actor,country?:string){
  return one(db,`SELECT count(*) FILTER(WHERE closed_at IS NULL AND assignee IS NULL)::int AS unassigned,
    count(*) FILTER(WHERE closed_at IS NULL AND due_on<CURRENT_DATE)::int AS overdue,
    round(avg(extract(epoch from closed_at-opened_at)/3600) FILTER(WHERE closed_at IS NOT NULL),1) AS resolution_hours
    FROM management_tasks t WHERE ${workScope}`,workParams(actor,country));
}
export const workFilters=z.object({status:z.enum(['open','overdue','closed','all']).default('all'),q:z.string().trim().max(160).default(''),
  offset:z.coerce.number().int().nonnegative().max(1000000).default(0)});
export async function workQueue(db:Database,actor:Actor,country?:string,selection=workFilters.parse({})){
  markets(actor,['owner','ops','finance','support'],country);
  const [records,metrics]=await Promise.all([
    db.query(`SELECT t.*,m.email AS owner_email FROM management_tasks t LEFT JOIN memberships m ON m.id=t.assignee WHERE ${workScope}
      AND ($3='all' OR $3='open' AND closed_at IS NULL OR $3='overdue' AND closed_at IS NULL AND due_on<CURRENT_DATE OR $3='closed' AND closed_at IS NOT NULL)
      AND strpos(lower(concat_ws(' ',t.title,t.country,t.source,m.email)),lower($4))>0
      ORDER BY (closed_at IS NULL) DESC,CASE WHEN closed_at IS NULL THEN due_on END,closed_at DESC,t.id LIMIT 51 OFFSET $5`,
      [...workParams(actor,country),selection.status,selection.q,selection.offset]),
    workMetrics(db,actor,country)]);
  return {records:records.rows.slice(0,50),hasMore:records.rows.length>50,metrics:metrics!};
}
export const taskUpdate=z.object({assignee:key.nullable(),dueOn:z.iso.date(),escalatesTo:key.nullable()});
export async function taskDetails(db:Database,actor:Actor,id:string){
  const row=await one(db,'SELECT * FROM management_tasks WHERE id=$1',[id]);
  if(!row)throw new NotFoundException();
  requireMarket(actor,roles(row.source),row.country);
  return {row,staff:await staffOptions(db,row.country,roles(row.source))};
}
export async function updateTask(store:Store,actor:Actor,id:string,input:z.infer<typeof taskUpdate>){
  return store.transaction(async db=>{
    const {row}=await taskDetails(db,actor,id);
    for(const member of [input.assignee,input.escalatesTo])if(member)await eligibleMember(db,member,row.country,roles(row.source));
    const result=await db.query(`UPDATE management_tasks SET assignee=$2,due_on=$3,escalates_to=$4,
      escalated_at=CASE WHEN due_on<>$3 OR escalates_to IS DISTINCT FROM $4 THEN NULL ELSE escalated_at END WHERE id=$1 AND closed_at IS NULL RETURNING id`,[id,input.assignee,input.dueOn,input.escalatesTo]);
    if(!result.rows.length)throw new ConflictException('The source has been resolved.');
    await audit(db,actor.email,'work.updated',row.title+' · due '+input.dueOn,row.country,row.tenant_id);
    return {ok:true};
  });
}
