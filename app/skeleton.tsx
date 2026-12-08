import type {ReactNode} from 'react';

type Shape = 'dashboard' | 'metrics' | 'table' | 'form' | 'detail' | 'thread' | 'cards' | 'field';
type Props = {kind?: Shape; label?: string; error?: string};

function Bar({size='medium'}:{size?:string}){
  return <span className={'sk-bar sk-'+size}/>;
}
function Lines(){return <div className="sk-lines"><Bar size="long"/><Bar/></div>;}
function Rows(){return <div className="sk-rows">{[0,1,2,3,4].map(i=><div className="sk-row" key={i}><span className="sk-record"><Bar size="avatar"/><Lines/></span><Bar/><Bar size="pill"/></div>)}</div>;}
function Metrics(){return <div className="sk-metrics">{[0,1,2,3].map(i=><div className="sk-box sk-stack" key={i}><Bar size="pill"/><Bar size="number"/><Bar/></div>)}</div>;}
function Fields(){return <div className="sk-fields">{[0,1,2,3].map(i=><div className="sk-stack" key={i}><Bar/><Bar size="input"/></div>)}</div>;}
function Blocks({kind}:{kind:Shape}){
  switch(kind){
    case 'field': return <Bar size="input"/>;
    case 'table': return <Rows/>;
    case 'metrics': return <Metrics/>;
    case 'dashboard': return <div className="sk-stack"><Metrics/><div className="sk-split"><div className="sk-box"><Lines/><Rows/></div><div className="sk-box"><Bar size="title"/><Rows/></div></div></div>;
    case 'form': return <div className="sk-box sk-stack"><Lines/><Fields/><Bar size="button"/></div>;
    case 'thread': return <div className="sk-split"><div className="sk-box sk-stack"><Lines/><div className="sk-message"><Lines/></div><div className="sk-message"><Lines/></div><Bar size="input"/></div><div className="sk-box sk-stack"><Bar size="title"/><Lines/><Lines/></div></div>;
    case 'cards': return <div className="sk-cards">{[0,1,2,3].map(i=><div key={i} className="sk-box sk-stack"><Bar size="avatar"/><Lines/><Bar size="button"/></div>)}</div>;
    case 'detail': return <div className="sk-box sk-stack"><div className="sk-record"><Bar size="avatar"/><Lines/></div><hr/><Lines/><Lines/><Lines/></div>;
  }
}

function Pending({label,children}:{label:string;children:ReactNode}){
  return <div className="sk-pending"><span className="sk-sr" role="status">{label}</span><div aria-busy="true"><div aria-hidden="true">{children}</div></div></div>;
}
export function Skeleton({kind='table',label='Loading content…',error}:Props){
  return error?<p className="error" role="alert">{error}</p>:<Pending label={label}><Blocks kind={kind}/></Pending>;
}

export function routeShape(pathname:string):Shape {
  const [,section,child,tab]=pathname.split('/');
  if(tab==='team'||child==='access'||child==='mcp')return 'table';
  if(!section||section==='reports')return 'dashboard';
  if(section==='support'&&child&&child!=='routing'||section==='onboarding'&&child==='messages')return 'thread';
  if(section==='profile'||section==='settings'||section==='apply'||section==='onboarding'&&['register','details','account','security','verification'].includes(child||''))return 'form';
  if(section==='onboarding'||section==='registration'||section==='staff'&&child||section==='schools'&&child&&child!=='team')return 'detail';
  if(['hosting','countries','integrations','webhooks','payment-routing'].includes(section))return child&&child!=='deliveries'?'form':section==='webhooks'?'table':'cards';
  return 'table';
}
export function RouteSkeleton({pathname,label='Loading page…'}:{pathname:string;label?:string}){
  const [,section]=pathname.split('/');
  const auth=['sign-in','verify','invite','application-update'].includes(section);
  const entry=['apply','application-status','registration','checkout-return','checkout-interswitch','guide'].includes(section);
  const heading=<div className="sk-page-title"><Bar size="heading"/><Bar size="subtitle"/></div>;
  const tools=<div className="sk-top-tools"><Bar size="button"/><Bar size="avatar"/></div>;
  const shape=routeShape(pathname);
  return <Pending label={label}>{auth?<div className="sk-auth"><div className="sk-cover"/><div className="sk-auth-form">{heading}<Blocks kind="form"/></div></div>
    :entry?<div className="sk-entry"><div className="entry-header"><Bar size="wordmark"/>{tools}</div><div className="sk-entry-body"><div className="sk-cover"/><div>{heading}<Blocks kind={section==='registration'||section==='guide'?'detail':'form'}/></div></div></div>
    :section==='invoice-verification'?<div className="sk-invoice"><Blocks kind="detail"/></div>
    :<div className="shell"><div className="sidebar sk-nav"><Bar size="wordmark"/><Bar/>{Array.from({length:9},(_,i)=><div className="sk-nav-item" key={i}><Bar size="nav-icon"/><Bar size={i%3===1?'short':'medium'}/></div>)}</div><div className="workspace"><div className="topbar"><Bar size="crumb"/>{tools}</div><div className="content">{heading}<Blocks kind={shape}/></div></div></div>}</Pending>;
}
