import { NextResponse } from 'next/server';
import { findBranchPreview } from '@/lib/vercel';
import { one } from '@/lib/db';

export const runtime = 'nodejs';

/**
 * One non-blocking look for a branch's preview build. The runner polls this
 * instead of the app blocking on it, because waiting for a build inside a
 * request is what used to kill the function at 300 seconds.
 */
export async function GET(req: Request) {
  const params = new URL(req.url).searchParams;
  const branch = params.get('branch');
  const siteId = params.get('siteId');
  if (!branch || !siteId) {
    return NextResponse.json({ error: 'branch and siteId are required' }, { status: 400 });
  }

  // The shop is its own Vercel project, not Fixloop's.
  const site = await one<{ vercel_project_id: string | null }>(
    `select vercel_project_id from sites where id = $1`, [siteId],
  );
  const found = await findBranchPreview(branch, site.vercel_project_id ?? undefined);
  if (!found) return NextResponse.json({ branch, state: 'none', url: null });
  return NextResponse.json({
    branch,
    state: found.readyState,
    url: found.readyState === 'READY' ? `https://${found.url}` : null,
  });
}
