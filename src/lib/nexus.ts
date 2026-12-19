import OpenAI from 'openai';
import { env } from './env';
import { query } from './db';
import { BASELINE_RATE, RATES, costUsd, normalizeModelId, rateFor } from './prices';
import { loadFixture, fixturePath, type Fixture } from './replay';
import { assertUnderDailyCap } from './guards';
import { assertNoSecrets, redact } from './secrets';
import { mkdir, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';

export type Step = 'triage' | 'diagnose' | 'patch' | 'explain';

let client: OpenAI | undefined;
function nexus(): OpenAI {
  if (!client) {
    client = new OpenAI({ apiKey: env.nexusKey, baseURL: env.nexusBaseUrl });
  }
  return client;
}

export type CallResult = {
  text: string;
  servedModel: string;
  requestedModel: string;
  step: Step;
  promptTokens: number;
  cachedTokens: number;
  completionTokens: number;
  latencyMs: number;
  costUsd: number;
  baselineUsd: number;
  /** True when this came off disk, not from Nexus. Never shown as a real cost. */
  replayed: boolean;
};

export type CallOpts = {
  step: Step;
  /** Required: the daily spend cap is checked against this incident's site. */
  incidentId: string;
  /**
   * The prompt carries source the model must quote back character for
   * character (the patch step). Its text is sent UNALTERED: redacting it
   * would give the model anchors that match nothing in the real file. The
   * secrets check becomes a refusal instead — see assertNoSecrets.
   */
  verbatim?: boolean;
  system: string;
  user: string;
  maxTokens?: number;
  temperature?: number;
  /** Set when a step must name its own model instead of the env default. */
  model?: string;
  json?: boolean;
};

/** Price whatever model was actually served; refuse to guess a rate. */
function priceCall(
  opts: { step: Step; requestedModel: string; servedModel: string; text: string;
          promptTokens: number; cachedTokens: number; completionTokens: number;
          latencyMs: number; replayed: boolean },
): CallResult {
  const priced = RATES[normalizeModelId(opts.servedModel)]
    ? opts.servedModel : opts.requestedModel;
  const rate = rateFor(priced);
  return {
    text: opts.text,
    servedModel: opts.servedModel,
    requestedModel: opts.requestedModel,
    step: opts.step,
    promptTokens: opts.promptTokens,
    cachedTokens: opts.cachedTokens,
    completionTokens: opts.completionTokens,
    latencyMs: opts.latencyMs,
    costUsd: costUsd(rate, opts.promptTokens, opts.cachedTokens, opts.completionTokens),
    baselineUsd: costUsd(BASELINE_RATE, opts.promptTokens, opts.cachedTokens, opts.completionTokens),
    replayed: opts.replayed,
  };
}

/**
 * One AI step, through Nexus. Records what Nexus actually served so the
 * routing panel shows real picks, not our guesses.
 */
export async function callNexus(opts: CallOpts): Promise<CallResult> {
  const requestedModel = opts.model ?? env.models[opts.step];

  // The secrets gate, at the one call path so no step can forget it.
  // A verbatim prompt is never altered: it is refused if it carries a real
  // credential, and otherwise sent exactly as written.
  const system = redact(opts.system);
  let user: string;
  if (opts.verbatim) {
    assertNoSecrets(`the ${opts.step} step's source`, opts.user);
    user = opts.user;
  } else {
    user = redact(opts.user);
  }

  if (env.nexusMode === 'replay') {
    const f = await loadFixture(env.scenario, opts.step);
    console.warn(`[nexus] REPLAY ${opts.step} from fixture (${env.scenario}) — not a live call`);
    return priceCall({ ...f, step: opts.step, requestedModel, replayed: true });
  }

  // Only a live call spends money, so the budget is checked here rather than
  // above: replay mode needs no database round trip per step.
  await assertUnderDailyCap(opts.incidentId);

  const started = Date.now();

  const res = await nexus().chat.completions.create({
    model: requestedModel,
    temperature: opts.temperature ?? 0,
    max_tokens: opts.maxTokens ?? 2048,
    ...(opts.json ? { response_format: { type: 'json_object' as const } } : {}),
    messages: [
      { role: 'system', content: system },
      { role: 'user', content: user },
    ],
  });

  const latencyMs = Date.now() - started;
  const choice = res.choices[0];
  const text = choice?.message?.content;
  if (!text) {
    // A reasoning model can spend the whole budget thinking and return an
    // empty content field. Say which it was, so this is never a guess again.
    const reasoning = (choice?.message as { reasoning_content?: string } | undefined)?.reasoning_content;
    const detail = [
      `finish_reason=${choice?.finish_reason ?? 'none'}`,
      `completion_tokens=${res.usage?.completion_tokens ?? 0}`,
      `reasoning_chars=${reasoning?.length ?? 0}`,
    ].join(' ');
    throw new Error(
      `Nexus returned no content for step "${opts.step}" (model ${requestedModel}): ${detail}`,
    );
  }

  // Nexus Auto resolves "auto" to a real model and reports it back on the
  // response. Keep that, it is the proof the routing panel shows.
  const servedModel = res.model || requestedModel;
  const usage = res.usage;
  const promptTokens = usage?.prompt_tokens ?? 0;
  const completionTokens = usage?.completion_tokens ?? 0;
  const cachedTokens = usage?.prompt_tokens_details?.cached_tokens ?? 0;

  if (env.nexusMode === 'record') {
    const fixture: Fixture = {
      servedModel, latencyMs, promptTokens, cachedTokens, completionTokens, text,
      recordedAt: new Date().toISOString(),
    };
    const path = fixturePath(env.scenario, opts.step);
    await mkdir(dirname(path), { recursive: true });
    await writeFile(path, JSON.stringify(fixture, null, 2) + '\n', 'utf8');
    console.warn(`[nexus] recorded ${opts.step} -> ${path}`);
  }

  return priceCall({
    text, servedModel, requestedModel, step: opts.step,
    promptTokens, cachedTokens, completionTokens, latencyMs, replayed: false,
  });
}

export async function recordCall(
  call: CallResult,
  ids: { incidentId: string; fixAttemptId?: string },
): Promise<void> {
  await query(
    `insert into model_calls
       (fix_attempt_id, incident_id, step, requested_model, served_model,
        prompt_tokens, cached_tokens, completion_tokens, latency_ms,
        cost_usd, baseline_usd, replayed)
     values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)`,
    [
      ids.fixAttemptId ?? null, ids.incidentId, call.step,
      call.requestedModel, call.servedModel,
      call.promptTokens, call.cachedTokens, call.completionTokens,
      call.latencyMs, call.costUsd, call.baselineUsd, call.replayed,
    ],
  );
}

// The daily spend guard lives in guards.ts and runs inside callNexus.
export { spentTodayCents } from './guards';
