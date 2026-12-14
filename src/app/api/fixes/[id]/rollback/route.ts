import { NextResponse } from 'next/server';
import { one } from '@/lib/db';
import { verifyAction } from '@/lib/mail';
import { lastGoodProduction, rollbackTo } from '@/lib/vercel';
import { query } from '@/lib/db';

export const runtime = 'nodejs';

/** One-tap undo for a fix that already shipped. */
export async function POST(
  req: Request,
  ctx: { params: Promise<{ id: string }> },
) {
  const { id } = await ctx.params;
  const token = new URL(req.url).searchParams.get('t') ?? '';
  if (!verifyAction(id, 'rollback', token)) {
    return NextResponse.json({ error: 'invalid token' }, { status: 403 });
  }

  const fix = await one<{ id: string; incident_id: string; status: string }>(
    `select * from fix_attempts where id=$1`, [id],
  );
  if (fix.status !== 'live') {
    return NextResponse.json({ error: `this fix is "${fix.status}", not live` }, { status: 409 });
  }

  const target = await lastGoodProduction();
  await rollbackTo(target.uid);
  await query(`update fix_attempts set status='rolled_back' where id=$1`, [id]);
  await query(`update incidents set status='gave_up' where id=$1`, [fix.incident_id]);
  return NextResponse.json({ rolledBackTo: target.uid, url: target.url });
}
