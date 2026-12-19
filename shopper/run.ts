/**
 * The test shopper, run on a schedule. Checks one site and reports the
 * result to the Fixloop app, which decides what happens next.
 *
 *   SITE_ID=... SHOP_URL=... FIXLOOP_URL=... npx tsx shopper/run.ts

 * Optional: JOURNEY_JSON overrides how elements are found on this shop.
 */
import { runShopperCheck } from './check';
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
}

main().catch((err) => { console.error(err); process.exit(1); });
