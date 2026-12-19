import { NextResponse } from 'next/server';
import { one, query } from '@/lib/db';
import { ordersLostNow, type IncidentRow } from '@/fixloop/incidents';

export const runtime = 'nodejs';

/** Everything the live fix screen shows: steps, models, timers, cost. */
export async function GET(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  const incident = await one<IncidentRow & { orders_per_hour: string }>(
    `select i.*, s.orders_per_hour from incidents i join sites s on s.id = i.site_id
      where i.id=$1`,
    [id],
  );
  const failures = await query(
    `select id, failed_step, error_text, started_at from checks
      where incident_id=$1 and status='fail' order by started_at desc limit 20`,
    [id],
  );
  const attempts = await query(
    `select * from fix_attempts where incident_id=$1 order by attempt_no`, [id],
  );
  const calls = await query(
    `select step, requested_model, served_model, latency_ms, prompt_tokens,
            cached_tokens, completion_tokens, cost_usd, baseline_usd, replayed, created_at
       from model_calls where incident_id=$1 order by created_at`,
    [id],
  );
  const totals = await one<{
    ai_ms: string; cost_usd: string; baseline_usd: string; replayed: number;
  }>(
    `select coalesce(sum(latency_ms),0) as ai_ms,
            coalesce(sum(cost_usd),0) as cost_usd,
            coalesce(sum(baseline_usd),0) as baseline_usd,
            count(*) filter (where replayed) as replayed
       from model_calls where incident_id=$1`,
    [id],
  );
  return NextResponse.json({
    incident,
    // The red counter on the live fix screen: ticking while open, frozen once resolved.
    ordersLost: ordersLostNow(incident, Number(incident.orders_per_hour), new Date()),
    failures,
    attempts,
    calls,
    totals: {
      aiSeconds: Number(totals.ai_ms) / 1000,
      costUsd: Number(totals.cost_usd),
      baselineUsd: Number(totals.baseline_usd),
      savedUsd: Number(totals.baseline_usd) - Number(totals.cost_usd),
      // The screen must never present a replayed figure as a measured one.
      replayedCalls: Number(totals.replayed),
      live: Number(totals.replayed) === 0,
    },
  });
}
