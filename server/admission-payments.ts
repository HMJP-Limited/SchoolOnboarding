import {stagedFiles} from './registration';
import {ConflictException,BadRequestException,NotFoundException,ServiceUnavailableException} from '@nestjs/common';
import {admissionPrice} from '../shared/admission';
import {z} from 'zod';
import {id,json,one,demo,type Database,type Store,type Row} from './db';
import {findStart,resumeKey} from './admission';
import {intakeAllowance,publicLink} from './intake-access';
import {audit,notify} from './events';
import {selectPaymentRule,paymentMethods} from './payment-routing';
import {directInterswitch,initializeGateway,interswitchFields,verifyMerchant} from './payments';
import {requireRole,type Actor} from './policy';
import {applyPayment} from './billing';

export async function admissionStatus(db:Database,secret:string){
  const r=await findStart(db,secret);
  const payment=await one(db,"SELECT reference,state,currency,amount,credited,refunded,paid_at,route_snapshot->>'method' AS method FROM admission_payments WHERE case_id=$1 ORDER BY created_at DESC LIMIT 1",[r.id]);
  const market=(await one(db,'SELECT state,config FROM countries WHERE code=$1',[r.country]))!;
  const countryEnabled=market.config.onboardingEnabled!==false&&['open','pilot'].includes(market.state);
  const availableMethods:string[]=[];
  if(countryEnabled&&r.state==='started'&&r.policy.charge!=='none'){
    if(payment?.state==='pending')availableMethods.push(payment.method);
    else if(!payment||payment.state==='failed')for(const method of paymentMethods){
      if(await selectPaymentRule(db,r.country,r.policy.currency,method,demo))availableMethods.push(method);
    }
  }
  const dossier=await one(db,'SELECT prepared,locale FROM registration_dossiers WHERE case_id=$1',[r.id]);
  return {id:r.id,country:r.country,email:r.email,institution:r.institution,policy:r.policy,state:r.state,applicationId:r.application_id,payment,countryEnabled,availableMethods,tracked:!!dossier,prepared:dossier?.prepared,locale:dossier?.locale,files:await stagedFiles(db,r.id)};
}

export const checkoutInput=z.object({resume:resumeKey,method:z.enum(paymentMethods)});
export const paymentCheck=z.object({resume:resumeKey,transaction:z.string().max(100).optional()});
export async function admissionCheckout(store:Store,input:z.infer<typeof checkoutInput>){
  const prepared=await store.transaction(async db=>{
    const r=await findStart(db,input.resume,true);
    if(r.state!=='started'||r.policy.charge==='none')throw new ConflictException('No registration payment is due.');
    const market=await one(db,'SELECT state,config FROM countries WHERE code=$1 FOR SHARE',[r.country]);
    if(!market||market.config.onboardingEnabled===false||!['open','pilot'].includes(market.state))throw new ConflictException('Registration is currently closed in this country.');
    let p=await one(db,"SELECT * FROM admission_payments WHERE case_id=$1 AND state<>'failed' FOR UPDATE",[r.id]);
    if(p&&p.state!=='pending')throw new ConflictException('Check the status of this payment.');
    if(!p){
      const route=await selectPaymentRule(db,r.country,r.policy.currency,input.method,demo);
      if(!route)throw new ServiceUnavailableException('This method is unavailable for your country and currency. Choose another method or contact support.');
      p=await one(db,`INSERT INTO admission_payments(reference,case_id,route_id,route_snapshot,currency,amount,state)
        VALUES($1,$2,$3,$4,$5,$6,'pending') RETURNING *`,['adm-'+id(),r.id,route.id,json(route),r.policy.currency,r.policy.amount]);
    }
    return {r,p:p!};
  });
  const {p,r}=prepared,route=p.route_snapshot;
  if(directInterswitch(route))return {form:interswitchFields(route,p,r.email),reference:p.reference};
  if(p.checkout_url)return {url:p.checkout_url,reference:p.reference};
  // Keep the reserved reference on timeouts. The same reference can be reconciled by a webhook or retried.
  return store.transaction(async db=>{
    const locked=await one(db,'SELECT * FROM admission_payments WHERE reference=$1 FOR UPDATE',[p.reference]);
    if(locked?.state!=='pending')throw new ConflictException('Check the status of this payment.');
    if(locked.checkout_url)return {url:locked.checkout_url,reference:p.reference};
    const url=await initializeGateway(db,route,p,p,r.email,publicLink('/apply?admissionReturn='+encodeURIComponent(p.reference)));
    await db.query('UPDATE admission_payments SET checkout_url=$2 WHERE reference=$1',[p.reference,url]);
    return {url,reference:p.reference};
  });
}
export async function verifyAdmissionPayment(store:Store,ref:string,routeId:string,transaction?:string,signedCurrency?:string){
  const p=await one(store,'SELECT * FROM admission_payments WHERE reference=$1 AND route_id=$2',[ref,routeId]);
  if(!p)throw new NotFoundException('Registration payment not found.');
  if(!['pending','exception'].includes(p.state))return {state:p.state};
  const v=await verifyMerchant(store,p.route_snapshot,ref,Number(p.amount),transaction,signedCurrency);
  if(v.reference!==ref)throw new BadRequestException('The verified payment reference differs.');
  const state=v.paid?(v.currency===p.currency&&v.amount===Number(p.amount)?'paid':'exception'):p.state==='exception'?'exception':v.failed?'failed':'pending';
  return store.transaction(async db=>{
    const row=await one(db,'SELECT state FROM admission_payments WHERE reference=$1 FOR UPDATE',[ref]);
    if(row?.state!==p.state||state===row.state)return {state:row?.state};
    if(state!=='pending'){
      await db.query("UPDATE admission_payments SET state=$2,reported_amount=$3,reported_currency=$4,paid_at=CASE WHEN $2='paid' THEN now() END WHERE reference=$1",[ref,state,Number.isSafeInteger(v.amount)?v.amount:null,v.currency||null]);
      const r=(await one(db,'SELECT * FROM admission_cases WHERE id=$1',[p.case_id]))!;
      await audit(db,'Payment gateway','admission.payment.'+state,ref,r.country);
      if(state==='paid')await notify(db,'admission-paid:'+ref,r.email,'Registration payment received',
        r.institution+' · '+admissionPrice(r.policy)+' · '+ref+'. Use your private registration resume link to continue.',r.country);
    }
    return {state};
  });
}
export async function checkAdmissionPayment(store:Store,input:z.infer<typeof paymentCheck>){
  const r=await findStart(store,input.resume);
  const p=await one(store,'SELECT * FROM admission_payments WHERE case_id=$1 ORDER BY created_at DESC LIMIT 1',[r.id]);
  if(!p)throw new NotFoundException();
  if(!await intakeAllowance(store,'admission-payment-check',r.id,15,60))throw new BadRequestException('Wait a minute before checking again.');
  return verifyAdmissionPayment(store,p.reference,p.route_id,input.transaction);
}
export async function operatorPaymentCheck(store:Store,actor:Actor,ref:string){
  const p=await one(store,'SELECT p.route_id,c.country FROM admission_payments p JOIN admission_cases c ON c.id=p.case_id WHERE p.reference=$1',[ref]);
  if(!p)throw new NotFoundException();requireRole(actor,['finance'],p.country);
  return verifyAdmissionPayment(store,ref,p.route_id);
}
export async function recordAdmissionRefund(store:Store,actor:Actor,ref:string,receipt:string){
  return store.transaction(async db=>{
    const p=await one(db,`SELECT p.*,c.country FROM admission_payments p JOIN admission_cases c ON c.id=p.case_id
      WHERE p.reference=$1 FOR UPDATE OF p`,[ref]);
    if(!p)throw new NotFoundException();requireRole(actor,['finance'],p.country);
    if(p.refund_reference===receipt)return {ok:true};
    if(await one(db,'SELECT reference FROM admission_payments WHERE route_id=$1 AND refund_reference=$2',[p.route_id,receipt]))throw new ConflictException('This gateway refund reference is already recorded.');
    if(p.state==='exception'){
      if(!p.reported_currency||Number(p.reported_amount)<=0)throw new ConflictException('Verify the gateway amount before recording an external refund.');
      await db.query("UPDATE admission_payments SET state='failed',refund_reference=$2 WHERE reference=$1",[ref,receipt]);
      await audit(db,actor.email,'admission.exception_refunded',ref+' · '+p.reported_currency+' '+p.reported_amount+' minor units · '+receipt,p.country);
      return {ok:true};
    }
    if(p.state!=='paid'||Number(p.refunded)||Number(p.amount)<=Number(p.credited))throw new ConflictException('There is no refundable unallocated balance.');
    await db.query('UPDATE admission_payments SET refunded=amount-credited,refund_reference=$2 WHERE reference=$1',[ref,receipt]);
    await audit(db,actor.email,'admission.refund_recorded',ref+' · '+receipt,p.country);
    return {ok:true};
  });
}
export async function creditAdmissionDeposit(db:Database,tenant:Row,invoiceId:string,currency:string,due:number){
  if(!tenant.application_id||due<=0)return;
  const p=await one(db,`SELECT p.* FROM admission_payments p JOIN admission_cases c ON c.id=p.case_id
    WHERE c.application_id=$1 AND c.policy->>'charge'='deposit' AND p.state='paid' AND p.currency=$2 AND p.credited+p.refunded<p.amount FOR UPDATE OF p`,[tenant.application_id,currency]);
  if(!p)return;
  const amount=Math.min(due,Number(p.amount)-Number(p.credited)-Number(p.refunded)),key=id();
  await db.query(`INSERT INTO payments(id,invoice_id,country,provider,reference,currency,amount,state)
    VALUES($1,$2,$3,'admission_deposit',$4,$5,$6,'reported')`,[key,invoiceId,tenant.country,p.reference+'/'+invoiceId,currency,amount]);
  await applyPayment(db,invoiceId,{id:key,amount,currency});
  await db.query('UPDATE admission_payments SET credited=credited+$2 WHERE reference=$1',[p.reference,amount]);
  await audit(db,'Billing','admission.deposit_credited',p.reference+' · '+invoiceId,tenant.country,tenant.id);
}
