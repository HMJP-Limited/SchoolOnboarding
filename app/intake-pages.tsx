'use client';
import {Skeleton} from './skeleton';
import Link from './workspace-link';
import {useEffect,useState,type FormEvent} from 'react';
import {api,Empty,type Item} from './components';
import {sectorName} from '../shared/education';
import {encodeDocument} from './document-upload';

type DocumentRule={label:string;expires:boolean};
type Requirements={questions:string[];documents:DocumentRule[]};
type RulesForm={rules:Requirements;revision:number;published:{version:number;rules:Requirements}};

export function RequirementsPage({country,sector,owner}:{country:string;sector:string;owner:boolean}){
  const path='/v1/intake-rules/'+encodeURIComponent(country)+'/'+encodeURIComponent(sector);
  const [form,setForm]=useState<RulesForm>();
  const [questions,setQuestions]=useState('');
  const [documents,setDocuments]=useState<DocumentRule[]>([]);
  const [confirmed,setConfirmed]=useState(false);
  const [message,setMessage]=useState('');
  const [error,setError]=useState('');
  const [busy,setBusy]=useState(false);
  const rules={questions:questions.split(/\r?\n/).map(q=>q.trim()).filter(Boolean),documents:documents.map(d=>({...d,label:d.label.trim()}))};
  function restore(data:RulesForm){
    setForm(data);setQuestions(data.rules.questions.join('\n'));setDocuments(data.rules.documents);setConfirmed(false);
  }
  useEffect(()=>{let active=true;api<RulesForm>(path).then(data=>{if(active)restore(data);}).catch(e=>{if(active)setError(e.message);});return ()=>{active=false;};},[path]);
  const same=(a:Requirements,b:Requirements)=>JSON.stringify(a.questions)===JSON.stringify(b.questions)&&
    a.documents.length===b.documents.length&&a.documents.every((d,i)=>d.label===b.documents[i].label&&d.expires===b.documents[i].expires);
  const saved=form&&same(rules,form.rules);
  async function submit(publish:boolean){
    if(!form||busy)return;
    setBusy(true);setError('');setMessage('');
    try{const data=await api<RulesForm>(path+(publish?'/publish':'/draft'),{revision:form.revision,rules,marketConfirmed:confirmed});
      restore(data);setMessage(publish?'Version '+data.published.version+' is available to new applicants.':'Draft saved for review.');
    }catch(e){setError((e as Error).message);}finally{setBusy(false);}
  }
  return <div className="admin-stack"><Link href={'/countries/'+country}>Back to country settings</Link>
    <header><h1>Registration requirements</h1><p>{country} · {sectorName(sector)}</p></header>
    <nav className="inline-tools" aria-label="Education system">{['k12','higher'].map(s=><Link key={s} aria-current={sector===s?'page':undefined} className={'button '+(sector===s?'primary':'secondary')} href={'/countries/'+country+'/intake/'+s}>{sectorName(s)}</Link>)}</nav>
    {error&&<p className="error" role="alert">{error}</p>}{message&&<p className="notice" role="status">{message}</p>}
    {form?<><section className="applicant-card"><h2>{form.published.version?'Published version '+form.published.version:'Current country defaults'}</h2>
      <RulesPreview rules={form.published.rules}/></section>
      <form className="applicant-card" onSubmit={e=>{e.preventDefault();void submit(false);}}><h2>Edit requirements</h2>
        <label className="field"><span>Required questions · one per line, up to 12</span><textarea rows={4} value={questions} onChange={e=>setQuestions(e.target.value)}/></label>
        <h3>Required documents</h3>{documents.map((d,i)=><div className="inline-tools" key={i}>
          <label className="field"><span>Document {i+1}</span><input required maxLength={100} value={d.label} onChange={e=>setDocuments(documents.map((r,n)=>n===i?{...r,label:e.target.value}:r))}/></label>
          <label><input type="checkbox" checked={d.expires} onChange={e=>setDocuments(documents.map((r,n)=>n===i?{...r,expires:e.target.checked}:r))}/> Expiry date required</label>
          <button type="button" className="button secondary small" onClick={()=>setDocuments(documents.filter((_,n)=>n!==i))}>Remove</button></div>)}
        <div className="inline-tools"><button type="button" className="button secondary" disabled={documents.length>=5} onClick={()=>setDocuments([...documents,{label:'',expires:false}])}>Add document</button>
        <button className="button primary" disabled={busy}>Save draft</button></div></form>
      {form.revision>0&&<section className="applicant-card"><h2>Saved draft preview</h2><RulesPreview rules={form.rules}/>
        {owner&&<><label><input type="checkbox" checked={confirmed} onChange={e=>setConfirmed(e.target.checked)}/> I have confirmed these requirements with the country team.</label>
          <div><button className="button primary" disabled={busy||!confirmed||!saved||!!form.published.version&&same(form.rules,form.published.rules)} onClick={()=>void submit(true)}>Publish requirements</button></div></>}
      </section>}</>:!error&&<Skeleton kind="form" label="Loading requirements…"/>}</div>;
}

function RulesPreview({rules}:{rules:Requirements}){
  return <><h3>Questions</h3>{rules.questions.length?<ol>{rules.questions.map(q=><li key={q}>{q}</li>)}</ol>:<p>No additional questions.</p>}
    <h3>Documents</h3>{rules.documents.length?<ul>{rules.documents.map(d=><li key={d.label}>{d.label}{d.expires?' · expiry date required':''}</li>)}</ul>:<p>No required uploads.</p>}</>;
}

export function DocumentDesk({id,school}:{id:string;school:boolean}){
  const root='/v1/'+(school?'tenants':'applications')+'/'+encodeURIComponent(id);
  const [detail,setDetail]=useState<Item>();
  const [error,setError]=useState('');
  const [message,setMessage]=useState('');
  const [busy,setBusy]=useState(false);
  const [revision,setRevision]=useState(0);
  useEffect(()=>{let active=true;
    const load=school?api(root+'/documents'):Promise.all([api(root),api<Item[]>(root+'/files')]).then(([a,files])=>({application:id,name:a.name,profile:a.profile,files,canReview:['submitted','needs_info','approved'].includes(a.status)}));
    load.then(d=>{if(active)setDetail(d);}).catch(e=>{if(active)setError(e.message);});return ()=>{active=false;};
  },[school,root,id,revision]);
  async function process(event:FormEvent<HTMLFormElement>,file:Item,action:string){
    event.preventDefault();if(busy||!detail)return;
    const data=new FormData(event.currentTarget);setBusy(true);setError('');setMessage('');
    try{
      if(action==='renew'){
        const upload=data.get('file') as File;
        if(!upload.size||upload.size>2*1024*1024)throw Error('Choose a file of up to 2 MB.');
        await api(root+'/documents/'+file.id,{label:file.document_label,filename:upload.name,type:upload.type,data:await encodeDocument(upload)});
      }else{
        await api('/v1/applications/'+detail.application+'/document-decisions/'+file.id,{decision:data.get('decision'),reason:data.get('reason'),expiresOn:data.get('expiresOn')||undefined});
      }
      setMessage(action==='renew'?'Replacement submitted for review.':'Document decision saved.');setRevision(r=>r+1);
    }catch(e){setError((e as Error).message);}finally{setBusy(false);}
  }
  return <div className="admin-stack"><Link href={school?'/schools/'+id:'/applications?review='+id}>{school?'Back to school':'Back to application review'}</Link>
    <header><h1>Registration documents</h1><p>{detail?.name}</p></header>
    {error&&<p role="alert" className="error">{error}</p>}{message&&<p role="status" className="notice">{message}</p>}
    {detail?<>{detail.profile?.intake&&<section className="applicant-card"><h2>Application requirements</h2><RulesPreview rules={detail.profile.intake.rules}/></section>}
      {!detail.files.length&&<Empty text="No registration documents on file."/>}
      {detail.files.map((f:Item)=><section className="applicant-card" key={f.id}><h2>{f.document_label||'Supporting document'}</h2>
        <a href={school?'/api'+root+'/documents/'+f.id:'/api/v1/attachments/'+f.id}>{f.filename}</a>
        <p>{f.superseded?'Previous version · ':''}{f.decision==='replace'?'Replacement requested':f.decision==='accepted'?'Accepted':'Awaiting review'}{f.expires_on?' · Expires '+f.expires_on:''}</p>{f.reason&&<p>{f.reason}</p>}
        {detail.canReview&&!f.superseded&&!f.decision&&<form className="form-grid" onSubmit={e=>void process(e,f,'review')}>
          <label className="field"><span>Decision</span><select name="decision"><option value="accepted">Accept document</option><option value="replace">Request replacement</option></select></label>
          <label className="field"><span>Expiry date</span><input type="date" name="expiresOn"/></label>
          <label className="field full"><span>Review note · required for a replacement</span><textarea name="reason" maxLength={2000}/></label>
          <button className="button primary" disabled={busy}>Save decision</button></form>}
        {detail.canReplace&&!f.superseded&&<form className="form-grid" onSubmit={e=>void process(e,f,'renew')}><label className="field"><span>Replacement file · PDF, PNG or JPG</span><input required type="file" name="file" accept=".pdf,.png,.jpg,.jpeg"/></label>
          <button disabled={busy} className="button secondary">Submit replacement</button></form>}</section>)}</>:!error&&<Skeleton kind="cards" label="Loading documents…"/>}</div>;
}
