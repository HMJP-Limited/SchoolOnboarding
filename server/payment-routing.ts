import { BadRequestException, ConflictException, NotFoundException } from '@nestjs/common';
import { z } from 'zod';
import { demo,id,json,one,type Store,type Database,type Row } from './db';
import { credentialValue,storeCredential } from './credentials';
import { audit } from './events';
import { allowedHost } from './operations';
import { requireRole,secretRef,type Actor } from './policy';

const text=z.string().trim().min(1).max(120);
const blank=z.string().trim().max(120).default('');
export const paymentAdapters=['paystack','flutterwave','coralpay','interswitch'] as const;
export const paymentMethods=['card','bank_transfer','mobile_money'] as const;
const country=z.string().regex(/^[A-Z]{2}$/);
const emptyRef=z.string().regex(secretRef).or(z.literal('')).default('');
export const merchantAccountSchema=z.object({
  country,provider:z.enum(paymentAdapters),mode:z.enum(['test','live']),name:text,merchant:blank,enabled:z.boolean(),
  credential:z.string().max(2000).default(''),secretRef:emptyRef,webhookSecret:z.string().max(2000).default(''),webhookRef:emptyRef,
  bridgeUrl:z.union([z.url(),z.literal('')]).default(''),payItemId:blank,
});
export const paymentRuleSchema=z.object({
  country,currency:z.string().regex(/^[A-Z]{3}$/),mode:z.enum(['test','live']),
  method:z.enum(paymentMethods),accountId:text,priority:z.number().int().min(0).max(999),enabled:z.boolean(),
});

function safeAccount(account:Row) {
  const {secret_ref,config,...publicFields}=account;
  return {...publicFields,id:String(account.id),secretRef:secret_ref.startsWith('VAULT_')?'':secret_ref,
    hasCredential:Boolean(secret_ref),hasWebhookSecret:Boolean(config.webhookRef),
    webhookRef:config.webhookRef?.startsWith('VAULT_')?'':config.webhookRef||'',
    bridgeUrl:config.bridgeUrl||'',payItemId:config.payItemId||''};
}
function safeRoute(route:Row) {
  const {config,secret_ref,...fields}=route;
  return {...fields,id:String(route.id),config:{mode:config.mode||route.mode},hasCredential:Boolean(secret_ref)};
}

export async function paymentRouting(store:Store,actor:Actor) {
  requireRole(actor,[]);
  const [accounts,rules,tests]=await Promise.all([
    store.query('SELECT * FROM payment_accounts ORDER BY country,provider,mode,name'),
    store.query('SELECT * FROM routes ORDER BY country,currency,mode,method,priority,id'),
    store.query('SELECT id,route_id,reference,country,currency,amount,state,created_at FROM payment_route_tests ORDER BY created_at DESC LIMIT 30'),
  ]);
  return {accounts:accounts.rows.map(safeAccount),rules:rules.rows.map(safeRoute),tests:tests.rows};
}

export async function saveMerchantAccount(store:Store,actor:Actor,input:z.infer<typeof merchantAccountSchema>,accountId?:string) {
  requireRole(actor,[]);
  if(input.credential&&input.secretRef||input.webhookSecret&&input.webhookRef)throw new BadRequestException('Use a secret value or an environment reference for each credential.');
  return store.transaction(async db=>{
    if(!await one(db,'SELECT code FROM countries WHERE code=$1',[input.country]))throw new NotFoundException('Country not found.');
    const existing=accountId?await one(db,'SELECT * FROM payment_accounts WHERE id=$1 FOR UPDATE',[accountId]):undefined;
    if(accountId&&!existing)throw new NotFoundException('Merchant account not found.');
    if(existing&&['country','provider','mode'].some(key=>existing[key]!==input[key as keyof typeof input]))throw new ConflictException('Create another account for a different country, adapter, or environment.');
    const bridgeUrl=['coralpay','interswitch'].includes(input.provider)?input.bridgeUrl:'';
    const direct=input.provider==='interswitch'&&!bridgeUrl;
    if(bridgeUrl&&!allowedHost(bridgeUrl))throw new BadRequestException('The merchant bridge host must be approved.');
    if(input.enabled&&input.provider==='coralpay'&&!bridgeUrl)throw new BadRequestException('CoralPay requires an approved merchant bridge.');
    if(input.enabled&&direct&&(input.country!=='NG'||!/^[A-Za-z0-9]+$/.test(input.merchant)||!/^\d+$/.test(input.payItemId)))throw new BadRequestException('Direct Interswitch requires a Nigeria merchant code and numeric pay item ID.');
    const ref=input.credential?await storeCredential(db,input.credential):input.secretRef||existing?.secret_ref||'';
    const webhookRef=input.provider==='flutterwave'?(input.webhookSecret?await storeCredential(db,input.webhookSecret):input.webhookRef||existing?.config.webhookRef||''):'';
    const value=input.enabled||input.credential?await credentialValue(db,ref):undefined;
    if(input.enabled&&!value&&!demo)throw new BadRequestException('Set the account credential before enabling it.');
    if(value&&(input.mode==='live'&&/^(sk_test_|FLWSECK_TEST-)/i.test(value)||input.mode==='test'&&/^(sk_live_|FLWSECK_LIVE-)/i.test(value))) {
      throw new BadRequestException('The credential does not match the account environment.');
    }
    if(input.enabled&&input.provider==='flutterwave'&&!demo&&!await credentialValue(db,webhookRef||ref+'_WEBHOOK'))throw new BadRequestException('Configure the Flutterwave callback secret.');
    const key=existing?.id||id();
    const result=await db.query(`INSERT INTO payment_accounts(id,country,provider,mode,name,merchant,enabled,secret_ref,config)
      VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9) ON CONFLICT(id) DO UPDATE SET name=EXCLUDED.name,merchant=EXCLUDED.merchant,
      enabled=EXCLUDED.enabled,secret_ref=EXCLUDED.secret_ref,config=EXCLUDED.config,revision=payment_accounts.revision+1,updated_at=now() RETURNING *`,
      [key,input.country,input.provider,input.mode,input.name,input.merchant,input.enabled,ref,
      json({bridgeUrl,payItemId:direct?input.payItemId:'',webhookRef,mode:input.mode})]);
    await audit(db,actor.email,'payment.account.saved',input.provider+' · '+input.name,input.country);
    return safeAccount(result.rows[0]);
  });
}

export async function savePaymentRule(store:Store,actor:Actor,input:z.infer<typeof paymentRuleSchema>,routeId?:string) {
  requireRole(actor,[]);
  return store.transaction(async db=>{
    const market=await one(db,'SELECT config FROM countries WHERE code=$1 FOR UPDATE',[input.country]);
    if(!market?.config.currencies.includes(input.currency))throw new BadRequestException('Enable this currency for the country first.');
    const account=await one(db,'SELECT * FROM payment_accounts WHERE id=$1 FOR SHARE',[input.accountId]);
    if(!account||account.country!==input.country||account.mode!==input.mode)throw new BadRequestException('Choose an account for this country and environment.');
    if(input.enabled&&!account.enabled)throw new BadRequestException('Enable the merchant account before activating this rule.');
    if(account.provider==='interswitch'&&!account.config.bridgeUrl&&(input.country!=='NG'||input.currency!=='NGN'||input.method!=='card'))throw new BadRequestException('The direct Interswitch integration supports Nigeria NGN card checkout.');
    const old=routeId?await one(db,'SELECT * FROM routes WHERE id=$1 FOR UPDATE',[routeId]):undefined;
    if(routeId&&!old)throw new NotFoundException('Payment rule not found.');
    if(old&&['country','currency','mode','method'].some(key=>old[key]!==input[key as keyof typeof input]))throw new ConflictException('Add a new rule to change its checkout scope.');
    if(old&&!old.account_id)await db.query("UPDATE payments SET route_snapshot=$2 WHERE route_id=$1 AND route_snapshot IS NULL",[old.id,json(old)]);
    const key=old?.id||id();
    const result=await db.query(`INSERT INTO routes(id,country,currency,provider,merchant,method,priority,enabled,secret_ref,config,mode,account_id)
      VALUES($1,$2,$3,$4,$5,$6,$7,$8,'',$9,$10,$5) ON CONFLICT(id) DO UPDATE SET provider=EXCLUDED.provider,merchant=EXCLUDED.merchant,
      priority=EXCLUDED.priority,enabled=EXCLUDED.enabled,secret_ref='',config=EXCLUDED.config,account_id=EXCLUDED.account_id RETURNING *`,
      [key,input.country,input.currency,account.provider,account.id,input.method,input.priority,input.enabled,json({mode:input.mode}),input.mode]);
    await audit(db,actor.email,'payment.rule.saved',input.currency+' · '+input.method+' · '+account.name,input.country);
    return safeRoute(result.rows[0]);
  });
}
export async function resolvePaymentRule(db:Database,rule?:Row,requireActive=false) {
  if(!rule?.account_id)return rule;
  const account=await one(db,'SELECT * FROM payment_accounts WHERE id=$1 AND country=$2 AND mode=$3',
    [rule.account_id,rule.country,rule.mode]);
  if(!account||requireActive&&!account.enabled)return;
  return {...rule,provider:account.provider,merchant:account.merchant||account.name,secret_ref:account.secret_ref,
    account_revision:account.revision,config:account.config};
}

export async function selectPaymentRule(db:Database,country:string,currency:string,method:string,allowTest=false) {
  const rule=await one(db,`SELECT r.* FROM routes r LEFT JOIN payment_accounts a ON a.id=r.account_id AND a.country=r.country AND a.mode=r.mode
    WHERE r.country=$1 AND r.currency=$2 AND r.method=$3 AND r.enabled=true AND ($4 OR r.mode='live')
    AND (r.account_id IS NULL OR a.enabled) ORDER BY r.priority,r.id LIMIT 1`,[country,currency,method,allowTest]);
  return resolvePaymentRule(db,rule,true);
}
