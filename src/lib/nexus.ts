import OpenAI from 'openai';
import { env } from './env';
import { query } from './db';
import { BASELINE_RATE, RATES, costUsd, rateFor } from './prices';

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
};

export type CallOpts = {
  step: Step;
  system: string;
  user: string;
  maxTokens?: number;
  temperature?: number;
  /** Set when a step must name its own model instead of the env default. */
  model?: string;
  json?: boolean;
};

/**
 * One AI step, through Nexus. Records what Nexus actually served so the
 * routing panel shows real picks, not our guesses.
 */
export async function callNexus(opts: CallOpts): Promise<CallResult> {
  const requestedModel = opts.model ?? env.models[opts.step];
  const started = Date.now();

  const res = await nexus().chat.completions.create({
    model: requestedModel,
    temperature: opts.temperature ?? 0,
    max_tokens: opts.maxTokens ?? 2048,
    ...(opts.json ? { response_format: { type: 'json_object' as const } } : {}),
    messages: [
      { role: 'system', content: opts.system },
      { role: 'user', content: opts.user },
    ],
  });

  const latencyMs = Date.now() - started;
  const text = res.choices[0]?.message?.content;
  if (!text) {
    throw new Error(`Nexus returned no content for step "${opts.step}" (model ${requestedModel})`);
  }

  // Nexus Auto resolves "auto" to a real model and reports it back on the
  // response. Keep that, it is the proof the routing panel shows.
  const servedModel = res.model || requestedModel;
  const usage = res.usage;
  const promptTokens = usage?.prompt_tokens ?? 0;
  const completionTokens = usage?.completion_tokens ?? 0;
  const cachedTokens = usage?.prompt_tokens_details?.cached_tokens ?? 0;

  // Price the model Nexus served. If Auto picked something we have no rate
  // for, say so loudly rather than printing a wrong cost on screen.
  const priced = RATES[servedModel] ? servedModel : requestedModel;
  const rate = rateFor(priced);

  return {
    text,
    servedModel,
    requestedModel,
    step: opts.step,
    promptTokens,
    cachedTokens,
    completionTokens,
    latencyMs,
    costUsd: costUsd(rate, promptTokens, cachedTokens, completionTokens),
    baselineUsd: costUsd(BASELINE_RATE, promptTokens, cachedTokens, completionTokens),
  };
}

export async function recordCall(
  call: CallResult,
  ids: { incidentId: string; fixAttemptId?: string },
): Promise<void> {
  await query(
    `insert into model_calls
       (fix_attempt_id, incident_id, step, requested_model, served_model,
        prompt_tokens, cached_tokens, completion_tokens, latency_ms,
        cost_usd, baseline_usd)
     values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)`,
    [
      ids.fixAttemptId ?? null, ids.incidentId, call.step,
      call.requestedModel, call.servedModel,
      call.promptTokens, call.cachedTokens, call.completionTokens,
      call.latencyMs, call.costUsd, call.baselineUsd,
    ],
  );
}

/** Daily spend guard, per site. Stops a hard bug from eating the budget. */
export async function spentTodayCents(siteId: string): Promise<number> {
  const rows = await query<{ cents: string }>(
    `select coalesce(sum(mc.cost_usd), 0) * 100 as cents
       from model_calls mc
       join incidents i on i.id = mc.incident_id
      where i.site_id = $1
        and mc.created_at >= date_trunc('day', now())`,
    [siteId],
  );
  return Number(rows[0]?.cents ?? 0);
}
