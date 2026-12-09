'use client';
import {Skeleton} from './skeleton';
import Link from './workspace-link';
import {useEffect,useState,type FormEvent} from 'react';
import {api,type Item} from './components';
import {encodeDocument} from './document-upload';
import {communityFields,schoolLogoSlots} from '../shared/school-identity';
type Identity={appearance:{accent?:string;mode?:string;font?:string};contacts:Record<string,string>;logos:Record<string,string>};

export function SchoolIdentityPage({tenant,onAppearance}:{tenant:Item;onAppearance:()=>void}){
  const path='/v1/tenants/'+encodeURIComponent(tenant.id);
  const [data,setData]=useState<Identity>(),[busy,setBusy]=useState(false);
  const [error,setError]=useState(''),[notice,setNotice]=useState('');
  useEffect(()=>{let active=true;api<Identity>(path+'/identity').then(r=>{if(active)setData(r);}).catch(e=>{if(active)setError(e.message);});return ()=>{active=false;};},[path]);
  async function change(action:()=>Promise<unknown>,message:string){
    setBusy(true);setError('');setNotice('');
    try{await action();setData(await api<Identity>(path+'/identity'));setNotice(message);onAppearance();}
    catch(e){setError((e as Error).message);}finally{setBusy(false);}
  }
  function saveContacts(e:FormEvent<HTMLFormElement>){
    e.preventDefault();const contacts=Object.fromEntries(new FormData(e.currentTarget));
    void change(()=>api(path+'/identity',contacts),'Contact information saved.');
  }
  function upload(slot:string,file:File){
    if(file.size>1_048_576){setError('Select an image up to 1 MB.');return;}
    void change(async()=>api(path+'/logos',{slot,type:file.type==='image/vnd.microsoft.icon'?'image/x-icon':file.type,data:await encodeDocument(file)}),'School logo saved.');
  }
  const locked=busy||tenant.status==='archived';
  return <div className="admin-stack"><Link href={'/schools/'+tenant.id}>{tenant.name}</Link>
    <header className="page-head"><div><h1>School branding and contact information</h1><p>{tenant.name} · {tenant.school_code}</p></div></header>
    {error&&<p role="alert" className="error">{error}</p>}{notice&&<p role="status" className="notice">{notice}</p>}
    {data?<><section className="card"><div className="card-head"><div><h2>Student and parent enquiries</h2>
      <p>Enter the contacts your school wants to share with students and families through connected school systems.</p></div></div>
      <form className="padded" onSubmit={saveContacts}><fieldset disabled={locked} className="plain-fieldset form-grid">
        {Object.entries(communityFields).map(([key,label])=><label key={key} className="field"><span>{label}</span>
          <input name={key} defaultValue={data.contacts[key]||''} type={key.toLowerCase().endsWith('email')?'email':key==='website'?'url':key==='phone'||key==='whatsapp'?'tel':'text'}
            maxLength={key==='website'||key==='address'?500:254} placeholder={key==='phone'||key==='whatsapp'?'+ country code and number':undefined}/></label>)}
        <div className="full"><button className="button primary">Save contact information</button></div></fieldset></form></section>
      <section className="card"><div className="card-head"><h2>Portal appearance</h2></div><form className="padded admin-stack" onSubmit={e=>{
        e.preventDefault();const values=Object.fromEntries(new FormData(e.currentTarget));
        const appearance=Object.fromEntries(Object.entries(values).filter(([,v])=>v!==''));
        void change(()=>api(path+'/appearance',appearance),'School appearance saved.');
      }}><fieldset disabled={locked||busy} className="plain-fieldset form-grid">
        <label className="field">School accent<input name="accent" placeholder="Inherit country accent" pattern="#[A-Fa-f0-9]{6}" maxLength={7} defaultValue={data.appearance?.accent||''}/></label>
        <label className="field">School colour mode<select name="mode" defaultValue={data.appearance?.mode||''}><option value="">Inherit country setting</option><option value="light">Light</option><option value="dark">Dark</option><option value="system">Device preference</option></select></label>
        <label className="field">School typeface<select name="font" defaultValue={data.appearance?.font||''}><option value="">Inherit country setting</option><option value="sans">Sans serif</option><option value="serif">Serif</option></select></label>
      </fieldset><button className="button primary" disabled={locked||busy}>Save school appearance</button></form></section>
      <section className="card"><div className="card-head"><div><h2>School logos</h2><p>Upload a PNG or JPEG up to 1 MB per version. Favicons also support ICO. Current logo links can be displayed by your connected systems.</p></div></div>
      <div className="padded school-logo-grid">{Object.entries(schoolLogoSlots).map(([key,label])=><div className="school-logo-slot" key={key}>
        <h3>{label}</h3><div className={'school-logo-preview'+(key.endsWith('Dark')?' dark':'')}>{data.logos[key]?<img src={data.logos[key]} alt={label}/>:<span>No image uploaded</span>}</div>
        <label className="field"><span>{data.logos[key]?'Replace image':'Upload image'}</span><input aria-label={'Upload '+label} type="file" disabled={locked}
          accept={'image/png,image/jpeg'+(key==='favicon'?',.ico':'')} onChange={e=>{const file=e.target.files?.[0];e.target.value='';if(file)upload(key,file);}}/></label>
        {data.logos[key]&&<button className="button secondary small" disabled={locked} onClick={()=>void change(()=>api(path+'/logos',{slot:key,remove:true}),'School logo removed.')}>Remove {label.toLowerCase()}</button>}
      </div>)}</div></section></>:!error&&<Skeleton kind="form" label="Loading school profile…"/>}
    </div>;
}
