import { mkdtemp, readFile as read } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PNG } from 'pngjs';
import pixelmatch from 'pixelmatch';
import { runShopperCheck } from './check';

/**
 * The two gate checks that need a real browser. They live here, with the test
 * shopper, rather than in the web app: the app runs as a serverless function
 * that is killed at 300 seconds and cannot start Chromium. The runner already
 * has a browser and already walks the shop, so it does this work and posts
 * the result back.
 *
 * Still no AI anywhere in here, on purpose.
 */
export type BrowserGateCheck = {
  name: 'preview_shopper' | 'looks';
  passed: boolean;
  detail: string;
};

export async function runBrowserGate(args: {
  previewUrl: string;
  productionUrl: string;
  journey?: unknown;
  /** Lets the shopper through Vercel's protection on a private preview. */
  bypassSecret?: string;
}): Promise<{ passed: boolean; checks: BrowserGateCheck[] }> {
  const bypass = args.bypassSecret
    ? { 'x-vercel-protection-bypass': args.bypassSecret, 'x-vercel-set-bypass-cookie': 'true' }
    : undefined;
  const checks: BrowserGateCheck[] = [];
  const dir = await mkdtemp(join(tmpdir(), 'fixloop-gate-'));
  const previewShot = join(dir, 'preview.png');

  // 3. The same test shopper runs cart and checkout on the preview.
  const preview = await runShopperCheck({
    baseUrl: args.previewUrl,
    screenshotPath: previewShot,
    ...(args.journey ? { journey: args.journey as never } : {}),
    ...(bypass ? { extraHeaders: bypass } : {}),
  });
  checks.push({
    name: 'preview_shopper',
    passed: preview.status === 'pass',
    detail: preview.status === 'pass'
      ? `Cart and checkout pass on the preview in ${preview.durationMs} ms`
      : `Still fails on the preview at "${preview.failedStep}": ${preview.errorText}`,
  });
  if (preview.status !== 'pass') return { passed: false, checks };

  // 4. Looks check: the preview against the live site, pixel by pixel.
  const liveShot = join(dir, 'live.png');
  await runShopperCheck({
    baseUrl: args.productionUrl,
    screenshotPath: liveShot,
    ...(args.journey ? { journey: args.journey as never } : {}),
  });
  const looks = await compareScreens(liveShot, previewShot);
  checks.push({ name: 'looks', passed: looks.passed, detail: looks.detail });

  return { passed: looks.passed, checks };
}

/** Up to 2% of pixels may differ. Above that, the layout moved. */
const MAX_DIFF_RATIO = 0.02;

async function compareScreens(
  livePath: string,
  previewPath: string,
): Promise<{ passed: boolean; detail: string }> {
  const live = PNG.sync.read(await read(livePath));
  const preview = PNG.sync.read(await read(previewPath));

  if (live.width !== preview.width || live.height !== preview.height) {
    const ratio = Math.abs(live.height - preview.height) / Math.max(live.height, 1);
    if (ratio > 0.1) {
      return { passed: false, detail: `Page height moved from ${live.height}px to ${preview.height}px` };
    }
    return { passed: true, detail: `Height moved ${live.height}px → ${preview.height}px, within 10%` };
  }

  const diff = new PNG({ width: live.width, height: live.height });
  const changed = pixelmatch(
    live.data, preview.data, diff.data, live.width, live.height, { threshold: 0.1 },
  );
  const ratio = changed / (live.width * live.height);
  return {
    passed: ratio <= MAX_DIFF_RATIO,
    detail: `${(ratio * 100).toFixed(2)}% of pixels differ (limit ${MAX_DIFF_RATIO * 100}%)`,
  };
}
