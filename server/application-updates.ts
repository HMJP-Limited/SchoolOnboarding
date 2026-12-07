import { BadRequestException, NotFoundException } from '@nestjs/common';
import { z } from 'zod';
import { id, json, one, type Database, type Store } from './db';
import { digest } from './policy';
import { audit } from './events';
import { media, writeAttachment } from './files';

export const editSchema=z.object({
  token:z.string().min(1).max(180), contactName:z.string().trim().min(1).max(150),
  address:z.string().trim().min(1).max(500), phone:z.string().trim().max(40), detail:z.string().trim().max(4000),
  file:z.object({filename:z.string().min(1).max(180),type:z.enum(media),data:z.string().max(2_800_000)}).optional(),
});
async function eligible(db:Database, value:string, lock=false) {
  const application=await one(db,`SELECT * FROM applications WHERE edit_hash=$1 AND edit_expires>now() AND status IN ('submitted','needs_info')`+(lock?' FOR UPDATE':''),[digest(value)]);
  if(!application) throw new NotFoundException('This application update link has expired.');
  return application;
}
export async function readApplicationUpdate(store:Store,value:string) {
  const app=await eligible(store,value);
  const files=await store.query('SELECT filename FROM attachments WHERE application_id=$1 ORDER BY filename',[app.id]);
  return {name:app.name,contactName:app.profile.contactName,address:app.profile.address,phone:app.profile.phone||'',note:app.status==='needs_info'?app.note:'',files:files.rows};
}
export async function saveApplicationUpdate(store:Store,input:z.infer<typeof editSchema>) {
  return store.transaction(async db=>{
    const app=await eligible(db,input.token,true);
    if(input.file) {
      const count=await one(db,'SELECT COUNT(*)::int AS count FROM attachments WHERE application_id=$1',[app.id]);
      if((count?.count||0)>=5) throw new BadRequestException('This application already has five documents.');
      const object=await writeAttachment(app.country,input.file.type,input.file.data);
      await db.query('INSERT INTO attachments(id,application_id,country,object_key,filename,content_type) VALUES($1,$2,$3,$4,$5,$6)',
        [id(),app.id,app.country,object,input.file.filename,input.file.type]);
    }
    await db.query(`UPDATE applications SET profile=profile||$2::jsonb,status='submitted',updated_at=now() WHERE id=$1`,
      [app.id,json({contactName:input.contactName,address:input.address,phone:input.phone,additionalInformation:input.detail})]);
    await audit(db,app.email,'application.updated',app.name+' added application details',app.country);
    return {ok:true};
  });
}
