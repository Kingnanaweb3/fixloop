import { readFile } from 'node:fs/promises';
import { join } from 'node:path';

/**
 * Replay mode. Nexus access is pending, so the four AI steps read a recorded
 * answer from disk instead of calling the API. The rest of the loop — gate,
 * GitHub, Vercel, email, undo — runs for real against it.
 *
 * Record mode writes these same files from live calls, so when access opens
 * the fixtures become real captures rather than anything hand-written.
 *
 * fixtures/nexus/<scenario>/<step>.json
 */
export type Fixture = {
  servedModel: string;
  latencyMs: number;
  promptTokens: number;
  cachedTokens: number;
  completionTokens: number;
  text: string;
  /** Set by record mode. Absent means a human wrote this fixture by hand. */
  recordedAt?: string;
};

export function fixturePath(scenario: string, step: string): string {
  return join(process.cwd(), 'fixtures', 'nexus', scenario, `${step}.json`);
}

export async function loadFixture(scenario: string, step: string): Promise<Fixture> {
  const path = fixturePath(scenario, step);
  let raw: string;
  try {
    raw = await readFile(path, 'utf8');
  } catch {
    throw new Error(
      `Replay mode is on but there is no fixture at ${path}. ` +
      `Record one with NEXUS_MODE=record, or write it by hand.`,
    );
  }
  const f = JSON.parse(raw) as Partial<Fixture>;
  if (!f.text || !f.servedModel) {
    throw new Error(`Fixture ${path} needs at least "text" and "servedModel".`);
  }
  return {
    servedModel: f.servedModel,
    latencyMs: f.latencyMs ?? 0,
    promptTokens: f.promptTokens ?? 0,
    cachedTokens: f.cachedTokens ?? 0,
    completionTokens: f.completionTokens ?? 0,
    text: f.text,
    recordedAt: f.recordedAt,
  };
}
