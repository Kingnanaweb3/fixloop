import { env } from '@/lib/env';
import { changedLines } from './patch';
import type { FileEdit, GateCheck } from '../types';

/**
 * The size check: the only gate check the web app can run itself.
 *
 * The other three need either Vercel's build or a real browser, and this app
 * runs as a serverless function with a 300 second ceiling and no Chromium.
 * They are done by the runner and posted back to /api/incidents/[id]/gate.
 *
 * No AI anywhere in the gate, on purpose: a model must not be the thing that
 * decides a model's own change is safe.
 */
export function runSizeCheck(args: {
  edits: FileEdit[];
  suspectFiles: string[];
}): GateCheck {
  const lines = changedLines(args.edits);
  const files = new Set(args.edits.map((e) => e.path));
  const offPath = args.edits.filter((e) => !args.suspectFiles.includes(e.path));
  const passed =
    args.edits.length > 0 &&
    lines <= env.limits.maxChangedLines &&
    files.size <= env.limits.maxChangedFiles &&
    offPath.length === 0;

  return {
    name: 'size',
    passed,
    detail: args.edits.length === 0
      ? 'No change was produced'
      : offPath.length > 0
        ? `Touches files outside the suspects: ${offPath.map((e) => e.path).join(', ')}`
        : `${lines} lines across ${files.size} file(s); limits ${env.limits.maxChangedLines}/${env.limits.maxChangedFiles}`,
  };
}
