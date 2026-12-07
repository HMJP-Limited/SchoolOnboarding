import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import { BadRequestException, ServiceUnavailableException } from '@nestjs/common';
import { demo, id, one, type Database } from './db';

function masterKey() {
  const value=process.env.PROVIDER_MASTER_KEY;
  if(value && /^[a-f\d]{64}$/i.test(value)) return Buffer.from(value,'hex');
  if(demo) {
    mkdirSync('.data',{recursive:true});
    const filename='.data/demo-provider-key';
    try{writeFileSync(filename,randomBytes(32).toString('hex'),{flag:'wx',mode:0o600});}
    catch(error){if((error as NodeJS.ErrnoException).code!=='EEXIST')throw error;}
    const key=readFileSync(filename,'utf8').trim();
    if(/^[a-f\d]{64}$/i.test(key))return Buffer.from(key,'hex');
  }
  throw new ServiceUnavailableException('Set a 32-byte provider encryption key or use a server secret reference.');
}
export async function storeCredential(db:Database,value:string) {
  if(!value || value.length>12000)throw new BadRequestException('A valid provider credential is required.');
  const ref='VAULT_'+id().replaceAll('-','').toUpperCase();
  const nonce=randomBytes(12);
  const cipher=createCipheriv('aes-256-gcm',masterKey(),nonce);
  cipher.setAAD(Buffer.from(ref));
  const data=Buffer.concat([cipher.update(value,'utf8'),cipher.final()]);
  await db.query('INSERT INTO provider_secrets VALUES($1,$2,now())',[ref,Buffer.concat([nonce,cipher.getAuthTag(),data]).toString('base64')]);
  return ref;
}
export async function credentialValue(db:Database,ref:string) {
  if(!ref?.startsWith('VAULT_')) return ref?process.env[ref]:undefined;
  const row=await one(db,'SELECT ciphertext FROM provider_secrets WHERE ref=$1',[ref]);
  if(!row)return;
  const data=Buffer.from(row.ciphertext,'base64');
  const decipher=createDecipheriv('aes-256-gcm',masterKey(),data.subarray(0,12));
  decipher.setAAD(Buffer.from(ref));
  decipher.setAuthTag(data.subarray(12,28));
  return Buffer.concat([decipher.update(data.subarray(28)),decipher.final()]).toString('utf8');
}
