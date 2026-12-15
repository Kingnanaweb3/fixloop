import { NextResponse } from 'next/server';
import { z } from 'zod';
import { errorFeed } from '@/fixloop/feed';

export const runtime = 'nodejs';

const Params = z.object({
  siteId: z.string().uuid().nullable(),
  limit: z.coerce.number().int().min(1).max(200).default(50),
});

/**
 * The error feed: every failed check, newest first, under the incident it
 * belongs to, with that incident's orders-lost counter.
 *   GET /api/feed?siteId=<uuid>&limit=50
 */
export async function GET(req: Request) {
  const sp = new URL(req.url).searchParams;
  const parsed = Params.safeParse({
    siteId: sp.get('siteId'),
    limit: sp.get('limit') ?? undefined,
  });
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.flatten() }, { status: 400 });
  }
  const items = await errorFeed({ siteId: parsed.data.siteId, limit: parsed.data.limit });
  return NextResponse.json({ items });
}
