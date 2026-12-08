import {one,type Store} from '../server/db';
import {operatorCase,schoolCase} from '../server/registration';
import type {Actor} from '../server/policy';

export async function verifyFixtureInstitution(store:Store,actor:Actor,application:string){
  const row=await one(store,'SELECT id,email FROM admission_cases WHERE application_id=$1',[application]);
  if(!row)return; // Historical applications in upgrade fixtures.
  const email=await one(store,"SELECT payload FROM jobs WHERE key LIKE 'registration-access:%' AND payload->>'to'=$1 AND position($2 in (payload->>'body'))>0 ORDER BY available_at DESC LIMIT 1",[row.email,row.id]);
  await schoolCase(store,'open',{token:email!.payload.body.split('#key=')[1]});
  await operatorCase(store,actor,row.id,'verify',{authority:'Fixture register',number:application,method:'independent_callback',source:'Fixture authority directory',contact:'Fixture registrar',finding:'The named representative was confirmed.'});
}
