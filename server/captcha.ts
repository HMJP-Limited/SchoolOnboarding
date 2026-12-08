import {BadRequestException,ForbiddenException,ServiceUnavailableException} from '@nestjs/common';
import {z} from 'zod';
import {captchaProviders,type CaptchaConfig,type CaptchaProvider} from '../shared/captcha';
import {one,type Database,type Store} from './db';
import {credentialValue,storeCredential} from './credentials';
import {audit} from './events';
import {requireRole,type Actor} from './policy';

const provider=z.enum(captchaProviders);
export const captchaInput=z.discriminatedUnion('provider',[
  z.object({provider:z.literal('off')}),
  z.object({provider,siteKey:z.string().trim().min(1).max(256),hostname:z.hostname().transform(v=>v.toLowerCase()),
    secret:z.string().trim().min(1).max(4096).optional()})
]);
const verifyUrls={
  turnstile:'https://challenges.cloudflare.com/turnstile/v0/siteverify',
  recaptcha:'https://www.google.com/recaptcha/api/siteverify',
  hcaptcha:'https://api.hcaptcha.com/siteverify'
};
async function active(db:Database){
  const row=await one(db,`SELECT c.value AS provider,p.site_key,p.hostname,p.secret_ref FROM controls c
    LEFT JOIN captcha_providers p ON p.provider=(c.value #>> '{}') WHERE c.key='captcha'`);
  if(!row || row.provider==='off')return;
  if(!provider.safeParse(row.provider).success || !row.secret_ref)throw new ServiceUnavailableException('Registration verification configuration is incomplete.');
  return row;
}
export async function publicCaptcha(db:Database):Promise<CaptchaConfig>{
  const row=await active(db);
  return row?{provider:row.provider,siteKey:row.site_key}:{provider:'off'};
}
export async function captchaSettings(db:Database,actor:Actor){
  requireRole(actor,[]);
  return {active:(await publicCaptcha(db)).provider,providers:(await db.query('SELECT provider,site_key AS "siteKey",hostname FROM captcha_providers ORDER BY provider')).rows};
}
export async function configureCaptcha(store:Store,actor:Actor,input:z.infer<typeof captchaInput>){
  requireRole(actor,[]);
  return store.transaction(async db=>{
    await db.query("INSERT INTO controls(key,value) VALUES('captcha','\"off\"') ON CONFLICT DO NOTHING");
    await db.query("SELECT key FROM controls WHERE key='captcha' FOR UPDATE");
    if(input.provider!=='off'){
      const old=await one(db,'SELECT * FROM captcha_providers WHERE provider=$1',[input.provider]);
      if(!input.secret && (!old||old.site_key!==input.siteKey))throw new BadRequestException('Enter the secret for this site key.');
      const ref=input.secret?await storeCredential(db,input.secret):old!.secret_ref;
      await db.query(`INSERT INTO captcha_providers VALUES($1,$2,$3,$4) ON CONFLICT(provider)
        DO UPDATE SET site_key=excluded.site_key,hostname=excluded.hostname,secret_ref=excluded.secret_ref`,[input.provider,input.siteKey,input.hostname,ref]);
      if(old&&old.secret_ref!==ref)await db.query('DELETE FROM provider_secrets WHERE ref=$1',[old.secret_ref]);
    }
    await db.query("UPDATE controls SET value=$1::jsonb WHERE key='captcha'",[JSON.stringify(input.provider)]);
    await audit(db,actor.email,'captcha.configured',input.provider);
    return {ok:true};
  });
}
export async function verifyCaptcha(db:Database,token:unknown){
  const row=await active(db);
  if(!row)return;
  if(typeof token!=='string'||!token.trim()||token.length>8192)throw new ForbiddenException('Complete the registration security check.');
  const secret=await credentialValue(db,row.secret_ref);
  if(!secret)throw new ServiceUnavailableException('Registration verification is unavailable.');
  const form=new URLSearchParams({secret,response:token});
  if(row.provider==='hcaptcha')form.set('sitekey',row.site_key);
  let verdict;
  try{
    const response=await fetch(verifyUrls[row.provider as CaptchaProvider],{method:'POST',body:form,signal:AbortSignal.timeout(7000),redirect:'error'});
    if(!response.ok)throw new Error();
    verdict=await response.json();
  }catch{throw new ServiceUnavailableException('The security check is unavailable. Please try again.');}
  if(verdict?.success!==true||String(verdict.hostname).toLowerCase()!==row.hostname||
     (row.provider==='turnstile'&&verdict.action!=='school_onboarding'))throw new ForbiddenException('Security check expired or invalid. Complete a new check.');
}
