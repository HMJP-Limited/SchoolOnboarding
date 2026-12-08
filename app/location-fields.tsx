'use client';
import {useState,useEffect} from 'react';
import {api} from './components';
import {geographyLabels} from '../shared/school-registry';
type Area={code:string;name:string};
function useAreas(path:string){
  const [result,setResult]=useState<{path:string;rows:Area[];error?:string}>();
  const [revision,setRevision]=useState(0);
  useEffect(()=>{if(!path)return;let active=true;
    api<Area[]>(path).then(rows=>{if(active)setResult({path,rows});}).catch(e=>{if(active)setResult({path,rows:[],error:e.message});});
    return ()=>{active=false;};
  },[path,revision]);
  return {rows:result?.path===path?result.rows:[],error:result?.path===path?result.error:undefined,retry:()=>setRevision(n=>n+1)};
}
export function LocationFields({country,initialRegion='',initialDistrict=''}:{country:string;initialRegion?:string;initialDistrict?:string}){
  const [region,setRegion]=useState(initialRegion),[district,setDistrict]=useState(initialDistrict);
  const labels=geographyLabels[country],path=labels?'/v1/geography/'+country:'';
  const parents=useAreas(path),children=useAreas(path&&region?path+'/'+encodeURIComponent(region):'');
  if(!labels)return null;
  return <>
    <label className="field"><span>{labels[0]} *</span><select name="regionCode" required value={region} onChange={e=>{setRegion(e.target.value);setDistrict('');}}>
      <option value="">Select {country==='NG'?'a state or the FCT':'a region'}</option>{parents.rows.map(r=><option value={r.code} key={r.code}>{r.name}</option>)}</select></label>
    <label className="field"><span>{labels[1]} *</span><select name="districtCode" required disabled={!region} value={district} onChange={e=>setDistrict(e.target.value)}>
      <option value="">{region?'Select an area':'Choose '+(country==='NG'?'a state':'a region')+' first'}</option>{children.rows.map(r=><option value={r.code} key={r.code}>{r.name}</option>)}</select></label>
    {(parents.error||children.error)&&<p className="error full" role="alert">Location directory could not load. <button type="button" onClick={parents.error?parents.retry:children.retry}>Retry</button></p>}
  </>;
}
