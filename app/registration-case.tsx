'use client';
import {Skeleton} from './skeleton';
import Link from './workspace-link';
import {useEffect,useState,type FormEvent} from 'react';
import {api,Table,type Item} from './components';
import {setRegistrationLanguage} from './registration-language';
import {PublicShell} from './public-shell';
import {useSecurityCheck} from './captcha';

type Text=(en:string,fr:string)=>string;
const language=(fr:boolean):Text=>(en,french)=>fr?french:en;
const states:Record<string,string>={requested:'Demande reçue',invited:'Invitation envoyée',started:'En cours',submitted:'Soumis',approved:'Approuvé',needs_info:'Précisions demandées',unverified:'Vérification en cours',rejected:'Refusé',withdrawn:'Retiré',revoked:'Clos'};
export function AcceptanceReceipt({record,label='Download acceptance receipt'}:{record:Item;label?:string}){
  const receipt=record.receipt;
  function download(){
    const body=[receipt.reference||'',receipt.institution,receipt.country,receipt.signer+' <'+receipt.email+'>',new Intl.DateTimeFormat(receipt.locale==='fr'?'fr':'en-GB',{dateStyle:'long',timeStyle:'short',timeZone:'UTC'}).format(new Date(record.accepted_at))+' UTC',
      (receipt.locale==='fr'?'Conditions · ':'Terms · ')+receipt.termsVersion,receipt.termsText,...(receipt.dpaVersion?[(receipt.locale==='fr'?'Accord de traitement · ':'Data processing agreement · ')+receipt.dpaVersion,receipt.dpaText]:[])].join('\n\n');
    const url=URL.createObjectURL(new Blob([body],{type:'text/plain;charset=utf-8'}));
    const a=document.createElement('a');a.href=url;a.download=receipt.locale==='fr'?'recu-inscription.txt':'registration-receipt.txt';a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
  }
  return <button className="button secondary" type="button" onClick={download}>{label}</button>;
}
const handoffLabels:Record<string,[string,string]>={awaiting_route:['Waiting for country and sector routing','En attente du routage du pays et du secteur'],awaiting_entitlement:['Waiting for SIS entitlement','En attente des droits SIS'],provisioning:['Provisioning your SIS','Configuration du SIS en cours'],failed:['Provisioning needs attention','Une intervention est nécessaire'],awaiting_activation:['Waiting for account activation','En attente de l’activation du compte'],ready:['Your SIS is ready','Votre SIS est prêt']};
export function LaunchStatus({record,fr=false,school}:{record:Item;fr?:boolean;school?:string}){
  const t=language(fr);
  return <section className="card padded"><h2>{school?school+' · ':''}{t('School platform','Plateforme scolaire')}</h2><strong>{handoffLabels[record.state]?.[fr?1:0]||record.state}</strong><p>{record.country} · {record.sector==='higher'?t('Higher education','Enseignement supérieur'):t('K–12','Primaire et secondaire')}{record.region&&' · '+record.region}</p>{['awaiting_route','awaiting_entitlement','provisioning','failed'].includes(record.state)&&<p>{t('SchoolOps is preparing your SIS access. Your school can continue its implementation checklist.','SchoolOps prépare votre accès au SIS. Vous pouvez poursuivre les étapes de mise en service.')}</p>}{record.state==='awaiting_activation'&&<p>{t('SchoolOps will enable launch when your school account is active. Check agreements and billing for outstanding steps.','SchoolOps ouvrira le SIS après activation du compte. Consultez les accords et la facturation.')}</p>}{record.launch&&<a className="button primary" href={record.launch}>{t('Open SIS','Ouvrir le SIS')}</a>}</section>;
}
export async function uploadChunks(file:File,label:string,current:Item|undefined,send:(body:Item)=>Promise<Item>,progress:(n:number)=>void){
  if(!file.size||file.size>2097152)throw new Error('Maximum 2 MB / 2 Mo maximum.');
  const bytes=await file.arrayBuffer(),checksum=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),v=>v.toString(16).padStart(2,'0')).join('');
  let offset=current?.checksum===checksum?Number(current.received):0;
  if(offset===file.size&&current?.clean)return current.id;
  let id=current?.id;
  while(offset<file.size){
    const slice=new Uint8Array(bytes.slice(offset,offset+65536));
    let binary='';for(const value of slice)binary+=String.fromCharCode(value);
    const result=await send({label,filename:file.name,mime:file.type,size:file.size,checksum,offset,chunk:btoa(binary)});
    if(result.received<=offset)throw new Error('Upload interrupted / Transfert interrompu.');
    id=result.id;offset=result.received;progress(Math.round(100*offset/file.size));
  }
  return id as string;
}
function Form({children,submit,button,busy}:{children:React.ReactNode;submit:(data:Item)=>void;button:string;busy:boolean}){
  return <form className="admin-stack" onSubmit={(e:FormEvent<HTMLFormElement>)=>{e.preventDefault();submit(Object.fromEntries(new FormData(e.currentTarget)));}}>{children}<button className="button primary" disabled={busy}>{button}</button></form>;
}
function Field({label,name,initial='',type='text',required=true}:{label:string;name:string;initial?:string;type?:string;required?:boolean}){
  return <label className="field">{label}<input name={name} type={type} defaultValue={initial} required={required}/></label>;
}

export function RegistrationWorkspace({page}:{page:string}){
  const [key,setKey]=useState(''),[record,setRecord]=useState<Item>(),[busy,setBusy]=useState(false),[notice,setNotice]=useState(''),[error,setError]=useState('');
  const [fr,setFr]=useState(false),[markets,setMarkets]=useState<Item[]>([]),[mounted,setMounted]=useState(false),[restoring,setRestoring]=useState(false);
  const t=language(fr),security=useSecurityCheck();
  useEffect(()=>{
    const fragment=new URLSearchParams(location.hash.slice(1)).get('key'),requested=new URLSearchParams(location.search).get('case'),saved=fragment||(!requested&&sessionStorage.getItem('schoolops-case'))||'';
    if(fragment){sessionStorage.setItem('schoolops-case',saved);history.replaceState(null,'',location.pathname+location.search);}
    if(new URLSearchParams(location.search).get('lang')==='fr')setRegistrationLanguage('fr');
    setFr(localStorage.getItem('registration-language')==='fr');setKey(saved);setMounted(true);
    if(requested&&!fragment){
      setRestoring(true);
      api('/v1/applicant/cases/'+encodeURIComponent(requested),{}).then(async r=>{
        const dossier=await api('/v1/registration/open',{token:r.token});
        sessionStorage.setItem('schoolops-case',r.token);setKey(r.token);setRecord(dossier);setFr(dossier.locale==='fr');history.replaceState(null,'',location.pathname);
      }).catch(e=>setError(e.message)).finally(()=>setRestoring(false));
    }
    if(saved&&!fragment){setRestoring(true);api('/v1/registration/status',{token:saved}).then(r=>{setRecord(r);setFr(r.locale==='fr');}).catch(e=>setError(e.message)).finally(()=>setRestoring(false));}
    api<Item[]>('/v1/markets').then(setMarkets).catch(()=>{});
  },[]);
  async function run(fn:()=>Promise<void>){if(busy)return;setBusy(true);setError('');setNotice('');try{await fn();}catch(e){setError((e as Error).message);}finally{setBusy(false);}}
  async function refresh(){const r=await api('/v1/registration/status',{token:key});setRecord(r);setFr(r.locale==='fr');}
  async function act(action:string,body:Item={}){
    await run(async()=>{await api('/v1/registration/'+action,{token:key,...body});if(action==='transfer'){sessionStorage.removeItem('schoolops-case');setRecord(undefined);setKey('');}else await refresh();setNotice(t('Saved.','Enregistré.'));});
  }
  const lead=record?.role==='lead',editable=record&&!['approved','withdrawn','rejected','revoked'].includes(record.state);
  const tabs=[['','Progress','Suivi'],['messages','Messages','Messages'],['verification','Verification','Vérification'],['details','School details','Établissement'],['documents','Documents','Documents'],...(lead?[['team','Collaborators','Collaborateurs'],['network','School network','Réseau scolaire']]:[])];
  const status=(state:string)=>fr?states[state]||state:({requested:'Request received',invited:'Invitation sent',started:'Registration in progress',needs_info:'Information requested'} as Record<string,string>)[state]||state;
  return <PublicShell picker={false} title={t('Registration workspace','Espace d’inscription')}><section className="apply-box admin-stack" lang={fr?'fr':'en'}>
    <label className="field">{t('Language','Langue')}<select value={fr?'fr':'en'} onChange={e=>{const v=e.target.value;setFr(v==='fr');setRegistrationLanguage(v);if(record)void act('language',{locale:v});}}><option value="en">English</option><option value="fr">Français</option></select></label>
    <h1>{record?.institution||t('Track a registration request','Suivre une demande d’inscription')}</h1>
    {error&&<p className="error" role="alert">{error}</p>}{notice&&<p className="notice" role="status">{notice}</p>}
    {!mounted||restoring?<Skeleton kind="detail" label={t('Loading registration…','Chargement du dossier…')}/>:!record?<>{key&&<button className="button primary" disabled={busy} onClick={()=>void run(async()=>{const r=await api('/v1/registration/open',{token:key});setRecord(r);setFr(r.locale==='fr');})}>{t('Confirm my email and open my case','Confirmer mon adresse et ouvrir mon dossier')}</button>}
      <details open={!key}><summary>{t('Request a new private link','Demander un nouveau lien privé')}</summary><Form busy={busy} button={t('Email a link','Envoyer le lien')} submit={v=>void run(async()=>{await api('/v1/registration/recover',{...v,captchaToken:security.token});security.reset();setNotice(t('If the details match, check your inbox.','Si les informations correspondent, consultez votre messagerie.'));})}>
        <Field name="caseId" initial={mounted?new URLSearchParams(location.search).get('case')||'':''} label={t('Case reference from your email','Référence figurant dans le courriel')}/><Field name="email" type="email" label={t('Email','Adresse électronique')}/>{security.widget}</Form></details></>:
    <><nav aria-label={t('Case pages','Rubriques du dossier')} className="inline-tools">{tabs.map(([slug,en,french])=><Link key={slug} aria-current={page===slug?'page':undefined} href={'/registration'+(slug?'/'+slug:'')}>{t(en,french)}</Link>)}</nav>
      {!page&&<><p><strong>{status(record.state)}</strong> · {record.country}</p><p>{t('Case reference','Référence')} · {record.id}</p><p>{t('Review target','Échéance indicative')} · {new Date(record.due).toLocaleDateString(fr?'fr':'en-GB',{day:'numeric',month:'long',year:'numeric'})}</p>
        {record.handoff&&<LaunchStatus record={record.handoff} fr={fr}/>} {record.receipt&&<AcceptanceReceipt record={record.receipt} label={t('Download acceptance receipt','Télécharger le reçu d’acceptation')}/>}
        <p>{t('Use Verification to identify the register and official school number. Use Messages to answer a reviewer. Once invited, continue with the code in your email.','Indiquez le registre et le numéro officiel dans Vérification. Répondez à l’agent dans Messages. À réception de l’invitation, poursuivez avec le code envoyé par courriel.')}</p><Link href="/apply">{t('Continue registration','Poursuivre l’inscription')}</Link></>}
      {page==='messages'&&<><h2>Messages</h2>{record.messages.map((m:Item)=><p key={m.created_at+m.sender}><strong>{m.sender}</strong> · {new Date(m.created_at).toLocaleDateString(fr?'fr':'en-GB',{day:'numeric',month:'long',year:'numeric'})}<br/>{m.body}</p>)}{editable&&<Form busy={busy} button={t('Send message','Envoyer')} submit={v=>void act('message',v)}><label className="field">{t('Message to reviewer','Message pour l’agent')}<textarea name="message" required maxLength={3000}/></label></Form>}</>}
      {page==='verification'&&<><h2>{t('Official registration','Enregistrement officiel')}</h2><p>{record.reviewed?t('Verified by operations','Vérifié par les opérations'):t('Awaiting an independent check','En attente d’une vérification indépendante')}</p>
      {editable&&!record.reviewed&&(lead||record.role==='authorize')?<Form busy={busy} button={t('Save declaration','Enregistrer la déclaration')} submit={v=>void act('declare',v)}><Field name="authority" initial={record.authority} label={t('Issuing authority','Autorité émettrice')}/><Field name="number" initial={record.number} label={t('Official registration or accreditation number','Numéro officiel d’enregistrement ou d’accréditation')}/></Form>:<p>{record.authority} · {record.number}</p>}</>}
      {page==='verification'&&editable&&!record.receipt&&(lead||record.role==='authorize')&&record.agreements&&<section className="admin-stack"><h2>{t('Authorize the application','Autoriser la demande')}</h2>
        {record.authorization&&<p>{record.authorization.signer} · {new Date(record.authorization.at).toLocaleString()}</p>}
        <details><summary>{t('Registration terms','Conditions d’inscription')} · {record.agreements.termsVersion}</summary><p className="preserve">{record.agreements.termsText}</p></details>
        {record.agreements.dpaText&&<details><summary>{t('Data processing agreement','Accord de traitement')} · {record.agreements.dpaVersion}</summary><p className="preserve">{record.agreements.dpaText}</p></details>}
        <Form busy={busy} button={t('Record acceptance','Enregistrer l’acceptation')} submit={v=>void act('authorize',{signer:v.signer,accepted:v.accepted==='on',termsVersion:record.agreements.termsVersion,dpaVersion:record.agreements.dpaVersion})}><Field name="signer" label={t('Authorized signatory name','Nom du signataire habilité')}/><label><input type="checkbox" required name="accepted"/> {t('I am authorized to accept the displayed agreements for this institution.','Je suis habilité à accepter les accords affichés pour cet établissement.')}</label></Form></section>}
      {page==='verification'&&editable&&(lead||record.role==='authorize')&&<details><summary>{t('Claim an existing school','Rattacher un établissement existant')}</summary><Form busy={busy} button={t('Request ownership review','Demander une vérification')} submit={v=>void act('request-claim',v)}><Field name="schoolCode" initial={record.claimedSchool} label={t('Existing SchoolOps ID','Identifiant SchoolOps existant')}/></Form></details>}
      {page==='details'&&<><h2>{t('School details','Renseignements sur l’établissement')}</h2>{editable&&(lead||record.role==='prepare')?<Form busy={busy} button={t('Save school details','Enregistrer')} submit={v=>void act('prepare',{revision:record.revision,fields:Object.fromEntries(Object.entries(v).filter(([,x])=>x))})}>{[['contactName','Representative','Représentant'],['city','City','Ville'],['address','Address','Adresse'],['phone','International mobile number','Téléphone avec indicatif']].map(([name,en,french])=><Field key={name} name={name} required={false} initial={record.prepared?.[name]} label={t(en,french)}/>)}</Form>:<p>{t('The registration lead and preparers manage these details.','Le responsable et les préparateurs gèrent ces informations.')}</p>}</>}
      {page==='documents'&&<><h2>Documents</h2>{record.files.map((f:Item)=><p key={f.id}>{f.label} · {f.filename} · {f.clean?t('Received','Reçu'):Math.round(100*f.received/f.size)+'%'}</p>)}
        {editable&&(lead||record.role==='upload')&&<Form busy={busy} button={t('Upload or resume','Téléverser ou reprendre')} submit={v=>void run(async()=>{await uploadChunks(v.file,v.label,record.files.find((f:Item)=>f.label===v.label),b=>api('/v1/registration/upload',{token:key,...b}),n=>setNotice(n+'%'));await refresh();setNotice(t('Document received.','Document reçu.'));})}>
          <Field name="label" label={t('Document name from the application requirements','Intitulé du document exigé')}/><label className="field">{t('PDF, JPG or PNG, up to 2 MB','PDF, JPG ou PNG, 2 Mo maximum')}<input name="file" type="file" accept=".pdf,.png,.jpg,.jpeg" required/></label></Form>}</>}
      {page==='team'&&lead&&<><h2>{t('Collaborators','Collaborateurs')}</h2>{record.members.map((m:Item)=><div key={m.email}><strong>{m.email}</strong> · {m.role} · {m.confirmed_at?t('Confirmed','Confirmé'):t('Invited','Invité')}
        {editable&&m.role!=='lead'&&<button type="button" className="entry-link" onClick={()=>void act('remove',{address:m.email})}>{t('Remove','Retirer')}</button>}</div>)}
        {editable&&<><Form busy={busy} button={t('Invite collaborator','Inviter')} submit={v=>void act('invite',v)}><Field name="address" type="email" label={t('Collaborator email','Adresse du collaborateur')}/><label className="field">{t('Responsibility','Responsabilité')}<select name="role"><option value="prepare">{t('Prepare details','Préparer les renseignements')}</option><option value="upload">{t('Upload evidence','Déposer les justificatifs')}</option><option value="authorize">{t('Authorize declarations','Autoriser les déclarations')}</option></select></label></Form>
        <details><summary>{t('Transfer case ownership','Transférer la responsabilité du dossier')}</summary><Form busy={busy} button={t('Transfer ownership and end my access','Transférer la responsabilité et fermer mon accès')} submit={v=>void act('transfer',v)}><Field type="email" name="address" label={t('Confirmed authorizer email','Adresse du signataire confirmé')}/></Form></details></>}</>}
      {page==='network'&&lead&&<><h2>{t('School network','Réseau scolaire')}</h2>{record.network.map((s:Item)=><p key={s.id}>{s.institution} · {s.country} · {status(s.state)}<br/><small>{s.id}</small></p>)}
        <Form busy={busy} button={t('Request another institution','Demander un autre établissement')} submit={v=>void act('network',v)}><Field name="institution" label={t('Registered institution name','Nom officiel')}/><label className="field">{t('Country','Pays')}<select required name="country">{markets.filter(m=>m.admission.mode==='request').map(m=><option value={m.code} key={m.code}>{m.name}</option>)}</select></label></Form>
        {editable&&record.network.length>1&&<Form busy={busy} button={t('Copy network document','Copier le justificatif')} submit={v=>void act('reuse',v)}><label className="field">{t('Source institution','Établissement source')}<select name="source">{record.network.filter((s:Item)=>s.id!==record.id).map((s:Item)=><option value={s.id} key={s.id}>{s.institution}</option>)}</select></label><Field name="label" label={t('Exact document name','Intitulé exact du document')}/></Form>}</>}
      <button type="button" className="entry-link" onClick={()=>{sessionStorage.removeItem('schoolops-case');setKey('');setRecord(undefined);}}>{t('Close private workspace','Fermer l’espace privé')}</button></>}
  </section></PublicShell>;
}

export function RegistrationReview({caseId,owner,market}:{caseId:string;owner:boolean;market:string}){
  const [r,set]=useState<Item>(),[error,setError]=useState(''),[notice,notify]=useState(''),[busy,setBusy]=useState(false);
  const path='/v1/registrations/'+caseId;
  async function load(){set(await api(path));}
  useEffect(()=>{load().catch(e=>setError(e.message));},[caseId]);
  async function save(action:string,v:Item){setBusy(true);setError('');notify('');try{await api(path+'/'+action,v);await load();notify('Saved.');}catch(e){setError((e as Error).message);}finally{setBusy(false);}}
  if(r&&market&&r.country!==market)return <section className="card padded"><h1>Registration review</h1><p>This case belongs to {r.country}. Your current country is {market}.</p><Link href="/applications/admissions">Registration requests</Link></section>;
  return <div className="admin-stack"><Link href="/applications/admissions">Registration requests</Link><h1>{r?.institution||'Registration review'}</h1>{error&&<p role="alert" className="error">{error}</p>}{notice&&<p role="status">{notice}</p>}
    {!r&&!error&&<Skeleton kind="detail" label="Loading registration review…"/>}{r&&<><section className="card padded"><h2>Review assignment</h2><p>{r.country} · {r.state} · Email {r.verified?'confirmed':'pending'}</p><Form busy={busy} button="Set reviewer and deadline" submit={v=>void save('assign',v)}><Field name="assignee" type="email" label="Reviewer email" initial={r.assignee}/><Field name="deadline" label="Review deadline" type="date" initial={r.due.slice(0,10)}/></Form></section>
    <section className="card padded"><h2>Institution and representative verification</h2>{r.evidence&&<p>{r.evidence.reviewer} · {new Date(r.evidence.at).toLocaleString()} · {r.evidence.finding}</p>}
      <Form busy={busy} button="Record independent check" submit={v=>void save('verify',v)}><Field name="authority" label="Issuing authority" initial={r.authority}/><Field name="number" label="Official registry number" initial={r.number}/><Field name="source" label="Official source URL or reference" initial={r.evidence?.source}/>
        <label className="field">Verification method<select name="method"><option value="official_register">Official register</option><option value="independent_callback">Independent callback</option><option value="authority_confirmation">Authority confirmation</option></select></label>
        <Field name="contact" label="Independently obtained representative contact" initial={r.evidence?.contact}/><Field name="finding" label="Evidence of the representative’s authority" initial={r.evidence?.finding}/></Form>
      {!!r.matches.length&&<><h3>Possible existing schools</h3>{r.matches.map((s:Item)=><p key={s.id}>{s.name} · {s.school_code} <button className="button secondary" disabled={busy||!r.reviewed} onClick={()=>void save('claim',{tenantId:s.id})}>Refer claim to registered owner</button></p>)}</>}</section>
    <section className="card padded"><h2>Submitted evidence</h2>{r.files.length?r.files.map((f:Item)=><p key={f.id}>{f.label} · {f.clean?<a href={'/api'+path+'/files/'+f.id}>{f.filename}</a>:'Upload in progress'}</p>):<p>No evidence files received.</p>}</section>
    <section className="card padded"><h2>Correspondence</h2>{r.messages.map((m:Item)=><p key={m.created_at+m.sender}><strong>{m.sender}</strong> · {m.body}</p>)}<Form busy={busy} button="Send to school" submit={v=>void save('message',v)}><label className="field">Message in the school’s language ({r.locale})<textarea required name="message" maxLength={3000}/></label></Form></section>
    {owner&&<section className="card padded"><h2>Retention hold</h2><Form busy={busy} button="Save hold" submit={v=>void save('hold',v)}><Field name="reason" required={false} label="Reason for hold (clear to release)" initial={r.hold}/></Form></section>}
    {r.receipt&&<AcceptanceReceipt record={r.receipt}/>}</>}
  </div>;
}
export function RegistrationMetrics({country=''}:{country?:string}){
  const [rows,set]=useState<Item[]>(),[error,setError]=useState('');
  useEffect(()=>{api<Item[]>('/v1/registrations/metrics').then(set).catch(e=>setError(e.message));},[]);
  return <section className="card"><div className="card-head"><h2>Registration conversion</h2></div>{error&&<p role="alert">{error}</p>}{!rows?(!error&&<Skeleton label="Loading registration metrics…"/>):<div className="table-wrap"><Table head={['Country','Requests','Email confirmed','Invited or started','Submitted','Approved','Overdue']}>{rows.filter(r=>!country||r.country===country).map(r=><tr key={r.country}>{['country','requests','verified','invited','submitted','approved','overdue'].map(k=><td key={k}>{r[k]}</td>)}</tr>)}</Table></div>}</section>;
}
