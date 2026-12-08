'use client';
import {useRegistrationLanguage} from './registration-language';
import {useState} from 'react';
import {api,type Item} from './components';
import {admissionCharges,admissionPrice,type AdmissionPolicy} from '../shared/admission';
import {useSecurityCheck} from './captcha';

export function newResumeKey(){
  return Array.from(crypto.getRandomValues(new Uint8Array(32)),n=>n.toString(16).padStart(2,'0')).join('');
}
export function AdmissionGate({market,record,resume,initialCode,onResume,storageKey}:{market:Item;record?:Item;resume:string;initialCode:string;onResume:(secret:string)=>Promise<void>;storageKey:string}){
  const {lang,t}=useRegistrationLanguage();
  const [institution,setInstitution]=useState(''),[email,setEmail]=useState(''),[code,setCode]=useState(initialCode);
  const [selectedMethod,setMethod]=useState(''),[message,setMessage]=useState(''),[busy,setBusy]=useState(false);
  const security=useSecurityCheck();
  const methods:string[]=record?.availableMethods||[];
  const method=methods.includes(selectedMethod)?selectedMethod:methods[0];
  const policy:AdmissionPolicy=record?.policy||market.admission;
  const cleared=record&&(policy.charge==='none'||record.payment?.state==='paid'&&!Number(record.payment.refunded));
  async function run(action:()=>Promise<void>){
    if(busy)return;setBusy(true);setMessage('');
    try{await action();}catch(e){setMessage((e as Error).message);}finally{setBusy(false);security.reset();}
  }
  async function redeem(){
    const next=sessionStorage.getItem(storageKey+'-redeem')||newResumeKey();
    sessionStorage.setItem(storageKey+'-redeem',next);
    await api('/v1/admission/redeem',{code,resume:next,captchaToken:security.token});
    await onResume(next);sessionStorage.removeItem(storageKey+'-redeem');
  }
  async function pay(){
    const result=await api('/v1/admission/checkout',{resume,method});
    if(result.form){
      const form=document.createElement('form');form.method='POST';form.action=result.form.action;
      for(const [name,value] of Object.entries(result.form.fields)){const field=document.createElement('input');field.type='hidden';field.name=name;field.value=String(value);form.append(field);}
      document.body.append(form);form.submit();
    }else window.location.assign(result.url);
  }
  if(record?.state==='submitted')return <p className="notice">This registration was submitted. <a href="/onboarding">{t("Open your applicant workspace")}</a></p>;
  if(record&&!record.countryEnabled)return <p className="notice">Registration is currently closed in this country. Keep your private resume link and payment reference for support.</p>;
  if(cleared)return <p className="notice">{t("Registration cleared for")} {record.institution}. {policy.charge!=='none'&&'Payment received · '+record.payment.reference}</p>;

  return <section className="card padded admin-stack"><h2>{t(record?'Registration payment':policy.mode==='request'?'Request access':['invite','paused'].includes(policy.mode)?'Redeem your invitation':'Verify your registration contact')}</h2>
    {policy.charge!=='none'&&<div><strong>{admissionCharges[policy.charge]} · {admissionPrice(policy)}</strong><p className="preserve">{policy.terms}</p></div>}
    {record?<><p>{record.institution} · {record.email}</p>{record.payment&&<p>Status · {Number(record.payment.refunded)?'Refund recorded':record.payment.state} · {record.payment.reference}</p>}
      {record.payment?.state==='exception'&&<p>The amount or currency needs review. Share the payment reference with support.</p>}
      {!methods.length&&(!record.payment||record.payment.state==='failed')&&<p>No payment method is available for this currency. Contact support before paying.</p>}
      {!!methods.length&&<><label className="field">{t("Payment method")}<select value={method} onChange={e=>setMethod(e.target.value)}>{methods.map(m=><option key={m} value={m}>{m==='card'?'Card':m==='bank_transfer'?'Bank transfer':'Mobile money'}</option>)}</select></label>
        <button type="button" className="button primary" disabled={busy} onClick={()=>void run(pay)}>{t("Continue to payment")}</button></>}
      {record.payment&&<button type="button" className="button secondary" disabled={busy} onClick={()=>void run(async()=>{
        await api('/v1/admission/check-payment',{resume,transaction:new URLSearchParams(location.search).get('transaction_id')||undefined});await onResume(resume);
      })}>{t("Check payment status")}</button>}</>:
      <>{policy.mode==='paused'&&<p>New registrations are paused. Use a valid existing invitation or your private resume link.</p>}{!['invite','paused'].includes(policy.mode)&&<><label className="field">{t("Institution name")}<input value={institution} onChange={e=>setInstitution(e.target.value)}/></label>
        <label className="field">{t("Institution work email")}<input type="email" value={email} onChange={e=>setEmail(e.target.value)}/></label>
        <button type="button" className="button secondary" disabled={busy||!email||!institution.trim()} onClick={()=>void run(async()=>{
          await api('/v1/admission/request',{country:market.code,institution,email,locale:lang,captchaToken:security.token});
          setMessage(policy.mode==='request'?'Request received. Check your email to verify your address and track your request.':'If eligible, your registration invitation will arrive by email.');
        })}>{t(policy.mode==='request'?'Request registration access':'Email my invitation')}</button></>}
        <label className="field">{t("Registration code")}<input autoComplete="off" value={code} onChange={e=>setCode(e.target.value.trim())}/></label>
        {security.widget}<button type="button" className="button primary" disabled={busy||!code} onClick={()=>void run(redeem)}>{t("Redeem code")}</button></>}
    <a href="/registration">{t('Track a request')}</a>
    {message&&<p role="status">{t(message)}</p>}
  </section>;
}
