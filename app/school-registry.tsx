'use client';
import {Skeleton} from './skeleton';
import Link from './workspace-link';
import {useEffect,useState,type FormEvent} from 'react';
import {api,Table,type Item,currency,Empty} from './components';
import {educationSectors,sectorName,type EducationSector} from '../shared/education';
import {idFormats,geographyLabels,type IdFormat,type SchoolType} from '../shared/school-registry';

type Registry={types:SchoolType[];format:IdFormat};
const blank:SchoolType={code:'',label:'',sectors:[],active:true};
export function SchoolRegistrySettings(){
  const [data,setData]=useState<Registry>(),[selected,setSelected]=useState<IdFormat>('uuid');
  const [editing,setEditing]=useState<string|null>(null),[draft,setDraft]=useState<SchoolType>(blank);
  const [busy,setBusy]=useState(false),[error,setError]=useState(''),[message,setMessage]=useState('');
  useEffect(()=>{let live=true;api<Registry>('/v1/school-registry').then(r=>{if(live){setData(r);setSelected(r.format);}}).catch(e=>{if(live)setError(e.message);});return ()=>{live=false;};},[]);
  async function save(path:string,input:unknown,notice:string){
    setBusy(true);setError('');setMessage('');
    try{await api('/v1/school-registry/'+path,input);const r=await api<Registry>('/v1/school-registry');setData(r);setSelected(r.format);setEditing(null);setMessage(notice);}
    catch(e){setError((e as Error).message);}finally{setBusy(false);}
  }
  function edit(t?:SchoolType){setEditing(t?.code||'');setDraft(t||blank);setError('');setMessage('');}
  function saveType(event:FormEvent){
    event.preventDefault();
    if(!draft.sectors.length){setError('Choose at least one education system.');return;}
    void save('types'+(editing?'/'+editing:''),draft,'Institution type saved.');
  }
  function toggle(s:EducationSector){
    setDraft({...draft,sectors:draft.sectors.includes(s)?draft.sectors.filter(v=>v!==s):[...draft.sectors,s]});
  }
  return <div className="admin-stack"><Link href="/settings">Settings</Link><header className="page-head"><div><h1>School IDs and institution types</h1><p>Company-wide registration settings</p></div></header>
    {error&&<p role="alert" className="error">{error}</p>}{message&&<p role="status" className="notice">{message}</p>}
    {data?<><section className="card settings-panel"><div className="card-head"><div><h2>School ID format</h2><p>Approval assigns one permanent school ID. Changes apply to future approvals.</p></div></div>
      <form className="padded admin-stack" onSubmit={e=>{e.preventDefault();void save('format',{format:selected},'School ID format saved.');}}>
        <label className="field"><span>Format for new approvals</span><select value={selected} onChange={e=>setSelected(e.target.value as IdFormat)}>
          {Object.entries(idFormats).map(([key,f])=><option key={key} value={key}>{f.name}</option>)}</select></label>
        <p>Example <strong>{idFormats[selected].example}</strong></p>
        <button className="button primary" disabled={busy||selected===data.format}>Save ID format</button></form></section>
      <section className="card settings-panel"><div className="card-head"><div><h2>Institution types</h2><p>Map each type to the education systems where schools can select it.</p></div>
        <button className="button secondary" disabled={busy} onClick={()=>edit()}>Add institution type</button></div>
        {editing!==null&&<form className="padded form-grid" onSubmit={saveType}>
          <label className="field"><span>Permanent code</span><input value={draft.code} disabled={!!editing} required maxLength={10} pattern="[A-Z][A-Z0-9]{1,9}" onChange={e=>setDraft({...draft,code:e.target.value.toUpperCase()})}/></label>
          <label className="field"><span>Display name</span><input value={draft.label} required maxLength={100} onChange={e=>setDraft({...draft,label:e.target.value})}/></label>
          <fieldset className="plain-fieldset full"><legend>Education systems</legend>{educationSectors.map(s=><label className="check-field" key={s}><input type="checkbox" checked={draft.sectors.includes(s)} onChange={()=>toggle(s)}/>{sectorName(s)}</label>)}</fieldset>
          <label className="check-field full"><input type="checkbox" checked={draft.active} onChange={e=>setDraft({...draft,active:e.target.checked})}/> Available for new registrations</label>
          <div className="inline-tools full"><button className="button primary" disabled={busy}>Save institution type</button><button className="button secondary" type="button" onClick={()=>setEditing(null)}>Cancel</button></div></form>}
        <Table head={['Institution type','Code','Education systems','Status','']}>{data.types.map(t=><tr key={t.code}><td>{t.label}</td><td>{t.code}</td><td>{t.sectors.map(sectorName).join(' · ')}</td><td>{t.active?'Active':'Retired'}</td><td><button className="button secondary small" aria-label={'Edit '+t.label} onClick={()=>edit(t)}>Edit</button></td></tr>)}</Table>
      </section></>:!error&&<Skeleton kind="form" label="Loading registration settings…"/>}</div>;
}
export function GeographicReport({countries,scope}:{countries:Item[];scope:string}){
  const [market,setMarket]=useState(scope||countries[0]?.code||''),[region,setRegion]=useState('');
  const [from,setFrom]=useState(''),[to,setTo]=useState('');
  const [detail,setDetail]=useState<Item>(),[error,setError]=useState('');
  const country=scope||market;
  useEffect(()=>{
    setDetail(undefined);setError('');if(!country)return;
    const q=new URLSearchParams({country});if(region)q.set('region',region);if(from)q.set('from',from);if(to)q.set('to',to);
    let live=true;api('/v1/geographic-report?'+q).then(r=>{if(live)setDetail(r);}).catch(e=>{if(live)setError(e.message);});
    return ()=>{live=false;};
  },[country,region,from,to]);
  const totals:Record<string,bigint>={};
  for(const area of detail?.areas||[])for(const m of area.money)totals[m.currency]=(totals[m.currency]||0n)+BigInt(m.net);
  const labels=geographyLabels[country]||['Region','District'];
  return <div className="admin-stack"><Link href="/reports">Reports</Link>
    <header className="page-head"><div><h1>Schools by location</h1><p>Registered schools and financial activity by their current registered location.</p></div></header>
    <section className="card padded"><div className="form-grid">
      <label className="field"><span>Country</span><select aria-label="Report country" value={country} disabled={!!scope} onChange={e=>{setMarket(e.target.value);setRegion('');}}>{countries.map(c=><option value={c.code} key={c.code}>{c.name}</option>)}</select></label>
      <label className="field"><span>{labels[0]}</span><select aria-label={labels[0]} value={region} onChange={e=>setRegion(e.target.value)}><option value="">All areas</option>{detail?.regions.map((r:Item)=><option key={r.code} value={r.code}>{r.name}</option>)}</select></label>
      <label className="field"><span>Financial activity from</span><input type="date" max={to||undefined} value={from} onChange={e=>setFrom(e.target.value)}/></label>
      <label className="field"><span>Through</span><input type="date" min={from||undefined} value={to} onChange={e=>setTo(e.target.value)}/></label>
    </div></section>
    {error&&<p role="alert" className="error">{error}</p>}{!detail&&!error&&(country?<Skeleton kind="dashboard" label="Loading location statistics…"/>:<Empty text="No countries available."/>)}
    {detail&&<><div className="stats"><div className="stat card"><p>Registered schools</p><strong>{detail.areas.reduce((n:number,a:Item)=>n+a.schools,0)}</strong></div>
      {Object.entries(totals).map(([code,amount])=><div className="stat card" key={code}><p>Net collections · {code}</p><strong>{currency(amount.toString(),code)}</strong></div>)}</div>
      <section className="card"><div className="card-head"><div><h2>Registered schools by area</h2><p>All approved school accounts, including archived accounts.</p></div></div>
      <Table head={[region?labels[1]:labels[0],'Schools']}>{detail.areas.map((a:Item)=><tr key={a.code||'unrecorded'}><td>{!region&&a.code?<button className="entry-link" onClick={()=>setRegion(a.code)}>{a.name}</button>:a.name}</td><td>{a.schools}</td></tr>)}</Table></section>
      {detail.canFinance&&<section className="card"><div className="card-head"><div><h2>Collections by location</h2><p>Net collections are payments received less refunds and reversals. Credit notes are excluded from cash.</p></div></div>
        {detail.areas.some((a:Item)=>a.money.length)?<Table head={['Location','Currency','Invoiced','Received','Refunds and reversals','Net collections']}>{detail.areas.flatMap((a:Item)=>a.money.map((m:Item)=><tr key={(a.code||'unknown')+m.currency}><td>{a.name}</td><td>{m.currency}</td>{['billed','collected','returned','net'].map(k=><td key={k}>{currency(m[k],m.currency)}</td>)}</tr>))}</Table>:<Empty text="No billing or collection activity in this period."/>}</section>}</>}
  </div>;
}
