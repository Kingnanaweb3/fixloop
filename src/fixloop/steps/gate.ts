import { mkdtemp, readFile as read } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PNG } from 'pngjs';
import pixelmatch from 'pixelmatch';
import { env } from '@/lib/env';
import { waitForBranchPreview } from '@/lib/vercel';
import { runShopperCheck } from '../../../shopper/check';
import { changedLines } from './patch';
import type { FileEdit, GateCheck, GateResult } from '../types';

/**
 * The safety gate. No AI anywhere in here on purpose: a model must not be
 * the thing that decides a model's own change is safe.
 *
 * Four checks, in cost order. The first failure stops the gate.
 */
export async function runGate(args: {
  edits: FileEdit[];
  suspectFiles: string[];
  branch: string;
  productionUrl: string;
}): Promise<GateResult> {
  const checks: GateCheck[] = [];

  // 1. Size. A small change is a reviewable change.
  const lines = changedLines(args.edits);
  const files = new Set(args.edits.map((e) => e.path));
  const offPath = args.edits.filter((e) => !args.suspectFiles.includes(e.path));
  const sizeOk =
    args.edits.length > 0 &&
    lines <= env.limits.maxChangedLines &&
    files.size <= env.limits.maxChangedFiles &&
    offPath.length === 0;
  checks.push({
    name: 'size',
    passed: sizeOk,
    detail: args.edits.length === 0
      ? 'No change was produced'
      : offPath.length > 0
        ? `Touches files outside the suspects: ${offPath.map((e) => e.path).join(', ')}`
        : `${lines} lines across ${files.size} file(s); limits ${env.limits.maxChangedLines}/${env.limits.maxChangedFiles}`,
  });
  if (!sizeOk) return { passed: false, checks };

  // 2. Vercel builds the branch on a private preview link.
  let previewUrl: string;
  try {
    const preview = await waitForBranchPreview(args.branch);
    previewUrl = `https://${preview.url}`;
    checks.push({ name: 'preview_build', passed: true, detail: previewUrl });
  } catch (err) {
    checks.push({
      name: 'preview_build',
      passed: false,
      detail: err instanceof Error ? err.message : String(err),
    });
    return { passed: false, checks };
  }

  // 3. The same test shopper runs cart and checkout on the preview.
  const dir = await mkdtemp(join(tmpdir(), 'fixloop-'));
  const previewShot = join(dir, 'preview.png');
  const preview = await runShopperCheck({ baseUrl: previewUrl, screenshotPath: previewShot });
  checks.push({
    name: 'preview_shopper',
    passed: preview.status === 'pass',
    detail: preview.status === 'pass'
      ? `Cart and checkout pass on the preview in ${preview.durationMs} ms`
      : `Still fails on the preview at "${preview.failedStep}": ${preview.errorText}`,
  });
  if (preview.status !== 'pass') return { passed: false, checks, previewUrl };

  // 4. Looks check: the preview against the live site, pixel by pixel.
  const liveShot = join(dir, 'live.png');
  await runShopperCheck({ baseUrl: args.productionUrl, screenshotPath: liveShot });
  const looks = await compareScreens(liveShot, previewShot);
  checks.push({ name: 'looks', passed: looks.passed, detail: looks.detail });

  return { passed: looks.passed, checks, previewUrl };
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
      return {
        passed: false,
        detail: `Page height moved from ${live.height}px to ${preview.height}px`,
      };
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
