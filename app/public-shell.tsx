'use client';
import {useBrand} from './branding';
import type { ReactNode } from 'react';
import Link from 'next/link';
import { ArrowUpRight, Check } from 'lucide-react';
import { Brand } from './components';

export const applicationSteps=['Country','School details','Campuses & modules','Review & submit'];

export function PublicShell({children, title='School portal', description, step, onStep}:{
  children:ReactNode; title?:string; description?:string; step?:number; onStep?:(value:number)=>void;
}){
  const {onboardingGuideEnabled}=useBrand();
  return <main className="entry">
    <header className="entry-header">
      <Link href="/" aria-label="Portal home"><Brand/></Link>
      <nav aria-label="School portal"><Link href="/onboarding">My application</Link><Link className="entry-signin" href="/sign-in">Sign in <ArrowUpRight size={15}/></Link></nav>
    </header>
    <div className="entry-layout">
      <aside className="entry-cover"><div className="cover-content">
        <p className="cover-title">{title}</p>
        {description&&<p className="cover-description">{description}</p>}{onboardingGuideEnabled&&step!==undefined&&<Link className="wizard-guide-link" href="/guide" target="_blank" rel="noopener noreferrer">Registration guide (opens in a new tab)</Link>}
        {step!==undefined&&<ol className="entry-steps" aria-label="Application progress">{applicationSteps.map((label,i)=><li key={label} aria-current={i===step?'step':undefined}>
          <button type="button" disabled={i>=step} onClick={()=>onStep?.(i)}>
            <span className="step-index">{i<step?<Check size={14}/>:i+1}</span>{label}
          </button></li>)}</ol>}
      </div></aside>
      <div className="entry-content">{children}</div>
    </div>
  </main>;
}
