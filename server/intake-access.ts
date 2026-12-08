import type {Database} from './db';
import {digest} from './policy';

export function publicLink(path:string) {
  return (process.env.PUBLIC_URL||'http://localhost:3000').replace(/\/$/,'')+path;
}

export async function intakeAllowance(db:Database, group:string, identity:string, max:number, seconds:number) {
  const key=group+':'+digest(identity);
  const result=await db.query(`INSERT INTO intake_limits(key,window_ends,uses) VALUES($1,now()+$2*interval '1 second',1)
    ON CONFLICT(key) DO UPDATE SET uses=CASE WHEN intake_limits.window_ends<=now() THEN 1 ELSE intake_limits.uses+1 END,
    window_ends=CASE WHEN intake_limits.window_ends<=now() THEN EXCLUDED.window_ends ELSE intake_limits.window_ends END
    WHERE intake_limits.window_ends<=now() OR intake_limits.uses<$3 RETURNING key`,[key,seconds,max]);
  return result.rows.length>0;
}
