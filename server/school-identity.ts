import {BadRequestException,NotFoundException} from '@nestjs/common';
import {z} from 'zod';
import {schoolLogoSlots} from '../shared/school-identity';
import {one,json,id,type Database,type Store,type Row} from './db';
import {audit,changed} from './events';
import {writeObject,deleteObject} from './files';
import {validImage} from './settings';
import {requireRole,type Actor} from './policy';

type Slot=keyof typeof schoolLogoSlots;
const slot=z.enum(Object.keys(schoolLogoSlots) as [Slot,...Slot[]]);
const blank=z.literal('');
const email=z.email().max(254).or(blank);
const phone=z.string().regex(/^\+[1-9]\d{6,14}$/,'Use an international number beginning with +.').or(blank);
export const appearanceInput=z.object({accent:z.string().regex(/^#[0-9a-f]{6}$/i).optional(),mode:z.enum(['light','dark','system']).optional(),font:z.enum(['sans','serif']).optional()}).strict();
export const communityInput=z.object({email,phone,admissionsEmail:email,whatsapp:phone,
  website:z.url({protocol:/^https?$/}).max(500).or(blank),address:z.string().trim().max(500),hours:z.string().trim().max(250)});
export const logoInput=z.union([z.object({slot,remove:z.literal(true)}).strict(),
  z.object({slot,type:z.enum(['image/png','image/jpeg','image/x-icon']),data:z.string().min(1).max(1_450_000)}).strict()]);
const editors=['ops','school_owner','school_admin'];
async function editable(db:Database,actor:Actor,tenantId:string){
  const tenant=await one(db,'SELECT id,country,status FROM tenants WHERE id=$1 FOR UPDATE',[tenantId]);
  if(!tenant)throw new NotFoundException('School not found.');
  requireRole(actor,editors,tenant.country,tenant.id);
  if(tenant.status==='archived')throw new BadRequestException('This school is archived.');
  return tenant;
}
export async function schoolIdentity(db:Database,tenant:Row){
  const {rows}=await db.query('SELECT slot,id FROM school_logos WHERE tenant_id=$1 ORDER BY slot',[tenant.id]);
  return {appearance:tenant.profile?.appearance||{},contacts:tenant.profile?.communityContacts||{},logos:Object.fromEntries(rows.map(r=>[r.slot,'/api/v1/school-logos/'+r.id]))};
}
export async function saveAppearance(store:Store,actor:Actor,tenantId:string,appearance:z.infer<typeof appearanceInput>){
  return store.transaction(async db=>{
    const tenant=await editable(db,actor,tenantId);
    await db.query("UPDATE tenants SET profile=profile||$2::jsonb WHERE id=$1",[tenantId,json({appearance})]);
    await changed(db,tenantId,'tenant.brand.changed');
    await audit(db,actor.email,'school.appearance.updated','School portal appearance updated',tenant.country,tenantId);
    return {ok:true};
  });
}
export async function saveCommunity(store:Store,actor:Actor,tenantId:string,input:z.infer<typeof communityInput>){
  return store.transaction(async db=>{
    const tenant=await editable(db,actor,tenantId);
    await db.query("UPDATE tenants SET profile=profile||$2::jsonb WHERE id=$1",[tenantId,json({communityContacts:input})]);
    await changed(db,tenantId,'tenant.contacts.changed');
    await audit(db,actor.email,'school.contacts.updated','Family and student enquiries',tenant.country,tenantId);
    return {ok:true};
  });
}
export async function changeSchoolLogo(store:Store,actor:Actor,tenantId:string,input:z.infer<typeof logoInput>){
  let uploaded:string|undefined;
  let oldKey:string|undefined;
  try{
    await store.transaction(async db=>{
      const tenant=await editable(db,actor,tenantId);
      const old=await one(db,'SELECT object_key FROM school_logos WHERE tenant_id=$1 AND slot=$2',[tenantId,input.slot]);
      oldKey=old?.object_key;
      if('remove' in input){
        if(!old)return;
        await db.query('DELETE FROM school_logos WHERE tenant_id=$1 AND slot=$2',[tenantId,input.slot]);
      }else{
        const bytes=Buffer.from(input.data,'base64');
        if(!validImage(bytes,input.type,input.slot))throw new BadRequestException('Choose a PNG or JPEG up to 1 MB, or ICO for the favicon.');
        uploaded=await writeObject('school-'+tenantId,input.type,bytes);
        await db.query(`INSERT INTO school_logos(tenant_id,slot,id,object_key,content_type) VALUES($1,$2,$3,$4,$5)
          ON CONFLICT(tenant_id,slot) DO UPDATE SET id=EXCLUDED.id,object_key=EXCLUDED.object_key,content_type=EXCLUDED.content_type`,
          [tenantId,input.slot,id(),uploaded,input.type]);
      }
      await changed(db,tenantId,'tenant.brand.changed');
      await audit(db,actor.email,'school.logo.'+('remove' in input?'removed':'uploaded'),input.slot,tenant.country,tenantId);
    });
  }catch(e){
    if(uploaded&&!await one(store,'SELECT id FROM school_logos WHERE object_key=$1',[uploaded]))await deleteObject(uploaded);
    throw e;
  }
  if(oldKey)await deleteObject(oldKey).catch(()=>console.warn('Superseded school logo storage cleanup pending.'));
  return {ok:true};
}
