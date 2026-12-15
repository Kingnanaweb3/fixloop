import { callNexus, recordCall } from '@/lib/nexus';
import { redact } from '@/lib/secrets';
import type { Triage } from '../types';

const SYSTEM = `You sort website failures. Answer in JSON only.
Decide whether checkout is really broken and what kind of break it is.
kind must be one of: code, infra, payment_provider, bot_block, unknown.
- code: the site's own code is wrong (crash, bad import, wrong field, layout hides a button)
- infra: the host or database is down
- payment_provider: the payment service is down or rejecting
- bot_block: a captcha, bot wall or login blocked the checker, the shop is probably fine
- unknown: not enough signal
summary is ONE short sentence a non-technical shop owner understands.
Set reallyBroken false for a one-off timeout or blip with no error.`;

export async function triage(args: {
  incidentId: string;
  failedStep: string;
  errorText: string;
  consoleErrors: string[];
  recentFailures: number;
}): Promise<Triage> {
  const call = await callNexus({
    step: 'triage',
    incidentId: args.incidentId,
    json: true,
    maxTokens: 400,
    system: SYSTEM,
    user: redact(JSON.stringify({
      failedStep: args.failedStep,
      errorText: args.errorText,
      consoleErrors: args.consoleErrors.slice(0, 20),
      consecutiveFailedChecks: args.recentFailures,
    }, null, 2)),
  });
  await recordCall(call, { incidentId: args.incidentId });

  const parsed = JSON.parse(call.text) as Partial<Triage>;
  if (typeof parsed.reallyBroken !== 'boolean' || !parsed.kind || !parsed.summary) {
    throw new Error(`Triage returned an unusable answer: ${call.text.slice(0, 300)}`);
  }
  return {
    reallyBroken: parsed.reallyBroken,
    kind: parsed.kind,
    summary: parsed.summary,
    whoIsDown: parsed.whoIsDown,
    confidence: typeof parsed.confidence === 'number' ? parsed.confidence : 0.5,
  };
}
