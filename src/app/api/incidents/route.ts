import { NextResponse } from 'next/server';
import { query } from '@/lib/db';
import { ordersLostNow, type IncidentRow } from '@/fixloop/incidents';

export const runtime = 'nodejs';

export async function GET(req: Request) {
  const siteId = new URL(req.url).searchParams.get('siteId');
  const rows = await query<IncidentRow & {
    site_name: string; site_url: string; attempts: string; orders_per_hour: string;
  }>(
    `select i.*, s.name as site_name, s.url as site_url, s.orders_per_hour,
            (select count(*) from fix_attempts f where f.incident_id = i.id) as attempts
       from incidents i join sites s on s.id = i.site_id
      where ($1::uuid is null or i.site_id = $1::uuid)
      order by i.opened_at desc limit 50`,
    [siteId],
  );
  const now = new Date();
  return NextResponse.json({
    incidents: rows.map((r) => ({ ...r, ...ordersLostNow(r, Number(r.orders_per_hour), now) })),
  });
}
