'use client';
import { createContext,useCallback,useContext,useEffect,useState,type ReactNode } from 'react';
import {SchoolTheme,type ColorMode} from '@schoolops/ui/theme';
import { api,type Item } from './components';

const initial={name:'SchoolOps',accent:'#185b4e',theme:'light',font:'sans'};
export type SchoolBrand={name:string;country:string;accent?:string;mode?:ColorMode;font?:string;light?:string;dark?:string;favicon?:string};
const Branding=createContext({brandError:'',brand:initial as Item,companyName:'SchoolOps',supportEmail:'',onboardingGuideEnabled:undefined as boolean|undefined,school:undefined as SchoolBrand|undefined,setSchool:(_value:SchoolBrand|undefined)=>{},setScope:(_scope:string)=>{},refresh:()=>{}});
export function useBrand(){return useContext(Branding);}
export function BrandProvider({children}:{children:ReactNode}){
  const [school,setSchool]=useState<SchoolBrand>();
  const [brandError,setBrandError]=useState('');
  const [scope,setScope]=useState('global');
  const [revision,setRevision]=useState(0);
  const [config,setConfig]=useState({brand:initial as Item,companyName:'SchoolOps',supportEmail:'',onboardingGuideEnabled:undefined as boolean|undefined});
  const refresh=useCallback(()=>setRevision(x=>x+1),[]);
  const brandCountry=school?.country||scope;
  useEffect(()=>{
    let current=true;
    setBrandError('');
    api<typeof config>('/v1/brand?country='+brandCountry).then(value=>{if(current)setConfig(value);}).catch(e=>{if(current)setBrandError(e.message);});
    return ()=>{current=false;};
  },[brandCountry,revision]);
  const mode=school?.mode||config.brand.theme||'light',accent=school?.accent||config.brand.accent||initial.accent;
  useEffect(()=>{
    const media=window.matchMedia('(prefers-color-scheme: dark)');
    const theme=()=>{document.documentElement.dataset.theme=mode==='dark'||mode==='system'&&media.matches?'dark':'light';};
    theme();
    media.addEventListener('change',theme);
    document.documentElement.style.setProperty('--teal',accent);
    document.title=(school?.name||config.brand.name||'SchoolOps')+' | School operations';
    const old=document.querySelector<HTMLLinkElement>('link[data-schoolops-favicon]');
    if(old)old.remove();
    if(school?.favicon||config.brand.favicon){
      const icon=document.createElement('link');icon.rel='icon';icon.href=school?.favicon||'/api/v1/brand/assets/'+config.brand.favicon;
      icon.dataset.schoolopsFavicon='true';document.head.appendChild(icon);
    }
    return ()=>media.removeEventListener('change',theme);
  },[config,scope,mode,accent,school]);
  return <Branding.Provider value={{...config,school,setSchool,brandError,setScope,refresh}}><SchoolTheme accent={accent} mode={mode} font={school?.font||config.brand.font}>{children}</SchoolTheme></Branding.Provider>;
}
