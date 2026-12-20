import { env } from './env';

const API = 'https://api.vercel.com';

async function vercel<T>(path: string, init: RequestInit = {}): Promise<T> {
  const team = env.vercelTeamId ? `${path.includes('?') ? '&' : '?'}teamId=${env.vercelTeamId}` : '';
  const res = await fetch(`${API}${path}${team}`, {
    ...init,
    headers: {
      Authorization: `Bearer ${env.vercelToken}`,
      'Content-Type': 'application/json',
      ...(init.headers ?? {}),
    },
  });
  if (!res.ok) {
    throw new Error(`Vercel ${init.method ?? 'GET'} ${path} failed: ${res.status} ${await res.text()}`);
  }
  return (await res.json()) as T;
}

export type Deployment = {
  uid: string;
  url: string;
  readyState: 'QUEUED' | 'BUILDING' | 'READY' | 'ERROR' | 'CANCELED';
  target: 'production' | 'preview' | null;
  createdAt: number;
  meta?: Record<string, string>;
};

export async function listDeployments(limit = 20): Promise<Deployment[]> {
  const res = await vercel<{ deployments: Deployment[] }>(
    `/v6/deployments?projectId=${env.vercelProjectId}&limit=${limit}`,
  );
  return res.deployments;
}

/** One look for a branch's preview build. Returns undefined if there is none yet. */
export async function findBranchPreview(branch: string): Promise<Deployment | undefined> {
  const all = await listDeployments(20);
  return all.find(
    (d) => d.target !== 'production' && d.meta?.['githubCommitRef'] === branch,
  );
}

/** The preview build for a branch, once Vercel has finished it. */
export async function waitForBranchPreview(
  branch: string,
  timeoutMs = 300_000,
): Promise<Deployment> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const all = await listDeployments(20);
    // Vercel reports a branch deployment with target null, not 'preview', so
    // asking for 'preview' never matched and the gate failed on previews that
    // were sitting there built and ready. Anything on this branch that is not
    // production is the preview we asked for.
    const match = all.find(
      (d) => d.target !== 'production' && d.meta?.['githubCommitRef'] === branch,
    );
    if (match?.readyState === 'READY') return match;
    if (match?.readyState === 'ERROR') {
      throw new Error(`Preview build for "${branch}" failed on Vercel (${match.uid})`);
    }
    await new Promise((r) => setTimeout(r, 5_000));
  }
  throw new Error(`No ready preview for "${branch}" within ${timeoutMs / 1000}s`);
}

export async function lastGoodProduction(): Promise<Deployment> {
  const all = await listDeployments(40);
  const good = all.find((d) => d.target === 'production' && d.readyState === 'READY');
  if (!good) throw new Error('No ready production deployment to roll back to');
  return good;
}

/** Roll production back to a known-good build. Seconds, no new code. */
export async function rollbackTo(deploymentId: string): Promise<void> {
  await vercel(`/v9/projects/${env.vercelProjectId}/rollback/${deploymentId}`, { method: 'POST' });
}
