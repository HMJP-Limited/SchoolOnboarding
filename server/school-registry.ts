import {BadRequestException,ConflictException,NotFoundException} from '@nestjs/common';
import {randomInt} from 'node:crypto';
import {z} from 'zod';
import {json,one,type Database,type Row,type Store} from './db';
import {audit} from './events';
import {requireRole,type Actor} from './policy';
import {type EducationSector} from '../shared/education';
import {idFormats,type IdFormat,type SchoolType} from '../shared/school-registry';

const formatSchema=z.enum(['uuid','random8','countryYear','locationType']);
export const formatInput=z.object({format:formatSchema});
export const typeInput=z.object({
  code:z.string().regex(/^[A-Z][A-Z0-9]{1,9}$/),label:z.string().trim().min(1).max(100),
  sectors:z.array(z.enum(['k12','higher'])).min(1).max(2).refine(s=>new Set(s).size===s.length),
  active:z.boolean()
});
export async function schoolTypes(db:Database,all=false){
  return (await db.query('SELECT code,label,sectors,active FROM institution_types'+(all?'':' WHERE active')+' ORDER BY label')).rows as SchoolType[];
}
export async function registrySettings(db:Database,actor:Actor){
  requireRole(actor,[]);
  return {types:await schoolTypes(db,true),format:(await one(db,"SELECT value FROM controls WHERE key='school_id_format'"))!.value};
}
export async function setFormat(store:Store,actor:Actor,format:IdFormat){
  requireRole(actor,[]);
  return store.transaction(async db=>{
    await db.query("UPDATE controls SET value=$1 WHERE key='school_id_format'",[json(format)]);
    await audit(db,actor.email,'school.id_format_changed',idFormats[format].name);
    return {ok:true};
  });
}
export async function saveSchoolType(store:Store,actor:Actor,input:SchoolType,existing?:string){
  requireRole(actor,[]);
  if(existing&&existing!==input.code)throw new BadRequestException('The type code is permanent.');
  return store.transaction(async db=>{
    try{
      const args=[input.code,input.label,input.sectors,input.active];
      const result=await db.query(existing?
        'UPDATE institution_types SET label=$2,sectors=$3,active=$4 WHERE code=$1 RETURNING code':
        'INSERT INTO institution_types(code,label,sectors,active) VALUES($1,$2,$3,$4) RETURNING code',args);
      if(!result.rows.length)throw new NotFoundException('Institution type not found.');
    }catch(e){if((e as {code?:string}).code==='23505')throw new ConflictException('An institution type already uses this code or label.');throw e;}
    await audit(db,actor.email,'institution_type.saved',input.code+' · '+input.label+' · '+input.sectors.join(', ')+' · '+(input.active?'active':'retired'));
    return {ok:true};
  });
}
export async function resolveSchoolType(db:Database,label:string,selected?:EducationSector,code?:string,previous?:Row){
  // Preserve the classification recorded on a submission when editing another field.
  if(previous?.type===label&&previous.educationSector===selected&&(!code||code===previous.typeCode)&&selected){
    return {type:label,typeCode:previous.typeCode,educationSector:selected};
  }
  const type=code?await one(db,'SELECT * FROM institution_types WHERE code=$1 AND active FOR SHARE',[code]):
    await one(db,"SELECT * FROM institution_types WHERE lower(replace(label,'–','-'))=lower(replace($1,'–','-')) AND active FOR SHARE",[label]);
  if(!type)throw new BadRequestException('Select an active institution type.');
  if(code&&type.label!==label)throw new ConflictException('The institution type changed. Refresh and select it again.');
  const sector:EducationSector|undefined=selected||(type.sectors.length===1?type.sectors[0]:undefined);
  if(!sector)throw new BadRequestException('Select the education system for this institution.');
  if(!type.sectors.includes(sector))throw new BadRequestException('The institution type and education system must match.');
  return {type:type.label,typeCode:type.code,educationSector:sector};
}
export async function createApprovedSchool(db:Database,app:Row,tenantId:string,deployment:string|null,profile:Row,sector:EducationSector){
  const format:IdFormat=(await one(db,"SELECT value FROM controls WHERE key='school_id_format' FOR SHARE"))!.value;
  let typeCode=profile.typeCode;
  if(format==='locationType'&&!typeCode){
    typeCode=(await one(db,'SELECT code FROM institution_types WHERE lower(label)=lower($1)',[profile.type||'']))?.code||'LEGACY';
  }
  for(let attempt=0;attempt<32;attempt++){
    let code=tenantId;
    if(format==='random8')code=String(randomInt(10_000_000,100_000_000));
    if(format==='countryYear'||format==='locationType'){
      const serial=String((await one(db,"SELECT nextval('school_code_serial') AS n"))!.n).padStart(6,'0');
      code=format==='countryYear'?[app.country,new Date().getUTCFullYear(),serial].join('-'):
        [app.country,profile.regionCode||'NA',typeCode,serial].join('-');
    }
    const t=await one(db,`INSERT INTO tenants(id,country,application_id,deployment_id,name,email,status,profile,education_sector,school_code)
      VALUES($1,$2,$3,$4,$5,$6,'pending',$7,$8,$9) ON CONFLICT(school_code) DO NOTHING RETURNING *`,
      [tenantId,app.country,app.id,deployment,app.name,app.email,json({...profile,educationSector:sector}),sector,code]);
    if(t)return t;
    if(format==='uuid')break;
  }
  throw new ConflictException('Could not allocate a unique school ID. Retry approval.');
}
