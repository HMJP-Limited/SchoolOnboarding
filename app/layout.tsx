import type { Metadata } from 'next';
import './globals.css';

export const metadata:Metadata={
  title:'SchoolOps | School operations',
  description:'School onboarding, billing, and support across your markets.',
};
export default function Layout({children}:{children:React.ReactNode}) {
  return <html lang="en"><body>{children}</body></html>;
}
