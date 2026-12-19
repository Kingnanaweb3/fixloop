import { callNexus, recordCall } from '@/lib/nexus';
import { listFiles, readFile, recentCommits, commitDiff } from '@/lib/github';
import { isSecretPath, redact } from '@/lib/secrets';
import type { Diagnosis } from '../types';

const SYSTEM = `You find the cause of a broken checkout in a Next.js shop.
You get the failure, the repo's file list and the last few commits with their
diffs. Most breaks come from a recent change, so look there first.
Answer in JSON only:
{ "cause": "one sentence, technical", "suspectFiles": ["src/..."],
  "suspectCommitSha": "sha or null", "fixable": true,
  "reasonIfNot": "only when fixable is false" }
suspectFiles: at most 3 real paths from the file list, most likely first.
Set fixable false when no code change could fix it (host down, provider down).`;

const CODE_EXT = /\.(ts|tsx|js|jsx|mjs|cjs|css|json)$/;

export async function diagnose(args: {
  incidentId: string;
  repoFullName: string;
  failedStep: string;
  errorText: string;
  consoleErrors: string[];
}): Promise<Diagnosis> {
  const files = (await listFiles(args.repoFullName))
    .filter((p) => CODE_EXT.test(p) && !isSecretPath(p) && !p.startsWith('node_modules/'));

  const commits = await recentCommits(args.repoFullName, 3);
  const diffs: string[] = [];
  for (const c of commits) {
    diffs.push(`commit ${c.sha} — ${c.message} (${c.author}, ${c.date})\n${await commitDiff(args.repoFullName, c.sha)}`);
  }

  const call = await callNexus({
    step: 'diagnose',
    incidentId: args.incidentId,
    json: true,
    maxTokens: 900,
    system: SYSTEM,
    user: redact(
      `FAILURE\nstep: ${args.failedStep}\nerror: ${args.errorText}\n` +
      `console: ${args.consoleErrors.slice(0, 20).join('\n')}\n\n` +
      `FILES (${files.length})\n${files.join('\n')}\n\n` +
      `RECENT COMMITS\n${diffs.join('\n\n').slice(0, 20_000)}`,
    ),
  });
  await recordCall(call, { incidentId: args.incidentId });

  const parsed = JSON.parse(call.text) as Partial<Diagnosis>;
  if (!parsed.cause || typeof parsed.fixable !== 'boolean') {
    throw new Error(`Diagnosis returned an unusable answer: ${call.text.slice(0, 300)}`);
  }

  // Only paths that really exist, so the patch step cannot invent a file.
  const suspects = (parsed.suspectFiles ?? []).filter((p) => files.includes(p));
  if (parsed.fixable && suspects.length === 0) {
    throw new Error(`Diagnosis named no existing file: ${JSON.stringify(parsed.suspectFiles)}`);
  }

  const suspectFiles = suspects.slice(0, 3);

  // The first pass only ever saw paths and diffs, never whole files, so it
  // can name a field or function that does not exist. Read what it pointed
  // at and make it answer again against the real thing.
  const grounded = parsed.fixable && suspectFiles.length > 0
    ? await confirmCause({
        incidentId: args.incidentId,
        failedStep: args.failedStep,
        errorText: args.errorText,
        proposedCause: parsed.cause,
        sources: await loadSuspectSources(args.repoFullName, suspectFiles),
      })
    : { cause: parsed.cause, grounded: true as const };

  if (!grounded.grounded) {
    return {
      cause: grounded.cause,
      suspectFiles,
      suspectCommitSha: parsed.suspectCommitSha ?? undefined,
      fixable: false,
      reasonIfNot: grounded.cause,
    };
  }

  return {
    cause: grounded.cause,
    suspectFiles,
    suspectCommitSha: parsed.suspectCommitSha ?? undefined,
    fixable: parsed.fixable,
    reasonIfNot: parsed.reasonIfNot,
  };
}

const CONFIRM_SYSTEM = `You are checking whether a proposed cause is true of real code.
You get the failure, a proposed cause, and the full text of the suspect files.
Answer in JSON only:
{ "grounded": true, "cause": "one sentence, technical" }
or
{ "grounded": false, "cause": "what the evidence does not support" }

Rules:
- Set grounded true only if every claim in the proposed cause is visible in
  the files you were given. Check names character for character: a field,
  function or import that is not in the text does not exist.
- If the proposed cause is nearly right, correct it and keep grounded true.
- If the files do not show any fault that explains the failure, set grounded
  false. Saying you cannot find it is a correct answer. Never invent a cause.`;

/** Second pass: the cause has to survive contact with the real files. */
async function confirmCause(args: {
  incidentId: string;
  failedStep: string;
  errorText: string;
  proposedCause: string;
  sources: Record<string, string>;
}): Promise<{ cause: string; grounded: boolean }> {
  const sources = Object.entries(args.sources)
    .map(([path, text]) => `=== ${path} ===\n${text}`)
    .join('\n\n');

  const call = await callNexus({
    step: 'diagnose',
    incidentId: args.incidentId,
    json: true,
    maxTokens: 900,
    system: CONFIRM_SYSTEM,
    user: redact(
      `FAILURE\nstep: ${args.failedStep}\nerror: ${args.errorText}\n\n` +
      `PROPOSED CAUSE\n${args.proposedCause}\n\nFILES\n${sources}`,
    ),
  });
  await recordCall(call, { incidentId: args.incidentId });

  const parsed = JSON.parse(call.text) as { grounded?: boolean; cause?: string };
  if (typeof parsed.grounded !== 'boolean' || !parsed.cause) {
    throw new Error(`Confirmation returned an unusable answer: ${call.text.slice(0, 300)}`);
  }
  return { cause: parsed.cause, grounded: parsed.grounded };
}

export async function loadSuspectSources(
  repoFullName: string,
  paths: string[],
): Promise<Record<string, string>> {
  const out: Record<string, string> = {};
  for (const p of paths) out[p] = await readFile(repoFullName, p);
  return out;
}
