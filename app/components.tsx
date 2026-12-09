'use client';
import {SchoolMark} from '@schoolops/ui/theme';
import { useEffect, useId, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { ArrowDownToLine, ArrowUpRight, Building2, ChevronRight, CircleAlert, Eye, EyeOff, Search, X } from 'lucide-react';

import {Skeleton} from './skeleton';
import { useBrand } from './branding';

export type Item=Record<string,any>;
export const moduleOptions=['Enrolments','SIS','LMS','CBT/Exams'];
export const date=(value:string|Date|undefined)=>value?new Intl.DateTimeFormat('en-GB',{day:'numeric',month:'short',year:'numeric',timeZone:'UTC'}).format(new Date(value)):'—';
export const today=()=>new Date().toISOString().slice(0,10);
export const title=(value:string)=>value.replace(/_/g,' ').replace(/^./,match=>match.toUpperCase());
export function currency(value:number|string,code:string) {
  const format=new Intl.NumberFormat('en-GB',{style:'currency',currency:code,currencyDisplay:'narrowSymbol'});
  return format.format(Number(value)/10**(format.resolvedOptions().maximumFractionDigits??2));
}
export function toMinor(value:unknown,code:string) {
  const digits=new Intl.NumberFormat('en',{style:'currency',currency:code}).resolvedOptions().maximumFractionDigits??2;
  return Math.round(Number(value)*10**digits);
}
export function siteInitials(name:string) {
  return name.split(/\s+/).slice(0,2).map(word=>word[0]).join('').toUpperCase();
}
export function flag(code:string) {
  return /^[A-Z]{2}$/.test(code)?String.fromCodePoint(...[...code].map(letter=>127397+letter.charCodeAt(0))):'🌐';
}
export function Country({code,name}:{code:string;name?:string}) {
  return <span className="country"><span aria-hidden="true">{flag(code)}</span>{name||code}</span>;
}
export function Badge({value,translate}:{value:string;translate?:(s:string)=>string}) {
  const color=['active','paid','allocated','ready','approved','open','resolved','applied','accepted','delivered'].includes(value)?'green':
    ['pending','partial','trialing','grace','needs_info','high','pilot','reported','offered','in_progress'].includes(value)?'amber':
    ['suspended','expired','failed','exception','urgent','rejected','reversed'].includes(value)?'red':'neutral';
  const label:Record<string,string>={needs_info:'Needs information',submitted:'Awaiting review',unverified:'Verification pending',trialing:'Trial',grace:'In grace period'};
  return <span className={'badge '+color}><span/>{translate?translate(label[value]||title(value)):label[value]||title(value)}</span>;
}
export function Avatar({name,country}:{name:string;country?:string}) {
  return <span className={'avatar '+(country==='GH'?'lavender':'mint')}>{siteInitials(name)}</span>;
}
export function Brand() {
  const {brand,school}=useBrand();
  if(school)return <SchoolMark name={school.name} light={school.light} dark={school.dark}/>;
  const source=(key:string)=>'/api/v1/brand/assets/'+key;
  if(brand.wordmark)return <span className="brand"><img className="brand-wordmark" src={source(brand.wordmark)} alt={brand.name}/></span>;
  return <span className="brand">
    {brand.logoLight||brand.logoDark?<span className="brand-images">
      <img className="brand-light" src={source(brand.logoLight||brand.logoDark)} alt=""/>
      <img className="brand-dark" src={source(brand.logoDark||brand.logoLight)} alt=""/>
    </span>:<span className="brand-icon"><Building2 size={20} strokeWidth={2}/></span>}
    <span>{brand.name==='SchoolOps'?<>School<span>Ops</span></>:brand.name}</span>
  </span>;
}
export function Empty({text='Nothing to show yet.'}:{text?:string}) {
  return <div className="empty"><CircleAlert size={20}/><p>{text}</p></div>;
}
export function SearchField({value,onChange,placeholder='Search…'}:{value:string;onChange:(value:string)=>void;placeholder?:string}) {
  return <label className="search"><Search size={16}/><input aria-label={placeholder} value={value} onChange={event=>onChange(event.target.value)} placeholder={placeholder}/>{value&&<button className="icon-button" onClick={()=>onChange('')} aria-label="Clear search"><X size={15}/></button>}</label>;
}
export function Table({head,children,compact}:{head:string[];children:ReactNode;compact?:string}) {
  return <div className={compact?'table-wrap compact-'+compact:'table-wrap'}><table><thead><tr>{head.map((value,index)=><th key={index}>{value}</th>)}</tr></thead><tbody>{children}</tbody></table></div>;
}
export function Go({label,onClick}:{label:string;onClick:()=>void}) {
  return <button type="button" className="icon-button go" aria-label={label} onClick={onClick}><ChevronRight size={17}/></button>;
}
export function LinkButton({children,onClick}:{children:ReactNode;onClick:()=>void}) {
  return <button type="button" className="link-button" onClick={onClick}>{children}<ArrowUpRight size={14}/></button>;
}
export function download(name:string,rows:(string|number)[][]) {
  const csv=rows.map(row=>row.map(value=>{
    const raw=String(value);
    const protectedValue=/^[=+\-@\t\r]/.test(raw)?"'"+raw:raw;
    return '"'+protectedValue.replaceAll('"','""')+'"';
  }).join(',')).join('\r\n');
  const object=URL.createObjectURL(new Blob([csv],{type:'text/csv;charset=utf-8'}));
  const link=document.createElement('a');
  link.href=object;link.download=name;link.click();
  setTimeout(()=>URL.revokeObjectURL(object),500);
}
export function Export({onClick}:{onClick:()=>void}) {
  return <button className="button secondary" onClick={onClick}><ArrowDownToLine size={16}/>Export CSV</button>;
}
export type Field={name:string;label:string;type?:string;value?:string|number|boolean; options?:{value:string;label:string}[]; required?:boolean;hint?:string; full?:boolean};
export type ModalData={title:string;ready?:Promise<ModalData>;description?:string;submit?:string;detailFields?:string[];fields?:Field[];detail?:ReactNode;cancel?:string;onSubmit?:(values:Record<string,any>)=>Promise<void>};
export function loadingDialog(title:string,read:()=>Promise<ModalData>):ModalData {
  return {title,cancel:'Close',detail:<Skeleton kind="detail" label={'Loading '+title+'…'}/>,
    ready:read().catch((e:Error)=>({title,cancel:'Close',detail:<p className="error" role="alert">{e.message}</p>}))};
}
export function Modal({data:initial,onClose}:{data:ModalData;onClose:()=>void}) {
  const titleId=useId();
  const [resolved,setResolved]=useState<{source:ModalData;data:ModalData}>();
  useEffect(()=>{
    let current=true;
    initial.ready?.then(data=>{if(current)setResolved({source:initial,data});});
    return ()=>{current=false;};
  },[initial]);
  const data=resolved?.source===initial?resolved.data:initial;
  const dialog=useRef<HTMLDialogElement>(null);
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState('');
  useEffect(()=>{const trigger=document.activeElement;const node=dialog.current;node?.showModal();return ()=>{node?.close();if(trigger instanceof HTMLElement&&trigger.isConnected)trigger.focus();};},[]);
  async function submit(event:FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if(!data.onSubmit) {onClose();return;}
    const values=new FormData(event.currentTarget);
    const parsed=Object.fromEntries((data.fields||[]).map(f=>[
      f.name,f.type==='checkbox'?values.has(f.name):f.type==='number'?values.get(f.name)===''?undefined:Number(values.get(f.name)):String(values.get(f.name)??''),
    ]));
    for(const key of data.detailFields||[])parsed[key]=String(values.get(key)||'');
    setBusy(true);setError('');
    try {await data.onSubmit(parsed);onClose();}
    catch(e){setError(e instanceof Error?e.message:'Could not save your changes.');}
    finally{setBusy(false);}
  }
  return <dialog aria-labelledby={titleId} ref={dialog} className="dialog" onCancel={onClose} onClick={event=>{if(event.target===dialog.current)onClose();}}>
    <div className="dialog-inner"><div className="dialog-head"><div><h2 id={titleId}>{data.title}</h2>{data.description&&<p>{data.description}</p>}</div><button className="icon-button" type="button" onClick={onClose} aria-label="Close"><X size={20}/></button></div>
      <form onSubmit={submit}>{data.detail}
        {!!data.fields?.length&&<div className="form-grid">{data.fields.map(field=><Control key={field.name} field={field}/>)}</div>}
        {error&&<p className="error" role="alert"><CircleAlert size={16}/>{error}</p>}
        <div className="dialog-actions"><button type="button" className="button secondary" onClick={onClose}>{data.cancel||'Cancel'}</button>{data.onSubmit&&<button className="button primary" disabled={busy}>{busy?'Saving…':data.submit||'Save changes'}</button>}</div>
      </form>
    </div>
  </dialog>;
}
export function Control({field:f}:{field:Field}) {
  const label=useId(),hint=label+'-hint';
  const accessibility={'aria-labelledby':label,'aria-describedby':f.hint?hint:undefined};
  const [revealed,setRevealed]=useState(false);
  if(f.type==='password') {
    const inputId=label+'-input';
    const Icon=revealed?EyeOff:Eye;
    return <div className={'field '+(f.full?'full':'')}>
      <label id={label} htmlFor={inputId}>{f.label}{f.required&&<span className="required" aria-hidden="true"> *</span>}</label>
      <div className="secret-input"><input {...accessibility} id={inputId} type={revealed?'text':'password'}
        name={f.name} defaultValue={String(f.value??'')} required={f.required} autoComplete="off" spellCheck={false} autoCapitalize="none"/>
        <button type="button" aria-label={(revealed?'Hide ':'Show ')+f.label} aria-controls={inputId}
          onClick={()=>setRevealed(value=>!value)}><Icon size={17} aria-hidden="true"/></button>
      </div>{f.hint&&<small id={hint}>{f.hint}</small>}
    </div>;
  }
  return <label className={'field '+(f.full?'full ':'')+(f.type==='checkbox'?'check ':'')}>{f.type==='checkbox'?<>
    <input {...accessibility} name={f.name} type="checkbox" defaultChecked={Boolean(f.value)} required={f.required}/><span id={label}>{f.label}</span>
  </>:<><span id={label}>{f.label}{f.required&&<span className="required" aria-hidden="true"> *</span>}</span>{f.options?
    <select {...accessibility} name={f.name} defaultValue={String(f.value??f.options[0]?.value??'')} required={f.required}>{f.options.map(o=><option key={o.value} value={o.value}>{o.label}</option>)}</select>:
    f.type==='textarea'?<textarea {...accessibility} name={f.name} defaultValue={String(f.value??'')} required={f.required} rows={3}/>:
    <input {...accessibility} name={f.name} type={f.type||'text'} step={f.type==='number'?'any':undefined} defaultValue={String(f.value??'')} required={f.required}/>}</>}
    {f.hint&&<small id={hint}>{f.hint}</small>}
  </label>;
}
export async function api<T=Item>(path:string,body?:unknown):Promise<T> {
  const response=await fetch('/api'+path,{cache:'no-store',credentials:'same-origin',...(body===undefined?{}:{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body)})});
  const value=await response.json().catch(()=>({}));
  if(!response.ok) throw Object.assign(new Error(typeof value.message==='string'?value.message:'Unable to complete this request.'),{status:response.status});
  return value;
}
