// Database checks for the error feed, the orders-lost counter and the guards.
// Needs a Postgres it may write to:
//
//   DATABASE_URL=postgres://... npm run test:db
//
// It loads db/schema.sql twice (the schema must stay safe to re-run), works
// in its own sites, and deletes them at the end. Nexus and Resend are a
// local stub server, so nothing leaves the machine.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createServer, type IncomingMessage } from 'node:http';
import type { AddressInfo } from 'node:net';
import { randomUUID } from 'node:crypto';

if (!process.env.DATABASE_URL) {
  throw new Error('test:db needs DATABASE_URL pointing at a Postgres it may write to.');
}

// ---- stub for Nexus (OpenAI-shaped) and Resend; records every request ----
const seen: { url: string; body: string }[] = [];
const server = createServer(async (req: IncomingMessage, res) => {
  let body = '';
  for await (const chunk of req) body += chunk;
  seen.push({ url: req.url ?? '', body });
  res.setHeader('content-type', 'application/json');
  if ((req.url ?? '').includes('/chat/completions')) {
    res.end(JSON.stringify({
      id: 'x', object: 'chat.completion', created: 0, model: 'accounts/fireworks/models/rune',
      choices: [{ index: 0, finish_reason: 'stop',
        message: { role: 'assistant', content: '{"ok":true}' } }],
      usage: { prompt_tokens: 10, completion_tokens: 2, total_tokens: 12 },
    }));
  } else {
    res.end(JSON.stringify({ id: 'mail-1' }));
  }
});
await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
const stub = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

Object.assign(process.env, {
  NO_PROXY: '127.0.0.1,localhost',
  no_proxy: '127.0.0.1,localhost',
  NEXUS_MODE: 'replay',
  FIXLOOP_SCENARIO: 'demo-broken-import',
  NEXUS_API_KEY: 'fw_testkeytestkeytestkey',
  NEXUS_BASE_URL: `${stub}/v1`,
  NEXUS_MODEL_TRIAGE: 'accounts/fireworks/models/rune',
  NEXUS_MODEL_DIAGNOSE: 'auto',
  NEXUS_MODEL_PATCH: 'accounts/fireworks/models/deepseek-v4p1-flash',
  NEXUS_MODEL_EXPLAIN: 'accounts/fireworks/models/llama-v3p3-70b-instruct',
  RESEND_API_KEY: 're_testkeytestkeytest',
  RESEND_BASE_URL: stub,
  ALERT_FROM: 'fixloop@test.invalid',
  APP_URL: 'http://localhost:3000',
  APPROVAL_SECRET: 'test-approval-secret',
  GITHUB_TOKEN: 'ghp_notusedinthistestnotused',
  GITHUB_REPO: 'test/test',
  VERCEL_TOKEN: 'vercel-not-used-here',
  VERCEL_PROJECT_ID: 'prj_test',
  MAX_FIX_ATTEMPTS: '3',
});

const { query, one, closePool } = await import('../src/lib/db');
const { recordFailure, resolveOpenIncidentsForSite, stopIncident } = await import('../src/fixloop/incidents');
const { errorFeed } = await import('../src/fixloop/feed');
const { assertUnderDailyCap, spentTodayCents, triesUsedForProblem, problemKey, GuardStop } =
  await import('../src/lib/guards');
const { callNexus } = await import('../src/lib/nexus');
const { onFailedCheck } = await import('../src/fixloop/run');

const schema = await readFile(new URL('../db/schema.sql', import.meta.url), 'utf8');
await query(schema);
await query(schema); // twice: the schema must be safe to re-run

const siteIds: string[] = [];
async function makeSite(capCents: number): Promise<string> {
  const s = await one<{ id: string }>(
    `insert into sites (name, url, repo_full_name, owner_email, daily_spend_cap_cents, orders_per_hour)
     values ($1, 'https://night-market.test', 'test/night-market', 'owner@test.invalid', $2, 12)
     returning id`,
    [`test-${randomUUID().slice(0, 8)}`, capCents],
  );
  siteIds.push(s.id);
  return s.id;
}
async function failedCheck(siteId: string, step: string, error: string): Promise<number> {
  const c = await one<{ id: string }>(
    `insert into checks (site_id, target_url, status, failed_step, error_text, duration_ms)
     values ($1, 'https://night-market.test', 'fail', $2, $3, 900) returning id`,
    [siteId, step, error],
  );
  return Number(c.id);
}

try {
  // ---------------- error feed: one incident per break, every failure shown
  const site = await makeSite(200);
  const c1 = await failedCheck(site, 'checkout', 'TypeError: total is undefined (req 9f3a1c22e7)');
  const r1 = await recordFailure({ siteId: site, checkId: c1, failedStep: 'checkout',
    errorText: 'TypeError: total is undefined (req 9f3a1c22e7)' });
  assert.equal(r1.isNew, true);
  assert.equal(r1.incident.fail_count, 1);
  assert.equal(r1.incident.problem_key, problemKey('checkout', 'TypeError: total is undefined (req 9f3a1c22e7)'));

  const c2 = await failedCheck(site, 'checkout', 'TypeError: total is undefined (req 01bb9c8d4f)');
  const r2 = await recordFailure({ siteId: site, checkId: c2, failedStep: 'checkout',
    errorText: 'TypeError: total is undefined (req 01bb9c8d4f)' });
  assert.equal(r2.isNew, false, 'a second failure joins the open incident');
  assert.equal(r2.incident.id, r1.incident.id);
  assert.equal(r2.incident.fail_count, 2);

  // two reports at the same moment still make one incident
  const c3 = await failedCheck(site, 'checkout', 'x');
  const c4 = await failedCheck(site, 'checkout', 'x');
  const site2 = await makeSite(200);
  const burst = await Promise.all(Array.from({ length: 8 }, () => failedCheck(site2, 'cart', 'boom')));
  const raced = await Promise.all(burst.map((checkId) =>
    recordFailure({ siteId: site2, checkId, failedStep: 'cart', errorText: 'boom' })));
  assert.equal(new Set(raced.map((r) => r.incident.id)).size, 1,
    'reports landing at the same moment must not open two incidents');
  assert.equal(raced.filter((r) => r.isNew).length, 1);
  assert.equal(Math.max(...raced.map((r) => r.incident.fail_count)), 8);
  await recordFailure({ siteId: site, checkId: c3, failedStep: 'checkout', errorText: 'x' });
  await recordFailure({ siteId: site, checkId: c4, failedStep: 'checkout', errorText: 'x' });

  // a guard-stopped incident still collects failures, without new AI work
  await stopIncident(r1.incident.id, 'daily_spend_cap', 'budget used');
  const c7 = await failedCheck(site, 'checkout', 'still broken');
  const r7 = await recordFailure({ siteId: site, checkId: c7, failedStep: 'checkout', errorText: 'still broken' });
  assert.equal(r7.isNew, false, 'a stopped incident is still the open break');
  assert.equal(r7.incident.fail_count, 5);
  assert.equal(r7.incident.stop_reason, 'daily_spend_cap');

  // the counter: back-date the incident 30 minutes, 12 orders an hour = 6
  await query(`update incidents set opened_at = now() - interval '30 minutes' where id = $1`, [r1.incident.id]);
  const feed = await errorFeed({ siteId: site });
  assert.equal(feed.length, 5, 'every failed check of the site is in the feed');
  assert.ok(feed.every((f) => f.incident?.id === r1.incident.id));
  assert.equal(feed[0]?.checkId, c7, 'newest first');
  assert.equal(feed[0]?.incident?.ordersLost, 6);
  assert.equal(feed[0]?.incident?.counting, true);
  assert.equal(feed[0]?.incident?.stopReason, 'daily_spend_cap');

  // a pass resolves it and freezes the counter
  const resolved = await resolveOpenIncidentsForSite(site);
  assert.deepEqual(resolved, [r1.incident.id]);
  await query(`update incidents set opened_at = opened_at - interval '5 hours' where id = $1`, [r1.incident.id]);
  const after = await errorFeed({ siteId: site });
  assert.equal(after[0]?.incident?.ordersLost, 6, 'frozen at resolution, even if read later');
  assert.equal(after[0]?.incident?.counting, false);
  // the next failure after recovery is a new break
  const c8 = await failedCheck(site, 'checkout', 'new break');
  assert.equal((await recordFailure({ siteId: site, checkId: c8, failedStep: 'checkout',
    errorText: 'new break' })).isNew, true);

  // ---------------------------------------------- daily spend cap
  const capSite = await makeSite(5);
  const cc = await failedCheck(capSite, 'checkout', 'cap test');
  const capInc = (await recordFailure({ siteId: capSite, checkId: cc, failedStep: 'checkout',
    errorText: 'cap test' })).incident;
  await query(
    `insert into model_calls (incident_id, step, requested_model, cost_usd, replayed)
     values ($1, 'triage', 'm', 0.50, true)`, [capInc.id],
  );
  assert.equal(await spentTodayCents(capSite), 0, 'replayed calls cost nothing and do not count');
  await assertUnderDailyCap(capInc.id); // under the cap: no throw
  await query(
    `insert into model_calls (incident_id, step, requested_model, cost_usd, replayed)
     values ($1, 'triage', 'm', 0.05, false)`, [capInc.id],
  );
  assert.equal(Math.round(await spentTodayCents(capSite)), 5);
  await assert.rejects(() => assertUnderDailyCap(capInc.id),
    (e: unknown) => e instanceof GuardStop && e.reason === 'daily_spend_cap');
  // and it holds inside callNexus, before any fixture or network is touched
  const before = seen.length;
  await assert.rejects(
    () => callNexus({ step: 'triage', incidentId: capInc.id, system: 's', user: 'u' }),
    (e: unknown) => e instanceof GuardStop && e.reason === 'daily_spend_cap',
  );
  assert.equal(seen.length, before, 'no request may go out once the cap is reached');

  // end to end: a failed check on a capped site stops with a reason and one email
  const capSite2 = await makeSite(0);
  const cf = await failedCheck(capSite2, 'checkout', 'cap e2e');
  const mailsBefore = seen.filter((s) => s.url.includes('emails')).length;
  const res = await onFailedCheck({ siteId: capSite2, checkId: cf, failedStep: 'checkout',
    errorText: 'cap e2e', consoleErrors: [] });
  assert.equal(res.action, 'stopped by guard: daily_spend_cap');
  const ci = await one<{ status: string; stop_reason: string }>(
    `select status, stop_reason from incidents where id = $1`, [res.incidentId]);
  assert.deepEqual(ci, { status: 'gave_up', stop_reason: 'daily_spend_cap' });
  assert.equal(Number((await one<{ n: string }>(
    `select count(*) as n from model_calls where incident_id = $1`, [res.incidentId])).n), 0,
    'no model call was made or recorded');
  assert.equal(seen.filter((s) => s.url.includes('emails')).length, mailsBefore + 1, 'owner told once');
  const cf2 = await failedCheck(capSite2, 'checkout', 'cap e2e');
  const res2 = await onFailedCheck({ siteId: capSite2, checkId: cf2, failedStep: 'checkout',
    errorText: 'cap e2e', consoleErrors: [] });
  assert.equal(res2.incidentId, res.incidentId);
  assert.match(res2.action, /already handling \(gave_up\), failure 2 logged/);
  assert.equal(seen.filter((s) => s.url.includes('emails')).length, mailsBefore + 1, 'no second email');

  // ---------------------------------------------- 3 tries per problem
  const trySite = await makeSite(200);
  const err = 'TypeError: cannot read properties of undefined (reading "total") at 41:7';
  const t1 = await failedCheck(trySite, 'checkout', err);
  const old = (await recordFailure({ siteId: trySite, checkId: t1, failedStep: 'checkout', errorText: err })).incident;
  for (let n = 1; n <= 3; n++) {
    await query(`insert into fix_attempts (incident_id, attempt_no, status) values ($1, $2, 'gate_failed')`,
      [old.id, n]);
  }
  await resolveOpenIncidentsForSite(trySite); // it "recovered", then the same break comes back
  assert.equal(await triesUsedForProblem(trySite, old.problem_key as string), 3);
  // the same problem, different line number: still the same problem
  const err2 = err.replace('41:7', '44:2');
  const t2 = await failedCheck(trySite, 'checkout', err2);
  const out = await onFailedCheck({ siteId: trySite, checkId: t2, failedStep: 'checkout',
    errorText: err2, consoleErrors: [] });
  assert.equal(out.action, 'stopped by guard: tries_used',
    'triage runs (replayed), then the loop refuses a 4th try before touching GitHub');
  const ti = await one<{ status: string; stop_reason: string; n: string }>(
    `select i.status, i.stop_reason,
            (select count(*) from fix_attempts f where f.incident_id = i.id) as n
       from incidents i where i.id = $1`, [out.incidentId]);
  assert.deepEqual({ ...ti, n: Number(ti.n) }, { status: 'gave_up', stop_reason: 'tries_used', n: 0 });
  const replayed = await one<{ n: string }>(
    `select count(*) as n from model_calls where incident_id = $1 and replayed`, [out.incidentId]);
  assert.equal(Number(replayed.n), 1, 'the triage call is recorded and flagged as replayed');

  // ---------------------------------------------- secrets filter at the call path
  process.env.NEXUS_MODE = 'live';
  const liveSite = await makeSite(200);
  const lc = await failedCheck(liveSite, 'checkout', 'live');
  const liveInc = (await recordFailure({ siteId: liveSite, checkId: lc, failedStep: 'checkout',
    errorText: 'live' })).incident;
  const n0 = seen.length;
  const call = await callNexus({
    step: 'triage', incidentId: liveInc.id,
    system: 'sort this',
    user: `error with ${process.env.GITHUB_TOKEN} and sk_live_51Habcdefghijkl and ` +
      `${process.env.RESEND_API_KEY} at postgres://u:hunter22@db/x`,
  });
  assert.equal(call.replayed, false);
  const sent = seen.slice(n0).find((s) => s.url.includes('/chat/completions'));
  assert.ok(sent, 'the stub received the call');
  for (const secret of [process.env.GITHUB_TOKEN as string, 'sk_live_51Habcdefghijkl',
    process.env.RESEND_API_KEY as string, 'hunter22']) {
    assert.ok(!sent.body.includes(secret), `prompt sent to the model must not contain ${secret}`);
  }
  assert.match(sent.body, /\[redacted/);

  console.log('db: error feed, orders-lost counter, spend cap, 3 tries, secrets filter pass');
} finally {
  if (siteIds.length) await query(`delete from sites where id = any($1::uuid[])`, [siteIds]);
  await closePool();
  server.close();
}
