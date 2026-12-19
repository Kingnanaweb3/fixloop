import { callNexus, recordCall } from '@/lib/nexus';
import { redact } from '@/lib/secrets';

const SYSTEM = `You write two lines for a shop owner who does not code.
Answer in JSON only: { "whatBroke": "...", "whatTheFixDoes": "..." }
Each line is one short sentence, plain words, no jargon, no file names, no
code. Say what the shopper saw and what changes for them. Never promise
anything the change does not do.`;

export async function explainToOwner(args: {
  incidentId: string;
  fixAttemptId: string;
  cause: string;
  patchNote: string;
  failedStep: string;
}): Promise<{ whatBroke: string; whatTheFixDoes: string }> {
  const call = await callNexus({
    step: 'explain',
    incidentId: args.incidentId,
    json: true,
    maxTokens: 250,
    system: SYSTEM,
    user: redact(
      `failed step: ${args.failedStep}\ncause: ${args.cause}\nthe change: ${args.patchNote}`,
    ),
  });
  await recordCall(call, { incidentId: args.incidentId, fixAttemptId: args.fixAttemptId });

  const parsed = JSON.parse(call.text) as { whatBroke?: string; whatTheFixDoes?: string };
  if (!parsed.whatBroke || !parsed.whatTheFixDoes) {
    throw new Error(`Explain returned an unusable answer: ${call.text.slice(0, 200)}`);
  }
  return { whatBroke: parsed.whatBroke, whatTheFixDoes: parsed.whatTheFixDoes };
}
