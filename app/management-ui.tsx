'use client';
import {Skeleton} from './skeleton';
import {useEffect,useState,type ReactNode} from 'react';
import Link from './workspace-link';
import {api,Empty,type Item,type ModalData,type Field} from './components';

export type Context={data:Item;country:string;reload:()=>void;version:number;show:(dialog:ModalData)=>void;school:string;chooseSchool:(id:string)=>void};
export function useLoad<T>(path:string,version=0){
  const [state,setState]=useState<{path:string;value?:T;error?:string}>();
  useEffect(()=>{
    let active=true;
    if(path)api<T>(path).then(value=>{if(active)setState({path,value});}).catch(e=>{if(active)setState({path,error:e.message});});
    return ()=>{active=false;};
  },[path,version]);
  return state?.path===path?state:{path,value:undefined,error:undefined};
}
export const base='/v1/management/';
export const suffix=(country:string)=>country?'?country='+encodeURIComponent(country):'';
export const btn='button secondary small';
export const choices=(values:string[])=>values.map(value=>({label:value,value}));
export const staffChoices=(staff:Item[])=>staff.map(m=>({value:m.id,label:m.email+' · '+m.role}));
export function State({error}:{error?:string}){return <Skeleton kind="table" label="Loading records…" error={error}/>;}
export function Panel({title,children,action}:{title:string;children:ReactNode;action?:ReactNode}){
 return <section className="card report-card"><div className="card-head"><h2>{title}</h2>{action}</div>{children}</section>;
}
export function edit(ctx:Context,title:string,path:string,fields:Field[],map:(values:Item)=>unknown=v=>v,description?:string){
 ctx.show(editDialog(ctx,title,path,fields,map,description));
}
export function editDialog(ctx:Context,title:string,path:string,fields:Field[],map:(values:Item)=>unknown,description?:string):ModalData{
 return {title,description,fields,submit:'Save',onSubmit:async v=>{await api(path,map(v));ctx.reload();}};
}
export function useSchoolChoices(ctx:Context,area:string){
 const result=useLoad<Item[]>(base+'schools?area='+area+(ctx.country?'&country='+ctx.country:''),ctx.version);
 const schools=result.value||[];
 const selected=ctx.school?schools.find(s=>s.id===ctx.school):schools[0];
 return {selected,schools,selector:result.error?<State error={result.error}/>:!result.value?<State/>:!schools.length?<Empty text="No eligible schools in this market."/>:
 <label className="field management-selector"><span>School</span><select value={selected?.id||''} onChange={e=>ctx.chooseSchool(e.target.value)}>{!selected&&<option value="">Select a school in this market</option>}{schools.map(s=><option key={s.id} value={s.id}>{s.name} · {s.country}</option>)}</select></label>};
}
export function metric(label:string,value:ReactNode,detail:string){return <div className="stat card" key={label}><p>{label}</p><strong>{value}</strong><small>{detail}</small></div>;}
export function linkSchool(t:Item){return <Link href={'/schools/'+encodeURIComponent(t.tenant_id||t.id)}>{t.name}</Link>;}
