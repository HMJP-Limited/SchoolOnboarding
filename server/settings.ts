import { BadRequestException, NotFoundException } from '@nestjs/common';
import { z } from 'zod';
import { id, json, one, type Database, type Store } from './db';
import { audit } from './events';
import { writeObject } from './files';
import { requireRole, type Actor } from './policy';

export const scopeSchema=z.union([z.literal('global'),z.string().regex(/^[A-Z]{2}$/)]);
const blankEmail=z.union([z.email(),z.literal('')]);
const locale=z.string().max(35).refine(value=>{try{return !value||Intl.DateTimeFormat.supportedLocalesOf(value).length>0;}catch{return false;}});
const timezone=z.string().max(70).refine(value=>{try{new Intl.DateTimeFormat('en',{timeZone:value||'UTC'});return true;}catch{return false;}});
const generalSchema=z.object({
  onboardingGuideEnabled:z.boolean(),companyName:z.string().trim().max(160),supportEmail:blankEmail,billingEmail:blankEmail,
  phone:z.string().trim().max(40),companyAddress:z.string().trim().max(500),
  locale,timezone,defaultGraceDays:z.number().int().min(0).max(90),
  sendInvoiceReminders:z.boolean(),supportEmailUpdates:z.boolean(),textNotifications:z.boolean(),whatsappNotifications:z.boolean(),
  businessDays:z.array(z.number().int().min(0).max(6)).min(1).max(7),
  businessOpen:z.string().regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/),
  businessClose:z.string().regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/),
  supportReplyHours:z.number().int().min(1).max(168),
  supportResolutionHours:z.number().int().min(1).max(720),
}).partial().refine(v=>!v.businessOpen||!v.businessClose||v.businessOpen<v.businessClose,'Business closing time must follow opening time.');
const brandSchema=z.object({
  name:z.string().trim().max(80),accent:z.string().regex(/^#[a-f\d]{6}$/i),
  theme:z.enum(['light','dark','system']),font:z.enum(['sans','serif']),
}).partial();
export const slotSchema=z.enum(['logoLight','logoDark','wordmark','favicon','invoiceLogo']);
export const brandingUpload=z.object({slot:slotSchema,type:z.enum(['image/png','image/jpeg','image/x-icon']),data:z.string().min(1).max(1_450_000)});
const reset=z.boolean().default(false).describe('Clear this entire country section to inherit the company settings.');
export const settingsPatch=z.discriminatedUnion('section',[
  z.object({section:z.literal('general'),values:generalSchema.nullish(),reset}),
  z.object({section:z.literal('brand'),values:brandSchema.nullish(),reset})
]);
const defaults={onboardingGuideEnabled:true,companyName:'SchoolOps',supportEmail:'',billingEmail:'',phone:'',companyAddress:'',
  locale:'en',timezone:'UTC',defaultGraceDays:7,sendInvoiceReminders:true,supportEmailUpdates:true,
  textNotifications:false,whatsappNotifications:false,businessDays:[1,2,3,4,5],businessOpen:'08:00',businessClose:'17:00',supportReplyHours:8,supportResolutionHours:24};
const defaultBrand={name:'SchoolOps',accent:'#185b4e',theme:'light'};
export async function requireScope(db:Database,scope:string) {
  if(scope!=='global'&&!await one(db,'SELECT code FROM countries WHERE code=$1',[scope])) throw new NotFoundException('Country not found.');
}
export async function settings(db:Database,scope='global') {
  const rows=(await db.query('SELECT scope,general,brand FROM portal_settings WHERE scope=ANY($1::text[])',[['global',scope]])).rows;
  const global=rows.find(row=>row.scope==='global'), local=scope!=='global'?rows.find(row=>row.scope===scope):undefined;
  const market=scope!=='global'?await one(db,'SELECT config FROM countries WHERE code=$1',[scope]):undefined;
  return {
    general:{...defaults,...(market?{timezone:market.config.timezone,locale:market.config.locale,defaultGraceDays:market.config.graceDays}:{}),...global?.general,...local?.general},
    brand:{...defaultBrand,...global?.brand,...local?.brand},overrides:{general:(local||global)?.general||{},brand:(local||global)?.brand||{}},
  };
}
export async function publicBrand(db:Database,scope:string) {
  const {brand,general}=await settings(db,scope);
  return {brand,onboardingGuideEnabled:general.onboardingGuideEnabled,companyName:general.companyName,supportEmail:general.supportEmail};
}
export async function updateSettings(store:Store,actor:Actor,scope:string,input:z.infer<typeof settingsPatch>) {
  requireRole(actor,[]);
  if(scope==='global'&&input.reset) throw new BadRequestException('Country overrides can be reset.');
  const values=(input.section==='general'?generalSchema:brandSchema).parse(input.values??{});
  if(scope!=='global'&&'onboardingGuideEnabled' in values)throw new BadRequestException('Set onboarding guide visibility in company-wide settings.');
  return store.transaction(async db=>{
    await requireScope(db,scope);
    await db.query('INSERT INTO portal_settings(scope) VALUES($1) ON CONFLICT DO NOTHING',[scope]);
    const column=input.section;
    const current=await settings(db,scope);
    if(column==='general'&&!input.reset) {
      const effective={...current.general,...values};
      if(effective.businessOpen>=effective.businessClose) throw new BadRequestException('Business closing time must follow opening time.');
    }
    await db.query('UPDATE portal_settings SET '+column+'=CASE WHEN $2 THEN \'{}\'::jsonb ELSE '+column+'||$3::jsonb END, updated_at=now() WHERE scope=$1',
      [scope,input.reset,json(values)]);
    await audit(db,actor.email,'settings.'+column+'.updated',scope+(input.reset?' · override reset':''),scope==='global'?null:scope);
    return settings(db,scope);
  });
}
export function validImage(bytes:Buffer,type:string,slot:string) {
  if(bytes.length<8 || bytes.length>1_048_576)return false;
  if(type==='image/png') {
    return bytes.length>=24&&bytes.subarray(0,8).toString('hex')==='89504e470d0a1a0a'&&bytes.readUInt32BE(16)>0&&bytes.readUInt32BE(20)>0&&bytes.readUInt32BE(16)<=4000&&bytes.readUInt32BE(20)<=4000;
  }
  if(type==='image/jpeg')return bytes.subarray(0,3).toString('hex')==='ffd8ff';
  return slot==='favicon'&&bytes.subarray(0,4).toString('hex')==='00000100';
}
export async function uploadBrand(store:Store,actor:Actor,scope:string,input:z.infer<typeof brandingUpload>) {
  requireRole(actor,[]);
  await requireScope(store,scope);
  const bytes=Buffer.from(input.data,'base64');
  if(!validImage(bytes,input.type,input.slot)) throw new BadRequestException('Choose a PNG or JPEG up to 1 MB. Favicons can also use ICO.');
  const object=await writeObject('brand-'+scope,input.type,bytes);
  return store.transaction(async db=>{
    const key=id();
    await db.query('INSERT INTO brand_assets(id,scope,slot,object_key,content_type) VALUES($1,$2,$3,$4,$5)',[key,scope,input.slot,object,input.type]);
    await db.query('INSERT INTO portal_settings(scope,brand) VALUES($1,$2) ON CONFLICT(scope) DO UPDATE SET brand=portal_settings.brand||EXCLUDED.brand,updated_at=now()',
      [scope,json({[input.slot]:key})]);
    await audit(db,actor.email,'settings.brand.uploaded',input.slot,scope==='global'?null:scope);
    return {id:key};
  });
}
export async function removeBrand(store:Store,actor:Actor,scope:string,slot:z.infer<typeof slotSchema>) {
  requireRole(actor,[]);
  await requireScope(store,scope);
  await store.transaction(async db=>{
    await db.query('UPDATE portal_settings SET brand=brand-$2::text,updated_at=now() WHERE scope=$1',[scope,slot]);
    await audit(db,actor.email,'settings.brand.removed',slot,scope==='global'?null:scope);
  });
  return {ok:true};
}
