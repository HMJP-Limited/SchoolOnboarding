'use client';
import {useRegistrationLanguage} from './registration-language';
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
  return {loading:!!path&&result?.path!==path,rows:result?.path===path?result.rows:[],error:result?.path===path?result.error:undefined,retry:()=>setRevision(n=>n+1)};
}
export function LocationFields({country,initialRegion='',initialDistrict=''}:{country:string;initialRegion?:string;initialDistrict?:string}){
  const [region,setRegion]=useState(initialRegion),[district,setDistrict]=useState(initialDistrict);
  const {lang,t}=useRegistrationLanguage();
  const labels=geographyLabels[country],path=labels?'/v1/geography/'+country:'';
  const parents=useAreas(path),children=useAreas(path&&region?path+'/'+encodeURIComponent(region):'');
  if(!labels)return null;
  return <>
    <label className="field"><span>{t(labels[0])} *</span><select aria-busy={parents.loading} className={parents.loading?'sk-loading-select':undefined} name="regionCode" required value={region} onChange={e=>{setRegion(e.target.value);setDistrict('');}}>
      <option value="">{parents.loading?(lang==='fr'?'Chargement…':'Loading…'):t('Select')+' '+t(labels[0]).toLowerCase()}</option>{parents.rows.map(r=><option value={r.code} key={r.code}>{r.name}</option>)}</select></label>
    <label className="field"><span>{t(labels[1])} *</span><select aria-busy={children.loading} className={children.loading?'sk-loading-select':undefined} name="districtCode" required disabled={!region} value={district} onChange={e=>setDistrict(e.target.value)}>
      <option value="">{children.loading?(lang==='fr'?'Chargement…':'Loading…'):region?t('Select an area'):lang==='fr'?'Choisissez d’abord '+t(labels[0]):'Choose '+labels[0].toLowerCase()+' first'}</option>{children.rows.map(r=><option value={r.code} key={r.code}>{r.name}</option>)}</select></label>
    {(parents.error||children.error)&&<p className="error full" role="alert">{t("Location directory could not load.")} <button type="button" onClick={parents.error?parents.retry:children.retry}>{t("Retry")}</button></p>}
  </>;
}
