import { pathToFileURL } from 'node:url';
import { type Store, Store as DatabaseStore, demo, id, one } from './db';
import { allowedHost } from './operations';
import { applyAgreement, issueInvoice } from './billing';
import { audit, changed, job, notify, webhookSignature } from './events';
import { sendCommunication } from './communications';
import { escalateTickets } from './support';
import { settings } from './settings';
import { deleteObject } from './files';
import { addDays, schoolStatus, today } from './policy';

export function startWorker(store:Store) {
  let running=false, lastSchedule=0;
  const tick=async()=>{
    if(running) return;
    running=true;
    try {
      if(Date.now()-lastSchedule>25_000) {
        try {
          await schedule(store);
          lastSchedule=Date.now();
        } catch(e) { console.error('Schedule failed:',e instanceof Error?e.message:'unknown error'); }
      }
      const row=await one(store,`WITH ready AS (
        SELECT id FROM jobs WHERE kind IN ('email','text','webhook','report-export') AND ((state='pending' AND available_at<=now()) OR (state='running' AND claimed_at<now()-interval '2 minutes'))
        ORDER BY available_at FOR UPDATE SKIP LOCKED LIMIT 1)
        UPDATE jobs SET state='running',attempts=attempts+1,claimed_at=now() FROM ready WHERE jobs.id=ready.id RETURNING jobs.*`);
      if(!row) return;
      try {
        if(row.kind==='email'||row.kind==='text') {
          await sendCommunication(store,row);
        } else if(row.kind==='report-export') {
          await (await import('./exports')).processExport(store,row.payload.id);
        } else {
          const deployment=await one(store,'SELECT * FROM deployments WHERE id=$1 AND country=$2',[row.payload.deploymentId,row.country]);
          if (!deployment?.webhook_url) {
            if(!demo) throw new Error('No SMS webhook endpoint is configured');
          } else {
            const secret=process.env[deployment.signing_ref];
            if(!secret || !allowedHost(deployment.webhook_url)) throw new Error('Webhook endpoint or credential is unavailable');
            const timestamp=String(Math.floor(Date.now()/1000)), body=JSON.stringify(row.payload);
            const res=await fetch(deployment.webhook_url,{method:'POST',body,redirect:'error',signal:AbortSignal.timeout(10_000),
              headers:{'content-type':'application/json','x-event-id':row.payload.id,'x-event-timestamp':timestamp,'x-event-signature':webhookSignature(secret,timestamp,body)}});
            if(!res.ok) throw new Error('Webhook returned HTTP '+res.status);
          }
        }
        await store.query("UPDATE jobs SET state='delivered',error=NULL WHERE id=$1 AND attempts=$2",[row.id,row.attempts]);
      } catch(e) {
        const delay=Math.min(3600,15*2**Math.min(row.attempts,9));
        await store.query(`UPDATE jobs SET state=$3,error=$4,available_at=now()+($5::int*interval '1 second') WHERE id=$1 AND attempts=$2`,
          [row.id,row.attempts,row.attempts<8?'pending':'failed',row.kind==='email'||row.kind==='text'?'Provider delivery failed':e instanceof Error?e.message.slice(0,180):'Delivery failed',delay]);
        if(row.attempts>=8&&row.kind==='report-export') await store.query("UPDATE report_exports SET state='failed',error='Export failed' WHERE id=$1 AND state<>'ready'",[row.payload.id]);
        if(row.attempts>=8&&(row.kind==='email'||row.kind==='text')) await store.query("UPDATE communication_deliveries SET state='failed' WHERE job_id=$1 AND state='retrying'",[row.id]);
      }
    } catch(e) {
      console.error('Worker failed:',e instanceof Error?e.message:'unknown error');
    } finally { running=false; }
  };
  const interval=setInterval(()=>void tick(),2000);
  void tick();
  return ()=>clearInterval(interval);
}

export async function schedule(store: Store) {
  await escalateTickets(store);
  const expired=await store.query('SELECT id,object_key FROM report_exports WHERE expires_at<=now() ORDER BY expires_at LIMIT 30');
  for(const file of expired.rows) {
    try {
      if(file.object_key)await deleteObject(file.object_key);
      await store.query('DELETE FROM report_exports WHERE id=$1 AND expires_at<=now()',[file.id]);
    } catch {/* Retry storage cleanup on the next scheduled run. */}
  }
  const day=today();
  const agreements=(await store.query(`SELECT id,tenant_id,country FROM agreements
    WHERE state='accepted' AND next_invoice_on<=$1 ORDER BY next_invoice_on,version DESC LIMIT 100`,[day])).rows;
  for(const entry of agreements) {
    try {
      await store.transaction(async db=>{
        const tenant=await one(db,'SELECT * FROM tenants WHERE id=$1 FOR UPDATE',[entry.tenant_id]);
        const agreement=await one(db,'SELECT * FROM agreements WHERE id=$1 FOR UPDATE',[entry.id]);
        if(!tenant || tenant.status==='archived' || !agreement || agreement.state!=='accepted' || !agreement.next_invoice_on || agreement.next_invoice_on>day) return;
        const later=await one(db,"SELECT id FROM agreements WHERE tenant_id=$1 AND state='accepted' AND effective_on<=$2 AND version>$3 LIMIT 1",[tenant.id,day,agreement.version]);
        if(later) return;
        const period=agreement.next_invoice_on;
        if(period===agreement.effective_on) await applyAgreement(db,agreement,tenant);
        await issueInvoice(db,agreement,tenant,period);
        await db.query("UPDATE jobs SET state='delivered' WHERE kind='finance' AND key LIKE $1",['finance:'+entry.id+':%']);
      });
    } catch {
      await job(store,'finance','finance:'+entry.id+':'+day,{agreementId:entry.id,tenantId:entry.tenant_id},entry.country);
    }
  }
  const reminders=(await store.query(`SELECT i.id,i.number,i.country,i.due_on,t.email,t.name FROM invoices i JOIN tenants t ON i.tenant_id=t.id
    WHERE i.state IN ('open','partial') AND t.status<>'archived' AND i.due_on IN ($1::date,$2::date,$3::date) LIMIT 400`,
    [day,addDays(day,7),addDays(day,-3)])).rows;
  for(const invoice of reminders) {
    if(!(await settings(store,invoice.country)).general.sendInvoiceReminders)continue;
    await notify(store,'reminder:'+invoice.id+':'+day,invoice.email,'Invoice '+invoice.number+' reminder','Review your invoice in the school portal.',invoice.country);
  }
  const candidates=(await store.query(`SELECT id FROM tenants WHERE status IN ('active','trialing','grace') AND access_until<=now() LIMIT 100`)).rows;
  for(const entry of candidates) await store.transaction(async db=>{
    const tenant=await one(db,'SELECT * FROM tenants WHERE id=$1 FOR UPDATE',[entry.id]);
    if(!tenant) return;
    const status=schoolStatus(tenant);
    if(!['grace','expired'].includes(status) || status===tenant.status) return;
    await db.query('UPDATE tenants SET status=$2 WHERE id=$1',[tenant.id,status]);
    await changed(db,tenant.id,'tenant.access.changed');
    await audit(db,'scheduler','tenant.'+status,tenant.name+' · '+status,tenant.country,tenant.id);
  });
}
if(process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href) {
  const store=await DatabaseStore.open();
  startWorker(store);
}
