import { NextResponse } from 'next/server';
import { z } from 'zod';
import { completeGate } from '@/fixloop/run';

export const runtime = 'nodejs';
export const maxDuration = 300;

const Body = z.object({
  fixAttemptId: z.string().uuid(),
  passed: z.boolean(),
  previewUrl: z.string().url().optional(),
  checks: z.array(z.object({
    name: z.enum(['preview_shopper', 'looks']),
    passed: z.boolean(),
    detail: z.string(),
  })),
});

/** The runner posts the gate checks that needed a real browser. */
export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  const parsed = Body.safeParse(await req.json());
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.flatten() }, { status: 400 });
  }
  const result = await completeGate({ incidentId: id, ...parsed.data });
  return NextResponse.json(result);
}
