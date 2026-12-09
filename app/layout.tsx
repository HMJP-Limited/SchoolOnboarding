import type { Metadata } from 'next';
import '@schoolops/ui/styles.css';
import './globals.css';
import './skeleton.css';
import './entry.css';
import { BrandProvider } from './branding';

export const metadata:Metadata={
  title:'SchoolOps | School operations',
  description:'School onboarding, billing, and support across your markets.',
};
export default function Layout({children}:{children:React.ReactNode}) {
  return <html lang="en" suppressHydrationWarning><body><BrandProvider>{children}</BrandProvider></body></html>;
}
