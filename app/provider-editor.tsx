'use client';
import { useEffect,useState,type FormEvent } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { ArrowLeft, Info } from 'lucide-react';
import { api,Control,Empty,type Field,type Item } from './components';

type Run=(path:string,body:unknown,message?:string)=>Promise<Item>;
export const emailProviders:Record<string,string>={smtp:'SMTP relay',postmark:'Postmark',aws_ses:'Amazon SES',brevo:'Brevo',google:'Google Workspace / Gmail',sendgrid:'Twilio SendGrid',resend:'Resend',mailgun:'Mailgun'};
export const textProviders:Record<string,string>={twilio:'Twilio',termii:'Termii',"africastalking":"Africa’s Talking",aws_sns:'Amazon SNS',vonage:'Vonage'};
const all={...emailProviders,...textProviders};
const field=(name:string,label:string,value?:any,extra:Partial<Field>={}):Field=>({name,label,value,...extra});
const hints:Record<string,string>={
  smtp:'Use an SMTP connection URL, including its credentials. Use an SMTP environment reference to reuse an existing server secret.',
  postmark:'Use a Postmark server token for transactional mail. A webhook password enables delivery events and inbound replies.',
  aws_ses:'Use an IAM role on the worker or enter a scoped AWS key. Verify the sender in the selected SES region.',
  brevo:'Use a Brevo v3 API key and a verified transactional sender.',
  google:'Use a Google OAuth client configured for Gmail SMTP and the refresh token for the sending mailbox.',
  sendgrid:'Use a SendGrid API key with Mail Send access and a verified sender identity.',
  resend:'Use a Resend API key and a sender from a verified domain.',
  mailgun:'Choose the region where the verified sending domain is registered.',
  twilio:'Use the account SID, auth token, and an E.164 sending number configured for outbound messaging.',
  termii:'Use your registered Termii sender ID, API key, and approved channel.',
  africastalking:'Use the application username and API key. Sandbox mode uses the sandbox endpoint.',
  aws_sns:'Use an IAM role on the worker or scoped AWS keys, and select the region enabled for text messaging.',
  vonage:'Use the Vonage SMS API key and secret with an approved sending number or sender ID.',
};

export function ProviderEditor({data,identifier,channel,run}:{data:Item;identifier:string;channel?:string;run:Run}){
  const [profiles,setProfiles]=useState<Item[]>([]);
  const [loaded,setLoaded]=useState(false),[error,setError]=useState('');
  const creating=identifier==='new';
  useEffect(()=>{
    if(creating||!data.actor.owner)return;
    let active=true;
    api('/v1/providers').then(value=>{if(active){setProfiles(value.providers);setLoaded(true);}}).catch(e=>{if(active)setError(e.message);});
    return ()=>{active=false;};
  },[creating,data.actor.owner,identifier]);
  if(!data.actor.owner)return <Empty text="Company owner access is required to manage messaging providers."/>;
  if(!creating&&!loaded)return <Empty text={error||'Loading messaging provider…'}/>;
  const profile=profiles.find(p=>p.id===identifier);
  if(!creating&&!profile)return <Empty text="Messaging provider not found."/>;
  return <ProviderForm key={identifier} data={data} profile={profile} channel={profile?.channel||(channel==='text'?'text':'email')} run={run}/>;
}
function ProviderForm({data,profile,channel,run}:{data:Item;profile?:Item;channel:string;run:Run}){
  const router=useRouter();
  const selectedChannel=profile?.channel||channel;
  const drivers=selectedChannel==='text'?textProviders:emailProviders;
  const [driver,setDriver]=useState(profile?.driver||Object.keys(drivers)[0]);
  const [country,setCountry]=useState(profile?.country||'');
  const [mode,setMode]=useState(profile?.mode||'test');
  const [workload,setWorkload]=useState(Boolean(profile?.config?.workloadIdentity));
  const [error,setError]=useState(''),[busy,setBusy]=useState(false);
  const config=profile?.config||{};
  const isAws=driver==='aws_ses'||driver==='aws_sns';
  const credentials:Record<string,string>={smtp:'SMTP connection URL',postmark:'Postmark server token',aws_ses:'AWS secret access key',
    brevo:'Brevo API key',google:'Google OAuth client secret',sendgrid:'SendGrid API key',resend:'Resend API key',mailgun:'Mailgun private API key',
    twilio:'Twilio auth token',termii:'Termii API key',africastalking:"Africa’s Talking API key",aws_sns:'AWS secret access key',vonage:'Vonage API secret'};
  const account:Record<string,string>={twilio:'Twilio account SID',africastalking:'Application username',aws_ses:'AWS access key ID',aws_sns:'AWS access key ID',
    google:'Google OAuth client ID',mailgun:'Verified sending domain',vonage:'Vonage API key'};
  const senderNames:Record<string,string>={twilio:'Sender phone (E.164)',termii:'Termii sender ID',africastalking:'Sender name or shortcode (optional)',aws_sns:'SMS sender ID (optional)',vonage:'Approved sender ID'};
  const awsRegion=[field('region','AWS region',config.region,{required:true,hint:'For example, eu-west-1.'})];
  async function submit(e:FormEvent<HTMLFormElement>){
    e.preventDefault();setBusy(true);setError('');
    const values=Object.fromEntries(new FormData(e.currentTarget));
    try{
      await run('/v1/providers',{...values,id:profile?.id,country,mode,driver,channel:selectedChannel,
        workloadIdentity:isAws&&workload,priority:Number(values.priority),enabled:Boolean(values.enabled)},'Messaging provider saved.');
      router.push('/settings?tab=providers');
    }catch(e){setError((e as Error).message);}finally{setBusy(false);}
  }
  return <>
    <Link href="/settings?tab=providers" className="back"><ArrowLeft size={16}/>Providers</Link>
    <div className="page-head"><div><h1>{profile?'Manage '+profile.name:selectedChannel==='email'?'Add email provider':'Add text messaging provider'}</h1>
      <p>Choose a provider and configure the sender and credentials for its country and environment.</p></div></div>
    <div className="admin-editor">
      <form className="admin-stack" onSubmit={submit}>
        {error&&<p className="error" role="alert">{error}</p>}
        <section className="card admin-panel"><div className="card-head"><h2>Provider profile</h2></div>
          <div className="form-grid padded">
            <label className="field"><span>Provider</span><select aria-label="Provider" value={driver} disabled={Boolean(profile)} onChange={e=>{setDriver(e.target.value);setWorkload(false);}}>{Object.entries(drivers).map(([value,label])=><option key={value} value={value}>{label}</option>)}</select></label>
            <Control field={field('name','Profile name',profile?.name,{required:true})}/>
            <label className="field"><span>Country scope</span><select aria-label="Country scope" value={country} disabled={Boolean(profile)} onChange={e=>setCountry(e.target.value)}><option value="">Company default</option>{data.countries.map((c:Item)=><option key={c.code} value={c.code}>{c.name}</option>)}</select></label>
            <label className="field"><span>Environment</span><select aria-label="Environment" value={mode} disabled={Boolean(profile)} onChange={e=>setMode(e.target.value)}><option value="test">Sandbox</option><option value="live">Live</option></select></label>
            <Control field={field('priority','Routing priority',profile?.priority??10,{type:'number',required:true})}/>
            <Control field={field('enabled','Enable provider',profile?.enabled||false,{type:'checkbox'})}/>
          </div>
        </section>
        <section className="card admin-panel" key={driver}><div className="card-head"><h2>{all[driver]} configuration</h2></div>
          <div className="form-grid padded">
            <Control field={field('sender',selectedChannel==='email'?(driver==='google'?'Google mailbox email':'Sender email'):senderNames[driver],config.sender,{type:selectedChannel==='email'?'email':'text',required:!['africastalking','aws_sns'].includes(driver)})}/>
            {selectedChannel==='email'&&<>
              <Control field={field('senderName','Sender display name',config.senderName)}/>
              <Control field={field('replyTo','Reply-to email',config.replyTo,{type:'email'})}/>
            </>}
            {isAws&&awsRegion.map(f=><Control key={f.name} field={f}/>)}
            {isAws&&<label className="field check full"><input type="checkbox" checked={workload} onChange={e=>setWorkload(e.target.checked)}/>Use the worker’s AWS workload identity</label>}
            {account[driver]&&(!isAws||!workload)&&<Control field={field('account',account[driver],config.account,{required:true})}/>}
            {['postmark','aws_ses'].includes(driver)&&<Control field={field('configurationSet',driver==='postmark'?'Transactional message stream':'SES configuration set',config.configurationSet)}/>}
            {driver==='mailgun'&&<Control field={field('apiRegion','Mailgun API region',config.apiRegion||'us',{options:[{value:'us',label:'United States'},{value:'eu',label:'Europe'}]})}/>}
            {driver==='termii'&&<>
              <Control field={field('apiRegion','Termii API host',config.apiRegion||'global',{options:[{value:'global',label:'Termii API v3'},{value:'ng',label:'Termii Nigeria'}]})}/>
              <Control field={field('textChannel','Messaging channel',config.textChannel||'generic',{options:[{value:'generic',label:'Generic'},{value:'dnd',label:'DND'}]})}/>
            </>}
            {!isAws||!workload?<><Control field={field('credential',credentials[driver],'',{type:'password',hint:profile?.hasCredential?'Leave empty to keep the saved credential.':'Stored encrypted.'})}/>
              <Control field={field('environmentRef','Server secret reference',profile?.environmentRef,{hint:isAws||driver==='google'?'Server secret must be JSON with secret and optional extra.':'Optional alternative to entering the credential.'})}/>
            </>:null}
            {driver==='google'&&<Control field={field('credentialExtra','Google refresh token','',{type:'password',hint:'Provide it with a new client secret.'})}/>}
            {isAws&&!workload&&<Control field={field('credentialExtra','AWS session token (temporary keys)','',{type:'password'})}/>}
            {driver==='postmark'&&<Control field={field('webhookSecret','Inbound and delivery webhook password','',{type:'password'})}/>}
            {mode==='test'&&<Control field={field('testRecipient',selectedChannel==='email'?'Allowed test email':'Allowed test phone',config.testRecipient,{type:selectedChannel==='email'?'email':'text'})}/>}
          </div>
        </section>
        <div className="dialog-actions admin-save"><Link href="/settings?tab=providers" className="button secondary">Cancel</Link><button className="button primary" disabled={busy}>{busy?'Saving…':profile?'Save provider':'Create provider'}</button></div>
      </form>
      <aside className="card padded provider-hint"><Info size={19}/><h2>Before enabling</h2><p>{hints[driver]}</p><p>Use the provider test to check delivery with a known recipient.</p></aside>
    </div>
  </>;
}
