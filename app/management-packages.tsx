'use client';
import {useState} from 'react';
import {api,Badge,Empty,moduleOptions,Table,type Item} from './components';
import {base,btn,Panel,State,suffix,useLoad,type Context} from './management-ui';
import {sectorName} from '../shared/education';
export function Packages(ctx:Context){
 const result=useLoad<Item[]>(base+'packages'+suffix(ctx.country),ctx.version);
 const [draft,setDraft]=useState<Item>(),[impact,setImpact]=useState<Item>(),[error,setError]=useState(''),[busy,setBusy]=useState(false);
 const markets=ctx.data.countries.filter((c:Item)=>ctx.data.actor.memberships.some((m:Item)=>['owner','ops'].includes(m.role)&&(!m.country||m.country===c.code)));
 function start(p?:Item){setImpact(undefined);setError('');setDraft(p?{name:p.name,country:p.country,sector:p.sector,modules:p.modules,dependencies:p.dependencies,available:p.available}:
 {country:ctx.country||markets[0]?.code,sector:'k12',name:'',modules:[],dependencies:{},available:true});}
 function update(p:Item){setDraft({...draft,...p});setImpact(undefined);setError('');}
 async function save(publish:boolean){
   setBusy(true);setError('');
   try{if(publish){await api(base+'packages/publish',{...draft,confirmation:impact?.confirmation});setDraft(undefined);setImpact(undefined);ctx.reload();}
   else setImpact(await api(base+'packages/preview',draft));}
   catch(e){setError((e as Error).message);setImpact(undefined);}finally{setBusy(false);}
 }
 return <><Panel title="Published packages" action={markets.length>0&&<button className={btn} onClick={()=>start()}>New package</button>}>
 {!result.value?<State error={result.error}/>:result.value.length?<Table head={['Package','Market','Education system','Modules','Status','']}>{result.value.map(p=><tr key={p.id}><td>{p.name} · v{p.version}</td><td>{p.country}</td><td>{sectorName(p.sector)}</td><td>{p.modules.join(', ')}</td><td><Badge value={p.available?'active':'retired'}/></td><td>{markets.some((c:Item)=>c.code===p.country)&&<button className={btn} onClick={()=>start(p)}>Revise</button>}</td></tr>)}</Table>:<Empty text="No packages published for these markets."/>}</Panel>
 {draft&&<Panel title="Package revision"><form className="padded" onSubmit={e=>{e.preventDefault();void save(Boolean(impact));}}>
 <div className="form-grid"><label className="field">Package name<input required maxLength={100} value={draft.name} onChange={e=>update({name:e.target.value})}/></label>
 <label className="field">Country<select value={draft.country} onChange={e=>update({country:e.target.value})}>{markets.map((c:Item)=><option key={c.code} value={c.code}>{c.name}</option>)}</select></label>
 <label className="field">Education system<select value={draft.sector} onChange={e=>update({sector:e.target.value})}>{['k12','higher'].map(s=><option key={s} value={s}>{sectorName(s)}</option>)}</select></label>
 <label className="field">Availability<select value={draft.available?'active':'retired'} onChange={e=>update({available:e.target.value==='active'})}><option value="active">Available for new agreements</option><option value="retired">Retired for new agreements</option></select></label></div>
 <h3>Included modules</h3><div className="module-choices">{moduleOptions.map(m=><label key={m}><input type="checkbox" checked={draft.modules.includes(m)} onChange={e=>{
 const modules=e.target.checked?[...draft.modules,m]:draft.modules.filter((v:string)=>v!==m);
 update({modules,dependencies:Object.fromEntries(modules.map((v:string)=>[v,(draft.dependencies[v]||[]).filter((d:string)=>modules.includes(d))]))});}}/>{m}</label>)}</div>
 {draft.modules.length>1&&<><h3>Module dependencies</h3>{draft.modules.map((m:string)=><fieldset key={m}><legend>{m} requires</legend><div className="module-choices">{draft.modules.filter((dep:string)=>dep!==m).map((dep:string)=><label key={dep}><input type="checkbox" checked={(draft.dependencies[m]||[]).includes(dep)} onChange={e=>{
 const deps=draft.dependencies[m]||[];update({dependencies:{...draft.dependencies,[m]:e.target.checked?[...deps,dep]:deps.filter((v:string)=>v!==dep)}});}}/>{dep}</label>)}</div></fieldset>)}</>}
 {impact&&<section><h3>Impact of version {impact.version}</h3><p>{impact.schools.length} schools have existing offers or agreements covered by this preview. Their terms stay in force.</p>{impact.schools.length>0&&<ul>{impact.schools.map((s:Item)=><li key={s.id}>{s.name}</li>)}</ul>}</section>}
 {error&&<p role="alert" className="error">{error}</p>}<div className="page-actions"><button type="button" className={btn} onClick={()=>setDraft(undefined)}>Cancel</button><button className="button primary" disabled={busy}>{impact?'Publish revision':'Preview impact'}</button></div>
 </form></Panel>}</>;
}
