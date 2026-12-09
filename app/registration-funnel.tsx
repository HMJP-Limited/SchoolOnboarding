'use client';
import {useState} from 'react';
import {useLoad} from './management-ui';
import Link from './workspace-link';
import {registrationStages,type RegistrationStage} from '../shared/registration-progress';
import {StageCount} from '@schoolops/ui/records';

type Row=Record<RegistrationStage,number>&{country:string;sector:string;invite_minutes:number|null;verification_minutes:number|null;phone_minutes:number|null;prepare_minutes:number|null;review_minutes:number|null;signin_minutes:number|null};
const milestones=Object.entries(registrationStages) as [RegistrationStage,string][];
export function RegistrationFunnel({rows,market,query,drilldown}:{rows:Row[];market:string;query:string;drilldown:boolean}){
  const [sector,setSector]=useState(''),[stage,setStage]=useState<RegistrationStage>(),[offset,setOffset]=useState(0);
  const filters=new URLSearchParams(query);filters.delete('currency');
  if(sector)filters.set('sector',sector);
  if(stage)filters.set('stage',stage);
  filters.set('offset',String(offset));
  const cases=useLoad<{items:{id:string;institution:string;country:string;has_dossier:boolean}[];more:boolean}>(stage&&drilldown?'/v1/reports/registration-cases?'+filters:'');
  const cohort=rows.filter(row=>!sector||row.sector===sector);
  const count=(stage:typeof milestones[number][0])=>cohort.reduce((n,row)=>n+Number(row[stage]),0);
  const total=count('cases');
  return <section className="card report-card"><div className="card-head"><div><h2>Registration progress</h2><p>{market} · Cases opened within the selected dates.</p></div>
    <label className="field">Institution sector<select aria-label="Institution sector" value={sector} onChange={e=>{setSector(e.target.value);setOffset(0);setStage(undefined);}}>
      <option value="">All sectors</option><option value="k12">K–12 and basic education</option><option value="higher">Higher education</option><option value="unknown">Sector not recorded yet</option></select></label></div>
    {total?<div className="padded school-funnel">{milestones.map(([key,label])=><div key={key}><StageCount label={label} value={count(key)} total={total}/>{drilldown&&count(key)>0&&<button className="entry-link" aria-label={'See cases · '+label} onClick={()=>{setOffset(0);setStage(key);}}>See cases</button>}</div>)}
      {stage&&drilldown&&<section className="card padded" aria-live="polite"><h3>{registrationStages[stage]}</h3>{cases.error?<p role="alert">{cases.error}</p>:!cases.value?<p>Loading cases…</p>:<>{cases.value.items.map(c=><p key={c.id}>{c.has_dossier?<Link href={'/applications/admissions/'+c.id+'?market='+c.country}>{c.institution}</Link>:c.institution} · {c.country}</p>)}<button disabled={!offset} onClick={()=>setOffset(offset-50)}>Previous cases</button> <button disabled={!cases.value.more} onClick={()=>setOffset(offset+50)}>Next cases</button></>} <button onClick={()=>setStage(undefined)}>Close list</button></section>}
      <details><summary>Average time between milestones</summary>{cohort.map(r=><section key={r.country+r.sector}><h3>{r.country} · {r.sector}</h3><dl>{([['Request to invitation',r.invite_minutes],['Request to email verification',r.verification_minutes],['Submission to mobile verification',r.phone_minutes],['Invitation to submission',r.prepare_minutes],['Submission to approval',r.review_minutes],['Approval to first SIS sign-in',r.signin_minutes]] as const).map(([label,value])=><div key={label}><dt>{label}</dt><dd>{value==null?'Awaiting recorded milestones':value+' min'}</dd></div>)}</dl></section>)}</details>
      <small>Each count shows cases that reached that milestone. Document requirements vary by country and institution.</small></div>:<p className="padded">No registration cases match this period, country and sector.</p>}</section>;
}
