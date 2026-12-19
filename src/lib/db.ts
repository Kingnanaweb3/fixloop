import { Pool, type QueryResultRow } from 'pg';
import { env } from './env';

let pool: Pool | undefined;

function getPool(): Pool {
  if (!pool) pool = new Pool({ connectionString: env.databaseUrl, max: 5 });
  return pool;
}

export async function query<T extends QueryResultRow>(
  sql: string,
  params: unknown[] = [],
): Promise<T[]> {
  const res = await getPool().query<T>(sql, params);
  return res.rows;
}

/** Exactly one row expected. Anything else is a bug, not a soft miss. */
export async function one<T extends QueryResultRow>(
  sql: string,
  params: unknown[] = [],
): Promise<T> {
  const rows = await query<T>(sql, params);
  if (rows.length !== 1) {
    throw new Error(`Expected exactly 1 row, got ${rows.length}: ${sql.slice(0, 120)}`);
  }
  return rows[0] as T;
}

export async function maybeOne<T extends QueryResultRow>(
  sql: string,
  params: unknown[] = [],
): Promise<T | null> {
  const rows = await query<T>(sql, params);
  if (rows.length > 1) {
    throw new Error(`Expected at most 1 row, got ${rows.length}: ${sql.slice(0, 120)}`);
  }
  return rows[0] ?? null;
}

export type Q = <T extends QueryResultRow>(sql: string, params?: unknown[]) => Promise<T[]>;

/**
 * Run fn inside one transaction on one connection. Rolls back and rethrows
 * on any error, so a half-written incident never stays behind.
 */
export async function tx<T>(fn: (q: Q) => Promise<T>): Promise<T> {
  const client = await getPool().connect();
  try {
    await client.query('begin');
    const q: Q = async (sql, params = []) => (await client.query(sql, params)).rows;
    const out = await fn(q);
    await client.query('commit');
    return out;
  } catch (err) {
    await client.query('rollback');
    throw err;
  } finally {
    client.release();
  }
}

/** For tests and scripts: close the pool so the process can exit. */
export async function closePool(): Promise<void> {
  if (pool) {
    await pool.end();
    pool = undefined;
  }
}
