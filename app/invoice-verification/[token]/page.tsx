'use client';
import {Skeleton} from '../../skeleton';
import {useEffect,useState} from 'react';
import {useParams} from 'next/navigation';
import {Badge,currency,type Item} from '../../components';

export default function Verification(){
  const {token}=useParams<{token:string}>();
  const [invoice,setInvoice]=useState<Item>(),[error,setError]=useState('');
  useEffect(()=>{
    const controller=new AbortController();
    setInvoice(undefined);setError('');
    fetch('/api/v1/invoice-verification/'+encodeURIComponent(token),{cache:'no-store',signal:controller.signal})
      .then(async response=>{
        if(!response.ok)throw new Error(response.status===404?'This verification link does not match an invoice.':'Invoice verification is temporarily unavailable.');
        setInvoice(await response.json());
      }).catch(e=>{if(!controller.signal.aborted)setError(e.message);});
    return ()=>controller.abort();
  },[token]);
  return <main className="card padded" style={{maxWidth:580,margin:'8vh auto'}}>
    <small>{invoice?.issuer}</small><h1>Invoice verification</h1>
    {error?<p role="alert">{error}</p>:!invoice?<Skeleton kind="detail" label="Checking the invoice…"/>:<>
      <p>Invoice <strong>{invoice.number}</strong> <Badge value={invoice.state}/></p>
      <dl>{Object.entries({'Billed to':invoice.school,'Issue date':invoice.issued,'Due date':invoice.due,
        'Currency':invoice.currency,'Invoice amount':currency(invoice.amount,invoice.currency),'Amount applied':currency(invoice.allocated,invoice.currency),
        'Outstanding balance':currency(invoice.balance,invoice.currency)}).map(([label,value])=>
        <div className="market-row" key={label}><dt>{label}</dt><dd>{String(value)}</dd></div>)}</dl>
      <p>These figures come from the issuer’s current billing records.</p>
    </>}
  </main>;
}
