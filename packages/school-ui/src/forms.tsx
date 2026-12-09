'use client';
import {useId,useSyncExternalStore,type InputHTMLAttributes} from 'react';
import {Field} from '@astryxdesign/core/Field';
import {Step,Stepper} from '@astryxdesign/core/Stepper';

type InputProps=Omit<InputHTMLAttributes<HTMLInputElement>,'onChange'>;
export function SchoolField({label,onChange,id,...props}:InputProps & {label:string;onChange:(value:string)=>void}){
  const generated=useId();
  const inputId=id||generated;
  return <Field label={label} inputID={inputId}><input {...props} id={inputId} className="school-input" onChange={event=>onChange(event.currentTarget.value)}/></Field>;
}

const phoneQuery='(max-width:780px)';
function subscribe(listener:()=>void){
  const query=window.matchMedia(phoneQuery);
  query.addEventListener('change',listener);
  return ()=>query.removeEventListener('change',listener);
}
export function SchoolSteps({labels,current,label,onBack}:{labels:string[];current:number;label:string;onBack:(step:number)=>void}){
  const narrow=useSyncExternalStore(subscribe,()=>window.matchMedia(phoneQuery).matches,()=>false);
  return <div className="school-steps"><Stepper orientation={narrow?'horizontal':'vertical'} activeStep={current} label={label} onStepClick={current>0?i=>{if(i<current)onBack(i);}:undefined}>
    {labels.map((name,i)=><Step key={i} step={i} label={name} isDisabled={current>0&&i>current}/>)}
  </Stepper></div>;
}
