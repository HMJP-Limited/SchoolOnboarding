import {BadRequestException,ConflictException,NotFoundException} from '@nestjs/common';
import {z} from 'zod';
import {id,one,type Database,type Store} from './db';
import {audit} from './events';
import {digest,type Actor} from './policy';
import {finance,inMarkets,key,markets,note,ops,requireMarket} from './management-access';

export async function renewalDesk(db:Database,actor:Actor,country?:string){
  const scope=markets(actor,finance,country);
  const [renewals,invoices,history,approvals]=await Promise.all([
    db.query(`SELECT t.id,t.name,t.country,t.access_until,t.grace_until,t.status,a.next_invoice_on,a.terms->>'currency' AS currency,
      i.amount AS forecast,i.number AS basis FROM tenants t LEFT JOIN LATERAL
       (SELECT terms,next_invoice_on FROM agreements WHERE tenant_id=t.id AND state='accepted' ORDER BY version DESC LIMIT 1) a ON true
       LEFT JOIN LATERAL (SELECT amount,number FROM invoices WHERE tenant_id=t.id AND currency=a.terms->>'currency' ORDER BY period DESC,created_at DESC LIMIT 1) i ON true
       WHERE ${inMarkets('t.country')} AND t.status<>'archived' AND (t.access_until IS NOT NULL OR a.next_invoice_on IS NOT NULL)
       ORDER BY least(a.next_invoice_on,t.access_until::date) NULLS LAST,t.name`,scope),
    db.query(`SELECT i.id,i.tenant_id,t.name,i.country,i.number,i.currency,i.amount-i.allocated AS balance,i.due_on FROM invoices i
       JOIN tenants t ON t.id=i.tenant_id WHERE ${inMarkets('i.country')} AND i.amount>i.allocated ORDER BY i.due_on,i.number`,scope),
    db.query(`SELECT r.*,i.number,i.currency,i.allocated>=i.amount AS settled FROM recovery_entries r JOIN invoices i ON i.id=r.invoice_id WHERE ${inMarkets('r.country')} ORDER BY r.due_on DESC,r.created_at DESC`,scope),
    db.query(`SELECT a.id,a.kind,a.tenant_id,a.reason,a.state,a.mode,a.payload->>'until' AS until,t.name FROM approvals a JOIN tenants t ON t.id=a.tenant_id WHERE ${inMarkets('a.country')} AND a.kind='extend_grace' ORDER BY a.created_at DESC`,scope)]);
  return {renewals:renewals.rows,invoices:invoices.rows,history:history.rows,approvals:approvals.rows};
}
export const recoveryInput=z.object({invoice:key,kind:z.enum(['promise','dispute','follow-up']),note,dueOn:z.iso.date(),amount:z.number().int().positive().safe().optional()});
export async function addRecovery(store:Store,actor:Actor,input:z.infer<typeof recoveryInput>){
  return store.transaction(async db=>{
    const i=await one(db,'SELECT * FROM invoices WHERE id=$1 FOR UPDATE',[input.invoice]);
    if(!i)throw new NotFoundException();
    requireMarket(actor,finance,i.country);
    const balance=Number(i.amount)-Number(i.allocated);
    if(balance<=0||input.kind==='promise'&&(!input.amount||input.amount>balance))throw new BadRequestException('Use an outstanding invoice and a promise within its balance.');
    const k=id();
    await db.query('INSERT INTO recovery_entries(id,tenant_id,country,invoice_id,kind,note,due_on,amount,created_by) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9)',
      [k,i.tenant_id,i.country,i.id,input.kind,input.note,input.dueOn,input.kind==='promise'?input.amount:null,actor.email]);
    await audit(db,actor.email,'recovery.'+input.kind,i.number+' · '+input.note,i.country,i.tenant_id);
    return {id:k};
  });
}
export async function closeRecovery(store:Store,actor:Actor,key:string){
  return store.transaction(async db=>{
    const r=await one(db,'SELECT * FROM recovery_entries WHERE id=$1 FOR UPDATE',[key]);
    if(!r)throw new NotFoundException();
    requireMarket(actor,finance,r.country);
    if(!r.completed_at){
      await db.query('UPDATE recovery_entries SET completed_at=now() WHERE id=$1',[key]);
      await audit(db,actor.email,'recovery.closed',r.note,r.country,r.tenant_id);
    }
    return {ok:true};
  });
}
export async function launchReadiness(db:Database,actor:Actor,country:string){
  requireMarket(actor,ops,country);
  const scope=await one(db,'SELECT sectors FROM launch_scopes WHERE country=$1',[country]);
  const sectors:string[]=scope?.sectors||['k12','higher'];
  const c=await one(db,'SELECT * FROM countries WHERE code=$1',[country]);
  if(!c)throw new NotFoundException();
  const [routes,profiles,providers,deployments,reviews,rehearsals]=await Promise.all([
    db.query(`SELECT r.id,r.currency,r.account_id,r.provider,r.config,r.secret_ref,r.method,r.priority,a.revision AS merchant_revision FROM routes r LEFT JOIN payment_accounts a ON a.id=r.account_id WHERE r.country=$1 AND r.mode='live' AND r.enabled AND (a.id IS NULL OR a.enabled AND a.mode='live') ORDER BY r.id`,[country]),
    db.query('SELECT id,config FROM invoice_profiles WHERE country=$1 AND effective_on<=CURRENT_DATE ORDER BY effective_on DESC,revision DESC LIMIT 1',[country]),
    db.query("SELECT id,channel,updated_at FROM communication_providers WHERE country IN ($1,'') AND mode='live' AND enabled ORDER BY id",[country]),
    db.query('SELECT d.id,d.education_sector,d.portal_url,d.webhook_url,d.configured_at,d.webhook_revision,r.id AS region,r.state,r.name FROM deployments d LEFT JOIN hosting_regions r ON r.id=d.hosting_region_id WHERE d.country=$1 ORDER BY d.id',[country]),
    db.query('SELECT * FROM launch_reviews WHERE country=$1',[country]),
    db.query('SELECT * FROM launch_rehearsals WHERE country=$1',[country])]);
  const currencies:string[]=c.config.currencies||[],valid=currencies.length>0&&currencies.includes(c.config.defaultCurrency);
  const missing=currencies.filter(code=>!routes.rows.some(r=>r.currency===code));
  const checks:{item:string;label:string;ready:boolean;detail:string;fingerprint:string}[]=[];
  const add=(item:string,label:string,ready:boolean,detail:string,evidence:unknown)=>checks.push({item,label,ready,detail,fingerprint:digest(JSON.stringify(evidence))});
  add('currency','Currencies and default',valid,currencies.join(', '),[currencies,c.config.defaultCurrency]);
  add('payment','Payment routes',valid&&!missing.length,missing.length?'Missing live route for '+missing.join(', '):routes.rows.length+' live routes',routes.rows);
  add('tax','Invoice issuer and tax',Boolean(profiles.rows[0]?.config.issuer||c.config.issuer),profiles.rows[0]?.config.issuer||c.config.issuer||'Set the country invoice issuer',[profiles.rows,c.config.issuer,c.config.taxNumber,c.config.taxBps]);
  add('terms','Registration terms',Boolean(c.config.termsVersion&&c.config.termsText),'Terms '+(c.config.termsVersion||'missing'),[c.config.termsVersion,c.config.termsText]);
  for(const channel of ['email','text']){
    const rows=providers.rows.filter(r=>r.channel===channel);
    const fallback=channel==='email'&&Boolean(process.env.SMTP_URL);
    add(channel,channel==='email'?'Email delivery':'SMS delivery',Boolean(rows.length||fallback),rows.length+' live profiles'+(fallback?' · server SMTP available':''),[rows,fallback]);
  }
  const common=checks.map(check=>check.fingerprint);
  for(const sector of sectors){
    const version=await one(db,'SELECT version,published_by FROM intake_versions WHERE country=$1 AND sector=$2 ORDER BY version DESC LIMIT 1',[country,sector]);
    add('intake-'+sector,'Published '+sector+' intake',!!version,version?'Version '+version.version+' · '+version.published_by:'Owner publication required',version||null);
    const d=deployments.rows.find(r=>r.education_sector===sector);
    add(sector,sector==='k12'?'K–12 hosting and deployment':'Higher education hosting and deployment',Boolean(d?.state==='active'&&d.portal_url&&d.webhook_url),d?.name||'Hosting assignment required',d||null);
    const fingerprint=digest(JSON.stringify([...common,version,d]));
    const previous=rehearsals.rows.find(r=>r.sector===sector);
    const current=previous?.fingerprint===fingerprint;
    checks.push({item:'rehearsal-'+sector,label:'Staging rehearsal · '+sector,ready:current,fingerprint,
      detail:current?'Staging run '+previous!.evidence.release.slice(0,12):previous?'Configuration changed. Repeat the rehearsal.':'Record delivery, sandbox payment and SIS sign-in receipts.'});
  }
  const items=checks.map(check=>({...check,review:check.item.startsWith('rehearsal-')?
    rehearsals.rows.find(r=>'rehearsal-'+r.sector===check.item&&r.fingerprint===check.fingerprint)||null:
    reviews.rows.find(r=>r.item===check.item&&r.fingerprint===check.fingerprint)||null}));
  return {country,sectors,name:c.name,state:c.state,items,ready:items.every(r=>r.ready&&r.review)};
}
const receiptRef=z.string().trim().min(1).max(200);
export const rehearsalInput=z.object({
  sector:z.enum(['k12','higher']),stagingHost:z.url({protocol:/^https$/}).refine(value=>{
    const url=new URL(value);
    return !url.username&&!url.password&&!url.search&&!url.hash&&url.pathname==='/';
  },'Enter the HTTPS staging origin.'),release:z.string().regex(/^[a-f0-9]{7,40}$/),
  emailReceipt:receiptRef,smsReceipt:receiptRef,sandboxAccount:receiptRef,paymentReceipt:receiptRef,sisSignIn:receiptRef,
  fingerprint:z.string().length(64)
});
export async function recordRehearsal(store:Store,actor:Actor,country:string,input:z.infer<typeof rehearsalInput>){
  return store.transaction(async db=>{
    requireMarket(actor,ops,country);
    await db.query('SELECT code FROM countries WHERE code=$1 FOR UPDATE',[country]);
    const report=await launchReadiness(db,actor,country);
    const {sector,fingerprint,...evidence}=input;
    const check=report.items.find(item=>item.item==='rehearsal-'+sector);
    if(!check||check.fingerprint!==fingerprint)throw new ConflictException('Reload the checklist and verify the current configuration.');
    await db.query(`INSERT INTO launch_rehearsals(country,sector,fingerprint,evidence,verified_by) VALUES($1,$2,$3,$4,$5)
      ON CONFLICT(country,sector) DO UPDATE SET fingerprint=EXCLUDED.fingerprint,evidence=EXCLUDED.evidence,
      verified_by=EXCLUDED.verified_by,verified_at=now()`,[country,sector,fingerprint,JSON.stringify(evidence),actor.email]);
    await audit(db,actor.email,'launch.rehearsal',sector+' · '+evidence.release,country);
    return {ok:true};
  });
}
export async function launchAction(store:Store,actor:Actor,country:string,action:string,item?:string){
  return store.transaction(async db=>{
    await db.query('SELECT code FROM countries WHERE code=$1 FOR UPDATE',[country]);
    const report=await launchReadiness(db,actor,country);
    if(action==='verify'){
      const check=report.items.find(r=>r.item===item);
      if(item?.startsWith('rehearsal-'))throw new ConflictException('Supply the staging rehearsal receipts.');
      if(!check?.ready)throw new ConflictException('Complete the configuration before verification.');
      await db.query(`INSERT INTO launch_reviews VALUES($1,$2,$3,$4,now()) ON CONFLICT(country,item) DO UPDATE SET fingerprint=EXCLUDED.fingerprint,verified_by=EXCLUDED.verified_by,verified_at=now()`,[country,item,check.fingerprint,actor.email]);
    }else if(action==='open'){
      requireMarket(actor,['owner'],country);
      if((await one(db,"SELECT config->'onboardingEnabled' AS enabled FROM countries WHERE code=$1",[country]))?.enabled===false)
        throw new ConflictException('Enable school onboarding in the country settings before opening signup.');
      if(!report.ready)throw new ConflictException('Verify all launch requirements first.');
      await db.query("UPDATE countries SET state='open' WHERE code=$1",[country]);
    }else throw new NotFoundException();
    await audit(db,actor.email,'launch.'+action,item||country,country);
    return {ok:true};
  });
}

export async function setLaunchScope(store:Store,actor:Actor,country:string,sectors:string[]){
  requireMarket(actor,['owner'],country);
  return store.transaction(async db=>{
    const c=await one(db,'SELECT code FROM countries WHERE code=$1 FOR UPDATE',[country]);
    if(!c)throw new NotFoundException();
    await db.query('INSERT INTO launch_scopes VALUES($1,$2) ON CONFLICT(country) DO UPDATE SET sectors=EXCLUDED.sectors',[country,JSON.stringify([...new Set(sectors)])]);
    await audit(db,actor.email,'launch.scope',sectors.join(', '),country);
    return {ok:true};
  });
}
