'use client';
import {Skeleton} from './skeleton';
import {useRegistrationLanguage,LanguagePicker} from './registration-language';
import {AdmissionGate,newResumeKey} from './admission-gate';
import {admissionModes} from '../shared/admission';
import {useSecurityCheck} from './captcha';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import Link from 'next/link';
import { ArrowLeft, ArrowRight, Check, CheckCircle2, Plus, Save } from 'lucide-react';
import { api, Control, Empty, flag, moduleOptions, type Field, type Item } from './components';
import { useBrand } from './branding';
import {SchoolSteps} from '@schoolops/ui/forms';
import { uploadChunks, encodeDocument } from './document-upload';
import { IntakeQuestions,intakeAnswers } from './intake-fields';
import {LocationFields} from './location-fields';
import { InstitutionFields } from './institution-fields';
import {PackageModules} from './package-modules';
import { knownSector,sectorName } from '../shared/education';
import { PublicShell, applicationSteps } from './public-shell';


export const schoolFields:Field[]=[
  {name:'name',label:'School display name',required:true},{name:'legalName',label:'Registered school name',required:true},
  {name:'type',label:'Institution type',required:true},
  {name:'city',label:'City',required:true},{name:'address',label:'School address',required:true,full:true},
  {name:'contactName',label:'Authorized contact',required:true},{name:'email',label:'Work email',type:'email',required:true},
  {name:'phone',label:'Mobile number',type:'tel',required:true,hint:'Include + and the country code, for example +233201234567.'},{name:'website',label:'School website',type:'url'},
];
const headings=['Where is your school based?','Tell us about your school','Campuses and modules','Review your application'];
const instructions=['Choose the country where your institution is registered. We’ll use its registration requirements for your application.',
  'Enter the registered school details and the person we should contact about this application.',
  'Tell us where your school operates and which modules you’d like to use.',
  'Check your details and the requirements for your country before submitting.'];

export function Apply({draftToken,account,embedded=false}:{draftToken:string;account?:Item;embedded?:boolean}) {
  const {lang,t}=useRegistrationLanguage();
  const security=useSecurityCheck();
  const draftKey='schoolops-application-draft'+(account?'-'+account.id:'');
  const storageKey=draftKey+'-admission';
  const [admission,setAdmission]=useState<Item>(),[pass,setPass]=useState(''),[inviteCode,setInviteCode]=useState(''),[draftInstitution,setDraftInstitution]=useState('');
  const [files,setFiles]=useState<Item[]>([]),[tracked,setTracked]=useState(false);
  async function resumeAdmission(secret:string){
    const r=await api('/v1/admission/resume',{resume:secret});
    if(account&&(account.country!==r.country||account.email!==r.email))throw new Error('This registration belongs to another applicant.');
    setFiles(r.files||[]);setTracked(!!r.tracked);setAdmission(r);setPass(secret);sessionStorage.setItem(storageKey,secret);setCountry(r.country);
    setDraft(d=>({...d,...r.prepared,name:d.name||r.institution,legalName:r.institution,email:r.email,country:r.country}));
    if(r.market)setMarkets(list=>list.some(m=>m.code===r.country)?list:[...list,r.market]);
  }
  const start=embedded?'/onboarding/register'+(account?'?account='+encodeURIComponent(account.id):''):'/apply';
  const {setScope}=useBrand();
  const [markets,setMarkets]=useState<Item[]>([]);
  const [draft,setDraft]=useState<Item>({});
  const [sector,setSector]=useState('');
  const [country,setCountry]=useState('');
  const [countrySearch,setCountrySearch]=useState('');
  const [choosing,choose]=useState(false),[receipt,setReceipt]=useState(''),[hasCode,setHasCode]=useState(false);
  const [step,setStep]=useState(0);
  const [ready,setReady]=useState(false);
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState('');
  const [result,setResult]=useState<Item>();
  const [summary,setSummary]=useState<Item>({});
  const [saved,setSaved]=useState('');
  const [emailDraft,setEmailDraft]=useState('');
  const [campusCount,setCampusCount]=useState(1);
  const heading=useRef<HTMLHeadingElement>(null);
  const form=useRef<HTMLFormElement>(null);
  useEffect(()=>{
    let current=true;
    Promise.all([api<Item[]>('/v1/markets'),draftToken?api('/v1/apply/draft/read',{token:draftToken}):null]).then(async ([list,resume])=>{
      if(!current)return;
      if(resume?.market&&!list.some(m=>m.code===resume.country))list.push(resume.market);
      let restored:Item={};
      if(resume){setFiles(resume.files||[]);setTracked(!!resume.tracked);restored={...resume.fields,country:resume.country,email:resume.email};setDraftInstitution(resume.registeredInstitution||'');}
      else {try{restored=JSON.parse(localStorage.getItem(draftKey)||'{}')||{};}catch{}}
      if((resume||account)&&!list.some(m=>m.code===(resume?.country||account?.country)))throw new Error('Applications for this country are closed.');
      if(account&&resume&&(resume.email!==account.email||resume.country!==account.country))throw new Error('This draft belongs to a different applicant account.');
      const preferred=new URLSearchParams(location.search).get('country');
      if(!resume&&!account&&preferred&&list.some(m=>m.code===preferred)&&preferred!==restored.country)restored={country:preferred};
      if(account){restored.email=account.email;restored.country=account.country;}
      if(!resume&&restored.intake?.validUntil&&Date.parse(restored.intake.validUntil)<=Date.now()){
        delete restored.intake;delete restored.answers;setSaved('Your saved requirements expired. Review the current questions and documents.');
      }
      setSector(restored.educationSector||knownSector(restored.type||'')||'');setDraft(restored);setMarkets(account?list.filter(m=>m.code===account.country):list);setCountry(list.some(m=>m.code===restored.country)?restored.country:'');
      setCampusCount(Math.min(30,Math.max(1,Number(restored.campusCount)||1)));
      const fragment=new URLSearchParams(location.hash.slice(1));
      const invitation=fragment.get('invite')||'';
      const savedPass=fragment.get('resume')||(!invitation&&!draftToken&&sessionStorage.getItem(storageKey));
      if(!draftToken&&savedPass){
        try{await resumeAdmission(savedPass);}catch(e){sessionStorage.removeItem(storageKey);throw e;}
      }else if(invitation){setInviteCode(invitation);setCountry(new URLSearchParams(location.search).get('country')||'');}
      else if(new URLSearchParams(location.search).has('admissionReturn'))setSaved('Open the private registration resume link in your email to check your payment.');
      if(fragment.has('resume'))history.replaceState(null,'',location.pathname+location.search);

    }).catch(e=>{if(current)setError(e.message);}).finally(()=>{if(current)setReady(true);});
    return ()=>{current=false;};
  },[draftToken,draftKey,account?.id]);
  useEffect(()=>{setScope(country||'global');return ()=>setScope('global');},[country,setScope]);
  const market=markets.find(m=>m.code===country);
  const needsGate=!!market&&!draftToken&&(!!admission||!!inviteCode||market.admission.mode!=='open'||market.admission.charge!=='none');
  const cleared=!!admission&&admission.state==='started'&&admission.countryEnabled&&(admission.policy.charge==='none'||admission.payment?.state==='paid'&&!Number(admission.payment.refunded));
  const pinned=draft.intake?.country===country&&draft.intake?.sector===sector;
  const changedSector=!!draft.intake&&draft.intake.country===country&&!!sector&&draft.intake.sector!==sector;
  const intake=pinned?draft.intake:market?.intake?.[sector];
  const labels:string[]=intake?.rules.documents.map((document:Item)=>document.label)||market?.requiredDocuments||[];
  function move(next:number){
    if(busy||needsGate&&!cleared&&next>0)return;
    setStep(next);setError('');setSaved('');setEmailDraft('');
    requestAnimationFrame(()=>heading.current?.focus());
  }
  function values(){
    const entries=new FormData(form.current!);
    return {...Object.fromEntries([...entries].filter(([key,value])=>typeof value==='string'&&!['cf-turnstile-response','g-recaptcha-response','h-captcha-response'].includes(key)&&!/^answer\d+$/.test(key)&&!['country','accepted','email','modules','confirmSector'].includes(key))),
      campusCount:String(campusCount),modules:entries.getAll('modules').map(String)};
  }
  async function persist(){
    if(!form.current||!country)return;
    const fields=values();
    const data=new FormData(form.current);
    const confirmSector=data.has('confirmSector');
    if(changedSector&&!confirmSector){setError('Confirm the new education system in School details before saving.');return;}
    const answers=intakeAnswers(data,intake);
    const emailInput=form.current.elements.namedItem('email') as HTMLInputElement;
    const email=emailInput.value.trim();
    let local=false;
    try{localStorage.setItem(draftKey,JSON.stringify({...fields,country,email,intake,answers}));local=true;}catch{}
    setSaved('');setEmailDraft('');setError('');
    if(!email||!emailInput.validity.valid){
      setSaved((local?'Draft saved on this device. ':'')+'Add a valid work email in School details to receive a resume link.');return;
    }
    setBusy(true);
    try{
      const response=await api('/v1/apply/draft',{admissionToken:pass||undefined,captchaToken:security.token,country,email,fields,answers,confirmSector,intakeTicket:intake?.ticket,token:draftToken||undefined});
      if(response.saved&&intake)setDraft(d=>({...d,intake,answers}));
      setSaved(response.saved?'Draft updated. You can reuse your email link.':(local?'Draft saved on this device. ':'')+'If eligible, you’ll receive a resume link by email.');
      setEmailDraft(response.draftUrl||'');
    }catch(e){setError((e as Error).message);}finally{security.reset();setBusy(false);}
  }
  async function advance(event:FormEvent<HTMLFormElement>){
    event.preventDefault();
    if(busy)return;
    const node=event.currentTarget;
    const group=node.querySelectorAll<HTMLFieldSetElement>('fieldset[data-step]')[step];
    for(const control of group.querySelectorAll<HTMLInputElement>('input, select, textarea')){
      if(!control.reportValidity())return;
    }
    const entries=new FormData(node);
    if(step===0&&!market){setError('Select your school’s country to continue.');return;}
    if(step===1&&!/^\+[1-9]\d{6,14}$/.test(String(entries.get('phone')).trim())){setError('Enter your mobile number with + and the country code.');group.querySelector<HTMLInputElement>('[name=phone]')?.focus();return;}
    if(step===2&&!entries.getAll('modules').length){
      setError('Select at least one module.');group.querySelector<HTMLInputElement>('[name=modules]')?.focus();return;
    }
    if(step===0&&needsGate&&!cleared){setError('Complete the admission step to continue.');return;}
    if(step===1&&!pass&&!draftToken){
      setBusy(true);setError('');
      try{
        const secret=newResumeKey();
        await api('/v1/admission/begin',{locale:lang,country,institution:String(entries.get('legalName')),email:String(entries.get('email')),resume:secret,captchaToken:security.token});
        await resumeAdmission(secret);
      }catch(e){setError((e as Error).message);return;}finally{setBusy(false);security.reset();}
    }
    if(step<3){
      if(step===2)setSummary({...Object.fromEntries(entries),location:['regionCode','districtCode'].map(key=>(node.elements.namedItem(key) as HTMLSelectElement|null)?.selectedOptions[0]?.text).filter(Boolean).join(', '),modules:entries.getAll('modules')});
      move(step+1);return;
    }
    setBusy(true);setError('');
    try{
      const data=Object.fromEntries(entries);
      const campuses=Array.from({length:campusCount},(_,i)=>({name:String(data['campusName'+i]||'Main campus'),address:String(data['campusAddress'+i]||data.address)}));
      const staged:string[]=[],documents=[];
      const selection=labels.map((label,i)=>({label,file:entries.get('document'+i) as File,current:files.find(f=>f.label===label)}));
      if(selection.reduce((n,v)=>n+(v.file?.size||v.current?.size||0),0)>2097152)throw new Error('All documents together must be 2 MB or smaller.');
      for(const {label,file,current} of selection){
        if(!file?.size&&current?.clean){staged.push(current.id);continue;}
        if(tracked)staged.push(await uploadChunks(file,label,current,b=>api('/v1/admission/upload',{...b,resume:pass||undefined,draft:draftToken||undefined}),n=>setSaved(label+' · '+n+'%')));
        else documents.push({label,filename:file.name,type:file.type,data:await encodeDocument(file)});
      }
      const response=await api('/v1/apply',{locale:lang,admissionToken:pass||undefined,captchaToken:security.token,...values(),country,email:data.email,answers:intakeAnswers(entries,intake),confirmSector:entries.has('confirmSector'),intakeTicket:intake?.ticket,enrolment:Number(data.enrolment),campuses,documents,staged,dpaVersion:data.acceptDpa==='on'?market?.dpaVersion:undefined,termsVersion:market?.termsVersion,accepted:data.accepted==='on',draftToken:draftToken||undefined});
      try{localStorage.removeItem(draftKey);sessionStorage.removeItem(storageKey);}catch{}
      setResult(response);requestAnimationFrame(()=>heading.current?.focus());
     }catch(e){
      setError((e as Error).message);
      if(tracked&&(pass||draftToken)){
        try{
          const latest=pass?await api('/v1/admission/resume',{resume:pass}):await api('/v1/apply/draft/read',{token:draftToken});
          setFiles(latest.files||[]);
        }catch{/* The saved offset is also recovered when the applicant reopens the form. */}
      }
    }finally{security.reset();setBusy(false);}
  }
  const countryName=(m:Item)=>lang==='fr'?new Intl.DisplayNames(['fr'],{type:'region'}).of(m.code)||m.name:m.name;
  const visibleMarkets=markets.filter(m=>market&&!choosing?m.code===country:(countryName(m)+' '+m.code).toLocaleLowerCase().includes(countrySearch.toLocaleLowerCase().trim()));
  const content=<section className="apply-box wizard">
      {receipt?<div className="success-state" role="status"><CheckCircle2 className="entry-icon"/><h1>{t("Request received")}</h1><p>{t("Check your work inbox to continue.")} <strong>{receipt}</strong></p><p>{t("Open the private link to verify your address and follow your request.")}</p><Link className="button primary" href="/onboarding">{t("Continue my registration")}</Link><button type="button" className="button secondary" onClick={()=>{setHasCode(true);setReceipt('');}}>{t("I have an invitation code")}</button></div>:result?<div className="success-state"><CheckCircle2 className="entry-icon"/><h1 ref={heading} tabIndex={-1}>{t("Check your email")}</h1><p>{t("Your applicant account is ready. Open the link sent to")} {summary.email}. {t('Then verify your mobile number to send your application for review.')}</p>
        {result.verificationUrl&&<Link className="button primary" href={result.verificationUrl}>Verify demo application <ArrowRight size={16}/></Link>}
        {result.statusUrl&&<Link href={result.statusUrl}>Track demo application</Link>}<Link href="/onboarding">{t("Sign in to my application")}</Link></div>:
      !ready?<Skeleton kind="form" label={t("Loading available countries…")}/>:!markets.length?<><Empty text={error||'School applications are currently closed.'}/>{draftToken&&<Link href={start}>{t("Start a new application")}</Link>}</>:
      <form ref={form} onSubmit={advance} noValidate>
        <div className="step-caption"><span>{t("Step")} {step+1} {lang==='fr'?'sur':'of'} 4</span>{t(applicationSteps[step])}</div>
        {embedded&&<SchoolSteps label={lang==='fr'?'Progression de l’inscription':'Registration progress'} current={step} labels={applicationSteps.map(t)} onBack={move}/>}
        <div className="apply-heading"><h1 tabIndex={-1} ref={heading}>{t(headings[step])}</h1><p>{t(instructions[step])}</p></div>
        <fieldset data-step hidden={step!==0}><legend className="entry-sr">{t("School country")}</legend>
          {(!market||choosing)&&<label className="field country-search">{t('Find your country')}<input type="search" value={countrySearch} onChange={e=>setCountrySearch(e.target.value)} onKeyDown={e=>{if(e.key==='Enter')e.preventDefault();}}/></label>}
          {!visibleMarkets.length&&<p role="status">{t('No enabled country matches your search.')}</p>}
          <div className="country-choices">{visibleMarkets.map(m=><label className="country-choice" key={m.code}>
            <input type="radio" name="country" value={m.code} checked={country===m.code} required disabled={!!(draftToken||account||admission)&&country!==m.code} onChange={()=>{choose(false);setCountrySearch('');setCountry(m.code);setSector('');setDraft(d=>({...d,educationSector:'',type:'',typeCode:'',regionCode:'',districtCode:''}));setError('');setSaved('');setEmailDraft('');}}/>
            <span className="country-flag" aria-hidden="true">{flag(m.code)}</span>
            <span className="choice-text"><strong>{countryName(m)}</strong></span>
            <span className="choice-radio" aria-hidden="true">{country===m.code&&<Check size={12}/>}</span>
          </label>)}</div>
          {market&&!draftToken&&!admission&&!account&&<button type="button" className="entry-link" onClick={()=>choose(!choosing)}>{t(choosing?'Keep selected country':'Change country')}</button>}
          {market&&!choosing&&!admission&&<p className="country-policy">{t(admissionModes[market.admission.mode as keyof typeof admissionModes])}{market.admission.mode==='request'&&' · '+t('After approval, we email a single-use invitation.')}</p>}
          {needsGate&&market&&<AdmissionGate key={market.code} market={market} record={admission} resume={pass} initialCode={inviteCode} showCode={hasCode} onRequested={setReceipt} onResume={resumeAdmission} storageKey={storageKey}/>}
          {admission&&!draftToken&&<button type="button" className="entry-link" onClick={()=>{sessionStorage.removeItem(storageKey);location.assign('/apply');}}>{t("Start a different registration")}</button>}
          {draftToken&&<p className="entry-foot">{t("Resuming your emailed draft.")} <Link href={start}>{t("Start a new application")}</Link></p>}
        </fieldset>
        <fieldset data-step hidden={step!==1}><legend className="entry-sr">{t("School details")}</legend><div className="form-grid">
          {schoolFields.map(field=>field.name==='type'?<InstitutionFields types={market?.types||[]} initialCode={draft.typeCode} key={field.name+country} allowed={market?.sectors} onSector={setSector} initialSector={draft.educationSector} initialType={draft.type}/>:field.name==='legalName'&&(admission||draftInstitution)?<label key="verified-name" className="field">{t("Registered school name")}<input name="legalName" value={admission?.institution||draftInstitution} readOnly/></label>:field.name==='email'&&(draftToken||account||admission)?<label key="email" className="field"><span>{t("Work email")}</span><input type="email" name="email" value={draft.email} readOnly required/></label>:<Control key={field.name} field={{...field,label:t(field.label),hint:field.hint?t(field.hint):undefined,value:draft[field.name]}}/>)}
          <LocationFields key={country} country={country} initialRegion={draft.regionCode} initialDistrict={draft.districtCode}/>
          <label className="field"><span>{t("Estimated enrolment *")}</span><input name="enrolment" type="number" min="0" max="1000000" step="1" defaultValue={draft.enrolment} required/></label>
          {changedSector&&<label className="field full"><span>{t("Required documents for")} {sectorName(sector)}: {labels.join(', ')||'None'}</span><span><input key={sector} type="checkbox" name="confirmSector" required/> {t("I have reviewed the requirements for this education system.")}</span></label>}
          <IntakeQuestions key={country+sector} intake={intake} answers={pinned?draft.answers:[]}/>
        </div></fieldset>
        <fieldset data-step hidden={step!==2}><legend className="entry-sr">{t("Campuses and modules")}</legend>
          {Array.from({length:campusCount},(_,i)=><div className="campus-block" key={i}><h2>Campus {i+1}</h2><div className="form-grid">
            <Control field={{name:'campusName'+i,label:t('Campus name'),value:draft['campusName'+i]||(i===0?'Main campus':''),required:i>0}}/>
            <Control field={{name:'campusAddress'+i,label:t('Campus address'),value:draft['campusAddress'+i],required:i>0,hint:i===0?'Defaults to your school address.':undefined}}/>
          </div></div>)}
          <div className="campus-actions"><button className="button secondary small" type="button" disabled={campusCount>=30} onClick={()=>setCampusCount(c=>c+1)}><Plus size={14}/> {t("Add campus")}</button>
          {campusCount>1&&<button type="button" className="entry-link" onClick={()=>setCampusCount(c=>c-1)}>{t("Remove last campus")}</button>}</div>
          <h2>{t("Modules of interest")}</h2><PackageModules key={country+sector} packages={market?.packages||[]} sector={sector} initial={draft.modules||[]}/>
        </fieldset>
        <fieldset data-step hidden={step!==3}><legend className="entry-sr">Review and submit</legend>
          <dl className="review-list">{[['Country',market?.name,0],['School',summary.name,1],['Education system',sectorName(summary.educationSector),1],['Contact',summary.email,1],['Campuses',campusCount,2],['Modules',summary.modules?.join(', '),2]].map(([label,value,i])=><div key={label}><dt>{t(String(label))}</dt><dd>{value}</dd><button type="button" aria-label={'Edit '+label} className="entry-link" onClick={()=>move(Number(i))}>{t("Edit")}</button></div>)}</dl>
          <details className="review-details"><summary>{t("View full school and campus details")}</summary>
            <dl>{schoolFields.filter(field=>summary[field.name]).map(field=><div key={field.name}><dt>{t(field.label)}</dt><dd>{summary[field.name]}</dd></div>)}
              {summary.location&&<div><dt>{t("Registered location")}</dt><dd>{summary.location}</dd></div>}<div><dt>{t("Estimated enrolment")}</dt><dd>{summary.enrolment}</dd></div>
              {Array.from({length:campusCount},(_,i)=><div key={i}><dt>Campus {i+1}</dt><dd>{summary['campusName'+i]||'Main campus'} · {summary['campusAddress'+i]||summary.address}</dd></div>)}
            </dl>
          </details>
          <div key={country+sector} className="country-requirements">
            {market?.verificationRequirements&&<p>{lang==='fr'&&market.verificationRequirementsFr||market.verificationRequirements}</p>}
            {!!labels.length&&<><h2>{t("Required documents")}</h2><p id="document-upload-help">{t("Upload PDF, PNG, or JPG files, up to 2 MB in total. Interrupted transfers resume when you select the same file.")}</p>
              {labels.map((label:string,i:number)=><label className="field" key={label}><span>{label}</span><input name={'document'+i} type="file" aria-describedby="document-upload-help" accept=".pdf,.png,.jpg,.jpeg" required={!files.some(f=>f.label===label&&f.clean)}/>{files.filter(f=>f.label===label).map(f=><small key={f.id} role="status">{f.filename} · {f.clean?t('Received'):Math.round(100*f.received/f.size)+'% · '+t('Select the same file to resume.')}</small>)}</label>)}</>}
            {market?.dpaText&&<><details><summary>{t("Data processing agreement ·")} {market.dpaVersion}</summary><p className="preserve">{lang==='fr'&&market.dpaTextFr||market.dpaText}</p></details><Control field={{type:'checkbox',name:'acceptDpa',label:t('I accept the data processing agreement.'),required:true}}/></>}
            {market?.termsText&&<details><summary>{t("Read application terms for")} {market.name}</summary><p className="preserve">{lang==='fr'&&market.termsTextFr||market.termsText}</p></details>}
            <Control field={{type:'checkbox',name:'accepted',label:t('I am authorized to apply for this school and accept the application terms.'),required:true}}/>
          </div>
        </fieldset>
        {error&&<p className="error" role="alert">{t(error)}</p>}{saved&&<p className="notice" role="status">{t(saved)}</p>}
        {step>0&&security.widget}
        {emailDraft&&<Link href={emailDraft}>Open emailed draft in demo</Link>}
        <div className="wizard-actions">
          {step>0&&<button type="button" className="entry-link back" disabled={busy} onClick={()=>move(step-1)}><ArrowLeft size={15}/> {t("Back")}</button>}
          {(step!==0||!needsGate||cleared)&&<button type="submit" className="button primary" disabled={busy}>{t(step===3?(busy?'Submitting…':'Submit application'):'Continue')}<ArrowRight size={16}/></button>}
        </div>
        {step>0&&<button type="button" className="entry-link draft-action" disabled={busy} onClick={persist}><Save size={15}/> {t("Save draft")}</button>}
      </form>}
    </section>;
  if(embedded)return <div lang={lang} className="entry embedded-wizard card"><LanguagePicker/>{content}</div>;
  return <PublicShell title="School registration" description="Apply for your school’s workspace." step={ready&&markets.length&&!result&&!receipt?step:undefined} onStep={move}>{content}</PublicShell>;
}
