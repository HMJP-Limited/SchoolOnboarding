import { one, type Database } from './db';

export async function readiness(db:Database) {
  try {
    const row=await one(db,`SELECT
      (SELECT checked_at FROM worker_heartbeat WHERE component='worker') AS worker_at,
      (SELECT checked_at FROM worker_heartbeat WHERE component='scheduler') AS scheduler_at,
      (SELECT COUNT(*)::int FROM jobs WHERE state='failed') AS failed_jobs,
      (SELECT COUNT(*)::int FROM jobs WHERE state='pending' AND available_at<now()-interval '5 minutes' AND kind<>'finance') AS delayed_jobs`);
    const healthy=!!row?.worker_at&&!!row.scheduler_at&&Date.now()-new Date(row.worker_at).getTime()<90_000&&Date.now()-new Date(row.scheduler_at).getTime()<120_000;
    return {status:healthy?'ok':'degraded',database:'ready',workerAt:row?.worker_at||null,schedulerAt:row?.scheduler_at||null,
      failedJobs:row?.failed_jobs||0,delayedJobs:row?.delayed_jobs||0};
  }catch{
    return {status:'degraded',database:'unavailable',workerAt:null,schedulerAt:null,failedJobs:0,delayedJobs:0};
  }
}
