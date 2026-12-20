import { NextResponse } from 'next/server';
import { findBranchPreview } from '@/lib/vercel';

export const runtime = 'nodejs';

/**
 * One non-blocking look for a branch's preview build. The runner polls this
 * instead of the app blocking on it, because waiting for a build inside a
 * request is what used to kill the function at 300 seconds.
 */
export async function GET(req: Request) {
  const branch = new URL(req.url).searchParams.get('branch');
  if (!branch) return NextResponse.json({ error: 'branch is required' }, { status: 400 });

  const found = await findBranchPreview(branch);
  if (!found) return NextResponse.json({ branch, state: 'none', url: null });
  return NextResponse.json({
    branch,
    state: found.readyState,
    url: found.readyState === 'READY' ? `https://${found.url}` : null,
  });
}
