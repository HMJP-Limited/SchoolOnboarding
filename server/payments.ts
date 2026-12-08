import { createHmac } from 'node:crypto';
import { BadGatewayException, BadRequestException, ConflictException, ForbiddenException, NotFoundException, ServiceUnavailableException } from '@nestjs/common';
import { z } from 'zod';
import { demo, id, json, one, type Store, type Row, type Database } from './db';
import { currencyCode, requireRole, same, secretRef, type Actor } from './policy';
import { allowedHost } from './operations';
import { applyPayment } from './billing';
import { audit } from './events';
import { header, type Request } from './auth';
import { credentialValue,storeCredential } from './credentials';
import { resolvePaymentRule,selectPaymentRule } from './payment-routing';

export const routeSchema=z.object({
  country:z.string().regex(/^[A-Z]{2}$/),currency:z.string().regex(currencyCode),
  provider:z.enum(['paystack','flutterwave','coralpay','interswitch']),merchant:z.string().trim().min(1).max(120),
  method:z.enum(['card','bank_transfer','mobile_money']),priority:z.number().int().min(0).max(999),
  enabled:z.boolean(),secretRef:z.string().regex(secretRef).or(z.literal('')),credential:z.string().max(2000).optional(),webhookSecret:z.string().max(2000).optional(),bridgeUrl:z.union([z.url(),z.literal('')]).default(''),
  payItemId:z.string().trim().max(40).default(''), mode:z.enum(['test','live']).default('test'),
});

export async function saveRoute(store:Store,actor:Actor,input:z.infer<typeof routeSchema>) {
  requireRole(actor,[]);
  const market=await one(store,'SELECT config FROM countries WHERE code=$1',[input.country]);
  if(!market?.config.currencies.includes(input.currency)) throw new BadRequestException('Enable this currency for the country first.');
  if (input.provider==='interswitch' && input.enabled && !input.bridgeUrl &&
      (input.country!=='NG' || input.currency!=='NGN' || input.method!=='card' || !/^\d+$/.test(input.payItemId) || !/^[A-Z0-9]+$/i.test(input.merchant))) {
    throw new BadRequestException('Direct Interswitch requires a Nigeria NGN card merchant code and pay item ID.');
  }
  if ((input.provider==='coralpay' || input.provider==='interswitch' && input.bridgeUrl) && input.enabled && (!input.bridgeUrl || !allowedHost(input.bridgeUrl))) {
    throw new BadRequestException('Configure an approved merchant integration endpoint before enabling the route.');
  }
  return store.transaction(async db=>{
    const existing=await one(db,'SELECT * FROM routes WHERE country=$1 AND currency=$2 AND provider=$3 AND merchant=$4 AND method=$5 AND mode=$6 FOR UPDATE',
      [input.country,input.currency,input.provider,input.merchant,input.method,input.mode]);
    const ref=input.credential?await storeCredential(db,input.credential):input.secretRef||existing?.secret_ref||'';
    const webhookRef=input.webhookSecret?await storeCredential(db,input.webhookSecret):existing?.config.webhookRef||'';
    const value=await credentialValue(db,ref);
    if(input.enabled&&!value&&!demo)throw new BadRequestException('Configure the merchant credential before enabling the route.');
    if(value && (input.mode==='live'&&/^(sk_test_|FLWSECK_TEST-)/i.test(value)||input.mode==='test'&&/^(sk_live_|FLWSECK_LIVE-)/i.test(value))) {
      throw new BadRequestException('The merchant credential does not match the selected environment.');
    }
    const result=await db.query(`INSERT INTO routes(id,country,currency,provider,merchant,method,priority,enabled,secret_ref,config,mode)
      VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) ON CONFLICT(country,currency,provider,merchant,method,mode) DO UPDATE SET
      priority=EXCLUDED.priority,enabled=EXCLUDED.enabled,secret_ref=EXCLUDED.secret_ref,config=EXCLUDED.config RETURNING id`,
      [id(),input.country,input.currency,input.provider,input.merchant,input.method,input.priority,input.enabled,ref,
        json({bridgeUrl:input.bridgeUrl,payItemId:input.payItemId,mode:input.mode,webhookRef}),input.mode]);
    await audit(db,actor.email,'payment.route.updated',input.provider+' · '+input.currency,input.country);
    return {id:result.rows[0].id};
  });
}

export function publicRoute({secret_ref,config,...route}:Row) {
  return {...route,secret_ref:secret_ref?.startsWith('VAULT_')?'':secret_ref,hasCredential:Boolean(secret_ref),
    config:{...config,webhookRef:undefined}};
}
async function credential(db:Database,route:Row) {
  const value=await credentialValue(db,route.secret_ref);
  if (!value) throw new ServiceUnavailableException('Merchant credentials are unavailable.');
  return value;
}
async function paymentRoute(db:Database,key:string,attempt?:Row) {
  return attempt?.route_snapshot||resolvePaymentRule(db,await one(db,'SELECT * FROM routes WHERE id=$1',[key]));
}
function major(amount:number,currency:string) {
  return amount/(10**(new Intl.NumberFormat('en',{style:'currency',currency}).resolvedOptions().maximumFractionDigits??2));
}
function minor(amount:number,currency:string) {
  return Math.round(amount*(10**(new Intl.NumberFormat('en',{style:'currency',currency}).resolvedOptions().maximumFractionDigits??2)));
}
async function merchantRequest(url:string,secret:string,body?:object) {
  const reply=await fetch(url,{method:body?'POST':'GET',headers:{authorization:'Bearer '+secret,'content-type':'application/json'},
    body:body?JSON.stringify(body):undefined,redirect:'error',signal:AbortSignal.timeout(12_000)});
  if (!reply.ok) throw new BadGatewayException('The merchant gateway did not accept the request.');
  return await reply.json();
}
function bridge(route:Row,path:string) {
  const base=route.config.bridgeUrl;
  if(!base || !allowedHost(base)) throw new ServiceUnavailableException('Merchant integration endpoint is unavailable.');
  return base.replace(/\/$/,'')+path;
}
function verifyAddress(url:unknown) {
  if(typeof url!=='string' || !url.startsWith('https://')) throw new BadGatewayException('Invalid checkout URL returned by merchant.');
  return url;
}
export const directInterswitch=(route:Row)=>route.provider==='interswitch' && !route.config.bridgeUrl;

export async function interswitchForm(store:Store,actor:Actor,routeId:string,reference:string) {
  const test=reference.startsWith('test-');
  const payment=test?await one(store,'SELECT * FROM payment_route_tests WHERE route_id=$1 AND reference=$2',[routeId,reference]):
    await one(store,'SELECT p.*,i.tenant_id FROM payments p JOIN invoices i ON i.id=p.invoice_id WHERE p.route_id=$1 AND p.reference=$2',[routeId,reference]);
  const route=await paymentRoute(store,routeId,payment);
  if(!route || !directInterswitch(route) || !payment) throw new NotFoundException('Checkout not found.');
  requireRole(actor,test?[]:['finance','school_owner','school_admin','school_billing'],payment.country,payment.tenant_id);
  if(!demo&&!test&&route.mode==='test')throw new ConflictException('Sandbox attempts use the isolated test workflow.');
  if(payment.state!=='pending') throw new ConflictException('This payment attempt is closed.');
  return interswitchFields(route,payment,actor.email);
}
export function interswitchFields(route:Row,payment:Row,email:string){
  const host=route.config.mode==='live'?'newwebpay.interswitchng.com':'newwebpay-sandbox.interswitchng.com';
  return { action:'https://'+host+'/collections/w/pay', fields:{
    merchant_code:route.merchant,pay_item_id:route.config.payItemId,txn_ref:payment.reference,amount:String(payment.amount),
    currency:'566',cust_email:email,
    site_redirect_url:(process.env.PUBLIC_URL||'http://localhost:3000')+'/api/v1/payments/interswitch-return/'+route.id,
  } };
}

export async function initializeGateway(db:Database,route:Row, invoice:Row, payment:Row, email:string,returnUrl?:string) {
  const secret=await credential(db,route);
  if(directInterswitch(route)) return '/checkout-interswitch?route='+route.id+'&reference='+payment.reference;
  const callback=returnUrl||(process.env.PUBLIC_URL||'http://localhost:3000')+'/checkout-return?route='+route.id+'&reference='+payment.reference;
  if (route.provider==='paystack') {
    const data=await merchantRequest('https://api.paystack.co/transaction/initialize',secret,{
      email,amount:Number(payment.amount),currency:invoice.currency,reference:payment.reference,callback_url:callback,
      channels:[route.method==='bank_transfer'?'bank_transfer':route.method],
    });
    return verifyAddress(data.data?.authorization_url);
  }
  if(route.provider==='flutterwave') {
    const data=await merchantRequest('https://api.flutterwave.com/v3/payments',secret,{
      tx_ref:payment.reference,amount:major(Number(payment.amount),invoice.currency),currency:invoice.currency,
      redirect_url:callback,customer:{email},
      payment_options:route.method==='mobile_money'?'mobilemoneyghana':route.method,
    });
    return verifyAddress(data.data?.link);
  }
  const data=await merchantRequest(bridge(route,'/checkout'),secret,{
    provider:route.provider,merchant:route.merchant,reference:payment.reference,amountMinor:Number(payment.amount),
    currency:invoice.currency,method:route.method,email,returnUrl:callback,
    webhookUrl:(process.env.PUBLIC_URL||'http://localhost:3000')+'/api/v1/payments/webhook/'+route.id,
  });
  return verifyAddress(data.checkoutUrl);
}

export async function checkout(store:Store,actor:Actor,invoiceId:string,method:string) {
  const result=await store.transaction(async db=>{
    const invoice=await one(db,'SELECT * FROM invoices WHERE id=$1 FOR UPDATE',[invoiceId]);
    if(!invoice) throw new NotFoundException('Invoice not found.');
    requireRole(actor,['finance','school_owner','school_admin','school_billing'],invoice.country,invoice.tenant_id);
    const amount=Number(invoice.amount)-Number(invoice.allocated);
    if(amount<=0) throw new ConflictException('This invoice is already paid.');
    const pending=await one(db,`SELECT * FROM payments WHERE invoice_id=$1 AND state='pending' AND route_id IS NOT NULL`,[invoice.id]);
    if (pending) {
      if (pending.detail?.startsWith('https://') || pending.detail?.startsWith('/checkout-interswitch?')) return {checkoutUrl:pending.detail};
      throw new ConflictException('A payment attempt already exists. Finance can reconcile the reference before a retry.');
    }
    const route=await selectPaymentRule(db,invoice.country,invoice.currency,method,demo);
    if(!route) throw new ServiceUnavailableException('This payment method is not enabled for this currency.');
    const key=id(), reference='sms-'+id();
    const payment=(await db.query(`INSERT INTO payments(id,invoice_id,country,route_id,provider,reference,currency,amount,state,route_snapshot)
      VALUES($1,$2,$3,$4,$5,$6,$7,$8,'pending',$9) RETURNING *`,[key,invoice.id,invoice.country,route.id,route.provider,reference,invoice.currency,amount,json(route)])).rows[0];
    return {invoice,route,payment};
  });
  if ('checkoutUrl' in result) return {url:result.checkoutUrl};
  const url=await initializeGateway(store,result.route,result.invoice,result.payment,actor.email);
  await store.query('UPDATE payments SET detail=$2 WHERE id=$1 AND state=\'pending\'',[result.payment.id,url]);
  return {url};
}

export async function verifyMerchant(db:Database,route:Row,reference:string,amount:number,transaction?:string,signedCurrency?:string) {
  const secret=await credential(db,route);
  if (route.provider==='paystack') {
    const response=await merchantRequest('https://api.paystack.co/transaction/verify/'+encodeURIComponent(reference),secret);
    const data=response.data;
    return {paid:data?.status==='success',failed:['failed','abandoned','reversed'].includes(data?.status),reference:data?.reference,currency:data?.currency,amount:Number(data?.amount)};
  }
  if(route.provider==='flutterwave') {
    const path=transaction && /^\d+$/.test(transaction)?'/transactions/'+transaction+'/verify':'/transactions/verify_by_reference?tx_ref='+encodeURIComponent(reference);
    const response=await merchantRequest('https://api.flutterwave.com/v3'+path,secret);
    const data=response.data;
    return {paid:data?.status==='successful',failed:['failed','cancelled'].includes(data?.status),reference:data?.tx_ref,currency:data?.currency,amount:minor(Number(data?.amount),data?.currency||route.currency)};
  }
  if(directInterswitch(route)) {
    const host=route.config.mode==='live'?'webpay.interswitchng.com':'sandbox.interswitchng.com';
    const url=new URL('https://'+host+'/collections/api/v1/gettransaction.json');
    url.search=new URLSearchParams({merchantcode:route.merchant,transactionreference:reference,amount:String(amount)}).toString();
    const response=await fetch(url,{headers:{'content-type':'application/json'},redirect:'error',signal:AbortSignal.timeout(12_000)});
    if(!response.ok) throw new BadGatewayException('Interswitch verification failed.');
    const data=await response.json();
    const reportedCurrency=String(data.CurrencyCode??data.Currency??signedCurrency??'');
    const currency=reportedCurrency==='566'?'NGN':reportedCurrency;
    return {paid:data.ResponseCode==='00' && Boolean(currency),failed:false,reference:data.MerchantReference,currency,amount:Number(data.Amount)};
  }
  const data=await merchantRequest(bridge(route,'/verify'),secret,{provider:route.provider,merchant:route.merchant,reference});
  return {paid:data.status==='paid',failed:data.status==='failed',reference:data.reference,currency:data.currency,amount:Number(data.amountMinor)};
}

export async function reconcile(store:Store,routeId:string,reference:string,actor?:Actor,transaction?:string,signedCurrency?:string) {
  if(reference.startsWith('test-')){
    if(actor)requireRole(actor,[]);
    const test=await one(store,'SELECT * FROM payment_route_tests WHERE route_id=$1 AND reference=$2',[routeId,reference]);
    if(!test)throw new NotFoundException('Sandbox checkout not found.');
    if(test.state!=='pending')return {state:test.state};
    const verified=await verifyMerchant(store,test.route_snapshot,reference,Number(test.amount),transaction,signedCurrency);
    if(verified.reference!==reference)throw new BadGatewayException('Merchant reference did not match.');
    const state=verified.paid?(verified.currency===test.currency&&verified.amount===Number(test.amount)?'verified':'exception'):verified.failed?'failed':'pending';
    if(state!=='pending')await store.query("UPDATE payment_route_tests SET state=$2 WHERE id=$1 AND state='pending'",[test.id,state]);
    return {state};
  }
  const payment=await one(store,`SELECT p.*,i.tenant_id FROM payments p JOIN invoices i ON i.id=p.invoice_id WHERE p.route_id=$1 AND p.reference=$2`,[routeId,reference]);
  const route=await paymentRoute(store,routeId,payment);
  if(!route || !payment) throw new NotFoundException('Payment attempt not found.');
  if(actor) requireRole(actor,['finance','school_owner','school_admin','school_billing'],payment.country,payment.tenant_id);
  if(payment.state!=='pending') return {state:payment.state};
  if(!demo&&route.mode==='test')throw new ConflictException('Sandbox attempts use the isolated test workflow.');
  const verified=await verifyMerchant(store,route,reference,Number(payment.amount),transaction,signedCurrency);
  if(verified.reference!==reference) throw new BadGatewayException('Merchant reference did not match.');
  if(!verified.paid) {
    if(verified.failed) await store.query("UPDATE payments SET state='failed',detail=NULL WHERE id=$1 AND state='pending'",[payment.id]);
    return {state:verified.failed?'failed':'pending'};
  }
  if(!Number.isSafeInteger(verified.amount)) throw new BadGatewayException('Merchant reported an invalid amount.');
  const state=await store.transaction(db=>applyPayment(db,payment.invoice_id,{id:payment.id,amount:verified.amount,currency:verified.currency}));
  return {state};
}

export async function paymentWebhook(store:Store,routeId:string,req:Request) {
  const payload=req.body as any;
  const raw=req.rawBody;
  if(!raw) throw new BadRequestException();
  const reference=payload?.data?.reference||payload?.data?.tx_ref||payload?.data?.merchantReference||payload?.reference;
  if(typeof reference!=='string'||reference.length>100)throw new BadRequestException('Missing payment reference.');
  const attempt=await one(store,'SELECT route_snapshot FROM '+(reference.startsWith('test-')?'payment_route_tests':reference.startsWith('adm-')?'admission_payments':'payments')+' WHERE route_id=$1 AND reference=$2',[routeId,reference]);
  const route=await paymentRoute(store,routeId,attempt);
  if(!route) throw new NotFoundException();
  const key=await credential(store,route);
  let transaction:string|undefined, signedCurrency:string|undefined;
  if(route.provider==='paystack') {
    const expected=createHmac('sha512',key).update(raw).digest('hex');
    if(!same(header(req,'x-paystack-signature')||'',expected)) throw new ForbiddenException();

  } else if(route.provider==='flutterwave') {
    const hash=await credentialValue(store,route.config.webhookRef||route.secret_ref+'_WEBHOOK');
    if(!hash) throw new ServiceUnavailableException();
    const signed=header(req,'flutterwave-signature');
    const supplied=signed || header(req,'verif-hash') || '';
    const expected=signed?createHmac('sha256',hash).update(raw).digest('base64'):hash;
    if(!same(supplied,expected)) throw new ForbiddenException();
    transaction=String(payload?.data?.id||'');
  } else if(directInterswitch(route)) {
    const expected=createHmac('sha512',key).update(raw).digest('hex');
    if(!same(header(req,'x-interswitch-signature')||'',expected)) throw new ForbiddenException();

    signedCurrency=String(payload?.data?.currencyCode||'');
  } else {
    const expected=createHmac('sha256',key).update(raw).digest('hex');
    if(!same(header(req,'x-merchant-signature')||'',expected)) throw new ForbiddenException();

  }
  if(typeof reference!=='string' || reference.length>100) throw new BadRequestException('Missing payment reference.');
  if(reference.startsWith('adm-')){
    const {verifyAdmissionPayment}=await import('./admission-payments');
    return verifyAdmissionPayment(store,reference,routeId,transaction,signedCurrency);
  }
  return reconcile(store,routeId,reference,undefined,transaction,signedCurrency);
}

export async function testPaymentRoute(store:Store,operator:Actor,key:string,email:string) {
  requireRole(operator,[]);
  const route=await resolvePaymentRule(store,await one(store,'SELECT * FROM routes WHERE id=$1',[key]),true);
  if(!route)throw new NotFoundException('Payment route or active merchant account not found.');
  if(route.config.mode!=='test')throw new BadRequestException('Choose a sandbox route for a checkout test.');
  const reference='test-'+id();
  let url:string|undefined;
  if(!demo) {
    const amount=10000;
    await store.query(`INSERT INTO payment_route_tests(id,route_id,reference,country,currency,amount,route_snapshot) VALUES($1,$2,$3,$4,$5,$6,$7)`,
      [id(),route.id,reference,route.country,route.currency,amount,json(route)]);
    url=await initializeGateway(store,route,{currency:route.currency},{amount,reference},email);
  }
  await audit(store,operator.email,'payment.route.tested',route.provider+' · '+reference,route.country);
  return {reference,url,simulated:demo,message:url?'Sandbox checkout created.': 'Sandbox route validated in demo.'};
}
