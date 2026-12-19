import { NextResponse } from 'next/server';
import { z } from 'zod';
import { maybeOne, one, query } from '@/lib/db';

export const runtime = 'nodejs';

const Body = z.object({
  name: z.string().min(1),
  url: z.string().url(),
  repoFullName: z.string().regex(/^[^/]+\/[^/]+$/, 'expected owner/repo'),
  ownerEmail: z.string().email(),
  vercelProjectId: z.string().optional(),
  ordersPerHour: z.number().positive().optional(),
  checkIntervalS: z.number().int().min(60).optional(),
});

export async function GET() {
  const sites = await query(
    `select id, name, url, repo_full_name, vercel_project_id, owner_email,
            orders_per_hour, check_interval_s, created_at
       from sites order by created_at`,
  );
  return NextResponse.json({ sites });
}

/** Register a site to watch. Registering the same URL twice updates it. */
export async function POST(req: Request) {
  const parsed = Body.safeParse(await req.json());
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.flatten() }, { status: 400 });
  }
  const b = parsed.data;
  const url = b.url.replace(/\/+$/, '');

  const existing = await maybeOne<{ id: string }>(`select id from sites where url = $1`, [url]);
  const site = existing
    ? await one(
        `update sites
            set name = $2, repo_full_name = $3, owner_email = $4,
                vercel_project_id = coalesce($5, vercel_project_id),
                orders_per_hour = coalesce($6, orders_per_hour),
                check_interval_s = coalesce($7, check_interval_s)
          where id = $1 returning *`,
        [existing.id, b.name, b.repoFullName, b.ownerEmail,
         b.vercelProjectId ?? null, b.ordersPerHour ?? null, b.checkIntervalS ?? null],
      )
    : await one(
        `insert into sites (name, url, repo_full_name, owner_email, vercel_project_id,
                            orders_per_hour, check_interval_s)
         values ($1,$2,$3,$4,$5, coalesce($6, 12), coalesce($7, 300)) returning *`,
        [b.name, url, b.repoFullName, b.ownerEmail,
         b.vercelProjectId ?? null, b.ordersPerHour ?? null, b.checkIntervalS ?? null],
      );

  return NextResponse.json({ site }, { status: existing ? 200 : 201 });
}
