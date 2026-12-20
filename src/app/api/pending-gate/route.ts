import { NextResponse } from 'next/server';
import { query } from '@/lib/db';
import { env } from '@/lib/env';

export const runtime = 'nodejs';

/**
 * Any fix for this site that is waiting on the browser gate checks. The
 * runner asks for this after every walk, so a fix is picked up even if the
 * request that wrote it timed out before it could answer.
 */
export async function GET(req: Request) {
  const siteId = new URL(req.url).searchParams.get('siteId');
  if (!siteId) return NextResponse.json({ error: 'siteId is required' }, { status: 400 });

  const rows = await query<{
    fix_attempt_id: string; incident_id: string; branch: string | null; url: string;
  }>(
    `select fa.id as fix_attempt_id, i.id as incident_id, fa.branch, s.url
       from fix_attempts fa
       join incidents i on i.id = fa.incident_id
       join sites s on s.id = i.site_id
      where s.id = $1 and fa.status = 'awaiting_gate'
      order by fa.created_at desc
      limit 1`,
    [siteId],
  );

  const row = rows[0];
  if (!row) return NextResponse.json({ pending: null });
  return NextResponse.json({
    pending: {
      incidentId: row.incident_id,
      fixAttemptId: row.fix_attempt_id,
      branch: row.branch,
      productionUrl: row.url,
      // Previews stay private to the public; the runner is let through with
      // this rather than by turning the protection off.
      bypassSecret: env.vercelBypassSecret ?? null,
    },
  });
}
