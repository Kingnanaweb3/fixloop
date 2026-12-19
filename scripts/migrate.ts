/**
 * Applies db/schema.sql. Idempotent: every statement is create-if-not-exists
 * or add-column-if-not-exists, so running it again is safe.
 *
 *   npx tsx scripts/migrate.ts
 */
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { Client } from 'pg';

async function main() {
  const url = process.env['DATABASE_URL'];
  if (!url) throw new Error('DATABASE_URL is not set. Pull it with `vercel env pull`.');

  const sql = await readFile(join(process.cwd(), 'db', 'schema.sql'), 'utf8');
  const client = new Client({ connectionString: url });
  await client.connect();
  try {
    await client.query(sql);
    const { rows } = await client.query<{ table_name: string }>(
      `select table_name from information_schema.tables
        where table_schema = 'public' order by table_name`,
    );
    console.log('Schema applied. Tables:', rows.map((r) => r.table_name).join(', '));
  } finally {
    await client.end();
  }
}

main().catch((err) => { console.error(err instanceof Error ? err.message : err); process.exit(1); });
