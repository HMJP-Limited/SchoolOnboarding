import Link from 'next/link';
import { Brand } from '../components';
import { PortalGuide } from '../portal-guide';

export const metadata = {title: 'School onboarding guide | SchoolOps'};

export default function GuidePage() {
  return <main className="entry guide-public">
    <header className="entry-header"><Link href="/" aria-label="Portal home"><Brand/></Link>
      <nav aria-label="School portal"><Link href="/apply">Register a school</Link><Link href="/onboarding">Applicant sign-in</Link></nav>
    </header>
    <section className="guide-content"><h1>School onboarding guide</h1>
      <p>Follow your application from choosing a country to accepting your school owner invitation.</p>
      <PortalGuide audience="applicant"/>
    </section>
  </main>;
}
