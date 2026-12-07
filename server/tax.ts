import { BadRequestException, ConflictException } from '@nestjs/common';
import { z } from 'zod';
import { id, json, one, type Database, type Row, type Store } from './db';
import { audit } from './events';
import { requireRole, type Actor } from './policy';
import { settings } from './settings';

const plain=(max:number)=>z.string().trim().max(max);
const text=(max:number)=>plain(max).min(1);
const bps=z.number().int().min(0).max(10000);
export const taxCode=z.string().regex(/^[a-z][a-z0-9_-]{0,31}$/);
const series=z.string().regex(/^[A-Z0-9]{1,16}$/);
const component=z.object({name:text(45),rateBps:bps});
const rule=z.object({code:taxCode,label:text(100),treatment:z.enum(['taxable','zero_rated','exempt']),
  pricing:z.enum(['exclusive','inclusive']),components:z.array(component).max(6)});
export const invoiceProfileSchema=z.object({
  effectiveOn:z.iso.date(),issuer:text(180),address:text(400),taxNumber:plain(80),
  contactEmail:z.union([z.email(),z.literal('')]),invoiceSeries:series,receiptSeries:series,creditSeries:series,
  dueDays:z.number().int().min(0).max(120),paymentInstructions:plain(4000),footer:plain(2000),
  defaultTaxCode:taxCode,rounding:z.enum(['line','invoice']).default('line'),
  withholdingBps:bps.default(0),rules:z.array(rule).min(1).max(30),
}).superRefine((profile,ctx)=>{
  if(new Set(profile.rules.map(r=>r.code)).size!==profile.rules.length || !profile.rules.some(r=>r.code===profile.defaultTaxCode)){
    ctx.addIssue({code:'custom',path:['rules'],message:'Set unique tax codes and include the default code.'});
  }
  for(const [index,r] of profile.rules.entries()) {
    const sum=r.components.reduce((a,c)=>a+c.rateBps,0);
    if((r.treatment==='taxable'&&sum===0)||(r.treatment!=='taxable'&&sum!==0)||sum>10_000||new Set(r.components.map(c=>c.name)).size!==r.components.length) {
      ctx.addIssue({code:'custom',path:['rules',index],message:'Taxable rules require positive, uniquely named tax components. Zero-rated and exempt rules use zero rates.'});
    }
  }
});
export type InvoiceProfile=z.infer<typeof invoiceProfileSchema>;
export const legacyRules=(rate:number):InvoiceProfile['rules']=>[
  {code:'standard',label:'Standard',treatment:rate?'taxable':'zero_rated',pricing:'exclusive',components:rate?[{name:'Tax',rateBps:rate}]:[]},
  {code:'zero',label:'Zero rated',treatment:'zero_rated',pricing:'exclusive',components:[]},
  {code:'exempt',label:'Exempt',treatment:'exempt',pricing:'exclusive',components:[]},
];
export async function saveInvoiceProfile(store:Store,actor:Actor,country:string,config:InvoiceProfile) {
  requireRole(actor,[]);
  return store.transaction(async db=>{
    if(!await one(db,'SELECT code FROM countries WHERE code=$1 FOR UPDATE',[country])) throw new BadRequestException('Unknown country.');
    const previous=await one(db,'SELECT COALESCE(MAX(revision),0)::int AS revision FROM invoice_profiles WHERE country=$1 AND effective_on=$2',[country,config.effectiveOn]);
    const key=id();
    await db.query('INSERT INTO invoice_profiles(id,country,effective_on,revision,config) VALUES($1,$2,$3,$4,$5)',
      [key,country,config.effectiveOn,previous!.revision+1,json(config)]);
    await audit(db,actor.email,'invoice.profile.published',config.effectiveOn,country);
    return {id:key};
  });
}
export async function profileAt(db:Database,country:string,day:string) {
  return one(db,'SELECT * FROM invoice_profiles WHERE country=$1 AND effective_on<=$2 ORDER BY effective_on DESC,revision DESC LIMIT 1',[country,day]);
}
export async function invoiceSettings(db:Database,country:string,terms:Row,day:string) {
  const profile=await profileAt(db,country,day);
  const {brand,general}=await settings(db,country);
  const config:InvoiceProfile=profile?.config||{
    effectiveOn:day,issuer:terms.issuer||general.companyName,address:general.companyAddress,taxNumber:terms.taxNumber||'',
    contactEmail:general.billingEmail,invoiceSeries:country,receiptSeries:country+'R',creditSeries:country+'C',
    dueDays:Number(terms.dueDays||0),paymentInstructions:'',footer:'',defaultTaxCode:'standard',rounding:'line',
    withholdingBps:0,rules:legacyRules(Number(terms.taxBps||0)),
  };
  return {profileId:profile?.id??null,config,brand:{name:brand.name,accent:brand.accent,invoiceLogo:brand.invoiceLogo}};
}
export async function nextDocumentNumber(db:Database,country:string,kind:string,prefix:string,day:string) {
  const year=Number(day.slice(0,4));
  const number=await one(db,`INSERT INTO document_sequences VALUES($1,$2,$3,$4,1)
    ON CONFLICT(country,kind,series,year) DO UPDATE SET last_value=document_sequences.last_value+1 RETURNING last_value`,[country,kind,prefix,year]);
  return (prefix===country?country:country+'-'+prefix)+'-'+year+'-'+String(number!.last_value).padStart(6,'0');
}
const rounded=(n:bigint,d:bigint)=>Number((n+d/2n)/d);
const apportioned=(total:number,weights:number[])=>{
  if(!weights.length)return [];
  const sum=weights.reduce((a,b)=>a+b,0);
  if(sum===0)return weights.map(()=>0);
  const parts=weights.map((weight,index)=>({index, floor:Number(BigInt(total)*BigInt(weight)/BigInt(sum)), rem:BigInt(total)*BigInt(weight)%BigInt(sum)}));
  let left=total-parts.reduce((a,b)=>a+b.floor,0);
  for(const part of [...parts].sort((a,b)=>a.rem===b.rem?a.index-b.index:a.rem>b.rem?-1:1)) if(left-->0) part.floor++;
  return parts.map(p=>p.floor);
};
type InvoiceLine={label:string;amount:number;quantity?:number;unitAmount?:number;taxCode?:string;discountBps?:number};
export function calculateInvoice(input:InvoiceLine[],profile:InvoiceProfile,withholding=false) {
  const lines=input.map(item=>{
    const code=item.taxCode||profile.defaultTaxCode;
    const rule=profile.rules.find(r=>r.code===code);
    if(!rule)throw new ConflictException('No published tax rule for '+code+'.');
    if(!Number.isSafeInteger(item.amount)||item.amount<0||item.amount>1_000_000_000_000)throw new ConflictException('Invoice line amount is outside the supported range.');
    const discount=rounded(BigInt(item.amount)*BigInt(item.discountBps||0),10_000n);
    const discounted=item.amount-discount;
    const rate=rule.components.reduce((sum,c)=>sum+c.rateBps,0);
    return {item,rule,discount,discounted,rate,denominator:rule.pricing==='inclusive'?10_000+rate:10_000,tax:0};
  });
  const groups=new Map<string,typeof lines>();
  lines.forEach((row,i)=>{
    const key=profile.rounding==='line'?String(i):row.rule.code;
    groups.set(key,[...(groups.get(key)||[]),row]);
  });
  for(const group of groups.values()){
    const weights=group.map(line=>line.discounted);
    const tax=rounded(weights.reduce((a,b)=>a+BigInt(b),0n)*BigInt(group[0].rate),BigInt(group[0].denominator));
    apportioned(tax,weights).forEach((amount,i)=>{group[i].tax=amount;});
  }
  const components:Record<string,number>={};
  const result=lines.map(row=>{
    const taxableBase=row.rule.pricing==='inclusive'?row.discounted-row.tax:row.discounted;
    const shares=apportioned(row.tax,row.rule.components.map(c=>c.rateBps));
    const taxes=row.rule.components.map((part,i)=>{
      const amount=shares[i];
      components[part.name]=(components[part.name]||0)+amount;
      return {...part,amount};
    });
    return {...row.item,amount:taxableBase+row.tax,taxCode:row.rule.code,treatment:row.rule.treatment,pricing:row.rule.pricing,
      net:taxableBase,tax:row.tax,discount:row.discount,taxes};
  });
  const subtotal=result.reduce((sum,line)=>sum+line.net,0);
  const tax=result.reduce((sum,line)=>sum+line.tax,0);
  const discount=result.reduce((sum,line)=>sum+line.discount,0);
  const gross=subtotal+tax;
  if(!Number.isSafeInteger(gross)||gross>1_000_000_000_000)throw new ConflictException('Invoice amount exceeds the supported limit.');
  const withheld=withholding?rounded(BigInt(subtotal)*BigInt(profile.withholdingBps),10_000n):0;
  return {lines:result,subtotal,tax,discount,gross,withheld,amountDue:gross-withheld,taxComponents:components};
}
export function invoiceLines(terms:Row,quantity=1):InvoiceLine[] {
  return [{label:terms.model==='per_student'?'Per-student licence':'School licence',amount:terms.amount*quantity,quantity,
    unitAmount:terms.amount,taxCode:terms.taxCode,discountBps:terms.discountBps},...(terms.addOns||[])];
}

export async function calculateCredit(db:Database,invoice:Row,amount:number,selected?:number) {
  const snap=invoice.snapshot;
  const original:Array<{label:string;amount:number;net:number;tax:number;taxCode?:string;treatment?:string}>=snap.lines||[];
  const prior=(await db.query("SELECT amount,document FROM adjustments WHERE invoice_id=$1 AND kind='credit' ORDER BY created_at,id",[invoice.id])).rows;
  if(!invoice.amount || !original.length || original.some(line=>!Number.isSafeInteger(line.net)||!Number.isSafeInteger(line.tax))){
    const previous=prior.reduce((sum,r)=>sum+Number(r.amount),0);
    const previousTax=prior.reduce((sum,r)=>sum+Number(r.document?.tax||0),0);
    const tax=Math.max(0,Math.min(Number(snap.tax||0)-previousTax,Math.round((previous+amount)*Number(snap.tax||0)/Number(invoice.amount||1))-previousTax));
    return {tax,lines:[]};
  }
  if(selected!==undefined&&!original[selected])throw new BadRequestException('Choose a line from this invoice.');
  const withholding=apportioned(Number(snap.withheld||0),original.map(line=>line.net));
  const payable=original.map((line,i)=>line.amount-withholding[i]);
  const credited=payable.map(()=>0);
  for(const previous of prior){
    if(previous.document?.lines?.length){
      for(const line of previous.document.lines){
        if(credited[line.index]!==undefined)credited[line.index]+=line.applied;
      }
    }else{
      apportioned(Number(previous.amount),payable.map((value,i)=>Math.max(0,value-credited[i]))).forEach((part,i)=>{credited[i]+=part;});
    }
  }
  const available=payable.map((value,i)=>selected!==undefined&&selected!==i?0:Math.max(0,value-credited[i]));
  if(amount>available.reduce((a,b)=>a+b,0))throw new ConflictException('Credit exceeds the remaining value of the selected invoice lines.');
  const split=apportioned(amount,available);
  const lines=original.flatMap((line,index)=>{
    const applied=split[index];
    if(!applied)return [];
    const difference=(value:number)=>rounded(BigInt(value)*BigInt(credited[index]+applied),BigInt(payable[index]))-
      rounded(BigInt(value)*BigInt(credited[index]),BigInt(payable[index]));
    const tax=difference(line.tax);
    const withheld=difference(withholding[index]);
    const gross=applied+withheld;
    return [{index,label:line.label,treatment:line.treatment,code:line.taxCode,applied,net:gross-tax,tax,withheld,gross}];
  });
  return {tax:lines.reduce((sum,line)=>sum+line.tax,0),lines};
}
