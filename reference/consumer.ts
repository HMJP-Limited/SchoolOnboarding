import {provisionReference} from './provisioning';
import {link,mkdir,readFile,unlink,writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {createHash,randomUUID} from 'node:crypto';
import { createServer } from 'node:http';
import { timingSafeEqual } from 'node:crypto';
import { webhookSignature } from '../server/events';
import { countryCode } from '../server/policy';

type Decision={tenantId:string;country:string;educationSector:string;allowed:boolean;revision:number;expiresAt:string;reason:string};
const country=process.env.REFERENCE_COUNTRY||'NG';
const sector=process.env.REFERENCE_EDUCATION_SECTOR||'k12';
if(!['k12','higher'].includes(sector))throw new Error('Select k12 or higher for the reference education system.');
const deploymentId=process.env.REFERENCE_DEPLOYMENT_ID||country.toLowerCase()+(sector==='k12'?'-sms':'-higher');
const service=process.env.REFERENCE_SMS_TOKEN;
const signing=process.env.REFERENCE_SIGNING_SECRET;
const api=(process.env.REFERENCE_PORTAL_API||'http://127.0.0.1:4000/api/v1').replace(/\/$/,'');
if(!countryCode.test(country)||!service||!signing) throw new Error('Set a country, service token, and webhook signing secret.');
const cache=new Map<string,Decision>();
const revisions=new Map<string,number>();

async function decision(tenant:string,module:string,campusId:string|null,existingSession:boolean) {
  const key=JSON.stringify([tenant,module,campusId]);
  const old=cache.get(key);
  try {
    const response=await fetch(api+'/sms/'+encodeURIComponent(tenant)+'/access-check',{
      method:'POST',headers:{'content-type':'application/json',authorization:'Bearer '+service},
      body:JSON.stringify({module,campusId:campusId||undefined}),signal:AbortSignal.timeout(3000),
    });
    if(!response.ok && response.status<500){cache.delete(key);return {allowed:false,reason:'tenant_not_authorized'};}
    if(!response.ok) throw new Error('Portal unavailable');
    const fresh=await response.json() as Decision;
    if(fresh.country!==country || fresh.educationSector!==sector || fresh.revision<(revisions.get(tenant)||0)){cache.delete(key);return {allowed:false,reason:'tenant_state_changed'};}
    if(cache.size>=10000) cache.clear();
    cache.set(key,fresh);
    return fresh;
  } catch {
    if(existingSession && old?.allowed && Date.parse(old.expiresAt)>Date.now() && old.revision>=(revisions.get(tenant)||0)) return {...old,cached:true};
    return {allowed:false,reason:'portal_unavailable'};
  }
}

const server=createServer(async(req,res)=>{
  const send=(status:number,value:unknown)=>{res.writeHead(status,{'content-type':'application/json','cache-control':'no-store'});res.end(JSON.stringify(value));};
  try {
    const url=new URL(req.url||'/','http://localhost');
    if(req.method==='GET' && url.pathname==='/health') return send(200,{country,educationSector:sector});
    if(req.method==='POST' && url.pathname==='/events') {
      const chunks:Buffer[]=[];let bytes=0;
      for await(const chunk of req) {
        bytes+=chunk.length;
        if(bytes>32768) return send(413,{error:'Request too large'});
        chunks.push(chunk);
      }
      const raw=Buffer.concat(chunks).toString();
      const timestamp=String(req.headers['x-event-timestamp']||'');
      const expected=Buffer.from(webhookSignature(signing,timestamp,raw));
      if(!/^\d+$/.test(timestamp)||Math.abs(Date.now()/1000-Number(timestamp))>300||
          !['x-event-signature','x-event-signature-previous'].some(header=>{
            const supplied=Buffer.from(String(req.headers[header]||''));
            return supplied.length===expected.length&&timingSafeEqual(supplied,expected);
          })) return send(403,{error:'Invalid signature'});
      const event=JSON.parse(raw);
      if(event.country!==country || event.deploymentId!==deploymentId||(event.educationSector||'k12')!==sector) return send(403,{error:'Event outside scope'});
      if(event.type==='integration.test')return send(200,{received:true,type:event.type});
      if(typeof event.tenantId!=='string'||!Number.isInteger(event.revision))return send(400,{error:'Invalid tenant event'});
      if(process.env.REFERENCE_PROVISION_DIR&&['tenant.created','tenant.provisioning.requested','tenant.placement.changed'].includes(event.type)){
        const directory=process.env.REFERENCE_PROVISION_DIR;
        try{await provisionReference(event,api,service!,async school=>{
          await mkdir(directory,{recursive:true,mode:0o700});
          const file=join(directory,createHash('sha256').update(school.id).digest('hex')+'.json');
          const payload=JSON.stringify({id:school.id,country,educationSector:sector,deploymentId});
          const staged=file+'.'+randomUUID()+'.tmp';
          try{
            await writeFile(staged,payload,{flag:'wx',mode:0o600,flush:true});
            try{await link(staged,file);}catch(error){
              if((error as NodeJS.ErrnoException).code!=='EEXIST'||await readFile(file,'utf8')!==payload)throw error;
            }
          }finally{await unlink(staged).catch(()=>{});}
        });}catch{return send(503,{error:'Provisioning retry required'});}
      }
      if(event.revision>(revisions.get(event.tenantId)||0)) {
        revisions.set(event.tenantId,event.revision);
        for(const [key,cached] of cache) if(cached.tenantId===event.tenantId && cached.revision<event.revision) cache.delete(key);
      }
      return send(200,{received:true});
    }
    if(req.method==='GET' && url.pathname==='/decision') {
      if(req.headers.authorization!=='Bearer '+service) return send(403,{error:'Reference credentials required'});
      const tenant=url.searchParams.get('tenant'),module=url.searchParams.get('module');
      if(!tenant||!module) return send(400,{error:'Tenant and module are required'});
      return send(200,await decision(tenant,module,url.searchParams.get('campus'),url.searchParams.get('existingSession')==='true'));
    }
    return send(404,{error:'Unknown route'});
  } catch {return send(400,{error:'Invalid request'});}
});
server.listen(Number(process.env.REFERENCE_PORT||4100),process.env.REFERENCE_HOST||'127.0.0.1');
