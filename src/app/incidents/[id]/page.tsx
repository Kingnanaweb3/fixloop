import Link from 'next/link';
import { notFound } from 'next/navigation';
import { maybeOne, query } from '@/lib/db';
import { signAction } from '@/lib/mail';
import { normalizeModelId } from '@/lib/prices';
import { Refresh } from '@/components/Refresh';
import { Badge, Icon, Panel, Row, Stat } from '@/components/ui';

export const dynamic = 'force-dynamic';

type Incident = {
  id: string; status: string; kind: string | null; summary: string | null;
  opened_at: Date; resolved_at: Date | null; orders_lost_estimate: string;
  fail_count: number; failed_step: string | null; last_error: string | null;
  problem_note: string | null; stop_reason: string | null;
  site_name: string; site_url: string;
};

type Attempt = {
  id: string; attempt_no: number; status: string; cause: string | null;
  explanation: string | null; branch: string | null; pr_number: number | null;
  preview_url: string | null; diff: string | null; gate_result: unknown;
  ai_ms: number; total_ms: number; cost_usd: string; baseline_usd: string;
};

type Call = {
  step: string; requested_model: string; served_model: string | null;
  latency_ms: number; prompt_tokens: number; cached_tokens: number;
  completion_tokens: number; cost_usd: string; baseline_usd: string; replayed: boolean;
};

type GateCheck = { name: string; passed: boolean; detail: string };

const STEP_WORDS: Record<string, string> = {
  triage: 'Is it really broken',
  diagnose: 'What caused it',
  patch: 'Write the fix',
  explain: 'Say it in plain words',
};

function minutes(from: Date, to: Date | null): number {
  return Math.max(0, Math.round(((to ?? new Date()).getTime() - new Date(from).getTime()) / 60_000));
}

export default async function IncidentPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;

  const incident = await maybeOne<Incident>(
    `select i.*, s.name as site_name, s.url as site_url
       from incidents i join sites s on s.id = i.site_id where i.id = $1`, [id],
  );
  if (!incident) notFound();

  const [attempts, calls, feed] = await Promise.all([
    query<Attempt>(`select * from fix_attempts where incident_id = $1 order by attempt_no`, [id]),
    query<Call>(
      `select step, requested_model, served_model, latency_ms, prompt_tokens, cached_tokens,
              completion_tokens, cost_usd, baseline_usd, replayed
         from model_calls where incident_id = $1 order by created_at`, [id],
    ),
    query<{ started_at: Date; status: string; failed_step: string | null; error_text: string | null }>(
      `select started_at, status, failed_step, error_text from checks
        where site_id = (select site_id from incidents where id = $1)
          and started_at >= (select opened_at from incidents where id = $1)
        order by started_at desc limit 12`, [id],
    ),
  ]);

  const aiMs = calls.reduce((n, c) => n + c.latency_ms, 0);
  const cost = calls.reduce((n, c) => n + Number(c.cost_usd), 0);
  const baseline = calls.reduce((n, c) => n + Number(c.baseline_usd), 0);
  const anyReplayed = calls.some((c) => c.replayed);
  const latest = attempts[attempts.length - 1];
  const gate = (latest?.gate_result ?? null) as { checks?: GateCheck[] } | null;
  const downFor = minutes(incident.opened_at, incident.resolved_at);
  const canApprove = latest && latest.status === 'awaiting_approval';

  return (
    <>
      <Refresh everyMs={3000} />
      <div className="crumb">
        <Link href="/">Fixloop</Link> <span>/</span> <span>{incident.site_name}</span>
      </div>
      <h1 className="page-title">{incident.summary ?? 'Working out what happened'}</h1>
      <p className="page-sub">
        <Badge status={incident.status} />{' '}
        {incident.failed_step
          ? `The shopper could not get past "${incident.failed_step}".`
          : 'The shopper is still checking.'}
      </p>

      <div className="stats">
        <Stat title="Down for" icon={Icon.clock} value={String(downFor)} unit="min"
              foot={incident.resolved_at ? 'Checkout works again.' : 'Still counting.'} />
        <Stat title="Orders lost" icon={Icon.cart}
              value={Number(incident.orders_lost_estimate).toFixed(1)}
              foot="Estimated from this shop's own order rate." />
        <Stat title="AI time" icon={Icon.chip} value={(aiMs / 1000).toFixed(1)} unit="s"
              foot={`${calls.length} model ${calls.length === 1 ? 'call' : 'calls'} through Nexus.`} />
        <Stat title="Cost of the fix" icon={Icon.coin} value={`$${cost.toFixed(4)}`}
              foot={anyReplayed
                ? 'Includes replayed calls, so this is not a measured figure.'
                : `The same work on the priciest model listed would be $${baseline.toFixed(4)}.`} />
      </div>

      <div className="cols">
        <div className="stack">
          <Panel title="What Nexus did" icon={Icon.chip}
                 badge={anyReplayed ? <span className="badge warn">Replayed</span>
                   : <span className="badge live">Live calls</span>}>
            {calls.length === 0 ? (
              <p className="empty">No model has been called yet.</p>
            ) : (
              <div className="table-wrap">
                <div className="trow head">
                  <span>Step</span><span>Model Nexus served</span>
                  <span className="col-extra">Took</span><span>Cost</span>
                </div>
                {calls.map((c, n) => (
                  <div className="trow" key={n}>
                    <span className="ellipsis">{STEP_WORDS[c.step] ?? c.step}</span>
                    <span className="ellipsis mono" style={{ fontSize: 12.5 }}>
                      {normalizeModelId(c.served_model ?? c.requested_model)}
                    </span>
                    <span className="col-extra val">{(c.latency_ms / 1000).toFixed(2)}s</span>
                    <span className="val">${Number(c.cost_usd).toFixed(5)}</span>
                  </div>
                ))}
              </div>
            )}
            {calls.some((c) => c.requested_model === 'auto') && (
              <p className="btn-note" style={{ textAlign: 'left', marginTop: 12 }}>
                Where the step asked for auto, Nexus chose the model itself.
              </p>
            )}
          </Panel>

          <Panel title="The safety gate" icon={Icon.shield}
                 badge={gate?.checks
                   ? <Badge status={gate.checks.every((c) => c.passed) ? 'pass' : 'fail'} />
                   : undefined}>
            {!gate?.checks ? (
              <p className="empty">
                Nothing has been through the gate yet. No change reaches the live shop until
                all four checks pass and you approve it.
              </p>
            ) : (
              <div className="kv-box">
                {gate.checks.map((c) => (
                  <div className="kv" key={c.name}>
                    <span className="kv-k">{c.detail}</span>
                    <span className="val">{c.passed ? 'pass' : 'fail'}</span>
                  </div>
                ))}
              </div>
            )}
          </Panel>

          {latest?.diff && (
            <Panel title="The change" icon={Icon.code}
                   badge={latest.pr_number
                     ? <span className="val">#{latest.pr_number}</span> : undefined}>
              <pre className="diff">
                {latest.diff.split('\n').map((line, n) => (
                  <span key={n} className={line.startsWith('+') ? 'add' : line.startsWith('-') ? 'del' : ''}>
                    {line}{'\n'}
                  </span>
                ))}
              </pre>
            </Panel>
          )}

          <Panel title="Every failed check" icon={Icon.list}
                 badge={<span className="val">{incident.fail_count}</span>}>
            {feed.length === 0 ? (
              <p className="empty">No checks recorded since this opened.</p>
            ) : (
              <div className="kv-box">
                {feed.map((f, n) => (
                  <div className="kv" key={n}>
                    <span className="kv-k ellipsis">
                      {f.status === 'fail'
                        ? (f.error_text ?? `Failed at ${f.failed_step}`)
                        : 'Checkout worked'}
                    </span>
                    <span className="val">
                      {new Date(f.started_at).toLocaleTimeString('en-GB',
                        { hour: '2-digit', minute: '2-digit' })}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </Panel>
        </div>

        <div className="stack">
          <Panel title={canApprove ? 'Your call' : 'What happens next'} icon={Icon.shield}>
            {canApprove ? (
              <>
                <p style={{ margin: '0 0 14px', color: 'var(--muted)' }}>
                  {latest.explanation ?? 'A fix is ready and has passed every check.'}
                </p>
                <a className="btn btn-primary btn-large"
                   href={`/api/fixes/${latest.id}/approve?t=${signAction(latest.id, 'approve')}`}>
                  Approve and put it live
                </a>
                <p className="btn-note">
                  If checkout gets worse after this, Fixloop puts the old version back.
                </p>
                {latest.preview_url && (
                  <p className="btn-note">
                    <a href={latest.preview_url} style={{ textDecoration: 'underline' }}>
                      See it working on a preview first
                    </a>
                  </p>
                )}
              </>
            ) : (
              <p style={{ margin: 0, color: 'var(--muted)' }}>
                {incident.status === 'resolved' ? 'Checkout works again. Nothing to do.'
                  : incident.status === 'not_fixable' ? 'This is not something a code change can fix.'
                  : incident.status === 'gave_up' ? (incident.stop_reason === 'tries_used'
                      ? 'Fixloop tried three times and stopped. It will not try again on its own.'
                      : 'Fixloop stopped. It will not change anything on its own.')
                  : 'Fixloop is working on it. Nothing goes live without you.'}
              </p>
            )}
          </Panel>

          <Panel title="The break" icon={Icon.pulse}>
            <div className="kv-box">
              <Row k="Shop" v={incident.site_name} />
              <Row k="Failed at" v={incident.failed_step ?? 'unknown'} />
              <Row k="Kind" v={incident.kind ?? 'working it out'} />
              <Row k="Failed checks" v={incident.fail_count} />
              <Row k="Tries used" v={`${attempts.length} of 3`} />
            </div>
            {incident.problem_note && (
              <>
                <p className="step-label">What it counts as one problem</p>
                <pre className="diff">{incident.problem_note}</pre>
              </>
            )}
          </Panel>

          {attempts.length > 0 && (
            <Panel title="Attempts" icon={Icon.code}>
              <div className="kv-box">
                {attempts.map((a) => (
                  <div className="kv" key={a.id}>
                    <span className="kv-k ellipsis">
                      {a.attempt_no}. {a.cause ?? 'working it out'}
                    </span>
                    <Badge status={a.status} />
                  </div>
                ))}
              </div>
            </Panel>
          )}
        </div>
      </div>
    </>
  );
}
