'use client';
import {usePathname} from 'next/navigation';
import {RouteSkeleton} from '../skeleton';

export default function Loading(){return <RouteSkeleton pathname={usePathname()}/>;}
