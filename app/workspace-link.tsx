'use client';
import NextLink from 'next/link';
import {createContext,useContext,type ComponentProps} from 'react';
import {useSearchParams} from 'next/navigation';

export const MarketContext=createContext('');
export function marketHref(href:string,market:string){
  if(!market||!/^\/(?:$|\?|management|applications|schools|billing|support|countries|payment-routing|settlements|hosting|integrations|webhooks|reports|staff|settings|help|profile)/.test(href))return href;
  const url=new URL(href,'https://workspace.invalid');
  if(!url.searchParams.has('market'))url.searchParams.set('market',market);
  return url.pathname+url.search+url.hash;
}
export default function WorkspaceLink({href,...props}:ComponentProps<typeof NextLink>){
  const market=useContext(MarketContext);
  return <NextLink {...props} href={typeof href==='string'?marketHref(href,market):href}/>;
}
export function useFilter(name:string,fallback:string){
  const query=useSearchParams();
  function set(value:string){
    const url=new URL(window.location.href);
    if(value===fallback)url.searchParams.delete(name);else url.searchParams.set(name,value);
    window.history.pushState(null,'',url.pathname+url.search+url.hash);
  }
  return [query.get(name)||fallback,set] as const;
}
