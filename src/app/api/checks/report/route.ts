import { NextResponse } from 'next/server';
import { z } from 'zod';
import { one } from '@/lib/db';
import { onFailedCheck } from '@/fixloop/run';
import { resolveOpenIncidentsForSite } from '@/fixloop/incidents';
import { redact } from '@/lib/secrets';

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
  // Error logs can carry keys. Filter them before they are stored, so the
  // feed, the database and every later model call only ever see redacted text.
  const errorText = b.errorText === undefined ? undefined : redact(b.errorText);
  const consoleErrors = b.consoleErrors.map((e) => redact(e));

  const check = await one<{ id: number }>(
    `insert into checks (site_id, target, target_url, status, failed_step, error_text,
                         console_errors, duration_ms)
     values ($1,$2,$3,$4,$5,$6,$7,$8) returning id`,
    [
      b.siteId, b.target, b.targetUrl, b.status, b.failedStep ?? null,
      errorText ?? null, JSON.stringify(consoleErrors), b.durationMs,
    ],
  );

  if (b.status === 'pass') {
    // A pass closes any incident still open for this site and stops its
    // orders-lost counter at the number it reached.
    const resolved = await resolveOpenIncidentsForSite(b.siteId);
    return NextResponse.json({ checkId: check.id, action: 'all good', resolvedIncidents: resolved });
  }

  const result = await onFailedCheck({
    siteId: b.siteId,
    checkId: check.id,
    failedStep: b.failedStep ?? 'unknown',
    errorText: errorText ?? '',
    consoleErrors,
  });
  return NextResponse.json({ checkId: check.id, ...result });
}
