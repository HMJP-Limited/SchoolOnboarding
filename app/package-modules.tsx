'use client';
import {useRegistrationLanguage} from './registration-language';
import {useState} from 'react';
import {moduleOptions,type Item} from './components';

export function PackageModules({packages,sector,initial}:{packages:Item[];sector:string;initial:string[]}){
  const {t}=useRegistrationLanguage();
  const options=packages.filter(p=>p.sector===sector);
  const live=options.filter(p=>p.available);
  const [choice,setChoice]=useState('');
  const selected=live.find(p=>p.id===choice)||live.find(p=>initial.length&&initial.every(m=>p.modules.includes(m)))||live[0];
  if(options.length&&!selected)return <p>{t("Registration modules are currently unavailable for this education system.")}</p>;
  return <>{selected&&<label className="field">{t("Module package")}<select value={selected.id} onChange={e=>setChoice(e.target.value)}>{live.map(p=><option key={p.id} value={p.id}>{p.name}</option>)}</select></label>}
  <div className="module-choices" key={selected?.id||'legacy'}>{(selected?.modules||moduleOptions).map((m:string)=><label key={m}><input type="checkbox" name="modules" value={m} defaultChecked={initial.includes(m)}/>{m}
    {selected?.dependencies[m]?.length?' (requires '+selected.dependencies[m].join(', ')+')':''}</label>)}</div></>;
}
