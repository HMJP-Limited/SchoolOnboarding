'use client';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import Link from 'next/link';
import { ChevronRight, Menu, type LucideIcon } from 'lucide-react';
import { Brand } from './components';

export type WorkspaceLink={label:string;href:string;icon:LucideIcon;count?:number;divider?:boolean};
export function WorkspaceShell({home,label,links,current,title,footer,actions,children}:{
  home:string;label:string;links:WorkspaceLink[];current:string;title:string;footer?:ReactNode;actions?:ReactNode;children:ReactNode;
}){
  const [mobile,setMobile]=useState(false);
  const toggle=useRef<HTMLButtonElement>(null);
  const nav=useRef<HTMLElement>(null);
  useEffect(()=>{
    if(!mobile)return;
    nav.current?.querySelector<HTMLAnchorElement>('a[aria-current], a')?.focus();
    const close=(event:KeyboardEvent)=>{if(event.key==='Escape'){setMobile(false);toggle.current?.focus();}};
    window.addEventListener('keydown',close);
    return ()=>window.removeEventListener('keydown',close);
  },[mobile]);
  return <div className="shell">
    {mobile&&<button className="mobile-scrim" aria-label="Close navigation" onClick={()=>setMobile(false)}/>}
    <aside className={'sidebar '+(mobile?'mobile-visible':'')}>
      <Link href={home} className="logo-link" onClick={()=>setMobile(false)}><Brand/></Link>
      <div className="workspace-label">{label}</div>
      <nav ref={nav} aria-label="Main navigation" id="workspace-navigation">
        {links.map(item=><Link key={item.href} href={item.href} aria-current={current===item.href?'page':undefined}
          className={'nav-link '+(current===item.href?'selected ':'')+(item.divider?'nav-break':'')} onClick={()=>setMobile(false)}>
          <item.icon size={18} strokeWidth={1.85}/><span>{item.label}</span>{!!item.count&&<span className="nav-count">{item.count}</span>}
        </Link>)}
      </nav>
      {footer&&<div className="sidebar-foot">{footer}</div>}
    </aside>
    <div className="workspace"><header className="topbar"><div className="crumb">
      <button ref={toggle} className="icon-button mobile-toggle" aria-label="Open navigation" aria-expanded={mobile} aria-controls="workspace-navigation" onClick={()=>setMobile(!mobile)}><Menu size={21}/></button>
      <span>Workspace</span><ChevronRight size={14}/><strong>{title}</strong></div>
      <div className="top-actions">{actions}</div></header><main className="content">{children}</main></div>
  </div>;
}
