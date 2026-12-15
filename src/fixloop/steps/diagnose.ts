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

  return {
    cause: parsed.cause,
    suspectFiles: suspects.slice(0, 3),
    suspectCommitSha: parsed.suspectCommitSha ?? undefined,
    fixable: parsed.fixable,
    reasonIfNot: parsed.reasonIfNot,
  };
}

export async function loadSuspectSources(
  repoFullName: string,
  paths: string[],
): Promise<Record<string, string>> {
  const out: Record<string, string> = {};
  for (const p of paths) out[p] = await readFile(repoFullName, p);
  return out;
}
