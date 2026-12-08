'use client';
import {Skeleton} from './skeleton';
import {useEffect,useRef,useState,type FormEvent} from 'react';
import {api,Control} from './components';
import {captchaNames,captchaProviders,type CaptchaConfig,type CaptchaProvider} from '../shared/captcha';

type WidgetApi={
  render:(node:HTMLElement,options:Record<string,unknown>)=>string|number;
  reset:(id:string|number)=>void;
  remove?:(id:string|number)=>void;
};
const scripts={
  turnstile:['turnstile','https://challenges.cloudflare.com/turnstile/v0/api.js'],
  recaptcha:['grecaptcha','https://www.google.com/recaptcha/api.js'],
  hcaptcha:['hcaptcha','https://js.hcaptcha.com/1/api.js']
};
const loading=new Map<CaptchaProvider,Promise<WidgetApi>>();
function loadWidget(provider:CaptchaProvider){
  const existing=loading.get(provider);
  if(existing)return existing;
  const [globalName,url]=scripts[provider];
  const globals=window as unknown as Record<string,WidgetApi|(()=>void)>;
  const promise=new Promise<WidgetApi>((resolve,reject)=>{
    const script=document.createElement('script');
    const callback='schoolOpsCaptcha_'+provider;
    const finish=(failed:boolean)=>{
      clearTimeout(timeout);delete globals[callback];
      const sdk=globals[globalName] as WidgetApi|undefined;
      if(failed||!sdk?.render){script.remove();loading.delete(provider);reject(new Error('Could not load the security check.'));}
      else resolve(sdk);
    };
    const timeout=setTimeout(()=>finish(true),15000);
    globals[callback]=()=>finish(false);
    script.onerror=()=>finish(true);
    script.src=url+'?render=explicit&onload='+callback;script.async=true;document.head.append(script);
  });
  loading.set(provider,promise);return promise;
}
function SecurityCheck({onToken}:{onToken:(value:string)=>void}){
  const node=useRef<HTMLDivElement>(null);
  const [error,setError]=useState(''),[retry,setRetry]=useState(0),[loadingWidget,setLoadingWidget]=useState(false);
  useEffect(()=>{
    let alive=true,widget:string|number|undefined,sdk:WidgetApi|undefined;
    onToken('');setError('');
    async function setup(){
      const config=await api<CaptchaConfig>('/v1/registration-security');
      if(!alive||config.provider==='off')return;
      setLoadingWidget(true);
      sdk=await loadWidget(config.provider);
      if(!alive||!node.current)return;
      widget=sdk.render(node.current,{sitekey:config.siteKey,...(config.provider==='turnstile'?{action:'school_onboarding'}:{}),
        callback:(value:string)=>{if(alive){onToken(value);setError('');}},
        'expired-callback':()=>{if(alive){onToken('');setError('Security check expired.');}},
        'error-callback':()=>{if(alive){onToken('');setError('Security check unavailable.');}}
      });
    }
    setup().catch(()=>{if(alive)setError('Could not load the security check.');}).finally(()=>{if(alive)setLoadingWidget(false);});
    return ()=>{alive=false;if(sdk&&widget!==undefined){if(sdk.remove)sdk.remove(widget);else sdk.reset(widget);}};
  },[onToken,retry]);
  return <div>{loadingWidget&&<Skeleton kind="field" label="Loading security check…"/>}<div ref={node} key={retry}/>{error&&<p role="alert">{error} <button type="button" className="entry-link" onClick={()=>setRetry(v=>v+1)}>Retry check</button></p>}</div>;
}
export function useSecurityCheck(){
  const [token,setToken]=useState(''),[revision,setRevision]=useState(0);
  return {token,reset:()=>{setToken('');setRevision(n=>n+1);},widget:<SecurityCheck key={revision} onToken={setToken}/>};
}

type Configuration={active:'off'|CaptchaProvider;providers:{provider:CaptchaProvider;siteKey:string;hostname:string}[]};
export function CaptchaSettings(){
  const [settings,setSettings]=useState<Configuration>(),[provider,select]=useState<Configuration['active']>('off');
  const [message,setMessage]=useState(''),[busy,setBusy]=useState(false);
  useEffect(()=>{api<Configuration>('/v1/captcha-settings').then(s=>{setSettings(s);select(s.active);}).catch(e=>setMessage(e.message));},[]);
  const saved=settings?.providers.find(p=>p.provider===provider);
  async function save(event:FormEvent<HTMLFormElement>){
    event.preventDefault();const form=event.currentTarget,data=new FormData(form);setBusy(true);setMessage('');
    try{
      await api('/v1/captcha-settings',{provider,siteKey:data.get('siteKey'),hostname:data.get('hostname'),secret:data.get('secret')||undefined});
      form.reset();setSettings(await api<Configuration>('/v1/captcha-settings'));setMessage('Registration protection saved.');
    }catch(e){setMessage((e as Error).message);}finally{setBusy(false);}
  }
  return <section className="card"><div className="card-head"><div><h2>Registration protection</h2><p>Verify public submissions, emailed drafts and applicant access requests.</p></div></div>
    {!settings&&!message&&<Skeleton kind="form" label="Loading registration protection…"/>}{settings&&<form className="padded" onSubmit={save}><div className="form-grid">
      <label className="field"><span>Challenge provider</span><select value={provider} onChange={e=>select(e.target.value as Configuration['active'])}><option value="off">Disabled</option>{captchaProviders.map(p=><option key={p} value={p}>{captchaNames[p]}</option>)}</select></label>
      {provider!=='off'&&<div key={provider+JSON.stringify(saved)} className="admin-stack"><label className="field">Site key<input name="siteKey" defaultValue={saved?.siteKey} required/></label>
        <label className="field">Portal hostname<input name="hostname" placeholder="schools.example.org" defaultValue={saved?.hostname} required/></label>
        <Control field={{name:'secret',type:'password',label:'Secret key',required:!saved,hint:saved?'Leave blank to keep the stored secret.':undefined}}/></div>}
    </div><div className="dialog-actions"><button className="button primary" disabled={busy}>Save registration protection</button></div></form>}
    {message&&<p className="padded" role="status">{message}</p>}</section>;
}
