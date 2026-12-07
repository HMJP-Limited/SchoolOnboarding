import { createHmac } from 'node:crypto';
import { BadGatewayException, BadRequestException, ConflictException, ForbiddenException, NotFoundException, ServiceUnavailableException } from '@nestjs/common';
import { z } from 'zod';
import { id, json, one, type Store, type Row } from './db';
import { currencyCode, requireRole, same, secretRef, type Actor } from './policy';
import { allowedHost } from './operations';
import { applyPayment } from './billing';
import { audit } from './events';
import { header, type Request } from './auth';

export const routeSchema=z.object({
  country:z.string().regex(/^[A-Z]{2}$/),currency:z.string().regex(currencyCode),
  provider:z.enum(['paystack','flutterwave','coralpay','interswitch']),merchant:z.string().trim().min(1).max(120),
  method:z.enum(['card','bank_transfer','mobile_money']),priority:z.number().int().min(0).max(999),
  enabled:z.boolean(),secretRef:z.string().regex(secretRef),bridgeUrl:z.union([z.url(),z.literal('')]).default(''),
  payItemId:z.string().trim().max(40).default(''), mode:z.enum(['test','live']).default('test'),
});

export async function saveRoute(store:Store,actor:Actor,input:z.infer<typeof routeSchema>) {
  requireRole(actor,[]);
  const market=await one(store,'SELECT config FROM countries WHERE code=$1',[input.country]);
  if(!market?.config.currencies.includes(input.currency)) throw new BadRequestException('Enable this currency for the country first.');
  if (input.enabled && !process.env[input.secretRef]) throw new BadRequestException('Configure the merchant credential on the server before enabling the route.');
  if (input.provider==='interswitch' && input.enabled && !input.bridgeUrl &&
      (input.country!=='NG' || input.currency!=='NGN' || input.method!=='card' || !/^\d+$/.test(input.payItemId) || !/^[A-Z0-9]+$/i.test(input.merchant))) {
    throw new BadRequestException('Direct Interswitch requires a Nigeria NGN card merchant code and pay item ID.');
  }
  if ((input.provider==='coralpay' || input.provider==='interswitch' && input.bridgeUrl) && input.enabled && (!input.bridgeUrl || !allowedHost(input.bridgeUrl))) {
    throw new BadRequestException('Configure an approved merchant integration endpoint before enabling the route.');
  }
  const result=await store.query(`INSERT INTO routes(id,country,currency,provider,merchant,method,priority,enabled,secret_ref,config)
    VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) ON CONFLICT(country,currency,provider,merchant,method) DO UPDATE SET
    priority=EXCLUDED.priority,enabled=EXCLUDED.enabled,secret_ref=EXCLUDED.secret_ref,config=EXCLUDED.config RETURNING id`,
    [id(),input.country,input.currency,input.provider,input.merchant,input.method,input.priority,input.enabled,input.secretRef,json({bridgeUrl:input.bridgeUrl,payItemId:input.payItemId,mode:input.mode})]);
  await audit(store,actor.email,'payment.route.updated',input.provider+' · '+input.currency,input.country);
  return {id:result.rows[0].id};
}

function credential(route:Row) {
  const value=process.env[route.secret_ref];
  if (!value) throw new ServiceUnavailableException('Merchant credentials are unavailable.');
  return value;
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
const directInterswitch=(route:Row)=>route.provider==='interswitch' && !route.config.bridgeUrl;

export async function interswitchForm(store:Store,actor:Actor,routeId:string,reference:string) {
  const route=await one(store,'SELECT * FROM routes WHERE id=$1',[routeId]);
  const payment=await one(store,'SELECT p.*,i.tenant_id FROM payments p JOIN invoices i ON i.id=p.invoice_id WHERE p.route_id=$1 AND p.reference=$2',[routeId,reference]);
  if(!route || !directInterswitch(route) || !payment) throw new NotFoundException('Checkout not found.');
  requireRole(actor,['finance','school_owner','school_admin','school_billing'],payment.country,payment.tenant_id);
  if(payment.state!=='pending') throw new ConflictException('This payment attempt is closed.');
  const host=route.config.mode==='live'?'newwebpay.interswitchng.com':'newwebpay-sandbox.interswitchng.com';
  return { action:'https://'+host+'/collections/w/pay', fields:{
    merchant_code:route.merchant,pay_item_id:route.config.payItemId,txn_ref:payment.reference,amount:String(payment.amount),
    currency:'566',cust_email:actor.email,
    site_redirect_url:(process.env.PUBLIC_URL||'http://localhost:3000')+'/api/v1/payments/interswitch-return/'+route.id,
  } };
}

async function init(route:Row, invoice:Row, payment:Row, email:string) {
  const secret=credential(route);
  if(directInterswitch(route)) return '/checkout-interswitch?route='+route.id+'&reference='+payment.reference;
  const callback=(process.env.PUBLIC_URL||'http://localhost:3000')+'/checkout-return?route='+route.id+'&reference='+payment.reference;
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
    const route=await one(db,`SELECT * FROM routes WHERE country=$1 AND currency=$2 AND method=$3 AND enabled=true
      ORDER BY priority,id LIMIT 1`,[invoice.country,invoice.currency,method]);
    if(!route) throw new ServiceUnavailableException('This payment method is not enabled for this currency.');
    const key=id(), reference='sms-'+id();
    const payment=(await db.query(`INSERT INTO payments(id,invoice_id,country,route_id,provider,reference,currency,amount,state)
      VALUES($1,$2,$3,$4,$5,$6,$7,$8,'pending') RETURNING *`,[key,invoice.id,invoice.country,route.id,route.provider,reference,invoice.currency,amount])).rows[0];
    return {invoice,route,payment};
  });
  if ('checkoutUrl' in result) return {url:result.checkoutUrl};
  const url=await init(result.route,result.invoice,result.payment,actor.email);
  await store.query('UPDATE payments SET detail=$2 WHERE id=$1 AND state=\'pending\'',[result.payment.id,url]);
  return {url};
}

async function verifyMerchant(route:Row,reference:string,amount:number,transaction?:string,signedCurrency?:string) {
  const secret=credential(route);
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
  const route=await one(store,'SELECT * FROM routes WHERE id=$1',[routeId]);
  const payment=await one(store,`SELECT p.*,i.tenant_id FROM payments p JOIN invoices i ON i.id=p.invoice_id WHERE p.route_id=$1 AND p.reference=$2`,[routeId,reference]);
  if(!route || !payment) throw new NotFoundException('Payment attempt not found.');
  if(actor) requireRole(actor,['finance','school_owner','school_admin','school_billing'],payment.country,payment.tenant_id);
  if(payment.state!=='pending') return {state:payment.state};
  const verified=await verifyMerchant(route,reference,Number(payment.amount),transaction,signedCurrency);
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
  const route=await one(store,'SELECT * FROM routes WHERE id=$1',[routeId]);
  if(!route) throw new NotFoundException();
  const payload=req.body as any;
  const raw=req.rawBody;
  const key=credential(route);
  if(!raw) throw new BadRequestException();
  let reference:string|undefined, transaction:string|undefined, signedCurrency:string|undefined;
  if(route.provider==='paystack') {
    const expected=createHmac('sha512',key).update(raw).digest('hex');
    if(!same(header(req,'x-paystack-signature')||'',expected)) throw new ForbiddenException();
    reference=payload?.data?.reference;
  } else if(route.provider==='flutterwave') {
    const hash=process.env[route.secret_ref+'_WEBHOOK'];
    if(!hash) throw new ServiceUnavailableException();
    const signed=header(req,'flutterwave-signature');
    const supplied=signed || header(req,'verif-hash') || '';
    const expected=signed?createHmac('sha256',hash).update(raw).digest('base64'):hash;
    if(!same(supplied,expected)) throw new ForbiddenException();
    reference=payload?.data?.tx_ref; transaction=String(payload?.data?.id||'');
  } else if(directInterswitch(route)) {
    const expected=createHmac('sha512',key).update(raw).digest('hex');
    if(!same(header(req,'x-interswitch-signature')||'',expected)) throw new ForbiddenException();
    reference=payload?.data?.merchantReference;
    signedCurrency=String(payload?.data?.currencyCode||'');
  } else {
    const expected=createHmac('sha256',key).update(raw).digest('hex');
    if(!same(header(req,'x-merchant-signature')||'',expected)) throw new ForbiddenException();
    reference=payload?.reference;
  }
  if(typeof reference!=='string' || reference.length>100) throw new BadRequestException('Missing payment reference.');
  return reconcile(store,routeId,reference,undefined,transaction,signedCurrency);
}
