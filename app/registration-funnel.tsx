'use client';
import {useState} from 'react';
import {StageCount} from '@schoolops/ui/records';

type Row={country:string;sector:string;cases:number;verified:number;evidence:number;submitted:number;approved:number};
const milestones=[['cases','Registrations started'],['verified','Email verified'],['evidence','Documents supplied'],['submitted','Application submitted'],['approved','School approved']] as const;
export function RegistrationFunnel({rows,market}:{rows:Row[];market:string}){
  const [sector,setSector]=useState('');
  const cohort=rows.filter(row=>!sector||row.sector===sector);
  const count=(stage:typeof milestones[number][0])=>cohort.reduce((n,row)=>n+Number(row[stage]),0);
  const total=count('cases');
  return <section className="card report-card"><div className="card-head"><div><h2>Registration progress</h2><p>{market} · Cases opened within the selected dates.</p></div>
    <label className="field">Institution sector<select aria-label="Institution sector" value={sector} onChange={e=>setSector(e.target.value)}>
      <option value="">All sectors</option><option value="k12">K–12 and basic education</option><option value="higher">Higher education</option><option value="unknown">Sector not recorded yet</option></select></label></div>
    {total?<div className="padded school-funnel">{milestones.map(([key,label])=><StageCount key={key} label={label} value={count(key)} total={total}/>)}
      <small>Each count shows cases that reached that milestone. Document requirements vary by country and institution.</small></div>:<p className="padded">No registration cases match this period, country and sector.</p>}</section>;
}
