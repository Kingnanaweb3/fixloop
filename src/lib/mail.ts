import { createHmac, timingSafeEqual } from 'node:crypto';
import { Resend } from 'resend';
import { env } from './env';

let resend: Resend | undefined;
function mailer(): Resend {
  if (!resend) resend = new Resend(env.resendKey);
  return resend;
}

/** Signs the approve/undo links so only our own emails can act. */
export function signAction(fixAttemptId: string, action: 'approve' | 'rollback'): string {
  return createHmac('sha256', env.approvalSecret)
    .update(`${fixAttemptId}:${action}`)
    .digest('hex');
}

export function verifyAction(fixAttemptId: string, action: string, token: string): boolean {
  if (action !== 'approve' && action !== 'rollback') return false;
  const expected = Buffer.from(signAction(fixAttemptId, action), 'utf8');
  const given = Buffer.from(token, 'utf8');
  if (expected.length !== given.length) return false;
  return timingSafeEqual(expected, given);
}

export async function sendApprovalEmail(args: {
  to: string;
  siteName: string;
  whatBroke: string;      // one plain line
  whatTheFixDoes: string; // one plain line
  downForMinutes: number;
  ordersLost: number;
  costUsd: number;
  previewUrl: string;
  fixAttemptId: string;
}): Promise<void> {
  const approve = `${env.appUrl}/api/fixes/${args.fixAttemptId}/approve?t=${signAction(args.fixAttemptId, 'approve')}`;

  await mailer().emails.send({
    from: env.alertFrom,
    to: args.to,
    subject: `${args.siteName}: checkout is down — a fix is ready`,
    html: `
      <div style="font-family:Geist,Inter,system-ui,sans-serif;max-width:520px">
        <p style="font-size:18px;margin:0 0 4px"><strong>What broke:</strong> ${args.whatBroke}</p>
        <p style="font-size:18px;margin:0 0 16px"><strong>The fix:</strong> ${args.whatTheFixDoes}</p>
        <p style="color:#555;margin:0 0 20px">
          Down ${args.downForMinutes} min · about ${args.ordersLost} orders lost ·
          fix cost $${args.costUsd.toFixed(4)}
        </p>
        <p><a href="${approve}"
           style="background:#111;color:#fff;padding:14px 28px;border-radius:8px;
                  text-decoration:none;font-weight:600;display:inline-block">
           Approve and put it live</a></p>
        <p style="color:#555;font-size:14px">
          Tested on a preview first: <a href="${args.previewUrl}">see it working</a>.
          If checkout gets worse after this goes live, Fixloop puts the old version back.
        </p>
      </div>`,
  });
}

export async function sendNotFixableEmail(args: {
  to: string;
  siteName: string;
  whatBroke: string;
  whoIsDown: string;
  /**
   * 'external' means nothing in the shop's code can help: the host, database
   * or payment provider is down. 'setup' means Fixloop itself lacks the
   * access it needs, which is our problem and not the shop's. Saying the
   * first when we mean the second sends the owner hunting in the wrong place.
   */
  reason?: 'external' | 'setup';
}): Promise<void> {
  const isSetup = args.reason === 'setup';
  await mailer().emails.send({
    from: env.alertFrom,
    to: args.to,
    subject: isSetup
      ? `${args.siteName}: checkout is down — Fixloop needs access before it can fix it`
      : `${args.siteName}: checkout is down — not something code can fix`,
    html: `
      <div style="font-family:Geist,Inter,system-ui,sans-serif;max-width:520px">
        <p style="font-size:18px"><strong>What broke:</strong> ${args.whatBroke}</p>
        <p><strong>${isSetup ? 'What is stopping Fixloop' : 'Who is down'}:</strong> ${args.whoIsDown}</p>
        <p style="color:#555">${isSetup
          ? 'Fixloop knows the fix and can write it, but it cannot open a pull request ' +
            'until it has write access to the repository. Nothing on your shop has changed.'
          : 'Fixloop cannot fix this with a code change. It will keep checking and tell ' +
            'you the moment checkout works again.'}</p>
      </div>`,
  });
}
