import { query, one } from '@/lib/db';
import { env } from '@/lib/env';
import { GuardStop, triesLeft, triesUsedForProblem } from '@/lib/guards';
import { recordFailure, resolveIncident, stopIncident, type IncidentRow } from './incidents';
import { openFixPr, mergeFixPr, closeFixPr } from '@/lib/github';
import { lastGoodProduction, rollbackTo } from '@/lib/vercel';
import { sendApprovalEmail, sendNotFixableEmail } from '@/lib/mail';
import { minutesBetween, ordersLost } from '@/lib/money';
import { runShopperCheck } from '../../shopper/check';
import { triage } from './steps/triage';
import { diagnose, loadSuspectSources } from './steps/diagnose';
import { writePatch, renderDiff } from './steps/patch';
import { explainToOwner } from './steps/explain';
import { runSizeCheck } from './steps/gate';
import type { GateCheck } from './types';

type Site = {
  id: string; name: string; url: string; repo_full_name: string;
  owner_email: string; backup_approver_email: string | null;
  vercel_project_id: string | null;
  auto_undo_enabled: boolean; daily_spend_cap_cents: number;
  orders_per_hour: string;
};

type Incident = {
  id: string; site_id: string; status: string; kind: string | null;
  summary: string | null; opened_at: Date; confirmed_at: Date | null;
  failed_step: string | null;
};


/** Entry point: the test shopper has just reported a failed check. */
export async function onFailedCheck(args: {
  siteId: string;
  checkId: number;
  failedStep: string;
  errorText: string;
  consoleErrors: string[];
}): Promise<{ incidentId: string; action: string }> {
  const site = await one<Site>(`select * from sites where id = $1`, [args.siteId]);

  // The failure goes into the feed under its incident. One incident per
  // break: a failure during a break already being handled (or stopped by a
  // guard) is logged against it and starts no new AI work.
  const { incident, isNew } = await recordFailure(args);

  // An incident that is 'open' has no work in flight: either nothing has
  // started yet, or a fix was thrown out by the gate. The shop is still
  // broken, so the next failure should start the next attempt rather than
  // be filed away behind a fix that no longer exists.
  const idle = incident.status === 'open';
  if (!isNew && !idle) {
    return {
      incidentId: incident.id,
      action: `already handling (${incident.status}), failure ${incident.fail_count} logged`,
    };
  }

  try {
    return { incidentId: incident.id, action: await handleNewIncident(site, incident, args) };
  } catch (err) {
    if (!(err instanceof GuardStop)) throw err;
    // A guard stopped us. Not a crash: record why and tell the owner once.
    await stopIncident(incident.id, err.reason, err.message);
    await sendNotFixableEmail({
      to: site.owner_email,
      siteName: site.name,
      whatBroke: `Checkout is failing at "${args.failedStep}".`,
      whoIsDown: err.message,
    });
    return { incidentId: incident.id, action: `stopped by guard: ${err.reason}` };
  }
}

async function handleNewIncident(
  site: Site,
  incident: IncidentRow,
  args: { failedStep: string; errorText: string; consoleErrors: string[] },
): Promise<string> {
  const recentFailures = Number(
    (await one<{ n: string }>(
      `select count(*) as n from checks
        where site_id = $1 and status = 'fail' and started_at > now() - interval '15 minutes'`,
      [site.id],
    )).n,
  );

  const verdict = await triage({
    incidentId: incident.id,
    failedStep: args.failedStep,
    errorText: args.errorText,
    consoleErrors: args.consoleErrors,
    recentFailures,
  });

  if (!verdict.reallyBroken) {
    await resolveIncident(incident.id, { kind: verdict.kind, summary: verdict.summary });
    return 'blip, no alert';
  }

  await query(
    `update incidents set status='confirmed', kind=$2, summary=$3, confirmed_at=now() where id=$1`,
    [incident.id, verdict.kind, verdict.summary],
  );

  // Not something a code change can fix: say who is down and alert only.
  if (verdict.kind !== 'code') {
    await query(`update incidents set status='not_fixable' where id=$1`, [incident.id]);
    await sendNotFixableEmail({
      to: site.owner_email,
      siteName: site.name,
      whatBroke: verdict.summary,
      whoIsDown: verdict.whoIsDown ?? verdict.kind,
    });
    return `not fixable by code (${verdict.kind})`;
  }

  return await runFixLoop(site, incident, args);
}

/**
 * Some failures are about our access, not about the shop's code: the same
 * attempt will fail identically however many times it is repeated.
 */
function isSetupProblem(message: string): boolean {
  const m = message.toLowerCase();
  return (
    m.includes('resource not accessible') ||
    m.includes('bad credentials') ||
    m.includes('requires authentication') ||
    m.includes('not accessible by personal access token') ||
    m.includes('must have admin rights') ||
    m.includes('401') && m.includes('unauthorized') ||
    m.includes('invalid api key') ||
    m.includes('permission')
  );
}

/**
 * Up to MAX_FIX_ATTEMPTS tries per problem, then stop and tell the owner
 * what we found. Tries are counted per problem (same failing step, same
 * error shape) across incidents in the last 24 hours, so a break that comes
 * back does not get a fresh set. The daily spend cap is checked inside every
 * model call; hitting it throws GuardStop, handled by onFailedCheck.
 */
async function runFixLoop(
  site: Site,
  incident: IncidentRow,
  failure: { failedStep: string; errorText: string; consoleErrors: string[] },
): Promise<string> {
  const incidentId = incident.id;
  const key = incident.problem_key;
  if (!key) throw new Error(`Incident ${incidentId} has no problem key; recordFailure sets one.`);

  const max = env.limits.maxAttempts;
  const used = await triesUsedForProblem(site.id, key);
  const left = triesLeft(used, max);
  if (left === 0) {
    throw new GuardStop(
      'tries_used',
      `Fixloop already tried ${used} times to fix this same problem in the last day and ` +
        `will not try again on its own. It treats these as the same problem: ` +
        `"${incident.failed_step ?? failure.failedStep}" failing with ` +
        `"${incident.problem_note ?? 'an error of the same shape'}".`,
    );
  }

  await query(`update incidents set status='fixing' where id=$1`, [incidentId]);
  const d = await diagnose({
    incidentId,
    repoFullName: site.repo_full_name,
    failedStep: failure.failedStep,
    errorText: failure.errorText,
    consoleErrors: failure.consoleErrors,
  });

  if (!d.fixable) {
    await query(
      `update incidents set status='not_fixable', summary=coalesce(summary,$2) where id=$1`,
      [incidentId, d.reasonIfNot ?? d.cause],
    );
    await sendNotFixableEmail({
      to: site.owner_email, siteName: site.name,
      whatBroke: d.cause, whoIsDown: d.reasonIfNot ?? 'not a code problem',
    });
    return 'diagnosed as not fixable by code';
  }

  const sources = await loadSuspectSources(site.repo_full_name, d.suspectFiles);
  let lastFailure: string | undefined;

  // attempt_no keeps counting within this incident, in case it is retried.
  const done = Number((await one<{ n: string }>(
    `select count(*) as n from fix_attempts where incident_id = $1`, [incidentId],
  )).n);

  for (let i = 1; i <= left; i++) {
    const attempt = done + i;
    const startedAt = Date.now();
    let openPr: number | undefined;
    const row = await one<{ id: string }>(
      `insert into fix_attempts (incident_id, attempt_no, cause) values ($1,$2,$3) returning id`,
      [incidentId, attempt, d.cause],
    );
    const fixAttemptId = row.id;
    const branch = `fixloop/${incidentId.slice(0, 8)}-${attempt}`;

    try {
      const written = await writePatch({
        incidentId, fixAttemptId, diagnosis: d, sources, previousFailure: lastFailure,
      });

      if (written.patch.edits.length === 0) {
        lastFailure = `model declined: ${written.patch.note}`;
        await query(`update fix_attempts set status='failed', explanation=$2 where id=$1`,
          [fixAttemptId, lastFailure]);
        continue;
      }

      const pr = await openFixPr({
        repoFullName: site.repo_full_name,
        branch,
        title: `Fixloop: ${d.cause}`.slice(0, 70),
        body: `Cause: ${d.cause}\n\nChange: ${written.patch.note}\n\nIncident ${incidentId}, attempt ${attempt}.`,
        edits: written.patch.edits,
      });
      openPr = pr.prNumber;

      const size = runSizeCheck({ edits: written.patch.edits, suspectFiles: d.suspectFiles });

      await query(
        `update fix_attempts
            set branch=$2, pr_number=$3, diff=$4, edits=$5, gate_result=$6,
                ai_ms=$7, total_ms=$8, cost_usd=$9, baseline_usd=$10, explanation=$11
          where id=$1`,
        [
          fixAttemptId, branch, pr.prNumber, renderDiff(written.patch.edits),
          JSON.stringify(written.patch.edits),
          JSON.stringify({ passed: size.passed, checks: [size] }),
          written.aiMs, Date.now() - startedAt, written.costUsd, written.baselineUsd,
          written.patch.note,
        ],
      );

      if (!size.passed) {
        lastFailure = `size: ${size.detail}`;
        await query(`update fix_attempts set status='gate_failed' where id=$1`, [fixAttemptId]);
        await closeFixPr(site.repo_full_name, pr.prNumber);
        openPr = undefined;
        continue;
      }

      // The three remaining gate checks need Vercel's build and a real
      // browser. This app is a serverless function: it is killed at 300
      // seconds and cannot start Chromium, so holding the request open while
      // a build runs is how every attempt used to die half-finished. Hand
      // the rest to the runner, which already has a browser, and stop here.
      await query(`update fix_attempts set status='awaiting_gate' where id=$1`, [fixAttemptId]);
      await query(`update incidents set status='awaiting_gate' where id=$1`, [incidentId]);
      return `fix written, waiting for the runner to check the preview (attempt ${attempt}, ${written.aiMs} ms of AI)`;
    } catch (err) {
      lastFailure = err instanceof Error ? err.message : String(err);
      await query(`update fix_attempts set status='failed', explanation=$2 where id=$1`,
        [fixAttemptId, lastFailure]);
      if (err instanceof GuardStop) {
        // Budget ran out mid-attempt: leave no half-made fix open on GitHub.
        if (openPr !== undefined) await closeFixPr(site.repo_full_name, openPr);
        throw err;
      }
      // A token without rights, or a key that is not accepted, fails the same
      // way every time. Trying twice more spends money to learn nothing and
      // buries the real reason under "gave up after 3 attempts".
      if (isSetupProblem(lastFailure)) {
        if (openPr !== undefined) await closeFixPr(site.repo_full_name, openPr);
        await stopIncident(
          incidentId, 'needs_setup',
          `Fixloop could not act on your repository: ${lastFailure}`,
        );
        await sendNotFixableEmail({
          to: site.owner_email, siteName: site.name,
          whatBroke: d.cause,
          reason: 'setup',
          whoIsDown: lastFailure,
        });
        return `stopped: setup problem (${lastFailure})`;
      }
    }
  }

  const triedTotal = used + left;
  await stopIncident(
    incidentId, 'tries_used',
    `Fixloop tried ${triedTotal} times and could not fix it. It counted these as ` +
      `one problem: "${incident.failed_step ?? failure.failedStep}" failing with ` +
      `"${incident.problem_note ?? 'an error of the same shape'}".`,
  );
  await sendNotFixableEmail({
    to: site.owner_email, siteName: site.name,
    whatBroke: d.cause,
    whoIsDown: `Fixloop tried ${triedTotal} times and could not fix it. Last problem: ${lastFailure}`,
  });
  return `gave up after ${triedTotal} attempts`;
}

/** The owner tapped Approve. Merge, let Vercel deploy, then watch. */
export async function approveFix(fixAttemptId: string): Promise<string> {
  const fix = await one<{
    id: string; incident_id: string; pr_number: number; status: string;
  }>(`select * from fix_attempts where id=$1`, [fixAttemptId]);

  if (fix.status !== 'awaiting_approval') {
    return `nothing to approve, this fix is "${fix.status}"`;
  }

  const site = await one<Site>(
    `select s.* from sites s join incidents i on i.site_id = s.id where i.id = $1`,
    [fix.incident_id],
  );

  // Remember where to go back to BEFORE we change anything.
  const lastGood = await lastGoodProduction(site.vercel_project_id ?? undefined);
  const sha = await mergeFixPr(site.repo_full_name, fix.pr_number);

  await query(`update fix_attempts set status='approved' where id=$1`, [fixAttemptId]);
  await query(`update incidents set status='approved' where id=$1`, [fix.incident_id]);
  await query(
    `insert into deployments (fix_attempt_id, kind, vercel_id, state)
     values ($1,'production',$2,'merged')`,
    [fixAttemptId, sha],
  );

  return await watchAndUndo({
    fixAttemptId, incidentId: fix.incident_id, site, rollbackTarget: lastGood.uid,
  });
}

/**
 * Straight after the fix goes live: check checkout again. If it got worse,
 * put the last working version back. One automatic undo per incident, then
 * it waits for the owner so the site cannot flap between versions.
 */
export async function watchAndUndo(args: {
  fixAttemptId: string;
  incidentId: string;
  site: Site;
  rollbackTarget: string;
  waitMs?: number;
}): Promise<string> {
  await new Promise((r) => setTimeout(r, args.waitMs ?? 60_000)); // Vercel build

  const check = await runShopperCheck({ baseUrl: args.site.url });
  await query(
    `insert into checks (site_id, target, target_url, status, failed_step, error_text,
                         console_errors, duration_ms)
     values ($1,'production',$2,$3,$4,$5,$6,$7)`,
    [
      args.site.id, args.site.url, check.status, check.failedStep ?? null,
      check.errorText ?? null, JSON.stringify(check.consoleErrors), check.durationMs,
    ],
  );

  if (check.status === 'pass') {
    await query(`update fix_attempts set status='live' where id=$1`, [args.fixAttemptId]);
    await resolveIncident(args.incidentId);
    return 'live and checkout works';
  }

  const incident = await one<{ auto_undo_used: boolean }>(
    `select auto_undo_used from incidents where id=$1`, [args.incidentId],
  );
  if (incident.auto_undo_used) {
    await query(`update incidents set status='gave_up' where id=$1`, [args.incidentId]);
    return 'still broken and the one automatic undo is used, waiting for the owner';
  }

  const rollbackSite = await one<{ vercel_project_id: string | null }>(
    `select s.vercel_project_id from sites s join incidents i on i.site_id = s.id where i.id = $1`,
    [args.incidentId],
  );
  await rollbackTo(args.rollbackTarget, rollbackSite.vercel_project_id ?? undefined);
  await query(`update fix_attempts set status='rolled_back' where id=$1`, [args.fixAttemptId]);
  await query(`update incidents set status='gave_up', auto_undo_used=true where id=$1`,
    [args.incidentId]);
  await query(
    `insert into deployments (fix_attempt_id, kind, vercel_id, state)
     values ($1,'rollback',$2,'done')`,
    [args.fixAttemptId, args.rollbackTarget],
  );

  await sendNotFixableEmail({
    to: args.site.owner_email,
    siteName: args.site.name,
    whatBroke: `The fix went live but checkout still fails at "${check.failedStep}".`,
    whoIsDown: 'Fixloop put the last working version back. Nothing else will change on its own.',
  });
  return 'fix made it worse, rolled back to the last working version';
}


/**
 * The runner has finished the gate checks that need a browser. Record them
 * alongside the size check the app ran, and either ask a person or throw the
 * change away.
 */
export async function completeGate(args: {
  incidentId: string;
  fixAttemptId: string;
  checks: GateCheck[];
  passed: boolean;
  previewUrl?: string;
}): Promise<{ action: string }> {
  const attempt = await one<{
    id: string; incident_id: string; attempt_no: number; status: string;
    cause: string | null; explanation: string | null; pr_number: number | null;
    gate_result: { checks?: GateCheck[] } | null; cost_usd: string;
  }>(`select * from fix_attempts where id=$1`, [args.fixAttemptId]);

  if (attempt.status !== 'awaiting_gate') {
    return { action: `attempt is ${attempt.status}, not waiting on the gate` };
  }

  const incident = await one<Incident>(`select * from incidents where id=$1`, [args.incidentId]);
  const site = await one<Site>(`select * from sites where id=$1`, [incident.site_id]);

  const already = attempt.gate_result?.checks ?? [];
  const checks = [...already, ...args.checks];
  const passed = args.passed && already.every((c) => c.passed);

  await query(
    `update fix_attempts set gate_result=$2, preview_url=$3 where id=$1`,
    [args.fixAttemptId, JSON.stringify({ passed, checks }), args.previewUrl ?? null],
  );

  if (!passed) {
    const failed = checks.find((c) => !c.passed);
    await query(`update fix_attempts set status='gate_failed' where id=$1`, [args.fixAttemptId]);
    if (attempt.pr_number !== null) await closeFixPr(site.repo_full_name, attempt.pr_number);
    await query(
      `update incidents set status='open', last_error=$2 where id=$1`,
      [args.incidentId, `gate failed: ${failed?.name} - ${failed?.detail}`],
    );
    return { action: `gate failed on ${failed?.name}: ${failed?.detail}` };
  }

  // Through the gate. Now, and only now, a person decides.
  const plain = await explainToOwner({
    incidentId: args.incidentId,
    fixAttemptId: args.fixAttemptId,
    cause: attempt.cause ?? 'unknown',
    patchNote: attempt.explanation ?? '',
    failedStep: incident.failed_step ?? 'checkout',
  });

  const minutesDown = minutesBetween(incident.opened_at, new Date());
  const lostSoFar = ordersLost(Number(site.orders_per_hour), minutesDown);

  await query(
    `update fix_attempts set status='awaiting_approval', explanation=$2 where id=$1`,
    [args.fixAttemptId, `${plain.whatBroke} ${plain.whatTheFixDoes}`],
  );
  await query(
    `update incidents set status='awaiting_approval', orders_lost_estimate=$2 where id=$1`,
    [args.incidentId, lostSoFar],
  );

  await sendApprovalEmail({
    to: site.owner_email,
    siteName: site.name,
    whatBroke: plain.whatBroke,
    whatTheFixDoes: plain.whatTheFixDoes,
    downForMinutes: minutesDown,
    ordersLost: lostSoFar,
    costUsd: Number(attempt.cost_usd),
    previewUrl: args.previewUrl ?? site.url,
    fixAttemptId: args.fixAttemptId,
  });

  return { action: 'through the gate, waiting for approval' };
}
