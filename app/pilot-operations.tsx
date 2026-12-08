'use client';

import {Skeleton} from './skeleton';
import { useEffect,useState,type FormEvent } from 'react';
import Link from './workspace-link';
import { api,Badge,Control,currency,date,Empty,Table,type Item,type ModalData } from './components';

const groups=['General','Billing','Onboarding','Technical'];
const heading=['payout','reference','date','currency','gross','fees'];
const columns=heading.join(',');
function statement(value:string) {
  const lines=value.trim().replace(/^\uFEFF/,'').split(/\r?\n/).filter(line=>line.trim());
  const delimiter=lines[0]?.includes('\t')?'\t':',';
  if(lines.shift()?.trim()!==heading.join(delimiter))throw new Error('Use the six headings shown above, in order.');
  if(!lines.length||lines.length>300)throw new Error('Include between 1 and 300 statement rows.');
  return lines.map((line,index)=>{
    const fields=line.split(delimiter).map(cell=>cell.trim());
    const [payout,reference,date,currency,gross,fees]=fields;
    if(fields.length!==6||!payout||!reference||!/^\d+$/.test(gross)||!/^\d+$/.test(fees)||!/^\d{4}-\d{2}-\d{2}$/.test(date)||!(/^[A-Z]{3}$/.test(currency))) {
      throw new Error('Check statement line '+(index+2)+'. Supply plain references, an ISO date, a currency code, and whole minor units.');
    }
    return {payout,reference,date,currency,gross:Number(gross),fees:Number(fees)};
  });
}

export function Settlements({data,show,scope}:{scope:string;data:Item;show:(modal:ModalData)=>void}) {
  const markets:Item[]=data.countries.filter((market:Item)=>data.actor.memberships.some((m:Item)=>!m.tenant_id&&['owner','finance'].includes(m.role)&&(!m.country||m.country===market.code)));
  const defaults=markets[0]?.code||'';
  const [country,setCountry]=useState(scope);
  const [source,setSource]=useState('bank');
  const [selectedCurrency,setSelectedCurrency]=useState('');
  const [items,setItems]=useState<Item>();
  const [tab,setTab]=useState<'settlements'|'exceptions'>('settlements');
  const [error,setError]=useState('');
  const [notice,setNotice]=useState('');
  const [busy,setBusy]=useState(false);
  const [revision,setRevision]=useState(0);
  const market=markets.find(c=>c.code===(country||defaults));
  useEffect(()=>{
    if(!market)return;
    let current=true;
    const query=new URLSearchParams({country:market.code,...(selectedCurrency?{currency:selectedCurrency}:{})});
    api('/v1/settlements?'+query).then(rows=>{if(current)setItems({...rows,country:market.code});}).catch(e=>{if(current)setError(e.message);});
    return()=>{current=false;};
  },[market?.code,revision,selectedCurrency]);
  async function upload(event:FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if(!market)return;
    const form=event.currentTarget;
    const values=new FormData(form);
    setError('');setNotice('');setBusy(true);
    try {
      const file=values.get('file') as File;
      if(file?.size>250_000)throw new Error('Choose a statement up to 250 KB.');
      const rows=statement(file?.size?await file.text():String(values.get('statement')||''));
      const result=await api('/v1/settlements/import',{country:market.code,source,rows});
      setNotice(result.imported+' imported · '+result.duplicates+' already recorded');
      form.reset();setSource('bank');setRevision(x=>x+1);
    }catch(e){setError((e as Error).message);}finally{setBusy(false);}
  }
  function review(row:Item){
    show({title:'Review settlement exception',description:row.transaction_reference,submit:'Record review',
      fields:[{name:'note',label:'Reconciliation note',type:'textarea',required:true}],onSubmit:async values=>{
        await api('/v1/settlements/'+row.id+'/review',values);
        setRevision(x=>x+1);
      }});
  }
  if(!market)return <Empty text="Finance access is required to view settlements."/>;
  const listing=items?.country===market.code?items:undefined;
  const accountLabel=(id:string)=>id==='bank'?'Bank transfer':listing?.accounts.find((a:Item)=>a.id===id)?.label||'Legacy route';
  return <>
    <Link href="/billing" className="back">Billing</Link>
    <div className="page-head"><div><h1>Settlement reconciliation</h1><p>Match merchant and bank statement lines with recorded payments.</p></div></div>
    {error&&<p className="error" role="alert">{error}</p>}{notice&&<p className="notice" role="status">{notice}</p>}
    <section className="card admin-panel"><div className="card-head"><h2>Import statement</h2></div>
      <form className="form-grid" onSubmit={upload}>
        <label className="field"><span>Country</span><select aria-label="Country" value={market.code} onChange={e=>{setCountry(e.target.value);setSource('bank');setSelectedCurrency('');setError('');}}>
          {markets.map(m=><option key={m.code} value={m.code}>{m.name}</option>)}</select></label>
        <label className="field"><span>Merchant account or bank</span><select aria-label="Merchant account or bank" value={source} onChange={e=>setSource(e.target.value)}>
          <option value="bank">Bank transfers</option>{listing?.accounts.map((a:Item)=><option key={a.id} value={a.id}>{a.label} · {a.provider}</option>)}
        </select></label>
        <label className="field full"><span>Statement file</span><input type="file" name="file" accept=".csv,.tsv,text/csv,text/tab-separated-values"/>
          <small>Use {columns}. Amounts are in minor units. Each row is one transaction.</small></label>
        <Control field={{name:'statement',label:'Or paste statement rows with headings',type:'textarea',full:true}}/>
        <div className="dialog-actions full"><button disabled={busy} className="button primary">{busy?'Importing…':'Import statement'}</button></div>
      </form>
    </section>
    <section className="card admin-panel">
      <div className="table-tools">
        <label className="scope-control"><span>Currency</span><select value={selectedCurrency} onChange={e=>setSelectedCurrency(e.target.value)}>
          <option value="">All currencies</option>{market.config.currencies.map((code:string)=><option key={code}>{code}</option>)}</select></label>
      </div>
      <div className="tabs"><button className={'tab '+(tab==='settlements'?'selected':'')} onClick={()=>setTab('settlements')}>Statement matches</button>
        <button className={'tab '+(tab==='exceptions'?'selected':'')} onClick={()=>setTab('exceptions')}>Payment exceptions</button></div>
      {tab==='settlements'?(listing?.rows.length?<Table head={['Payout / date','Transaction','Source','Gross','Fees','Net','Invoice','Match','']}>
        {listing.rows.map((row:Item)=><tr key={row.id}><td><strong>{row.payout_reference}</strong><br/>{date(row.settled_on)}</td><td className="wrap">{row.transaction_reference}</td>
          <td>{accountLabel(row.source)}</td><td>{currency(row.gross,row.currency)}</td><td>{currency(row.fees,row.currency)}</td><td>{currency(row.net,row.currency)}</td>
          <td>{row.invoice_number||'—'}</td><td><Badge value={row.state}/>{row.review_note&&<p className="subtle">{row.review_note}</p>}</td>
          <td>{!['matched','reviewed'].includes(row.state)&&<button className="button secondary small" onClick={()=>review(row)}>Review</button>}</td></tr>)}</Table>:listing?<Empty text="No statements match this view."/>:!error&&<Skeleton label="Loading statement matches…"/>)
        :(listing?.exceptions.length?<Table head={['Invoice','Reference','Merchant','Amount','State','Created']}>
          {listing.exceptions.map((row:Item)=><tr key={row.id}><td>{row.invoice_number}</td><td>{row.reference}</td><td>{row.account_id?accountLabel(row.account_id):row.provider}</td>
            <td>{currency(row.amount,row.currency)}</td><td><Badge value={row.state}/></td><td>{date(row.created_at)}</td></tr>)}</Table>:listing?<Empty text="No pending or failed payment attempts match this view."/>:!error&&<Skeleton label="Loading payment exceptions…"/>)}
    </section>
  </>;
}
export function SupportRouting({data,show}:{data:Item;show:(modal:ModalData)=>void}) {
  const [rules,setRules]=useState<Item[]>();
  const [error,setError]=useState('');
  const [revision,setRevision]=useState(0);
  const markets:Item[]=data.countries.filter((country:Item)=>data.actor.memberships.some((m:Item)=>!m.tenant_id&&['owner','ops','support'].includes(m.role)&&(!m.country||m.country===country.code)));
  useEffect(()=>{api<Item[]>('/v1/support-rules').then(setRules).catch(e=>setError(e.message));},[revision]);
  function configure(market:Item,team:string,rule?:Item) {
    show({title:'Edit support routing',description:market.name+' · '+team,submit:'Save rule',fields:[
      {name:'owner',label:'Assigned support operator',type:'email',value:rule?.owner||'',hint:'Leave blank to keep new tickets unassigned.'},
      {name:'minutes',label:'Warning before deadline (minutes)',type:'number',value:rule?.warn_minutes??60,required:true,hint:'Use zero to disable advance warnings for this team.'},
    ],onSubmit:async values=>{
      await api('/v1/support-rules',{country:market.code,team,owner:values.owner,minutes:values.minutes});
      setRevision(x=>x+1);
    }});
  }
  return <>
    <Link href="/support" className="back">Support</Link>
    <div className="page-head"><div><h1>Support routing and alerts</h1><p>Assign new tickets by country and team. Set how early staff are warned about response and resolution deadlines.</p></div></div>
    {error&&<p className="error" role="alert">{error}</p>}
    {!rules&&!error&&<Skeleton label="Loading support rules…"/>}{rules&&<section className="card admin-panel"><Table head={['Country','Team','Assignee','Advance warning','']}>
      {markets.flatMap(market=>groups.map(team=>{
        const rule=rules.find(r=>r.country===market.code&&r.team===team);
        return <tr key={market.code+team}><td>{market.name}</td><td>{team}</td><td>{rule?.owner||'Unassigned'}</td>
          <td>{rule?.warn_minutes===0?'Off':(rule?.warn_minutes??60)+' minutes'}</td>
          <td><button className="button secondary small" onClick={()=>configure(market,team,rule)}>Edit</button></td></tr>;
      }))}
    </Table></section>}
  </>;
}
export function HealthCard() {
  const [health,setHealth]=useState<Item>();
  useEffect(()=>{
    let current=true;
    const read=()=>api('/v1/system-health').then(value=>{if(current)setHealth(value);}).catch(()=>{if(current)setHealth({status:'unavailable'});});
    void read();const timer=setInterval(()=>void read(),15000);
    return()=>{current=false;clearInterval(timer);};
  },[]);
  return health?<section className="card admin-panel"><div className="card-head"><h2>Service health</h2><Badge value={health.status}/></div>
    {health.database&&<div className="detail-grid padded"><p>Database <strong>{health.database}</strong></p><p>Worker heartbeat <strong>{health.workerAt?new Date(health.workerAt).toLocaleString():'Waiting'}</strong></p>
      <p>Scheduler heartbeat <strong>{health.schedulerAt?new Date(health.schedulerAt).toLocaleString():'Waiting'}</strong></p>
      <p>Failed jobs <strong>{health.failedJobs}</strong></p><p>Delayed jobs <strong>{health.delayedJobs}</strong></p></div>}
  </section>:<Skeleton kind="metrics" label="Loading service health…"/>;
}
