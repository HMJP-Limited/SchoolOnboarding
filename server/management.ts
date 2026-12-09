import {NotFoundException} from '@nestjs/common';
import {z} from 'zod';
import {type Store} from './db';
import {type Actor} from './policy';
import {key,market,note,ops,requireMarket,schoolAdmins,sector,service} from './management-access';
import {workQueue,workFilters,taskDetails,taskUpdate,updateTask} from './work-queue';
import {packageDirectory,packageImpact,packageInput,publishPackage} from './packages';
import {addRecovery,closeRecovery,setLaunchScope,launchAction,launchReadiness,recordRehearsal,rehearsalInput,recoveryInput,renewalDesk} from './market-management';
import {finishStep,implementation,implementationTemplate,permissionAction,permissions,saveTemplate,successAccount,successChange,templateInput} from './school-management';
export async function management(store:Store,user:Actor,method:string,section:string,record:string|undefined,action:string|undefined,params:URLSearchParams,body:unknown){
  const country=market.optional().parse(params.get('country')||undefined);
  if(method==='GET'){
    if(section==='schools'){
      const area=z.enum(['implementation','success','access']).parse(params.get('area'));
      const roles=area==='access'?['owner','support']:area==='implementation'?ops:service;
      const members=user.memberships.filter(m=>!m.tenant_id&&roles.includes(m.role));
      const mine=user.memberships.filter(m=>m.tenant_id&&schoolAdmins.includes(m.role)&&area!=='success').map(m=>m.tenant_id);
      return (await store.query(`SELECT id,name,country,education_sector FROM tenants WHERE ($1::boolean OR country=ANY($2::text[]) OR id=ANY($3::text[]))
       AND ($4::text IS NULL OR country=$4) ORDER BY name,id`,[members.some(m=>!m.country),members.map(m=>m.country).filter(Boolean),mine,country||null])).rows;
    }
    if(section==='work')return record?taskDetails(store,user,record):workQueue(store,user,country,workFilters.parse(Object.fromEntries(params)));
    if(section==='renewals')return renewalDesk(store,user,country);
    if(section==='packages')return packageDirectory(store,user,country);
    if(section==='launch'&&record)return launchReadiness(store,user,market.parse(record));
    if(section==='templates'&&record){requireMarket(user,ops,record);return {steps:await implementationTemplate(store,market.parse(record),sector.parse(params.get('sector')))};}
    if(section==='implementation'&&record)return implementation(store,user,record);
    if(section==='success'&&record)return successAccount(store,user,record);
    if(section==='access'&&record)return permissions(store,user,record);
  }
  if(method==='POST'){
    if(section==='work'&&record)return updateTask(store,user,record,taskUpdate.parse(body));
    if(section==='renewals'&&!record)return addRecovery(store,user,recoveryInput.parse(body));
    if(section==='renewals'&&record&&action==='close')return closeRecovery(store,user,record);
    if(section==='packages'&&record==='preview')return packageImpact(store,user,packageInput.parse(body));
    if(section==='packages'&&record==='publish')return publishPackage(store,user,packageInput.parse(body),z.object({confirmation:key}).parse(body).confirmation);
    if(section==='launch'&&record&&action==='rehearsal')return recordRehearsal(store,user,market.parse(record),rehearsalInput.parse(body));
    if(section==='launch'&&record&&action==='scope')return setLaunchScope(store,user,market.parse(record),z.object({sectors:z.array(sector).min(1).max(2)}).parse(body).sectors);
    if(section==='launch'&&record&&action)return launchAction(store,user,market.parse(record),action,z.object({item:key.optional()}).parse(body).item);
    if(section==='templates')return saveTemplate(store,user,templateInput.parse(body));
    if(section==='implementation'&&record&&action)return finishStep(store,user,record,action,z.object({note:note}).parse(body).note);
    if(section==='success'&&record&&action)return successChange(store,user,record,action,body);
    if(section==='access'&&record&&action)return permissionAction(store,user,record,action,body);
  }
  throw new NotFoundException();
}
