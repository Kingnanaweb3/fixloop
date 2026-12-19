// Pure checks for the error feed, the orders-lost counter and the guards
// added on Dec 15. No network, no database.
import assert from 'node:assert/strict';
import { isSecretPath, redact, safeDiffParts } from '../src/lib/secrets';
import { capAllows, normalizeError, problemKey, triesLeft } from '../src/lib/guards';
import { incidentOrdersLost } from '../src/lib/money';
import { ordersLostNow } from '../src/fixloop/incidents';
import { toFeedItem, type FeedRow } from '../src/fixloop/feed';

// ------------------------------------------------------------ secrets filter

for (const p of [
  'package-lock.json', 'apps/shop/yarn.lock', 'pnpm-lock.yaml', 'bun.lockb',
  '.envrc', '.dev.vars', '.npmrc', '.vercel/project.json', 'infra/prod.tfvars',
  'deploy/terraform.tfstate', '.ssh/id_ed25519', 'certs/app.jks', '.yarnrc.yml',
]) {
  assert.equal(isSecretPath(p), true, `should block ${p}`);
}
for (const p of ['src/app/checkout/page.tsx', 'src/lib/env.ts', 'README.md', 'vercel.json']) {
  assert.equal(isSecretPath(p), false, `should allow ${p}`);
}

const env = {
  GITHUB_TOKEN: 'tok_live_abcdefgh1234',
  NEXUS_API_KEY: 'nexus-key-zyxwvut987',
  DATABASE_URL: 'postgres://fix:pw@db.example:5432/fixloop',
  NODE_ENV: 'production',
  SHORT_TOKEN: 'abc',
};

// values of our own secret settings, wherever they turn up
const leaked = redact('auth failed for tok_live_abcdefgh1234 via nexus-key-zyxwvut987', env);
assert.ok(!leaked.includes('tok_live_abcdefgh1234') && !leaked.includes('nexus-key-zyxwvut987'), leaked);
assert.ok(!redact('connect postgres://fix:pw@db.example:5432/fixloop failed', env).includes('pw@'));
assert.equal(redact('NODE_ENV is production', env), 'NODE_ENV is production',
  'settings that are not secret stay readable');
assert.equal(redact('abc', env), 'abc', 'very short values are not treated as secrets');

// shapes, with no env help
assert.equal(redact('const apiKey = "hunter2hunter2";', {}), 'const apiKey = "[redacted]";');
assert.equal(redact('{"password": "s3cr3tpass"}', {}), '{"password": "[redacted]"}');
assert.equal(redact('STRIPE_SECRET_KEY=whsec_abcdef123', {}), 'STRIPE_SECRET_KEY=[redacted]');
assert.equal(redact('postgres://bob:pw123456@db:5432/x', {}), 'postgres://bob:[redacted]@db:5432/x');
assert.equal(redact('-----BEGIN RSA PRIVATE KEY-----\nMIIabc\n-----END RSA PRIVATE KEY-----', {}),
  '[redacted-private-key]');
assert.equal(redact('eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.dozjgNryP4J3jVmNHl0w5N_XgL0', {}),
  '[redacted-jwt]');
for (const k of ['re_abcdefghijklmnop', 'ghp_abcdefghijklmnopqrstuvwxyz12', 'fw_3ZLtYBk5Hc6abcdef',
  'sk_live_51Habcdefghijkl', 'github_pat_11ABCDEFG0123456789abcdef', 'AKIAABCDEFGHIJKLMNOP']) {
  assert.equal(redact(`x ${k} y`, {}), 'x [redacted-key] y', `should redact ${k}`);
}
// code that only reads a key by name must reach the model intact, or the
// patch step cannot match the file
for (const code of [
  'const key = process.env.STRIPE_SECRET_KEY;',
  'author = "Kingnana"',
  'function requestHandlerFunction() { return skeletonComponent; }',
  'const token = req.headers.authorization;',
]) {
  assert.equal(redact(code, {}), code, `should leave alone: ${code}`);
}

// a commit diff: secret files keep their name, never their contents
const parts = safeDiffParts([
  { filename: '.env.production', status: 'modified', additions: 1, deletions: 1,
    patch: '-STRIPE_KEY=old\n+STRIPE_KEY=sk_live_newnewnewnewnew' },
  { filename: 'src/app/cart/page.tsx', status: 'modified', additions: 1, deletions: 0, patch: '+ok' },
  { filename: 'logo.png', status: 'added', patch: 'Binary files differ' },
]);
assert.equal(parts.length, 2);
assert.match(parts[0] as string, /contents withheld/);
assert.ok(!(parts[0] as string).includes('STRIPE_KEY'), 'secret file contents must not appear');
assert.match(parts[1] as string, /\+ok/);

// ---------------------------------------------------------- 3 tries rule

// the same break with different request ids, line numbers and times
const a = problemKey('checkout', 'TypeError: cannot read total at checkout.tsx:41:7 (req 9f3a1c22e7)');
const b = problemKey('checkout', 'TypeError: cannot read total at checkout.tsx:44:2 (req 01bb9c8d4f)');
assert.equal(a, b, 'same problem must get the same key');
assert.notEqual(a, problemKey('cart', 'TypeError: cannot read total at checkout.tsx:41:7'),
  'a different failing step is a different problem');
assert.notEqual(a, problemKey('checkout', 'Pay button is hidden'),
  'a different error is a different problem');
assert.match(a, /^checkout:[0-9a-f]{16}$/);
assert.equal(normalizeError('GET https://shop.test/api/x 500 at 2026-12-15T03:00:00Z'),
  'get <url> <n> at <n>-<n>-<n>t<n>:<n>:<n>z');
assert.equal(triesLeft(0, 3), 3);
assert.equal(triesLeft(2, 3), 1);
assert.equal(triesLeft(3, 3), 0);
assert.equal(triesLeft(5, 3), 0, 'never negative');

// --------------------------------------------------------- daily spend cap

assert.equal(capAllows(0, 200), true);
assert.equal(capAllows(199.9, 200), true);
assert.equal(capAllows(200, 200), false, 'reaching the cap stops the next call');
assert.equal(capAllows(0, 0), false, 'a cap of 0 means no AI calls at all');

// ------------------------------------------------------ orders-lost counter

const opened = new Date('2026-12-15T03:00:00Z');
const at30 = new Date('2026-12-15T03:30:00Z');
assert.equal(incidentOrdersLost({ openedAt: opened, resolvedAt: null, kind: 'code' }, 12, at30), 6);
assert.equal(incidentOrdersLost({ openedAt: opened, resolvedAt: new Date('2026-12-15T03:10:00Z'), kind: 'code' },
  12, at30), 2, 'stops at resolution, not now');
assert.equal(incidentOrdersLost({ openedAt: opened, resolvedAt: null, kind: 'bot_block' }, 12, at30), 0,
  'a bot block is our checker being stopped, not shoppers');
assert.equal(incidentOrdersLost({ openedAt: opened, resolvedAt: null, kind: null }, 12, at30), 6,
  'counts before triage has sorted it');

assert.deepEqual(
  ordersLostNow({ opened_at: opened, resolved_at: null, kind: 'code', orders_lost_estimate: '0' }, 12, at30),
  { ordersLost: 6, counting: true },
);
assert.deepEqual(
  ordersLostNow({ opened_at: opened, resolved_at: new Date('2026-12-15T03:10:00Z'), kind: 'code',
    orders_lost_estimate: '2.0' }, 12, at30),
  { ordersLost: 2, counting: false },
  'a resolved incident shows the number frozen at resolution',
);

// --------------------------------------------------------------- error feed

const row: FeedRow = {
  check_id: '41', site_id: 's1', site_name: 'Night Market', target: 'production',
  target_url: 'https://night-market.test', failed_step: 'checkout',
  error_text: 'boom with re_abcdefghijklmnop', console_errors: ['a', 'b', 'c', 'd', 'e', 'f', 'Bearer abcdefghijklmnopqrstu'],
  duration_ms: 812, started_at: at30, incident_id: 'i1', incident_status: 'fixing',
  incident_kind: 'code', incident_summary: 'Checkout crashes', opened_at: opened,
  resolved_at: null, fail_count: 3, stop_reason: null, orders_lost_estimate: '0',
  orders_per_hour: '12',
};
const item = toFeedItem(row, at30);
assert.equal(item.checkId, 41);
assert.equal(item.errorText, 'boom with [redacted-key]', 'the feed never shows a key');
assert.equal(item.consoleErrors.length, 5, 'console errors are trimmed for the feed');
assert.equal(item.incident?.ordersLost, 6);
assert.equal(item.incident?.counting, true);
assert.equal(item.incident?.failCount, 3);
assert.equal(toFeedItem({ ...row, incident_id: null, incident_status: null, opened_at: null }, at30).incident,
  null, 'a failure not yet tied to an incident still shows');

console.log('guards: error feed, orders-lost counter, spend cap, 3 tries, secrets filter pass');
