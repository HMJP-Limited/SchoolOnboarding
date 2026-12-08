import {maintainRegistrations} from './registration-lifecycle';
import {remindExpiries} from './intake-documents';
import { pathToFileURL } from 'node:url';
import { type Store, Store as DatabaseStore, one } from './db';
import { deliverIntegrationWebhook,PausedDelivery,PermanentDelivery,RetryDelivery } from './integration-operations';
import { applyAgreement, issueInvoice } from './billing';
import { audit, changed, job,notify } from './events';
import { sendCommunication } from './communications';
import {reconcileTasks} from './work-queue';
import {queueDueReports} from './report-schedules';
import { escalateTickets } from './support';
import { warnSupportDeadlines } from './support-routing';
import { deleteObject } from './files';
import { schoolStatus, today } from './policy';

export function startWorker(store:Store) {
  let lastSchedule=0, lastHeartbeat=0;
  let flight:Promise<void>|undefined;
  const tick=async()=>{
    try {
      if(Date.now()-lastHeartbeat>15_000) {
        await store.query("INSERT INTO worker_heartbeat VALUES('worker',now()) ON CONFLICT(component) DO UPDATE SET checked_at=EXCLUDED.checked_at");
        lastHeartbeat=Date.now();
      }
      if(Date.now()-lastSchedule>25_000) {
        try {
          await schedule(store);
          await store.query("INSERT INTO worker_heartbeat VALUES('scheduler',now()) ON CONFLICT(component) DO UPDATE SET checked_at=EXCLUDED.checked_at");
          lastSchedule=Date.now();
        } catch(e) { console.error('Schedule failed:',e instanceof Error?e.message:'unknown error'); }
      }
      const row=await one(store,`WITH ready AS (
        SELECT id FROM jobs WHERE kind IN ('email','text','whatsapp','webhook','report-export') AND ((state='pending' AND available_at<=now()) OR (state='running' AND claimed_at<now()-interval '2 minutes'))
        AND (kind<>'webhook' OR NOT EXISTS(SELECT 1 FROM webhook_endpoints e WHERE e.id=jobs.webhook_endpoint AND e.paused)
          AND (webhook_endpoint IS NOT NULL OR NOT EXISTS(SELECT 1 FROM deployments d WHERE d.id=jobs.payload->>'deploymentId' AND d.webhook_paused)))
        ORDER BY available_at FOR UPDATE SKIP LOCKED LIMIT 1)
        UPDATE jobs SET state='running',attempts=attempts+1,claimed_at=now() FROM ready WHERE jobs.id=ready.id RETURNING jobs.*`);
      if(!row) return;
      try {
        if(['email','text','whatsapp'].includes(row.kind)) {
          await sendCommunication(store,row);
        } else if(row.kind==='report-export') {
          await (await import('./exports')).processExport(store,row.payload.id);
        } else {
          await deliverIntegrationWebhook(store,row);
        }
        await store.query("UPDATE jobs SET state='delivered',error=NULL WHERE id=$1 AND attempts=$2 AND state='running'",[row.id,row.attempts]);
      } catch(e) {
        if(e instanceof PausedDelivery){
          await store.query("UPDATE jobs SET state='pending',attempts=attempts-1,claimed_at=NULL WHERE id=$1 AND attempts=$2 AND state='running'",[row.id,row.attempts]);return;
        }
        const exhausted=row.attempts>=8||e instanceof PermanentDelivery;
        const delay=Math.max(e instanceof RetryDelivery?e.seconds:0,Math.min(3600,15*2**Math.min(row.attempts,9))+(row.kind==='webhook'?Math.floor(Math.random()*15):0));
        await store.transaction(async db=>{
          const update=await db.query(`UPDATE jobs SET state=$3,error=$4,available_at=now()+($5::int*interval '1 second') WHERE id=$1 AND attempts=$2 AND state='running' RETURNING id`,
            [row.id,row.attempts,exhausted?'failed':'pending',['email','text','whatsapp'].includes(row.kind)?'Provider delivery failed':e instanceof Error?e.message.slice(0,180):'Delivery failed',delay]);
          if(update.rows.length&&exhausted&&row.kind==='webhook'){
            const recipients=(await db.query("SELECT DISTINCT email FROM effective_memberships WHERE subject IS NOT NULL AND revoked_at IS NULL AND tenant_id IS NULL AND role IN ('ops','owner') AND (country=$1 OR country IS NULL)",[row.country])).rows;
            for(const r of recipients)await notify(db,'webhook-failed:'+row.id+':'+r.email,r.email,'Webhook delivery needs attention',row.payload.type+' · '+row.country+'\n'+(process.env.PUBLIC_URL||'http://localhost:3000')+'/webhooks/deliveries/'+row.id,row.country);
          }
        });
        if(row.attempts>=8&&row.kind==='report-export') await store.query("UPDATE report_exports SET state='failed',error='Export failed' WHERE id=$1 AND state<>'ready'",[row.payload.id]);
        if(row.attempts>=8&&(['email','text','whatsapp'].includes(row.kind))) await store.query("UPDATE communication_deliveries SET state='failed' WHERE job_id=$1 AND state='retrying'",[row.id]);
      }
    } catch(e) {
      console.error('Worker failed:',e instanceof Error?e.message:'unknown error');
    }
  };
  const run=()=>{
    if(!flight)flight=tick().finally(()=>{flight=undefined;});
  };
  const interval=setInterval(run,2000);
  run();
  return async ()=>{
    clearInterval(interval);
    await flight;
  };
}

export async function schedule(store: Store) {
  await remindExpiries(store);
  await maintainRegistrations(store);
  await reconcileTasks(store);
  await queueDueReports(store);
  await warnSupportDeadlines(store);
  await escalateTickets(store);
  await store.query("DELETE FROM application_drafts d WHERE expires_at<=now() AND NOT EXISTS(SELECT 1 FROM registration_dossiers h WHERE h.case_id=d.admission_id AND h.hold_reason IS NOT NULL)");
  await store.query("DELETE FROM intake_limits WHERE window_ends<=now()");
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
  // During catch-up, enqueue only the latest applicable milestone per open invoice.
  await store.query(`WITH due AS (
    SELECT i.id,i.country,i.number,t.email,CASE WHEN i.due_on>$1::date THEN i.due_on-7
      WHEN i.due_on+3>$1::date THEN i.due_on ELSE i.due_on+3 END AS milestone
    FROM invoices i JOIN tenants t ON t.id=i.tenant_id
    LEFT JOIN portal_settings local ON local.scope=i.country LEFT JOIN portal_settings company ON company.scope='global'
    WHERE i.state IN ('open','partial') AND t.status<>'archived' AND i.due_on BETWEEN $1::date-10 AND $1::date+7
      AND COALESCE((local.general->>'sendInvoiceReminders')::boolean,(company.general->>'sendInvoiceReminders')::boolean,true)
  ), pending AS (
    SELECT due.*,'reminder:'||id||':'||to_char(milestone,'YYYY-MM-DD') AS reminder_key FROM due
  )
  INSERT INTO jobs(id,country,kind,key,payload)
    SELECT gen_random_uuid()::text,country,'email',reminder_key,jsonb_build_object('to',email,'subject','Invoice '||number||' reminder','body','Review your invoice in the school portal.')
    FROM pending WHERE NOT EXISTS(SELECT 1 FROM jobs j WHERE j.key=pending.reminder_key)
    ORDER BY milestone,id LIMIT 400 ON CONFLICT(key) DO NOTHING`,[day]);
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
  const stop=startWorker(store);
  const shutdown=async()=>{
    await stop();
    await store.close();
  };
  process.once('SIGTERM',()=>void shutdown());
  process.once('SIGINT',()=>void shutdown());
}
