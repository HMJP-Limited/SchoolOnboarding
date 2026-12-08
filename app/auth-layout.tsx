import type { ReactNode } from 'react';
import Link from 'next/link';
import { Brand } from './components';
import './auth.css';

export function AuthLayout({children}:{children:ReactNode}){
  return <main className="campus-auth">
    <div className="campus-photo"><Brand/></div>
    <section className="campus-form">{children}<p className="auth-guide-link"><Link href="/guide">School onboarding guide</Link></p></section>
  </main>;
}
