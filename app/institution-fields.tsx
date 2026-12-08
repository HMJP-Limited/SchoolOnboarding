'use client';
import {useRegistrationLanguage} from './registration-language';
import { useState } from 'react';
import { educationSectors, knownSector, sectorNames, type EducationSector } from '../shared/education';

import type {SchoolType} from '../shared/school-registry';

export function InstitutionFields({types,initialSector,initialType='',initialCode,preserveHistorical=false,onSector,allowed}:{types:SchoolType[];initialCode?:string;preserveHistorical?:boolean;allowed?:string[];onSector?:(v:string)=>void;initialSector?:EducationSector;initialType?:string}){
  const {t}=useRegistrationLanguage();
  const [sector,setSector]=useState<EducationSector|''>(initialSector||knownSector(initialType)||'');
  const [type,setType]=useState(()=>{
    if(preserveHistorical)return initialType;
    const available=types?.find(row=>(initialCode?row.code===initialCode:row.label===initialType)&&sector&&row.sectors.includes(sector));
    return available?.label||'';
  });
  const options=sector?(types||[]).filter(row=>row.sectors.includes(sector)):[];
  const choices=options.map(row=>row.label);
  return <>
    <input type="hidden" name="typeCode" value={options.find(r=>r.label===type)?.code||(type===initialType?initialCode:undefined)||''}/>
    <label className="field"><span>{t("Education system *")}</span><select name="educationSector" required value={sector}
      onChange={e=>{setSector(e.target.value as EducationSector|'');setType('');onSector?.(e.target.value);}}>
      <option value="">{t("Select an education system")}</option>
      {educationSectors.filter(s=>!allowed||allowed.includes(s)).map(s=><option key={s} value={s}>{t(sectorNames[s])}</option>)}
    </select></label>
    <label className="field"><span>{t("Institution type *")}</span><select name="type" required value={type} onChange={e=>setType(e.target.value)}>
      <option value="">{t("Select an institution type")}</option>
      {choices.map(label=><option key={label} value={label}>{t(label)}</option>)}
      {sector&&type&&!choices.includes(type)&&<option>{type}</option>}
    </select></label>
  </>;
}
