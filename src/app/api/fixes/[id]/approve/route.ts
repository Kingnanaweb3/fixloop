import { NextResponse } from 'next/server';
import { verifyAction } from '@/lib/mail';
import { approveFix } from '@/fixloop/run';

export const runtime = 'nodejs';
export const maxDuration = 300;

/** The one-tap link in the owner's email. Signed, so only our mail can act. */
export async function GET(
  req: Request,
  ctx: { params: Promise<{ id: string }> },
) {
  const { id } = await ctx.params;
  const token = new URL(req.url).searchParams.get('t') ?? '';
  if (!verifyAction(id, 'approve', token)) {
    return new NextResponse('This approval link is not valid.', { status: 403 });
  }
  const result = await approveFix(id);
  return new NextResponse(
    `<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1">
     <div style="font-family:Geist,system-ui,sans-serif;padding:48px;max-width:420px">
       <h1 style="font-size:22px">Approved</h1><p>${result}</p>
     </div>`,
    { status: 200, headers: { 'content-type': 'text/html; charset=utf-8' } },
  );
}
