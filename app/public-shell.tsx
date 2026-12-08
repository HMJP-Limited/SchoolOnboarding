'use client';
import {useRegistrationLanguage,LanguagePicker} from './registration-language';
import {useBrand} from './branding';
import type { ReactNode } from 'react';
import Link from 'next/link';
import { ArrowUpRight, Check } from 'lucide-react';
import { Brand } from './components';

export const applicationSteps=['Country','School details','Campuses & modules','Review & submit'];

export function PublicShell({children, title='School portal', description, step, onStep,picker=true}:{
  picker?:boolean;children:ReactNode; title?:string; description?:string; step?:number; onStep?:(value:number)=>void;
}){
  const {lang,t}=useRegistrationLanguage();
  const {onboardingGuideEnabled}=useBrand();
  return <main className="entry" lang={lang}>
    <header className="entry-header">
      <Link href="/" aria-label="Portal home"><Brand/></Link>
      <nav aria-label={t("School portal")}>{picker&&<LanguagePicker/>}<Link href="/onboarding">{t("Continue my registration")}</Link><Link className="entry-signin" href="/sign-in">{t("Sign in")} <ArrowUpRight size={15}/></Link></nav>
    </header>
    <div className="entry-layout">
      <aside className="entry-cover"><div className="cover-content">
        <p className="cover-title">{t(title)}</p>
        {description&&<p className="cover-description">{t(description)}</p>}{onboardingGuideEnabled&&step!==undefined&&<Link className="wizard-guide-link" href={lang==='fr'?'/registration/guide?lang=fr':'/guide'} target="_blank" rel="noopener noreferrer">{t("Registration guide (opens in a new tab)")}</Link>}
        {step!==undefined&&<ol className="entry-steps" aria-label="Application progress">{applicationSteps.map((label,i)=><li key={label} aria-current={i===step?'step':undefined}>
          <button type="button" disabled={i>=step} onClick={()=>onStep?.(i)}>
            <span className="step-index">{i<step?<Check size={14}/>:i+1}</span>{t(label)}
          </button></li>)}</ol>}
      </div></aside>
      <div className="entry-content">{children}</div>
    </div>
  </main>;
}
