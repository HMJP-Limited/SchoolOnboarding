import assert from 'node:assert/strict';
import {createHmac} from 'node:crypto';
import {createServer} from 'node:net';
import {spawn} from 'node:child_process';
import {mkdtemp,readFile,readdir,rm} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {setTimeout as delay} from 'node:timers/promises';
import {fileURLToPath} from 'node:url';

export async function deliverReferenceHandoff(origin,school,token){
  const listener=createServer();await new Promise(r=>listener.listen(0,'127.0.0.1',r));
  const port=listener.address().port;await new Promise(r=>listener.close(r));
  const dir=await mkdtemp(join(tmpdir(),'reference-sis-')),secret='reference-journey-secret';
  const child=spawn(process.execPath,['--import',import.meta.resolve('tsx'),fileURLToPath(new URL('../../reference/consumer.ts',import.meta.url))],{
    env:{...process.env,REFERENCE_COUNTRY:school.country,REFERENCE_EDUCATION_SECTOR:school.educationSector,REFERENCE_DEPLOYMENT_ID:school.deploymentId,REFERENCE_SMS_TOKEN:token,
      REFERENCE_SIGNING_SECRET:secret,REFERENCE_PORTAL_API:origin+'/api/v1',REFERENCE_PORT:port,REFERENCE_PROVISION_DIR:dir},stdio:'ignore'});
  try{
    const endpoint='http://127.0.0.1:'+port;
    for(let i=0;i<100;i++){if(child.exitCode!==null)throw Error('Reference consumer did not start');if(await fetch(endpoint+'/health').then(r=>r.ok).catch(()=>false))break;await delay(75);}
    const timestamp=String(Math.floor(Date.now()/1000)),body=JSON.stringify({type:'tenant.created',tenantId:school.id,country:school.country,educationSector:school.educationSector,deploymentId:school.deploymentId,revision:school.revision});
    const headers={'content-type':'application/json','x-event-timestamp':timestamp,'x-event-signature':createHmac('sha256',secret).update(timestamp+'.'+body).digest('hex')};
    for(const signatures of [headers,{...headers,'x-event-signature':'0'.repeat(64),'x-event-signature-previous':headers['x-event-signature']}]){
      assert.equal((await fetch(endpoint+'/events',{method:'POST',headers:signatures,body})).status,200);
    }
    const files=await readdir(dir);assert.equal(files.length,1);assert.equal(JSON.parse(await readFile(join(dir,files[0]),'utf8')).id,school.id);
  }finally{if(child.exitCode===null){const ended=new Promise(r=>child.once('exit',r));child.kill();await ended;}await rm(dir,{recursive:true,force:true});}
}
