'use client';
import {useEffect,useState} from 'react';
import {Skeleton} from './skeleton';
import {api,Table,type Item} from './components';

export function RegistrationMetrics({country=''}:{country?:string}){
  const [rows,set]=useState<Item[]>(),[error,setError]=useState('');
  useEffect(()=>{api<Item[]>('/v1/registrations/metrics').then(set).catch(e=>setError(e.message));},[]);
  return <section className="card"><div className="card-head"><h2>Registration conversion</h2></div>{error&&<p role="alert">{error}</p>}{!rows?(!error&&<Skeleton label="Loading registration metrics…"/>):<div className="table-wrap"><Table head={['Country','Requests','Email confirmed','Invited or started','Submitted','Approved','Overdue']}>{rows.filter(r=>!country||r.country===country).map(r=><tr key={r.country}>{['country','requests','verified','invited','submitted','approved','overdue'].map(k=><td key={k}>{r[k]}</td>)}</tr>)}</Table></div>}</section>;
}
