'use client';
import {Skeleton} from '../skeleton';
import Link from 'next/link';
import {useBrand} from '../branding';
import {PortalGuide} from '../portal-guide';

export function ApplicantGuideContent(){
  const {onboardingGuideEnabled,brandError,refresh}=useBrand();
  if(onboardingGuideEnabled===undefined&&brandError)return <><p role="alert">{brandError}</p><button className="button secondary" onClick={refresh}>Retry</button></>;
  if(onboardingGuideEnabled===undefined)return <Skeleton kind="detail" label="Loading guide…"/>;
  if(!onboardingGuideEnabled)return <><h1>Registration help</h1><p>The onboarding guide is currently disabled.</p><Link href="/apply">Start school registration</Link></>;
  return <><h1>School onboarding guide</h1><p>Follow your application from choosing a country to accepting your school owner invitation.</p><PortalGuide audience="applicant"/></>;
}
