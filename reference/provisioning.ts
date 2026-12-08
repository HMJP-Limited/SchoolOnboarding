type RegistrationEvent={tenantId:string;deploymentId:string;country:string;educationSector:string;revision:number};
type Snapshot={id:string;deploymentId:string;country:string;educationSector:string;grants:{module:string;enabled:boolean;readiness:string}[]};

// The reference deployment provisions only its local demonstration SIS.
export async function provisionReference(event:RegistrationEvent,api:string,token:string,create:(snapshot:Snapshot)=>Promise<void>,request:typeof fetch=fetch){
  const root=api+'/sms/'+encodeURIComponent(event.tenantId),headers={authorization:'Bearer '+token,'content-type':'application/json'};
  const snapshot=await request(root+'/snapshot',{headers,signal:AbortSignal.timeout(5000)});
  if(!snapshot.ok)throw new Error('Could not retrieve the assigned school snapshot.');
  const school=await snapshot.json() as Snapshot;
  if(school.id!==event.tenantId||school.deploymentId!==event.deploymentId||school.country!==event.country||school.educationSector!==event.educationSector)throw new Error('The snapshot does not match the assigned deployment.');
  const grant=school.grants.find(g=>g.module==='SIS'&&g.enabled);
  if(!grant)return;
  await create(school);
  if(grant.readiness==='ready')return;
  const reply=await request(root+'/readiness',{method:'POST',headers,body:JSON.stringify({module:'SIS',state:'ready',revision:event.revision}),signal:AbortSignal.timeout(5000)});
  if(!reply.ok)throw new Error('Could not acknowledge SIS provisioning.');
}
