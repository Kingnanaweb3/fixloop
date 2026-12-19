import { query } from '@/lib/db';
import { redact } from '@/lib/secrets';
import { ordersLostNow } from './incidents';

export type FeedRow = {
  check_id: string;
  site_id: string;
  site_name: string;
  target: string;
  target_url: string;
  failed_step: string | null;
  error_text: string | null;
  console_errors: string[];
  duration_ms: number;
  started_at: Date;
  incident_id: string | null;
  incident_status: string | null;
  incident_kind: string | null;
  incident_summary: string | null;
  opened_at: Date | null;
  resolved_at: Date | null;
  fail_count: number | null;
  stop_reason: string | null;
  orders_lost_estimate: string | null;
  orders_per_hour: string;
};

export type FeedItem = {
  checkId: number;
  siteId: string;
  siteName: string;
  target: string;
  targetUrl: string;
  at: string;
  failedStep: string;
  errorText: string;
  consoleErrors: string[];
  durationMs: number;
  incident: null | {
    id: string;
    status: string;
    kind: string | null;
    summary: string | null;
    openedAt: string;
    resolvedAt: string | null;
    failCount: number;
    stopReason: string | null;
    ordersLost: number;
    /** True while the counter is still running. */
    counting: boolean;
  };
};

const MAX_CONSOLE = 5;

/**
 * One failed check as the feed shows it. Error text is passed through the
 * secrets filter again on the way out: the feed is a screen, and a screen
 * is shared in demos.
 */
export function toFeedItem(r: FeedRow, now: Date): FeedItem {
  return {
    checkId: Number(r.check_id),
    siteId: r.site_id,
    siteName: r.site_name,
    target: r.target,
    targetUrl: r.target_url,
    at: r.started_at.toISOString(),
    failedStep: r.failed_step ?? 'unknown',
    errorText: redact(r.error_text ?? ''),
    consoleErrors: (r.console_errors ?? []).slice(0, MAX_CONSOLE).map((e) => redact(e)),
    durationMs: r.duration_ms,
    incident: r.incident_id && r.opened_at && r.incident_status
      ? {
          id: r.incident_id,
          status: r.incident_status,
          kind: r.incident_kind,
          summary: r.incident_summary,
          openedAt: r.opened_at.toISOString(),
          resolvedAt: r.resolved_at ? r.resolved_at.toISOString() : null,
          failCount: r.fail_count ?? 0,
          stopReason: r.stop_reason,
          ...ordersLostNow(
            { opened_at: r.opened_at, resolved_at: r.resolved_at, kind: r.incident_kind,
              orders_lost_estimate: r.orders_lost_estimate ?? 0 },
            Number(r.orders_per_hour), now,
          ),
        }
      : null,
  };
}

/** Failed checks, newest first, each under the incident it belongs to. */
export async function errorFeed(opts: { siteId?: string | null; limit?: number; now?: Date } = {}) {
  const limit = Math.min(Math.max(opts.limit ?? 50, 1), 200);
  const rows = await query<FeedRow>(
    `select c.id as check_id, c.site_id, s.name as site_name, c.target, c.target_url,
            c.failed_step, c.error_text, c.console_errors, c.duration_ms, c.started_at,
            c.incident_id, i.status as incident_status, i.kind as incident_kind,
            i.summary as incident_summary, i.opened_at, i.resolved_at, i.fail_count,
            i.stop_reason, i.orders_lost_estimate, s.orders_per_hour
       from checks c
       join sites s on s.id = c.site_id
       left join incidents i on i.id = c.incident_id
      where c.status = 'fail'
        and ($1::uuid is null or c.site_id = $1::uuid)
      order by c.started_at desc, c.id desc
      limit $2`,
    [opts.siteId ?? null, limit],
  );
  const now = opts.now ?? new Date();
  return rows.map((r) => toFeedItem(r, now));
}
