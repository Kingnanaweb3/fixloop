/**
 * Registers a site, or updates it if its URL is already known. Prints the
 * site id the shopper needs.
 *
 *   npx tsx scripts/seed-site.ts \
 *     --name "Night Market" \
 *     --url https://night-market.vercel.app \
 *     --repo Kingnanaweb3/night-market \
 *     --owner you@example.com \
 *     [--vercel-project prj_xxx] [--orders-per-hour 12] [--interval 300]
 */
import { maybeOne, one } from '../src/lib/db';

type Args = Record<string, string>;

function parseArgs(argv: string[]): Args {
  const out: Args = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (!a?.startsWith('--')) continue;
    const key = a.slice(2);
    const next = argv[i + 1];
    if (next === undefined || next.startsWith('--')) {
      throw new Error(`--${key} needs a value`);
    }
    out[key] = next;
    i++;
  }
  return out;
}

function need(args: Args, key: string): string {
  const v = args[key];
  if (!v) throw new Error(`Missing --${key}`);
  return v;
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const url = need(args, 'url').replace(/\/+$/, '');

  const existing = await maybeOne<{ id: string }>(
    `select id from sites where url = $1`, [url],
  );

  const row = existing
    ? await one<{ id: string; name: string }>(
        `update sites
            set name = $2, repo_full_name = $3, owner_email = $4,
                vercel_project_id = coalesce($5, vercel_project_id),
                orders_per_hour = coalesce($6, orders_per_hour),
                check_interval_s = coalesce($7, check_interval_s)
          where id = $1
        returning id, name`,
        [existing.id, need(args, 'name'), need(args, 'repo'), need(args, 'owner'),
         args['vercel-project'] ?? null,
         args['orders-per-hour'] ?? null,
         args['interval'] ?? null],
      )
    : await one<{ id: string; name: string }>(
        `insert into sites (name, url, repo_full_name, owner_email, vercel_project_id,
                            orders_per_hour, check_interval_s)
         values ($1,$2,$3,$4,$5, coalesce($6, 12), coalesce($7, 300))
         returning id, name`,
        [need(args, 'name'), url, need(args, 'repo'), need(args, 'owner'),
         args['vercel-project'] ?? null,
         args['orders-per-hour'] ?? null,
         args['interval'] ?? null],
      );

  console.log(`${existing ? 'Updated' : 'Registered'} "${row.name}"`);
  console.log(`SITE_ID=${row.id}`);
  process.exit(0);
}

main().catch((err) => { console.error(err instanceof Error ? err.message : err); process.exit(1); });
