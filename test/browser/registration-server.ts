import {writeFile,rename} from 'node:fs/promises';
import {Store} from '../../server/db';
import {bootstrap} from '../../server/main';

// Mailbox for the isolated browser fixture. No test read endpoint exists in the API.
void bootstrap(async()=>{
  const db=await Store.open();
  const timer=setInterval(async()=>{
    try{
      const rows=(await db.query("SELECT key,payload FROM jobs WHERE key LIKE 'registration-access:%' OR key LIKE 'applicant-login:%' ORDER BY available_at")).rows;
      const links=Object.fromEntries(rows.map(r=>[r.key.startsWith('applicant-login:')?'signin:'+r.payload.to:r.payload.to,r.payload.body.trim().split(/\s+/).at(-1)]));
      await writeFile('test-mail.tmp',JSON.stringify(links),{mode:0o600});await rename('test-mail.tmp','test-mail.json');
    }catch{/* The database may be starting or stopping. */}
  },200);
  timer.unref();return db;
});
