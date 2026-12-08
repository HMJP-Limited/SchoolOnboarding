import {BadRequestException,ForbiddenException,NotFoundException} from '@nestjs/common';
import {z} from 'zod';
import {one,type Database} from './db';
import {can,globalOwner,type Actor} from './policy';

export const key=z.string().trim().min(1).max(180);
export const note=z.string().trim().min(1).max(2000);
export const sector=z.enum(['k12','higher']);
export const market=z.string().regex(/^[A-Z]{2}$/);
export const ops=['owner','ops'];
export const finance=['owner','finance'];
export const service=['owner','ops','support'];
export const schoolAdmins=['school_owner','school_admin'];

export function markets(actor:Actor,roles:string[],country?:string){
  const rows=actor.memberships.filter(m=>!m.tenant_id&&roles.includes(m.role));
  if(!rows.length)throw new ForbiddenException();
  const all=rows.some(m=>!m.country),countries=rows.map(m=>m.country).filter(Boolean);
  if(country&&!all&&!countries.includes(country))throw new ForbiddenException('Country outside your access.');
  return [all,countries,country||null];
}
export const inMarkets=(column:string)=>`($1::boolean OR ${column}=ANY($2::text[])) AND ($3::text IS NULL OR ${column}=$3)`;
export function schoolAuthority(actor:Actor,tenant:string,country:string){
  return actor.memberships.some(m=>m.tenant_id===tenant&&m.country===country&&schoolAdmins.includes(m.role));
}
export async function tenantRow(db:Database,id:string,lock=false){
  const row=await one(db,'SELECT * FROM tenants WHERE id=$1'+(lock?' FOR UPDATE':''),[id]);
  if(!row)throw new NotFoundException('School not found.');
  return row;
}
export async function eligibleMember(db:Database,id:string,country:string|null,roles:string[]){
  const member=await one(db,`SELECT id,email,subject FROM effective_memberships WHERE id=$1 AND tenant_id IS NULL AND revoked_at IS NULL
   AND subject IS NOT NULL AND role=ANY($3::text[]) AND (country IS NULL OR country=$2)`,[id,country,roles]);
  if(!member)throw new BadRequestException('Select an active staff member with access to this market and role.');
  return member;
}
export function requireMarket(actor:Actor,roles:string[],country:string|null){
  if(!globalOwner(actor)&&!can(actor,roles,country||undefined))throw new ForbiddenException();
}
export async function staffOptions(db:Database,country:string|null,roles:string[]){
  return (await db.query(`SELECT DISTINCT id,email,role FROM effective_memberships WHERE tenant_id IS NULL AND revoked_at IS NULL AND subject IS NOT NULL
    AND role=ANY($2::text[]) AND (country IS NULL OR country=$1) ORDER BY email,role`,[country,roles])).rows;
}
