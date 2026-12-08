'use client';
import Link from 'next/link';
import {useBrand} from '../branding';
import {PortalGuide} from '../portal-guide';

export function ApplicantGuideContent(){
  const {onboardingGuideEnabled}=useBrand();
  if(onboardingGuideEnabled===undefined)return <p role="status">Loading guide…</p>;
  if(!onboardingGuideEnabled)return <><h1>Registration help</h1><p>The onboarding guide is currently disabled.</p><Link href="/apply">Start school registration</Link></>;
  return <><h1>School onboarding guide</h1><p>Follow your application from choosing a country to accepting your school owner invitation.</p><PortalGuide audience="applicant"/></>;
}
