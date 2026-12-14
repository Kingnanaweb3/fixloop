import { NextResponse } from 'next/server';
import { query } from '@/lib/db';

export const runtime = 'nodejs';

export async function GET(req: Request) {
  const siteId = new URL(req.url).searchParams.get('siteId');
  const rows = await query(
    `select i.*, s.name as site_name, s.url as site_url,
            (select count(*) from fix_attempts f where f.incident_id = i.id) as attempts
       from incidents i join sites s on s.id = i.site_id
      where ($1::uuid is null or i.site_id = $1::uuid)
      order by i.opened_at desc limit 50`,
    [siteId],
  );
  return NextResponse.json({ incidents: rows });
}
