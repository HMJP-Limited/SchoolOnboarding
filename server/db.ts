import { mkdir, readFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { dirname } from 'node:path';
import { PGlite } from '@electric-sql/pglite';
import pg, { Pool } from 'pg';

pg.types.setTypeParser(1082, value => value);

export type Row = Record<string, any>;
export interface Database {
  query(sql: string, values?: unknown[]): Promise<{rows: Row[]}>;
}
export const id = () => randomUUID();
export const json = (value: unknown) => JSON.stringify(value);
export const demo = process.env.DEMO_MODE === 'true' && process.env.NODE_ENV !== 'production';

export class Store implements Database {
  private constructor(private readonly pool?: Pool, private readonly local?: PGlite) {}

  static async open(options: { url?: string; local?: string } = {}) {
    const url = options.url ?? process.env.DATABASE_URL;
    if (!url && !demo && options.local === undefined) throw new Error('DATABASE_URL is required');
    const localPath = options.local ?? process.env.DEMO_DB ?? './.data/db';
    if (!url && localPath && localPath !== 'memory://') await mkdir(dirname(localPath), {recursive:true});
    const store = url
      ? new Store(new Pool({ connectionString: url }))
      : new Store(undefined, new PGlite(localPath, {parsers:{1082:value=>value}}));
    const sql = await readFile(new URL('./schema.sql', import.meta.url), 'utf8');
    if (store.pool) {
      await store.transaction(async db => {
        await db.query("SELECT pg_advisory_xact_lock(49610511)");
        await db.query(sql);
      });
    } else {
      await store.local!.exec(sql);
    }
    return store;
  }

  async query(sql: string, values: unknown[] = []): Promise<{ rows: Row[] }> {
    if (this.pool) return this.pool.query(sql, values);
    return this.local!.query(sql, values);
  }

  async transaction<T>(run: (db: Database) => Promise<T>): Promise<T> {
    if (this.local) return this.local.transaction(tx => run(tx as Database));
    const client = await this.pool!.connect();
    try {
      await client.query('BEGIN');
      const result = await run(client);
      await client.query('COMMIT');
      return result;
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
  }

  async close() {
    if (this.pool) await this.pool.end();
    else await this.local!.close();
  }
}

export async function one(db: Database, sql: string, values: unknown[] = []) {
  return (await db.query(sql, values)).rows[0];
}
