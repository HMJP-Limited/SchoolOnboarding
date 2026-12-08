import { Suspense } from 'react';
import Portal from '../portal';
import {RouteSkeleton} from '../skeleton';

export default async function Page({params}:{params:Promise<{route?:string[]}>}){
  const {route=[]}=await params;
  return <Suspense fallback={<RouteSkeleton pathname={'/'+route.join('/')}/>}><Portal/></Suspense>;
}
