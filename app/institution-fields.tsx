'use client';
import { useState } from 'react';
import { educationSectors, institutionTypes, knownSector, otherInstitutionTypes, sectorNames, type EducationSector } from '../shared/education';

export function InstitutionFields({initialSector,initialType='',onSector,allowed}:{allowed?:string[];onSector?:(v:string)=>void;initialSector?:EducationSector;initialType?:string}){
  const [sector,setSector]=useState<EducationSector|''>(initialSector||knownSector(initialType)||'');
  const [type,setType]=useState(initialType);
  const choices=sector?[...institutionTypes[sector],...otherInstitutionTypes]:[];
  return <>
    <label className="field"><span>Education system *</span><select name="educationSector" required value={sector}
      onChange={e=>{setSector(e.target.value as EducationSector|'');setType('');onSector?.(e.target.value);}}>
      <option value="">Select an education system</option>
      {educationSectors.filter(s=>!allowed||allowed.includes(s)).map(s=><option key={s} value={s}>{sectorNames[s]}</option>)}
    </select></label>
    <label className="field"><span>Institution type *</span><select name="type" required value={type} onChange={e=>setType(e.target.value)}>
      <option value="">Select an institution type</option>
      {choices.map(t=><option key={t}>{t}</option>)}
      {sector&&type&&!choices.includes(type)&&<option>{type}</option>}
    </select></label>
  </>;
}
