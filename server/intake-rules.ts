import { BadRequestException, ConflictException, NotFoundException } from '@nestjs/common';
import { createHmac, randomBytes } from 'node:crypto';
import { z } from 'zod';
import { json,one,type Database,type Store } from './db';
import { audit } from './events';
import { same,type Actor } from './policy';
import { requireMarket,ops } from './management-access';

const label=z.string().trim().min(1).max(100);
const unique=(values:string[])=>new Set(values.map(v=>v.toLowerCase())).size===values.length;
export const requirements=z.object({
  questions:z.array(label).max(12).refine(unique,'Use distinct questions.'),
  documents:z.array(z.object({label,expires:z.boolean()})).max(5).refine(rows=>unique(rows.map(r=>r.label)),'Use distinct document names.')
});
export const answersSchema=z.array(z.string().trim().max(1000)).max(12);
export const rulesEdit=z.object({rules:requirements,revision:z.number().int().nonnegative(),marketConfirmed:z.boolean().optional()});
export type Rules=z.infer<typeof requirements>;
export type Snapshot={country:string;sector:string;version:number;rules:Rules};
const key=process.env.AUTH_SECRET||randomBytes(32).toString('hex');
function signature(value:string){return createHmac('sha256',key).update('intake-v1:'+value).digest('base64url');}
const lifetime=14*86400000;
export function ticket(s:Snapshot,expires=Date.now()+lifetime){
  const value=Buffer.from(JSON.stringify({snapshot:s,expires})).toString('base64url');
  return value+'.'+signature(value);
}
export function displaySnapshot(s:Snapshot){
  const expires=Date.now()+lifetime;
  return {...s,ticket:ticket(s,expires),validUntil:new Date(expires).toISOString()};
}
function unpack(token:string,country:string,sector:string):Snapshot{
  const [value,mac]=token.split('.');
  if(!mac||!same(mac,signature(value)))throw new BadRequestException('Invalid intake version.');
  const {snapshot,expires}=JSON.parse(Buffer.from(value,'base64url').toString());
  if(snapshot.country!==country||snapshot.sector!==sector||expires<=Date.now())throw new ConflictException('Registration requirements changed or expired. Review the current version.');
  return snapshot;
}
export async function currentRules(db:Database,country:string,sector:string):Promise<Snapshot>{
  const row=await one(db,`SELECT c.config,v.rules,v.version FROM countries c LEFT JOIN LATERAL
    (SELECT rules,version FROM intake_versions WHERE country=c.code AND sector=$2 ORDER BY version DESC LIMIT 1) v ON true WHERE c.code=$1`,[country,sector]);
  if(!row)throw new NotFoundException('Unknown market.');
  return {country,sector,version:row.version||0,rules:row.rules||{questions:[],documents:(row.config.requiredDocuments||[]).map((label:string)=>({label,expires:false}))}};
}
export async function pickRules(db:Database,country:string,sector:string,token?:string,pinned?:Snapshot){
  if(pinned?.sector===sector&&pinned.country===country)return pinned;
  return token?unpack(token,country,sector):currentRules(db,country,sector);
}
export function validateAnswers(snapshot:Snapshot,answers:string[]){
  if(answers.length!==snapshot.rules.questions.length||answers.some(a=>!a.trim()))throw new BadRequestException('Answer each question for this intake version.');
}
export async function rulesForm(db:Database,actor:Actor,country:string,sector:string){
  requireMarket(actor,ops,country);
  const published=await currentRules(db,country,sector);
  const draft=await one(db,'SELECT rules,revision FROM intake_rule_drafts WHERE country=$1 AND sector=$2',[country,sector]);
  return {published,rules:draft?.rules||published.rules,revision:draft?.revision||0};
}
export async function editRules(store:Store,actor:Actor,country:string,sector:string,input:z.infer<typeof rulesEdit>,publish:boolean){
  requireMarket(actor,publish?['owner']:ops,country);
  return store.transaction(async db=>{
    await db.query('SELECT code FROM countries WHERE code=$1 FOR UPDATE',[country]);
    const form=await rulesForm(db,actor,country,sector);
    if(input.revision!==form.revision)throw new ConflictException('Requirements changed. Reload before editing.');
    if(publish){
      if(!input.marketConfirmed)throw new BadRequestException('Confirm country team sign-off before publishing.');
      if(form.published.version&&JSON.stringify(requirements.parse(form.published.rules))===JSON.stringify(input.rules))throw new ConflictException('These requirements are already published.');
      if(!form.revision||JSON.stringify(requirements.parse(form.rules))!==JSON.stringify(input.rules))throw new ConflictException('Save and preview the reviewed draft before publishing.');
      await db.query('INSERT INTO intake_versions(country,sector,version,rules,published_by) VALUES($1,$2,$3,$4,$5)',[country,sector,form.published.version+1,json(input.rules),actor.email]);
    }
    await db.query(`INSERT INTO intake_rule_drafts VALUES($1,$2,$3,$4) ON CONFLICT(country,sector) DO UPDATE SET rules=EXCLUDED.rules,revision=EXCLUDED.revision`,
      [country,sector,json(input.rules),form.revision+1]);
    await audit(db,actor.email,publish?'intake.published':'intake.drafted',sector+' · revision '+(form.revision+1),country);
    return rulesForm(db,actor,country,sector);
  });
}
export async function sectorOptions(db:Database,country:string){
  const pairs=await Promise.all(['k12','higher'].map(async sector=>{
    const snapshot=await currentRules(db,country,sector);
    return [sector,displaySnapshot(snapshot)];
  }));
  return Object.fromEntries(pairs);
}
