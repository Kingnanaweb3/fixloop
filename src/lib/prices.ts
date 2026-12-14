// Per-million-token rates in USD. CONFIRM EVERY NUMBER against the Nexus
// dashboard on Dec 14 before the cost panel goes in the video — a wrong
// rate is a wrong claim on screen.
export type Rate = { in: number; cachedIn: number; out: number };

export const PLACEHOLDER_RATES = true; // flip to false once confirmed

export const RATES: Record<string, Rate> = {
  'accounts/fireworks/models/rune': { in: 0.05, cachedIn: 0.025, out: 0.1 },
  'accounts/fireworks/models/deepseek-v4p1-flash': { in: 0.3, cachedIn: 0.15, out: 0.6 },
  'accounts/fireworks/models/llama-v3p3-70b-instruct': { in: 0.9, cachedIn: 0.45, out: 0.9 },
};

/** What the same call would cost on a top closed model. Used for savings only. */
export const BASELINE_RATE: Rate = { in: 15, cachedIn: 1.5, out: 75 }; // Claude Opus class

export function rateFor(model: string): Rate {
  const r = RATES[model];
  if (!r) {
    throw new Error(
      `No price on file for model "${model}". Add it to src/lib/prices.ts ` +
      `from the Nexus dashboard rather than guessing.`,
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
