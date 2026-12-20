import { query, tx } from '@/lib/db';
import { env } from '@/lib/env';
import { incidentOrdersLost } from '@/lib/money';
import { normalizeError, problemKey, type StopReason } from '@/lib/guards';

export type IncidentRow = {
  id: string;
  site_id: string;
  status: string;
  kind: string | null;
  summary: string | null;
  first_check_id: string | null;
  opened_at: Date;
  confirmed_at: Date | null;
  resolved_at: Date | null;
  orders_lost_estimate: string;
  auto_undo_used: boolean;
  failed_step: string | null;
  last_error: string | null;
  fail_count: number;
  last_failed_at: Date | null;
  problem_key: string | null;
  problem_note: string | null;
  stop_reason: StopReason | null;
};

/**
 * States where the incident is waiting on a person, not on Fixloop. They
 * are left open by a passing check only for as long as the timeout allows:
 * past that, an unapproved fix would block every later break on the site.
 */
const WAITING_ON_A_PERSON = ['awaiting_approval', 'approved', 'fixing', 'live', 'awaiting_gate'];

/**
 * A failed check becomes part of an incident. One incident per break: while
 * a site has an incident that is not resolved, every further failure is
 * logged against it (count, last error, the check linked) and no new AI
 * work starts. Only a passing check resolves it.
 *
 * Runs in one transaction under a per-site lock, so two reports landing at
 * once cannot open two incidents for the same break.
 */
export async function recordFailure(args: {
  siteId: string;
  checkId: number;
  failedStep: string;
  errorText: string;
}): Promise<{ incident: IncidentRow; isNew: boolean }> {
  return tx(async (q) => {
    await q(`select pg_advisory_xact_lock(hashtext('fixloop:incident:' || $1))`, [args.siteId]);

    // Match on the problem, not just the site. Keyed on the site alone, one
    // incident that gave up swallowed every later break on that shop forever,
    // including breaks at a different step with a different error.
    const key = problemKey(args.failedStep, args.errorText);
    const [found] = await q<IncidentRow>(
      `select * from incidents
        where site_id = $1 and status <> 'resolved' and problem_key = $2
        order by opened_at desc limit 1`,
      [args.siteId, key],
    );

    // A fix nobody approved must not block the site forever. Once it is past
    // the timeout, stop it and let this failure open a fresh incident.
    let open = found;
    if (found && WAITING_ON_A_PERSON.includes(found.status)) {
      const waitedHours =
        (Date.now() - new Date(found.last_failed_at ?? found.opened_at).getTime()) / 3_600_000;
      if (waitedHours >= env.limits.approvalTimeoutHours) {
        await q(
          `update incidents
              set status = 'gave_up', stop_reason = 'approval_timeout',
                  summary = coalesce(summary, $2)
            where id = $1`,
          [found.id,
           `A fix waited ${Math.round(waitedHours)} hours for approval and was not approved. ` +
           `Fixloop stopped holding this incident open so later breaks are still handled.`],
        );
        open = undefined;
      }
    }

    // A fix runs inside a serverless function that can be killed mid-flight:
    // the request times out, the attempt stays 'running' and the incident
    // stays 'fixing' forever, because nothing is left alive to finish it.
    // Reclaim it so the shop is not stuck behind a run that already died.
    if (open && open.status === 'fixing') {
      // Measure from when the run itself started, not from the incident's
      // last failure: every new check bumps that, so the clock would reset
      // on each pass and the stuck run would never be reclaimed.
      const [stuck] = await q<{ minutes: number }>(
        `select extract(epoch from (now() - min(created_at))) / 60 as minutes
           from fix_attempts where incident_id = $1 and status = 'running'`,
        [open.id],
      );
      if (stuck?.minutes !== undefined && stuck.minutes !== null && Number(stuck.minutes) >= 15) {
        await q(
          `update fix_attempts
              set status = 'failed',
                  explanation = coalesce(explanation, $2)
            where incident_id = $1 and status = 'running'`,
          [open.id, 'Abandoned: the run was interrupted before it finished.'],
        );
        await q(
          `update incidents set status = 'gave_up', stop_reason = 'stale_run' where id = $1`,
          [open.id],
        );
        open = undefined;
      }
    }

    // A setup problem is the operator's to fix, and they may have fixed it
    // since. Holding the incident closed forever means granting the access
    // never un-sticks anything, so let a new failure try again.
    if (open && open.status === 'gave_up' && open.stop_reason === 'needs_setup') {
      open = undefined;
    }

    let incident: IncidentRow;
    let isNew: boolean;
    if (open) {
      const [row] = await q<IncidentRow>(
        `update incidents
            set fail_count = fail_count + 1, last_failed_at = now(), last_error = $2,
                failed_step = coalesce(failed_step, $3)
          where id = $1 returning *`,
        [open.id, args.errorText, args.failedStep],
      );
      incident = row as IncidentRow;
      isNew = false;
    } else {
      const [row] = await q<IncidentRow>(
        `insert into incidents
           (site_id, first_check_id, failed_step, last_error, fail_count, last_failed_at,
            problem_key, problem_note)
         values ($1, $2, $3, $4, 1, now(), $5, $6)
         returning *`,
        [args.siteId, args.checkId, args.failedStep, args.errorText, key,
          normalizeError(args.errorText)],
      );
      incident = row as IncidentRow;
      isNew = true;
    }

    await q(`update checks set incident_id = $2 where id = $1`, [args.checkId, incident.id]);
    return { incident, isNew };
  });
}

/** A guard stopped the work. The incident stays open; the site is still broken. */
export async function stopIncident(incidentId: string, reason: StopReason, message: string): Promise<void> {
  await query(
    `update incidents set status = 'gave_up', stop_reason = $2, summary = coalesce(summary, $3)
      where id = $1`,
    [incidentId, reason, message],
  );
}

/**
 * Close incidents and freeze their orders-lost number at the moment they
 * closed. Every path that resolves an incident goes through here.
 */
async function freeze(rows: { id: string; opened_at: Date; resolved_at: Date; kind: string | null;
  orders_per_hour: string }[]): Promise<string[]> {
  if (rows.length === 0) return [];
  // One transaction: either every counter freezes or none does, so a crash
  // part way cannot leave some incidents closed with a counter still running.
  await tx(async (q) => {
    for (const r of rows) {
      const lost = incidentOrdersLost(
        { openedAt: r.opened_at, resolvedAt: r.resolved_at, kind: r.kind },
        Number(r.orders_per_hour), r.resolved_at,
      );
      await q(`update incidents set orders_lost_estimate = $2 where id = $1`, [r.id, lost]);
    }
  });
  return rows.map((r) => r.id);
}

export async function resolveIncident(
  incidentId: string,
  fields: { kind?: string; summary?: string } = {},
): Promise<void> {
  const rows = await query<{ id: string; opened_at: Date; resolved_at: Date; kind: string | null;
    orders_per_hour: string }>(
    `update incidents i
        set status = 'resolved', resolved_at = now(),
            kind = coalesce($2, i.kind), summary = coalesce($3, i.summary)
       from sites s
      where i.id = $1 and s.id = i.site_id
      returning i.id, i.opened_at, i.resolved_at, i.kind, s.orders_per_hour`,
    [incidentId, fields.kind ?? null, fields.summary ?? null],
  );
  // Already resolved: leave it, so resolved_at is not pushed forward and the
  // frozen orders-lost number does not grow after the fact.
  if (rows.length === 0) return;
  await freeze(rows);
}

/**
 * A passing check: the break is over, so the incident closes and its counter
 * freezes. That includes one still waiting for approval — checkout works
 * again, so the fix is moot. Its pull request stays open on GitHub for the
 * owner to merge or close; nothing is merged on its own.
 *
 * An incident mid-deploy ('approved', 'live') is left to watchAndUndo, which
 * is already watching that deployment and will resolve or roll it back.
 */
export async function resolveOpenIncidentsForSite(siteId: string): Promise<string[]> {
  const rows = await query<{ id: string; opened_at: Date; resolved_at: Date; kind: string | null;
    orders_per_hour: string }>(
    `update incidents i
        set status = 'resolved', resolved_at = now()
       from sites s
      where i.site_id = $1 and s.id = i.site_id
        and i.status in ('open','confirmed','gave_up','not_fixable','awaiting_approval','fixing')
      returning i.id, i.opened_at, i.resolved_at, i.kind, s.orders_per_hour`,
    [siteId],
  );
  return freeze(rows);
}

/** The counter as the screen shows it: live while open, frozen once resolved. */
export function ordersLostNow(
  i: { opened_at: Date; resolved_at: Date | null; kind: string | null; orders_lost_estimate: string | number },
  ordersPerHour: number,
  now: Date,
): { ordersLost: number; counting: boolean } {
  if (i.resolved_at) return { ordersLost: Number(i.orders_lost_estimate), counting: false };
  return {
    ordersLost: incidentOrdersLost(
      { openedAt: i.opened_at, resolvedAt: null, kind: i.kind }, ordersPerHour, now,
    ),
    counting: i.kind !== 'bot_block',
  };
}
