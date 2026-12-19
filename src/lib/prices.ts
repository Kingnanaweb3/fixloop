// Per-million-token rates in USD, taken from fireworks.ai/pricing on
// 19 Dec 2026, Standard tier except where a name says ultrafast.
// Keyed by the SHORT name Fireworks returns in `model` on a response —
// not the full accounts/... path you send.
export type Rate = { in: number; cachedIn: number; out: number };

export const RATES: Record<string, Rate> = {
  // Ultra-fast rates (what Nexus Auto picks for the patch step)
  'deepseek-v4p1-flash-1214-ultrafast': { in: 0.375, cachedIn: 0.0075, out: 1.5 },
  'deepseek-v4p1-flash-1017-ultrafast': { in: 1.2, cachedIn: 0.024, out: 4.8 },
  'kimi-k3p1-pro-ultrafast': { in: 5.0, cachedIn: 0.5, out: 25.0 },

  // Standard tier
  'deepseek-v4p1-flash': { in: 0.3, cachedIn: 0.006, out: 1.2 },
  'deepseek-v4p1-flash-1214': { in: 0.15, cachedIn: 0.003, out: 0.6 },
  'deepseek-v4p1-flash-1017': { in: 0.3, cachedIn: 0.006, out: 1.2 },
  'glm-5p3-flash': { in: 0.15, cachedIn: 0.03, out: 0.5 },
  'glm-5p3': { in: 1.4, cachedIn: 0.26, out: 4.4 },
  'kimi-k3': { in: 3.0, cachedIn: 0.3, out: 15.0 },
  'gpt-oss-120b': { in: 0.15, cachedIn: 0.015, out: 0.6 },
};

/**
 * What the same call would cost on the most expensive model Fireworks
 * lists, so the saving is checkable against one public price page rather
 * than a figure we assert. Swap this for a closed model's rate only with
 * that provider's current published price in hand.
 */
export const BASELINE_MODEL = 'kimi-k3p1-pro-ultrafast';
export const BASELINE_RATE: Rate = { in: 5.0, cachedIn: 0.5, out: 25.0 };

/** Responses name the model short; requests name it by its full path. */
export function normalizeModelId(model: string): string {
  return model
    .replace(/^accounts\/[^/]+\/(models|routers)\//, '')
    .replace(/^firerouter\//, '');
}

export function rateFor(model: string): Rate {
  const r = RATES[normalizeModelId(model)];
  if (!r) {
    throw new Error(
      `No price on file for model "${model}". Add it to src/lib/prices.ts ` +
      `from fireworks.ai/pricing rather than guessing — a wrong rate is a ` +
      `wrong number on the cost panel.`,
    );
  }
  return r;
}

export function costUsd(rate: Rate, prompt: number, cached: number, completion: number): number {
  const fresh = Math.max(prompt - cached, 0);
  return (
    (fresh / 1e6) * rate.in +
    (cached / 1e6) * rate.cachedIn +
    (completion / 1e6) * rate.out
  );
}
