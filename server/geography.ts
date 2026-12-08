import {BadRequestException} from '@nestjs/common';
import {readFileSync} from 'node:fs';
import {geographyLabels} from '../shared/school-registry';

type Region={name:string;districts:Record<string,string>};
const catalog:Record<string,Record<string,Region>>=Object.fromEntries(Object.keys(geographyLabels).map(country=>
  [country,JSON.parse(readFileSync(new URL('./assets/geography/'+country+'.json',import.meta.url),'utf8'))]));
export function regions(country:string){
  return Object.entries(catalog[country]||{}).map(([code,r])=>({code,name:r.name})).sort((a,b)=>a.name.localeCompare(b.name));
}
export function districts(country:string,regionCode:string){
  const region=catalog[country]?.[regionCode];
  if(!region||!Object.hasOwn(catalog[country],regionCode))throw new BadRequestException('Choose a region in this country.');
  return Object.entries(region.districts).map(([code,name])=>({code,name}));
}
export function schoolLocation(country:string,regionCode?:string,districtCode?:string){
  if(!catalog[country]&&!regionCode&&!districtCode)return {};
  const r=regionCode&&catalog[country]?.[regionCode];
  if(!r||!r.districts||!districtCode||!Object.hasOwn(r.districts,districtCode))throw new BadRequestException('Choose the state or region and a district belonging to it.');
  return {regionCode,districtCode,regionName:r.name,districtName:r.districts[districtCode]};
}
