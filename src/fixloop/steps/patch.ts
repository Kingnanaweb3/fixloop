import { callNexus, recordCall } from '@/lib/nexus';
import { env } from '@/lib/env';
import type { Diagnosis, FileEdit, Patch } from '../types';

const SYSTEM = `You write the smallest code change that fixes one broken checkout.
You get the cause and the full text of the suspect files.
Answer in JSON only:
{ "edits": [{ "path": "src/...", "oldString": "...", "newString": "..." }],
  "note": "one sentence on what the change does" }

Rules, all of them hard:
- oldString must appear EXACTLY ONCE in that file, copied character for character
  including indentation. Include enough surrounding lines to be unique.
- Change as few lines as possible. Never reformat, rename or tidy anything.
- Only the paths you were given. Never add a file, a dependency or a comment
  explaining yourself.
- If you cannot fix it with a small change, return { "edits": [], "note": "why" }.`;

export async function writePatch(args: {
  incidentId: string;
  fixAttemptId: string;
  diagnosis: Diagnosis;
  sources: Record<string, string>;
  previousFailure?: string;
}): Promise<{ patch: Patch; aiMs: number; costUsd: number; baselineUsd: number; servedModel: string }> {
  const sources = Object.entries(args.sources)
    .map(([path, text]) => `=== ${path} ===\n${text}`)
    .join('\n\n');

  const retry = args.previousFailure
    ? `\n\nYOUR LAST ATTEMPT FAILED: ${args.previousFailure}\nFix that specific problem this time.`
    : '';

  // Ultra-fast, named directly: this is the step the judges watch.
  const call = await callNexus({
    step: 'patch',
    incidentId: args.incidentId,
    model: env.models.patch,
    json: true,
    // The Ultra-fast router serves a reasoning model: it spends tokens
    // thinking before it writes anything, so a budget sized for the diff
    // alone comes back empty.
    maxTokens: 8000,
    system: SYSTEM,
    // Verbatim: the model's anchors are copied out of this text and must
    // match the real file character for character.
    verbatim: true,
    user: `CAUSE\n${args.diagnosis.cause}\n\nFILES\n${sources}${retry}`,
  });
  await recordCall(call, { incidentId: args.incidentId, fixAttemptId: args.fixAttemptId });

  const parsed = JSON.parse(call.text) as { edits?: FileEdit[]; note?: string };
  const edits = (parsed.edits ?? []).filter(
    (e): e is FileEdit =>
      typeof e?.path === 'string' &&
      typeof e?.oldString === 'string' &&
      typeof e?.newString === 'string' &&
      e.oldString !== e.newString,
  );

  for (const e of edits) {
    if (!(e.path in args.sources)) {
      throw new Error(`Patch touched "${e.path}", which was not one of the suspect files.`);
    }
    const text = args.sources[e.path] as string;
    const hits = text.split(e.oldString).length - 1;
    if (hits !== 1) {
      throw new Error(`Anchor for "${e.path}" matched ${hits} times in the file, needs exactly 1.`);
    }
  }

  return {
    patch: { edits, note: parsed.note ?? '' },
    aiMs: call.latencyMs,
    costUsd: call.costUsd,
    baselineUsd: call.baselineUsd,
    servedModel: call.servedModel,
  };
}

export function renderDiff(edits: FileEdit[]): string {
  return edits
    .map((e) =>
      `--- ${e.path}\n` +
      e.oldString.split('\n').map((l) => `- ${l}`).join('\n') + '\n' +
      e.newString.split('\n').map((l) => `+ ${l}`).join('\n'),
    )
    .join('\n\n');
}

export function changedLines(edits: FileEdit[]): number {
  return edits.reduce(
    (n, e) => n + e.oldString.split('\n').length + e.newString.split('\n').length,
    0,
  );
}
