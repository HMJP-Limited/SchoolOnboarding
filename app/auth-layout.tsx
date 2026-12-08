'use client';
import {LanguagePicker,useRegistrationLanguage} from './registration-language';
import {useBrand} from './branding';
import type { ReactNode } from 'react';
import Link from 'next/link';
import { Brand } from './components';
import './auth.css';

export function AuthLayout({children,picker=true}:{children:ReactNode;picker?:boolean}){
  const {lang,t}=useRegistrationLanguage();
  const {onboardingGuideEnabled}=useBrand();
  return <main className="campus-auth" lang={lang}>
    <div className="campus-photo"><Brand/></div>
    <section className="campus-form">{picker&&<LanguagePicker/>}{children}{onboardingGuideEnabled&&<p className="auth-guide-link"><Link href={lang==='fr'?'/registration/guide?lang=fr':'/guide'}>{t('School onboarding guide')}</Link></p>}</section>
  </main>;
}
