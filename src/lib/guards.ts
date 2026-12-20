import { createHash } from 'node:crypto';
import { one, query } from './db';

/**
 * A guard decided Fixloop must stop on its own. Not a crash: the incident
 * records the reason and the owner is told, in plain words.
 */
export type StopReason = 'daily_spend_cap' | 'tries_used' | 'approval_timeout' | 'needs_setup' | 'stale_run';

export class GuardStop extends Error {
  constructor(readonly reason: StopReason, message: string) {
    super(message);
    this.name = 'GuardStop';
  }
}

// ---------------------------------------------------------------- spend cap

/**
 * Real money spent on AI today for one site, in cents. Replayed calls are
 * left out: they came off disk and cost nothing, and counting them would
 * mix a recorded figure into a real budget.
 */
export async function spentTodayCents(siteId: string): Promise<number> {
  const rows = await query<{ cents: string }>(
    `select coalesce(sum(mc.cost_usd), 0) * 100 as cents
       from model_calls mc
       join incidents i on i.id = mc.incident_id
      where i.site_id = $1
        and not mc.replayed
        and mc.created_at >= date_trunc('day', now())`,
    [siteId],
  );
  return Number(rows[0]?.cents ?? 0);
}

export function capAllows(spentCents: number, capCents: number): boolean {
  return spentCents < capCents;
}

/**
 * Called before every model call, inside callNexus, so no step can skip it.
 * The cap is the site's own setting (sites.daily_spend_cap_cents).
 */
export async function assertUnderDailyCap(incidentId: string): Promise<void> {
  const site = await one<{ site_id: string; cap: number }>(
    `select s.id as site_id, s.daily_spend_cap_cents as cap
       from incidents i join sites s on s.id = i.site_id
      where i.id = $1`,
    [incidentId],
  );
  const cap = site.cap;
  const spent = await spentTodayCents(site.site_id);
  if (!capAllows(spent, cap)) {
    throw new GuardStop(
      'daily_spend_cap',
      `Today's AI budget for this site is used up (${spent.toFixed(1)}c of ${cap}c). ` +
        `Fixloop stopped before calling a model and will not spend more today.`,
    );
  }
}

// ------------------------------------------------------------ 3 tries rule

/**
 * The same break seen twice should count as one problem, even when request
 * ids, line numbers or timestamps differ between the two error texts.
 */
export function normalizeError(text: string): string {
  return text
    .toLowerCase()
    .replace(/https?:\/\/\S+/g, '<url>')
    .replace(/\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/g, '<id>')
    .replace(/\b(?=[0-9a-f]*\d)[0-9a-f]{6,}\b/g, '<id>')
    .replace(/\d+/g, '<n>')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 300);
}

/** Which problem a failure is: the failing step plus the shape of its error. */
export function problemKey(failedStep: string, errorText: string): string {
  const hash = createHash('sha256').update(normalizeError(errorText)).digest('hex').slice(0, 16);
  return `${failedStep}:${hash}`;
}

export const PROBLEM_WINDOW_HOURS = 24;

/**
 * Fix attempts already spent on this problem for this site, across every
 * incident in the window. A break that comes back after a pass does not get
 * a fresh 3 tries.
 */
export async function triesUsedForProblem(siteId: string, key: string): Promise<number> {
  const row = await one<{ n: string }>(
    `select count(*) as n
       from fix_attempts f join incidents i on i.id = f.incident_id
      where i.site_id = $1 and i.problem_key = $2
        and f.created_at > now() - make_interval(hours => $3::int)`,
    [siteId, key, PROBLEM_WINDOW_HOURS],
  );
  return Number(row.n);
}

export function triesLeft(used: number, max: number): number {
  return Math.max(0, max - used);
}
