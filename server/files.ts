import {scanDocument} from './document-scan';
import { DeleteObjectCommand, GetObjectCommand, PutObjectCommand, S3Client } from '@aws-sdk/client-s3';
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { BadRequestException, ServiceUnavailableException } from '@nestjs/common';
import {demo,id,type Database,type Row} from './db';

const bucket=process.env.S3_BUCKET;
const client=bucket?new S3Client({region:process.env.S3_REGION||'us-east-1',endpoint:process.env.S3_ENDPOINT,forcePathStyle:true}):null;
export const media=['application/pdf','image/png','image/jpeg'];
export async function writeAttachment(country:string,contentType:string,encoded:string) {
  const bytes=Buffer.from(encoded,'base64');
  if(bytes.length===0 || bytes.length>2*1024*1024 || !media.includes(contentType)) throw new BadRequestException('Upload a PDF, PNG, or JPG of up to 2 MB.');
  validateSignature(contentType,bytes);
  await scanDocument(bytes);
  return writeObject(country,contentType,bytes);
}
export function validateSignature(contentType:string,bytes:Buffer){
  const valid=contentType==='application/pdf'?bytes.subarray(0,5).toString()==='%PDF-':
    contentType==='image/png'?bytes.subarray(0,8).toString('hex')==='89504e470d0a1a0a':bytes.subarray(0,3).toString('hex')==='ffd8ff';
  if(!valid) throw new BadRequestException('File contents do not match the file type.');
}
export async function readClearedAttachment(db:Database,file:Row){
  const bytes=await readAttachment(file.object_key);
  if(!file.scanned_at){
    await scanDocument(bytes);
    await db.query('UPDATE attachments SET scanned_at=now() WHERE id=$1',[file.id]);
  }
  return bytes;
}

export async function writeObject(scope:string,contentType:string,bytes:Buffer) {
  if(!/^[a-zA-Z0-9_-]+$/.test(scope)) throw new BadRequestException('Invalid storage scope.');
  const key=scope+'/'+id();
  if(client) await client.send(new PutObjectCommand({Bucket:bucket,Key:key,Body:bytes,ContentType:contentType}));
  else if(demo) {
    await mkdir('./.data/files/'+scope,{recursive:true});
    await writeFile('./.data/files/'+key,bytes);
  } else throw new ServiceUnavailableException('Private file storage is not configured.');
  return key;
}
export async function readAttachment(key:string) {
  if(client) {
    const object=await client.send(new GetObjectCommand({Bucket:bucket,Key:key}));
    return Buffer.from(await object.Body!.transformToByteArray());
  }
  if(demo) return readFile('./.data/files/'+key);
  throw new ServiceUnavailableException('Private file storage is not configured.');
}

export async function deleteObject(key:string) {
  if(client) await client.send(new DeleteObjectCommand({Bucket:bucket,Key:key}));
  else if(demo) await rm('./.data/files/'+key,{force:true});
  else throw new ServiceUnavailableException('Private file storage is not configured.');
}
