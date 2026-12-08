'use client';
import {useEffect,useState} from 'react';
import Link,{marketHref} from './workspace-link';
import {useRouter,useSearchParams} from 'next/navigation';
import {Empty,type Item,type ModalData} from './components';
import {Implementation,Success,SupportAccess} from './management-schools';
import {Launch,Renewals,WorkQueue} from './management-operations';
import {Packages} from './management-packages';
import type {Context} from './management-ui';
const areas=[
 {id:'work',label:'Work queue',roles:['owner','ops','support','finance'],view:WorkQueue},
 {id:'implementation',label:'Implementation',roles:['owner','ops','school_owner','school_admin'],view:Implementation},
 {id:'renewals',label:'Renewals and recovery',roles:['owner','finance'],view:Renewals},
 {id:'packages',label:'Packages',roles:['owner','ops','finance'],view:Packages},
 {id:'launch',label:'Country launches',roles:['owner','ops'],view:Launch},
 {id:'success',label:'School success',roles:['owner','ops','support'],view:Success},
 {id:'access',label:'Support access',roles:['owner','support','school_owner','school_admin'],view:SupportAccess}
];
export function ManagementPage({area,data,country,show}:{area:string;data:Item;country:string;show:(m:ModalData)=>void}){
 const visible=areas.filter(a=>data.actor.memberships.some((m:Item)=>a.roles.includes(m.role)&&(!country||!m.country||m.country===country)));
 const section=area?visible.find(a=>a.id===area):visible[0];
 const [version,setVersion]=useState(0);const query=useSearchParams(),router=useRouter();
 const refresh=()=>setVersion(v=>v+1);
 useEffect(()=>{if(section?.id!=='work')return;const timer=setInterval(()=>{if(!document.hidden)refresh();},30_000);return ()=>clearInterval(timer);},[section?.id]);
 const ctx:Context={data,country,show,version,reload:refresh,school:query.get('school')||'',
  chooseSchool:id=>router.replace(marketHref('/management/'+section?.id+(id?'?school='+encodeURIComponent(id):''),country),{scroll:false})};
 return <div className="management-page"><div className="page-head"><div><h1>{section?.label||'Management'}</h1></div></div>
 <nav className="management-nav" aria-label="Management areas">{visible.map(a=><Link key={a.id} href={'/management/'+a.id} aria-current={section?.id===a.id?'page':undefined}>{a.label}</Link>)}</nav>
 {section?<section.view key={section.id+country} {...ctx}/>:<Empty text="This area is outside your access."/>}</div>;
}
