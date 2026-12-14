import { NextResponse } from 'next/server';
import { z } from 'zod';
import { one, query } from '@/lib/db';
import { onFailedCheck } from '@/fixloop/run';

export const runtime = 'nodejs';
export const maxDuration = 300;

const Body = z.object({
  siteId: z.string().uuid(),
  target: z.enum(['production', 'preview']).default('production'),
  targetUrl: z.string().url(),
  status: z.enum(['pass', 'fail']),
  failedStep: z.string().optional(),
  errorText: z.string().optional(),
  consoleErrors: z.array(z.string()).default([]),
  durationMs: z.number().int().nonnegative(),
});

/** The test shopper reports every run here, pass or fail. */
export async function POST(req: Request) {
  const parsed = Body.safeParse(await req.json());
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.flatten() }, { status: 400 });
  }
  const b = parsed.data;

  const check = await one<{ id: number }>(
    `insert into checks (site_id, target, target_url, status, failed_step, error_text,
                         console_errors, duration_ms)
     values ($1,$2,$3,$4,$5,$6,$7,$8) returning id`,
    [
      b.siteId, b.target, b.targetUrl, b.status, b.failedStep ?? null,
      b.errorText ?? null, JSON.stringify(b.consoleErrors), b.durationMs,
    ],
  );

  if (b.status === 'pass') {
    // A pass closes any incident still open for this site.
    await query(
      `update incidents set status='resolved', resolved_at=now()
        where site_id=$1 and status in ('open','confirmed','gave_up','not_fixable')`,
      [b.siteId],
    );
    return NextResponse.json({ checkId: check.id, action: 'all good' });
  }

  const result = await onFailedCheck({
    siteId: b.siteId,
    checkId: check.id,
    failedStep: b.failedStep ?? 'unknown',
    errorText: b.errorText ?? '',
    consoleErrors: b.consoleErrors,
  });
  return NextResponse.json({ checkId: check.id, ...result });
}
