import { query, one, maybeOne } from '@/lib/db';
import { env } from '@/lib/env';
import { spentTodayCents } from '@/lib/nexus';
import { openFixPr, mergeFixPr, closeFixPr } from '@/lib/github';
import { lastGoodProduction, rollbackTo } from '@/lib/vercel';
import { sendApprovalEmail, sendNotFixableEmail } from '@/lib/mail';
import { minutesBetween, ordersLost } from '@/lib/money';
import { runShopperCheck } from '../../shopper/check';
import { triage } from './steps/triage';
import { diagnose, loadSuspectSources } from './steps/diagnose';
import { writePatch, renderDiff } from './steps/patch';
import { explainToOwner } from './steps/explain';
import { runGate } from './steps/gate';

type Site = {
  id: string; name: string; url: string; repo_full_name: string;
  owner_email: string; backup_approver_email: string | null;
  auto_undo_enabled: boolean; daily_spend_cap_cents: number;
};

type Incident = {
  id: string; site_id: string; status: string; kind: string | null;
  summary: string | null; opened_at: Date; confirmed_at: Date | null;
};

const ORDERS_PER_HOUR = 12; // demo shop's rate; per-site setting later

/** Entry point: the test shopper has just reported a failed check. */
export async function onFailedCheck(args: {
  siteId: string;
  checkId: number;
  failedStep: string;
  errorText: string;
  consoleErrors: string[];
}): Promise<{ incidentId: string; action: string }> {
  const site = await one<Site>(`select * from sites where id = $1`, [args.siteId]);

  // One incident per break: reuse the open one instead of opening a second.
  const open = await maybeOne<Incident>(
    `select * from incidents
      where site_id = $1 and status not in ('resolved','not_fixable','gave_up')
      order by opened_at desc limit 1`,
    [args.siteId],
  );
  if (open) return { incidentId: open.id, action: `already handling (${open.status})` };

  const incident = await one<Incident>(
    `insert into incidents (site_id, first_check_id) values ($1, $2) returning *`,
    [args.siteId, args.checkId],
  );

  const recentFailures = Number(
    (await one<{ n: string }>(
      `select count(*) as n from checks
        where site_id = $1 and status = 'fail' and started_at > now() - interval '15 minutes'`,
      [args.siteId],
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
    await query(
      `update incidents set status='resolved', kind=$2, summary=$3, resolved_at=now() where id=$1`,
      [incident.id, verdict.kind, verdict.summary],
    );
    return { incidentId: incident.id, action: 'blip, no alert' };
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
    return { incidentId: incident.id, action: `not fixable by code (${verdict.kind})` };
  }

  const action = await runFixLoop(site, incident.id, args);
  return { incidentId: incident.id, action };
}

/** Up to MAX_FIX_ATTEMPTS tries, then stop and tell the owner what we found. */
async function runFixLoop(
  site: Site,
  incidentId: string,
  failure: { failedStep: string; errorText: string; consoleErrors: string[] },
): Promise<string> {
  const spent = await spentTodayCents(site.id);
  if (spent >= site.daily_spend_cap_cents) {
    await query(`update incidents set status='gave_up' where id=$1`, [incidentId]);
    return `daily spend cap reached (${spent.toFixed(1)}c of ${site.daily_spend_cap_cents}c)`;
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

  for (let attempt = 1; attempt <= env.limits.maxAttempts; attempt++) {
    const startedAt = Date.now();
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

      const gate = await runGate({
        edits: written.patch.edits,
        suspectFiles: d.suspectFiles,
        branch,
        productionUrl: site.url,
      });

      await query(
        `update fix_attempts
            set branch=$2, pr_number=$3, preview_url=$4, diff=$5, edits=$6,
                gate_result=$7, ai_ms=$8, total_ms=$9, cost_usd=$10, baseline_usd=$11,
                explanation=$12
          where id=$1`,
        [
          fixAttemptId, branch, pr.prNumber, gate.previewUrl ?? null,
          renderDiff(written.patch.edits), JSON.stringify(written.patch.edits),
          JSON.stringify(gate), written.aiMs, Date.now() - startedAt,
          written.costUsd, written.baselineUsd, written.patch.note,
        ],
      );

      if (!gate.passed) {
        const failed = gate.checks.find((c) => !c.passed);
        lastFailure = `${failed?.name}: ${failed?.detail}`;
        await query(`update fix_attempts set status='gate_failed' where id=$1`, [fixAttemptId]);
        await closeFixPr(site.repo_full_name, pr.prNumber);
        continue;
      }

      // Through the gate. Now, and only now, a person decides.
      const plain = await explainToOwner({
        incidentId, fixAttemptId,
        cause: d.cause, patchNote: written.patch.note, failedStep: failure.failedStep,
      });

      const incident = await one<Incident>(`select * from incidents where id=$1`, [incidentId]);
      const minutesDown = minutesBetween(incident.opened_at, new Date());

      await query(
        `update fix_attempts set status='awaiting_approval', explanation=$2 where id=$1`,
        [fixAttemptId, `${plain.whatBroke} ${plain.whatTheFixDoes}`],
      );
      await query(
        `update incidents set status='awaiting_approval', orders_lost_estimate=$2 where id=$1`,
        [incidentId, ordersLost(ORDERS_PER_HOUR, minutesDown)],
      );

      await sendApprovalEmail({
        to: site.owner_email,
        siteName: site.name,
        whatBroke: plain.whatBroke,
        whatTheFixDoes: plain.whatTheFixDoes,
        downForMinutes: minutesDown,
        ordersLost: ordersLost(ORDERS_PER_HOUR, minutesDown),
        costUsd: written.costUsd,
        previewUrl: gate.previewUrl ?? site.url,
        fixAttemptId,
      });

      return `fix ready, waiting for approval (attempt ${attempt}, ${written.aiMs} ms of AI)`;
    } catch (err) {
      lastFailure = err instanceof Error ? err.message : String(err);
      await query(`update fix_attempts set status='failed', explanation=$2 where id=$1`,
        [fixAttemptId, lastFailure]);
    }
  }

  await query(`update incidents set status='gave_up' where id=$1`, [incidentId]);
  await sendNotFixableEmail({
    to: site.owner_email, siteName: site.name,
    whatBroke: d.cause,
    whoIsDown: `Fixloop tried ${env.limits.maxAttempts} times and could not fix it. Last problem: ${lastFailure}`,
  });
  return `gave up after ${env.limits.maxAttempts} attempts`;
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
  const lastGood = await lastGoodProduction();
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
    await query(
      `update incidents set status='resolved', resolved_at=now() where id=$1`,
      [args.incidentId],
    );
    return 'live and checkout works';
  }

  const incident = await one<{ auto_undo_used: boolean }>(
    `select auto_undo_used from incidents where id=$1`, [args.incidentId],
  );
  if (incident.auto_undo_used) {
    await query(`update incidents set status='gave_up' where id=$1`, [args.incidentId]);
    return 'still broken and the one automatic undo is used, waiting for the owner';
  }

  await rollbackTo(args.rollbackTarget);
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
