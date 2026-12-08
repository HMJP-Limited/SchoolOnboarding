'use client';
import { createContext,useCallback,useContext,useEffect,useState,type ReactNode } from 'react';
import { api,type Item } from './components';

const initial={name:'SchoolOps',accent:'#185b4e',theme:'light'};
const Branding=createContext({brandError:'',brand:initial as Item,companyName:'SchoolOps',supportEmail:'',onboardingGuideEnabled:undefined as boolean|undefined,setScope:(_scope:string)=>{},refresh:()=>{}});
export function useBrand(){return useContext(Branding);}
export function BrandProvider({children}:{children:ReactNode}){
  const [brandError,setBrandError]=useState('');
  const [scope,setScope]=useState('global');
  const [revision,setRevision]=useState(0);
  const [config,setConfig]=useState({brand:initial as Item,companyName:'SchoolOps',supportEmail:'',onboardingGuideEnabled:undefined as boolean|undefined});
  const refresh=useCallback(()=>setRevision(x=>x+1),[]);
  useEffect(()=>{
    let current=true;
    setBrandError('');
    api<typeof config>('/v1/brand?country='+scope).then(value=>{if(current)setConfig(value);}).catch(e=>{if(current)setBrandError(e.message);});
    return ()=>{current=false;};
  },[scope,revision]);
  useEffect(()=>{
    const media=window.matchMedia('(prefers-color-scheme: dark)');
    const theme=()=>{document.documentElement.dataset.theme=config.brand.theme==='dark'||config.brand.theme==='system'&&media.matches?'dark':'light';};
    theme();
    media.addEventListener('change',theme);
    document.documentElement.style.setProperty('--teal',config.brand.accent||initial.accent);
    document.title=(config.brand.name||'SchoolOps')+' | School operations';
    const old=document.querySelector<HTMLLinkElement>('link[data-schoolops-favicon]');
    if(old)old.remove();
    if(config.brand.favicon){
      const icon=document.createElement('link');icon.rel='icon';icon.href='/api/v1/brand/assets/'+config.brand.favicon;
      icon.dataset.schoolopsFavicon='true';document.head.appendChild(icon);
    }
    return ()=>media.removeEventListener('change',theme);
  },[config]);
  return <Branding.Provider value={{...config,brandError,setScope,refresh}}>{children}</Branding.Provider>;
}
