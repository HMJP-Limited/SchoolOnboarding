import Link from 'next/link';
import { Brand } from '../components';
import { ApplicantGuideContent } from './guide-content';

export const metadata = {title: 'School onboarding guide | SchoolOps'};

export default function GuidePage() {
  return <main className="entry guide-public">
    <header className="entry-header"><Link href="/" aria-label="Portal home"><Brand/></Link>
      <nav aria-label="School portal"><Link href="/apply">Register a school</Link><Link href="/onboarding">Applicant sign-in</Link></nav>
    </header>
    <section className="guide-content"><ApplicantGuideContent/>
    </section>
  </main>;
}
