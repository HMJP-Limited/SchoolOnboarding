import {applicationFrench} from './intake';
import {BadRequestException,ConflictException,ForbiddenException,NotFoundException} from '@nestjs/common';
import {z} from 'zod';
import {id,one,type Database,type Row,type Store} from './db';
import {audit,notify} from './events';
import {deleteObject,readClearedAttachment,writeAttachment} from './files';
import {ops,requireMarket,schoolAuthority,tenantRow} from './management-access';
import {can,today,type Actor} from './policy';
import type {Snapshot} from './intake-rules';
import type {upload} from './applicant';

export const decisionSchema=z.object({decision:z.enum(['accepted','replace']),reason:z.string().trim().max(2000).default(''),expiresOn:z.iso.date().optional()});
export async function applicationFiles(db:Database,key:string){
  return (await db.query(`SELECT f.id,f.filename,f.document_label,f.content_type,f.replaces_id,f.scanned_at AS received_at,d.decision,d.reason,
    d.expires_on::text,d.decided_at,d.reviewer,EXISTS(SELECT 1 FROM attachments n WHERE n.replaces_id=f.id) AS superseded
    FROM attachments f LEFT JOIN intake_file_decisions d ON d.file_id=f.id WHERE f.application_id=$1 ORDER BY f.document_label,f.filename`,[key])).rows;
}
export async function checkDocuments(db:Database,app:Row){
  const snap:Snapshot|undefined=app.profile.intake;
  const files=await applicationFiles(db,app.id);
  if(files.some(file=>!file.superseded&&file.decision==='replace'))throw new ConflictException('A requested replacement is still outstanding.');
  if(!snap)return;
  for(const doc of snap.rules.documents){
    const file=files.find(f=>!f.superseded&&f.document_label===doc.label);
    if(file?.decision!=='accepted'||doc.expires&&!file.expires_on||file.expires_on&&file.expires_on<today())throw new ConflictException('Accept a valid current document for '+doc.label+' before approval.');
  }
}
export async function decideFile(store:Store,user:Actor,key:string,file:string,input:z.infer<typeof decisionSchema>){
  return store.transaction(async db=>{
    const app=await one(db,'SELECT * FROM applications WHERE id=$1 FOR UPDATE',[key]);
    if(!app)throw new NotFoundException();
    requireMarket(user,ops,app.country);
    if(!['submitted','needs_info','approved'].includes(app.status))throw new ConflictException('This application is outside document review.');
    const f=(await applicationFiles(db,key)).find(f=>f.id===file);
    if(!f||f.superseded||f.decision)throw new ConflictException('Refresh the current file and decision.');
    if(input.decision==='replace'&&!input.reason)throw new BadRequestException('Explain the required replacement.');
    if(input.decision==='accepted'){
      const object=await one(db,'SELECT id,scanned_at,object_key FROM attachments WHERE id=$1',[file]);
      if(!object!.scanned_at)await readClearedAttachment(db,object!);
    }
    const doc=app.profile.intake?.rules.documents.find((d:{label:string})=>d.label===f.document_label);
    if(input.decision==='accepted'&&doc?.expires&&!input.expiresOn)throw new BadRequestException('Record the expiry date.');
    if(input.expiresOn&&input.expiresOn<today())throw new BadRequestException('The document has expired.');
    await db.query('INSERT INTO intake_file_decisions(file_id,decision,reason,expires_on,reviewer) VALUES($1,$2,$3,$4,$5)',[file,input.decision,input.reason,input.decision==='accepted'?input.expiresOn||null:null,user.email]);
    await audit(db,user.email,'document.'+input.decision,f.document_label+' · '+f.filename,app.country);
    if(input.decision==='replace'){
      const message=f.document_label+': '+input.reason;
      if(app.status!=='approved'){
        await db.query("UPDATE applications SET status='needs_info',updated_at=now() WHERE id=$1",[key]);
        await db.query("INSERT INTO application_messages(id,application_id,sender,body) VALUES($1,$2,'reviewer',$3)",[id(),key,message]);
      }
      const fr=await applicationFrench(db,key);
      await notify(db,'document-replace:'+file,app.email,fr?'Remplacement d’un document scolaire':'Replace a school document',message+(fr?'\nOuvrez la rubrique Documents de votre espace.':'\nOpen '+(app.status==='approved'?'Documents in your school portal.':'Documents in your applicant workspace.')),app.country);
    }
    return {ok:true};
  });
}
export async function schoolDocuments(db:Database,user:Actor,key:string){
  const tenant=await tenantRow(db,key);
  if(!schoolAuthority(user,key,tenant.country)&&!can(user,ops,tenant.country))throw new ForbiddenException();
  const canReview=can(user,ops,tenant.country);
  const files=tenant.application_id?await applicationFiles(db,tenant.application_id):[];
  return {application:tenant.application_id,name:tenant.name,files:canReview?files:files.map(({reviewer,...file})=>file),canReview,canReplace:tenant.status!=='archived'&&schoolAuthority(user,key,tenant.country)};
}
export async function renewFile(store:Store,user:Actor,tenantId:string,fileId:string,input:z.infer<typeof upload>){
  let object:string|undefined;
  try{return await store.transaction(async db=>{
    const t=await tenantRow(db,tenantId);
    if(!schoolAuthority(user,t.id,t.country))throw new ForbiddenException();
    const app=await one(db,"SELECT id FROM applications WHERE id=$1 AND status='approved' FOR UPDATE",[t.application_id]);
    if(!app)throw new NotFoundException();
    const f=(await applicationFiles(db,app.id)).find(f=>f.id===fileId&&!f.superseded);
    if(!f)throw new ConflictException('Choose the current file.');
    if(t.status==='archived')throw new ConflictException('This school is archived.');
    object=await writeAttachment(t.country,input.type,input.data);
    await db.query('INSERT INTO attachments(id,application_id,country,object_key,filename,content_type,document_label,replaces_id,scanned_at) VALUES($1,$2,$3,$4,$5,$6,$7,$8,now())',
      [id(),app.id,t.country,object,input.filename,input.type,f.document_label,f.id]);
    await audit(db,user.email,'document.renewal_submitted',f.document_label,t.country,t.id);
    return {ok:true};
  });}catch(error){if(object&&!await one(store,'SELECT id FROM attachments WHERE object_key=$1',[object]))await deleteObject(object);throw error;}
}
export async function remindExpiries(db:Database){
  const rows=await db.query(`SELECT s.*,s.expires_on::text AS expiry_date FROM school_document_followup s WHERE expires_on<=CURRENT_DATE+30
    AND NOT EXISTS(SELECT 1 FROM jobs WHERE key='document-expiry:'||s.file_id||CASE WHEN expires_on<CURRENT_DATE THEN ':expired' ELSE ':due' END)
    ORDER BY expires_on,file_id LIMIT 200`);
  for(const f of rows.rows){
    const expired=f.expiry_date<today();
    await notify(db,'document-expiry:'+f.file_id+(expired?':expired':':due'),f.email,expired?'School document expired':'School document due for renewal',
      f.document_label+' · '+f.name+' · '+f.expiry_date+'. Open Documents in your school portal to renew.',f.country);
  }
}
