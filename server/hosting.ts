import { BadRequestException, ConflictException, NotFoundException } from '@nestjs/common';
import { z } from 'zod';
import { demo,id,one,type Store,type Database,type Row } from './db';
import { credentialValue,storeCredential } from './credentials';
import { allowedHost } from './operations';
import { educationSectors } from '../shared/education';
import {ensurePlan} from './school-management';
import {resolveSchoolType} from './school-registry';
import { audit,changed,job } from './events';
import { anyOperator,digest,globalOwner,requireRole,secretRef,type Actor } from './policy';

const text=z.string().trim().min(1).max(150);
const optionalUrl=z.union([z.url(),z.literal('')]).default('');
const optionalRef=z.string().regex(secretRef).or(z.literal('')).default('');
export const hostingRegionSchema=z.object({
  code:z.string().trim().regex(/^[a-z][a-z0-9-]{1,47}$/),name:text,provider:text,location:text,
  state:z.enum(['active','maintenance','retired']),notes:z.string().trim().max(1200).default(''),
});
export const placementSchema=z.object({
  educationSector:z.enum(educationSectors).default('k12'),regionId:text,label:text,portalUrl:optionalUrl,webhookUrl:z.union([z.url(),z.literal('')]).optional(),
  credentialRef:optionalRef,signingRef:optionalRef,signingSecret:z.string().min(32).max(2000).or(z.literal('')).default(''),
  previewToken:z.string().regex(/^[0-9a-f]{64}$/).optional(),confirmSwitch:z.boolean().default(false),disableLegacy:z.boolean().default(false),
});
function safeDeployment(row:Row,owner:boolean):Row {
  const {credential_ref,signing_ref,webhook_previous_ref,...safe}=row;
  return {...safe,credentialRef:owner&&!credential_ref?.startsWith('VAULT_')?credential_ref||'':'',
    signingRef:owner&&!signing_ref?.startsWith('VAULT_')?signing_ref||'':'',
    hasLegacyCredential:Boolean(credential_ref),hasSigningSecret:Boolean(signing_ref)};
}
export function operatorScope(actor:Actor) {
  if(!anyOperator(actor))requireRole(actor,[]);
  const rows=actor.memberships.filter(m=>!m.tenant_id);
  return {owner:globalOwner(actor),global:rows.some(m=>!m.country),countries:[...new Set(rows.map(m=>m.country).filter(Boolean))]};
}
export async function hostingCatalog(db:Database,actor:Actor) {
  const scope=operatorScope(actor);
  const [regions,countries,placements]=await Promise.all([
    db.query(`SELECT r.* FROM hosting_regions r WHERE $1::boolean OR EXISTS (
      SELECT 1 FROM deployments d WHERE d.hosting_region_id=r.id AND d.country=ANY($2::text[])) ORDER BY r.name,r.code`,[scope.global,scope.countries]),
    db.query('SELECT code,name,state FROM countries WHERE $1::boolean OR code=ANY($2::text[]) ORDER BY name',[scope.global,scope.countries]),
    db.query(`SELECT d.*,r.name AS region_name,r.state AS region_state,
      (SELECT COUNT(*)::int FROM tenants t WHERE t.deployment_id=d.id AND t.status<>'archived') AS schools
      FROM deployments d LEFT JOIN hosting_regions r ON r.id=d.hosting_region_id
      WHERE $1::boolean OR d.country=ANY($2::text[]) ORDER BY d.country`,[scope.global,scope.countries]),
  ]);
  return {regions:regions.rows,countries:countries.rows,placements:placements.rows.map(row=>safeDeployment(row,scope.owner))};
}
export async function saveRegion(store:Store,actor:Actor,input:z.infer<typeof hostingRegionSchema>,key?:string) {
  requireRole(actor,[]);
  return store.transaction(async db=>{
    const existing=key?await one(db,'SELECT * FROM hosting_regions WHERE id=$1 FOR UPDATE',[key]):undefined;
    if(key&&!existing)throw new NotFoundException('Hosting region not found.');
    if(existing&&existing.code!==input.code)throw new ConflictException('The region code is permanent.');
    if(input.state==='retired'&&existing&&await one(db,'SELECT id FROM deployments WHERE hosting_region_id=$1 LIMIT 1',[key]))throw new ConflictException('Reassign the countries in this region before retiring it.');
    const result=await db.query(`INSERT INTO hosting_regions(id,code,name,provider,location,state,notes) VALUES($1,$2,$3,$4,$5,$6,$7)
      ON CONFLICT(id) DO UPDATE SET name=EXCLUDED.name,provider=EXCLUDED.provider,location=EXCLUDED.location,
      state=EXCLUDED.state,notes=EXCLUDED.notes,updated_at=now() RETURNING *`,
      [existing?.id||id(),input.code,input.name,input.provider,input.location,input.state,input.notes]);
    await audit(db,actor.email,'hosting.region.saved',input.code+' · '+input.state);
    return result.rows[0];
  });
}
type PlacementInput=z.infer<typeof placementSchema>;
async function placementPlan(db:Database,country:string,input:PlacementInput,lock:'FOR UPDATE'|'FOR SHARE'){
  if(input.signingSecret&&input.signingRef)throw new BadRequestException('Use a signing secret or an environment reference.');
  if(input.portalUrl&&new URL(input.portalUrl).protocol!=='https:')throw new BadRequestException('Use an HTTPS school management portal URL.');
  if(input.webhookUrl&&!allowedHost(input.webhookUrl))throw new BadRequestException('Use an approved integration webhook host.');
  if(!await one(db,`SELECT code FROM countries WHERE code=$1 ${lock}`,[country]))throw new NotFoundException('Country not found.');
  const sector=input.educationSector;
  const current=await one(db,`SELECT * FROM deployments WHERE country=$1 AND education_sector=$2 ${lock}`,[country,sector]);
  const webhookUrl=input.webhookUrl??current?.webhook_url??'';
  const region=await one(db,`SELECT * FROM hosting_regions WHERE id=$1 ${lock}`,[input.regionId]);
  if(!region)throw new NotFoundException('Hosting region not found.');
  if(region.state==='retired'||region.state!=='active'&&current?.hosting_region_id!==region.id)throw new ConflictException('Choose an active region for a new assignment.');
  const routeChanged=Boolean(current&&(current.hosting_region_id!==region.id||(current.portal_url||'')!==input.portalUrl||(current.webhook_url||'')!==webhookUrl));
  const movingDestination=Boolean(current&&(current.portal_url||current.webhook_url)&&(
    current.hosting_region_id!==region.id||current.portal_url&&current.portal_url!==input.portalUrl||
    current.webhook_url&&current.webhook_url!==webhookUrl));
  if(sector==='higher'&&input.credentialRef)throw new BadRequestException('Use scoped service credentials for higher education.');
  const schools=(await db.query(`SELECT id,name,school_code,profile->>'type' AS institution_type,deployment_id FROM tenants
    WHERE country=$1 AND education_sector=$2 AND status<>'archived' ORDER BY id`,[country,sector])).rows;
  const affected=schools.filter(t=>!t.deployment_id||routeChanged);
  const credentials=(await db.query('SELECT id,scopes FROM deployment_credentials WHERE deployment_id=$1 AND revoked_at IS NULL AND expires_at>now() ORDER BY id',[current?.id||null])).rows;
  const scoped=credentials.some(c=>c.scopes.includes('tenant:read'))&&!movingDestination;
  const legacyRef=movingDestination||input.disableLegacy?'':input.credentialRef||current?.credential_ref;
  const warnings:string[]=[];
  if(!input.portalUrl)warnings.push('School portal URL is missing.');
  if(!scoped&&!await credentialValue(db,legacyRef))warnings.push('A tenant read credential is needed at the destination.');
  if(webhookUrl&&!input.signingSecret&&!await credentialValue(db,input.signingRef||current?.signing_ref))warnings.push('Webhook signing credential is missing.');
  const from=current?{region:current.region,portal:current.portal_url,webhook:current.webhook_url}:null;
  const to={region:region.name,portal:input.portalUrl,webhook:webhookUrl};
  const previewToken=digest(JSON.stringify([country,sector,current?.configured_at,from,to,input.regionId,input.label,input.disableLegacy,input.credentialRef,input.signingRef,input.signingSecret,affected.map(s=>s.id),credentials.map(c=>c.id),warnings]));
  return {sector,current,webhookUrl,region,routeChanged,movingDestination,schools,
    impact:{country,sector,from,to,affected,warnings,revokedCredentials:movingDestination?credentials.length:0,previewToken}};
}
export async function previewPlacement(store:Store,actor:Actor,country:string,input:PlacementInput){
  requireRole(actor,[]);
  return store.transaction(async db=>(await placementPlan(db,country,input,'FOR SHARE')).impact);
}
export async function savePlacement(store:Store,actor:Actor,country:string,input:PlacementInput){
  requireRole(actor,[]);
  return store.transaction(async db=>{
    const {sector,current,webhookUrl,region,routeChanged,movingDestination,schools,impact}=await placementPlan(db,country,input,'FOR UPDATE');
    if(input.previewToken&&input.previewToken!==impact.previewToken)throw new ConflictException('The placement changed. Preview the current impact before saving.');
    if(routeChanged&&schools.length&&!input.confirmSwitch)throw new ConflictException('Confirm the routing change for the schools already assigned to this country.');
    const credential=movingDestination||input.disableLegacy?'':input.credentialRef||current?.credential_ref||'';
    const signing=input.signingSecret?await storeCredential(db,input.signingSecret):input.signingRef||current?.signing_ref||'';
    if(webhookUrl&&!demo&&!await credentialValue(db,signing))throw new BadRequestException('Configure a webhook signing secret before enabling delivery.');
    const key=current?.id||country.toLowerCase()+(sector==='k12'?'-sms':'-higher');
    const result=await db.query(`INSERT INTO deployments(id,country,label,region,portal_url,webhook_url,credential_ref,signing_ref,hosting_region_id,education_sector,configured_at)
      VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,now()) ON CONFLICT(country,education_sector) DO UPDATE SET label=EXCLUDED.label,region=EXCLUDED.region,
      portal_url=EXCLUDED.portal_url,webhook_url=EXCLUDED.webhook_url,credential_ref=EXCLUDED.credential_ref,signing_ref=EXCLUDED.signing_ref,
      webhook_revision=deployments.webhook_revision+CASE WHEN deployments.webhook_url IS DISTINCT FROM EXCLUDED.webhook_url OR deployments.signing_ref IS DISTINCT FROM EXCLUDED.signing_ref THEN 1 ELSE 0 END,
      webhook_previous_ref=CASE WHEN deployments.webhook_url IS NOT DISTINCT FROM EXCLUDED.webhook_url THEN deployments.webhook_previous_ref END,
      webhook_previous_until=CASE WHEN deployments.webhook_url IS NOT DISTINCT FROM EXCLUDED.webhook_url THEN deployments.webhook_previous_until END,
      hosting_region_id=EXCLUDED.hosting_region_id,configured_at=now() RETURNING *`,
      [key,country,input.label,region.name,input.portalUrl||null,webhookUrl||null,credential,signing,region.id,sector]);
    const linked=await db.query(`UPDATE tenants SET deployment_id=$2 WHERE country=$1 AND education_sector=$3 AND deployment_id IS NULL AND status<>'archived' RETURNING id`,[country,key,sector]);
    const touched=routeChanged?(await db.query("SELECT id FROM tenants WHERE deployment_id=$1 AND status<>'archived' ORDER BY id FOR UPDATE",[key])).rows:linked.rows;
    for(const item of touched){
      await db.query("UPDATE grants SET readiness='pending',provision_revision=0 WHERE tenant_id=$1",[item.id]);
      await changed(db,item.id,'tenant.placement.changed');
    }
    if(movingDestination){
      await db.query("UPDATE deployment_credentials SET revoked_at=now() WHERE deployment_id=$1 AND revoked_at IS NULL",[key]);
    }
    await audit(db,actor.email,'hosting.country.routed',region.name+' · '+input.label,country);
    return safeDeployment(result.rows[0],true);
  });
}

export const classificationSchema=z.object({
  educationSector:z.enum(educationSectors),type:text,reason:z.string().trim().min(3).max(500),
  expectedRevision:z.number().int().positive(),
});
export async function classifyTenant(store:Store,actor:Actor,tenantId:string,input:z.infer<typeof classificationSchema>){
  return store.transaction(async db=>{
    const initial=await one(db,'SELECT country FROM tenants WHERE id=$1',[tenantId]);
    if(!initial)throw new NotFoundException('School not found.');
    requireRole(actor,['ops'],initial.country);
    await db.query('SELECT code FROM countries WHERE code=$1 FOR SHARE',[initial.country]);
    const tenant=(await one(db,'SELECT * FROM tenants WHERE id=$1 FOR UPDATE',[tenantId]))!;
    if(tenant.revision!==input.expectedRevision)throw new ConflictException('The school changed. Refresh before updating its routing.');
    if(tenant.status==='archived')throw new ConflictException('This school is archived.');
    const classification=await resolveSchoolType(db,input.type,input.educationSector,undefined,{...tenant.profile,educationSector:tenant.education_sector});
    const sector=classification.educationSector;
    const placement=await one(db,'SELECT id FROM deployments WHERE country=$1 AND education_sector=$2',[tenant.country,sector]);
    const destination=placement?.id||null;
    if(tenant.education_sector===sector&&tenant.profile.type===input.type&&tenant.deployment_id===destination)return {ok:true};
    if(tenant.deployment_id!==destination){
      await db.query("UPDATE grants SET readiness='pending',provision_revision=0 WHERE tenant_id=$1",[tenantId]);
      if(tenant.deployment_id)await job(db,'webhook','removed:'+tenantId+':'+(tenant.revision+1),{
        id:id(),type:'tenant.placement.removed',at:new Date().toISOString(),country:tenant.country,tenantId,
        deploymentId:tenant.deployment_id,educationSector:tenant.education_sector,revision:tenant.revision+1,
      },tenant.country);
    }
    await db.query('UPDATE tenants SET deployment_id=$2,education_sector=$3,profile=profile||$4::jsonb WHERE id=$1',
      [tenantId,destination,sector,JSON.stringify(classification)]);
    if(tenant.education_sector!==sector){
      await db.query('UPDATE implementation_steps SET archived_at=now() WHERE tenant_id=$1 AND archived_at IS NULL',[tenantId]);
      await ensurePlan(db,{...tenant,education_sector:sector});
    }
    await changed(db,tenantId,'tenant.placement.changed');
    await audit(db,actor.email,'school.classified',(tenant.education_sector||'Unclassified')+' → '+sector+' · '+input.reason,tenant.country,tenantId);
    return {ok:true};
  });
}
