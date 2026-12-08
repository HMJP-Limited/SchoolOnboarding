import { BadRequestException, ForbiddenException, NotFoundException } from '@nestjs/common';
import { z } from 'zod';
import { one, type Database, type Store } from './db';
import { audit, notify } from './events';
import { requireRole, type Actor } from './policy';
import { settings } from './settings';

export const supportTeams=['General','Billing','Onboarding','Technical'] as const;
export const supportRule=z.object({
  country:z.string().regex(/^[A-Z]{2}$/),team:z.enum(supportTeams),
  owner:z.union([z.email().max(254).transform(value=>value.toLowerCase()),z.literal('')]),
  minutes:z.number().int().min(0).max(1440),
});

async function eligibleAssignee(db:Database,country:string,email:string) {
  return one(db,`SELECT email FROM effective_memberships WHERE lower(email)=lower($2) AND subject IS NOT NULL AND revoked_at IS NULL
    AND tenant_id IS NULL AND (country=$1 OR country IS NULL) AND role IN ('owner','ops','support') LIMIT 1`,[country,email]);
}
export async function assignSupport(db:Database,country:string,team:string) {
  const rule=await one(db,'SELECT owner FROM support_routing_rules WHERE country=$1 AND team=$2',[country,team]);
  return rule?.owner?(await eligibleAssignee(db,country,rule.owner))?.email:null;
}
export async function supportRules(db:Database,actor:Actor) {
  const roles=actor.memberships.filter(m=>!m.tenant_id&&['owner','ops','support'].includes(m.role));
  if(!roles.length)throw new ForbiddenException();
  return (await db.query('SELECT * FROM support_routing_rules WHERE $1 OR country=ANY($2::text[]) ORDER BY country,team',
    [roles.some(r=>!r.country),roles.map(r=>r.country).filter(Boolean)])).rows;
}
export async function saveSupportRule(store:Store,actor:Actor,input:z.infer<typeof supportRule>) {
  requireRole(actor,['ops','support'],input.country);
  return store.transaction(async db=>{
    if(!await one(db,'SELECT code FROM countries WHERE code=$1',[input.country]))throw new NotFoundException('Country not found.');
    if(input.owner&&!await eligibleAssignee(db,input.country,input.owner))throw new BadRequestException('Choose an active operator authorized for support in this country.');
    await db.query(`INSERT INTO support_routing_rules VALUES($1,$2,$3,$4) ON CONFLICT(country,team)
      DO UPDATE SET owner=EXCLUDED.owner,warn_minutes=EXCLUDED.warn_minutes`,[input.country,input.team,input.owner||null,input.minutes]);
    await audit(db,actor.email,'support.routing.updated',input.team,input.country);
    return {ok:true};
  });
}

export async function warnSupportDeadlines(store:Store) {
  for(const type of ['response','resolution'] as const) {
    const alertColumn=type==='response'?'response_alert_at':'resolution_alert_at';
    const due=type==='response'?'t.due_at':'t.resolution_due_at';
    await store.transaction(async db=>{
      const updated=await db.query(`UPDATE tickets SET ${alertColumn}=now() WHERE id IN (
        SELECT t.id FROM tickets t LEFT JOIN support_routing_rules r ON r.country=t.country AND r.team=t.team
        WHERE t.state NOT IN ('resolved','waiting_school') AND t.${alertColumn} IS NULL
        ${type==='response'?'AND t.first_response_at IS NULL':''}
        AND ${due}>now() AND ${due}<=now()+COALESCE(r.warn_minutes,60)*interval '1 minute'
        ORDER BY ${due} FOR UPDATE OF t SKIP LOCKED LIMIT 40
      ) RETURNING *`);
      for(const ticket of updated.rows){
        const {general}=await settings(db,ticket.country);
        const owner=ticket.owner&&(await eligibleAssignee(db,ticket.country,ticket.owner))?.email;
        const recipients=[...new Set([owner,general.supportEmail].filter(Boolean))];
        const base=(process.env.PUBLIC_URL||'http://localhost:3000').replace(/\/$/,'');
        for(const recipient of recipients)await notify(db,'support-warning:'+type+':'+ticket.id+':'+recipient,recipient,
          'Support '+type+' deadline approaching','Open the support ticket: '+base+'/support/'+ticket.id,ticket.country);
        await audit(db,'scheduler','support.'+type+'.due_soon',ticket.title,ticket.country,ticket.tenant_id);
      }
    });
  }
}
