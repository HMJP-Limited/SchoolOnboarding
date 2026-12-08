'use client';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import Link from './workspace-link';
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
    const close=(event:KeyboardEvent)=>{
      if(event.key==='Escape'){setMobile(false);requestAnimationFrame(()=>toggle.current?.focus());}
      if(event.key!=='Tab')return;
      const controls=Array.from(nav.current?.closest('aside')?.querySelectorAll<HTMLElement>('a[href],button:not(:disabled)')||[]);
      if(event.shiftKey&&document.activeElement===controls[0]){event.preventDefault();controls.at(-1)?.focus();}
      if(!event.shiftKey&&document.activeElement===controls.at(-1)){event.preventDefault();controls[0]?.focus();}
    };
    const wide=matchMedia('(min-width: 651px)');
    const resize=()=>{if(wide.matches)setMobile(false);};
    wide.addEventListener('change',resize);
    window.addEventListener('keydown',close);
    return ()=>{window.removeEventListener('keydown',close);wide.removeEventListener('change',resize);};
  },[mobile]);
  return <div className="shell">
    {mobile&&<button className="mobile-scrim" tabIndex={-1} aria-label="Close navigation" onClick={()=>setMobile(false)}/>}
    <aside role={mobile?'dialog':undefined} aria-modal={mobile||undefined} aria-label={mobile?label:undefined} className={'sidebar '+(mobile?'mobile-visible':'')}>
      <Link href={home} className="logo-link" onClick={()=>setMobile(false)}><Brand/></Link>
      {mobile&&<button type="button" className="button secondary" onClick={()=>{setMobile(false);requestAnimationFrame(()=>toggle.current?.focus());}}>Close navigation</button>}<div className="workspace-label">{label}</div>
      <nav ref={nav} aria-label="Main navigation" id="workspace-navigation">
        {links.map(item=><Link key={item.href} href={item.href} aria-current={current===item.href?'page':undefined}
          className={'nav-link '+(current===item.href?'selected ':'')+(item.divider?'nav-break':'')} onClick={()=>setMobile(false)}>
          <item.icon size={18} strokeWidth={1.85}/><span>{item.label}</span>{!!item.count&&<span className="nav-count">{item.count}</span>}
        </Link>)}
      </nav>
      {footer&&<div className="sidebar-foot">{footer}</div>}
    </aside>
    <div className="workspace" inert={mobile}><header className="topbar"><div className="crumb">
      <button ref={toggle} className="icon-button mobile-toggle" aria-label="Open navigation" aria-expanded={mobile} aria-controls="workspace-navigation" onClick={()=>setMobile(!mobile)}><Menu size={21}/></button>
      <span>Workspace</span><ChevronRight size={14}/><strong>{title}</strong></div>
      <div className="top-actions">{actions}</div></header><main className="content">{children}</main></div>
  </div>;
}
