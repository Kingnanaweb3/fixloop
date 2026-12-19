// Checks the parts that need no network: the guards that decide whether a
// change is allowed anywhere near a live site.
import assert from 'node:assert/strict';
import { isSecretPath, redact } from '../src/lib/secrets';
import { changedLines, renderDiff } from '../src/fixloop/steps/patch';
import { costUsd, rateFor, BASELINE_RATE } from '../src/lib/prices';
import { ordersLost, minutesBetween } from '../src/lib/money';

process.env.APPROVAL_SECRET ??= 'test-secret';
const { signAction, verifyAction } = await import('../src/lib/mail');

// secrets never reach a model
for (const p of ['.env', 'apps/web/.env.local', 'keys/server.pem', 'src/secrets.json', '.git/config']) {
  assert.equal(isSecretPath(p), true, `should block ${p}`);
}
for (const p of ['src/app/cart/page.tsx', 'src/lib/price.ts', 'package.json']) {
  assert.equal(isSecretPath(p), false, `should allow ${p}`);
}
assert.match(redact('token sk-abcdefghijklmnop123'), /\[redacted-key\]/);
assert.match(redact('Authorization: Bearer abcdefghijklmnopqrst'), /Bearer \[redacted\]/);

// size accounting the gate relies on
const edits = [{ path: 'src/lib/price.ts', oldString: 'a\nb', newString: 'a\nc' }];
assert.equal(changedLines(edits), 4);
assert.match(renderDiff(edits), /^--- src\/lib\/price\.ts/);

// cost maths, and the savings number shown on screen
const cheap = rateFor('accounts/fireworks/models/glm-5p3-flash');
const c = costUsd(cheap, 1_000_000, 0, 0);
assert.equal(Number(c.toFixed(6)), cheap.in);
const cached = costUsd(cheap, 1_000_000, 1_000_000, 0);
assert.ok(cached < c, 'cached input must cost less than fresh input');
assert.ok(costUsd(BASELINE_RATE, 1000, 0, 1000) > costUsd(cheap, 1000, 0, 1000),
  'baseline must cost more than the open model, or the savings claim is backwards');

// signed approval links
const id = '11111111-2222-3333-4444-555555555555';
assert.equal(verifyAction(id, 'approve', signAction(id, 'approve')), true);
assert.equal(verifyAction(id, 'approve', signAction(id, 'rollback')), false);
assert.equal(verifyAction(id, 'approve', 'deadbeef'), false);
assert.equal(verifyAction('other-id', 'approve', signAction(id, 'approve')), false);

// orders-lost estimate
assert.equal(ordersLost(12, 30), 6);
assert.equal(minutesBetween(new Date('2026-12-14T03:00:00Z'), new Date('2026-12-14T03:17:00Z')), 17);

console.log('smoke: all guards pass');

// replay fixtures: the shape the loop depends on
const { loadFixture } = await import('../src/lib/replay');
const t = await loadFixture('demo-broken-import', 'triage');
const triaged = JSON.parse(t.text) as { reallyBroken: boolean; kind: string; summary: string };
assert.equal(triaged.reallyBroken, true);
assert.equal(triaged.kind, 'code');
assert.ok(triaged.summary.length > 0);
const d = JSON.parse((await loadFixture('demo-broken-import', 'diagnose')).text) as
  { cause: string; suspectFiles: string[]; fixable: boolean };
assert.equal(d.fixable, true);
assert.ok(d.suspectFiles.length > 0);
const e = JSON.parse((await loadFixture('demo-broken-import', 'explain')).text) as
  { whatBroke: string; whatTheFixDoes: string };
assert.ok(e.whatBroke && e.whatTheFixDoes);
await assert.rejects(() => loadFixture('no-such-scenario', 'triage'),
  /no fixture/, 'a missing fixture must fail loudly, not return something empty');

console.log('smoke: replay fixtures pass');
