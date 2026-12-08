import type { ReactNode } from 'react';
import { Brand } from './components';
import './auth.css';

export function AuthLayout({children}:{children:ReactNode}){
  return <main className="campus-auth">
    <div className="campus-photo"><Brand/></div>
    <section className="campus-form">{children}</section>
  </main>;
}
