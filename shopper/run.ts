/**
 * The test shopper, run on a schedule. Checks one site and reports the
 * result to the Fixloop app, which decides what happens next.
 *
 *   SITE_ID=... SHOP_URL=... FIXLOOP_URL=... npx tsx shopper/run.ts

 * Optional: JOURNEY_JSON overrides how elements are found on this shop.
 */
import { runShopperCheck } from './check';
import { runBrowserGate } from './gate';
import { parseJourney } from '../src/lib/journey';

function req(name: string): string {
  const v = process.env[name];
  if (!v) throw new Error(`Missing required environment variable: ${name}`);
  return v;
}

async function main() {
  const siteId = req('SITE_ID');
  const shopUrl = req('SHOP_URL');
  const fixloopUrl = req('FIXLOOP_URL');

  // A site with its own recorded journey passes it as JSON; otherwise the
  // shopper falls back to hooks, then to what a buyer would look for.
  const journey = parseJourney(process.env['JOURNEY_JSON']);

  // A cold shop can lose the first click: the page is painted but not yet
  // interactive, so add-to-cart does nothing and the cart looks empty. That
  // is not a broken checkout. One confirming walk before we cry wolf.
  let result = await runShopperCheck({ baseUrl: shopUrl, journey });
  if (result.status === 'fail') {
    console.log(`[shopper] first walk failed at ${result.failedStep}, confirming before reporting`);
    await new Promise((r) => setTimeout(r, 3_000));
    const second = await runShopperCheck({ baseUrl: shopUrl, journey });
    if (second.status === 'pass') {
      console.log('[shopper] second walk passed, the first was a cold start. Reporting a pass.');
    }
    result = second;
  }

  console.log(`[shopper] ${result.status}` +
    (result.status === 'fail'
      ? ` at ${result.failedStep}: ${result.errorText}`
      : ` in ${result.durationMs} ms`));
  for (const [name, how] of Object.entries(result.foundBy)) {
    console.log(`[shopper]   ${name}: found by ${how}`);
  }

  const res = await fetch(`${fixloopUrl}/api/checks/report`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      siteId,
      target: 'production',
      targetUrl: shopUrl,
      status: result.status,
      failedStep: result.failedStep,
      errorText: result.errorText,
      consoleErrors: result.consoleErrors,
      durationMs: result.durationMs,
    }),
  });
  if (!res.ok) throw new Error(`Report rejected: ${res.status} ${await res.text()}`);
  console.log('[shopper]', await res.text());

  await runPendingGate({ siteId, fixloopUrl, journey });
}

/**
 * The app can write a fix but cannot check it: it runs as a serverless
 * function with no browser and a 300 second ceiling. So after every walk the
 * runner asks whether a fix is waiting on the browser checks, and does them.
 *
 * Asking after every walk, rather than being told, means a fix is still
 * picked up when the request that wrote it timed out before answering.
 */
async function runPendingGate(args: {
  siteId: string;
  fixloopUrl: string;
  journey: ReturnType<typeof parseJourney>;
}): Promise<void> {
  const res = await fetch(`${args.fixloopUrl}/api/pending-gate?siteId=${args.siteId}`);
  if (!res.ok) return;
  const { pending } = (await res.json()) as {
    pending: null | {
      incidentId: string; fixAttemptId: string; branch: string;
      productionUrl: string; bypassSecret: string | null;
    };
  };
  if (!pending) return;

  console.log(`[gate] a fix is waiting on the browser checks (${pending.branch})`);

  // Vercel has to build the branch first. Poll rather than block the app.
  const deadline = Date.now() + 300_000;
  let previewUrl: string | undefined;
  while (Date.now() < deadline) {
    const look = await fetch(
      `${args.fixloopUrl}/api/preview?siteId=${args.siteId}` +
        `&branch=${encodeURIComponent(pending.branch)}`,
    );
    const got = (await look.json()) as { state: string; url: string | null };
    if (got.url) { previewUrl = got.url; break; }
    if (got.state === 'ERROR') {
      await postGate(args.fixloopUrl, pending, false, [
        { name: 'preview_shopper', passed: false, detail: 'The preview build failed on Vercel' },
      ]);
      return;
    }
    process.stdout.write(`[gate] preview ${got.state}, waiting\n`);
    await new Promise((r) => setTimeout(r, 10_000));
  }

  if (!previewUrl) {
    await postGate(args.fixloopUrl, pending, false, [
      { name: 'preview_shopper', passed: false, detail: 'No preview build was ready within 5 minutes' },
    ]);
    return;
  }

  console.log(`[gate] preview ready: ${previewUrl}`);
  const gate = await runBrowserGate({
    previewUrl,
    productionUrl: pending.productionUrl,
    journey: args.journey,
    ...(pending.bypassSecret ? { bypassSecret: pending.bypassSecret } : {}),
  });
  for (const c of gate.checks) {
    console.log(`[gate]   ${c.passed ? 'PASS' : 'FAIL'} ${c.name} - ${c.detail}`);
  }
  await postGate(args.fixloopUrl, pending, gate.passed, gate.checks, previewUrl);
}

async function postGate(
  fixloopUrl: string,
  pending: { incidentId: string; fixAttemptId: string },
  passed: boolean,
  checks: { name: 'preview_shopper' | 'looks'; passed: boolean; detail: string }[],
  previewUrl?: string,
): Promise<void> {
  const res = await fetch(`${fixloopUrl}/api/incidents/${pending.incidentId}/gate`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      fixAttemptId: pending.fixAttemptId,
      passed,
      ...(previewUrl ? { previewUrl } : {}),
      checks,
    }),
  });
  console.log('[gate]', await res.text());
}

main().catch((err) => { console.error(err); process.exit(1); });
