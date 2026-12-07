import { Suspense } from 'react';
import Portal from '../portal';
export default function Page() {
  return <Suspense fallback={<main className="loading"><span className="spinner"/>Loading SchoolOps…</main>}><Portal/></Suspense>;
}
