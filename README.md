# Fixloop — backend

Auto-Repair for Web Apps. Watches a live site, fixes what breaks, waits for
the owner's approval.

Built for the Fireworks Ultra-fast Buildathon, Dec 14–21 2026.

## The loop

| Step | Where | AI |
|---|---|---|
| Spot | `shopper/check.ts` | no |
| Confirm and sort | `src/fixloop/steps/triage.ts` | Rune |
| Find the cause | `src/fixloop/steps/diagnose.ts` | Nexus Auto |
| Write the change | `src/fixloop/steps/patch.ts` | Ultra-fast, named directly |
| Safety gate | `src/fixloop/steps/gate.ts` | **no — on purpose** |
| Explain | `src/fixloop/steps/explain.ts` | cheap open model |
| Approve, watch, undo | `src/fixloop/run.ts` | no |

Every AI call goes through `src/lib/nexus.ts`, which records the model Nexus
actually served, the tokens, the latency and the cost next to what the same
call would have cost on a top closed model. That table is the cost panel.

## The safety gate

No change reaches the live site unless all four pass, in cost order:

1. **Size** — within `MAX_CHANGED_LINES` / `MAX_CHANGED_FILES`, and only in
   files the diagnosis named.
2. **Preview build** — Vercel builds the branch on a private preview link.
3. **Preview shopper** — the same test shopper runs cart and checkout there.
4. **Looks** — preview screenshot against live, pixel by pixel, 2% tolerance.

Then a person taps Approve. After it goes live, Fixloop checks checkout again
and rolls back to the last working Vercel build if it got worse — once per
incident, then it waits for the owner.

## Running without Nexus access

The four AI steps read recorded answers instead of calling the API:

```bash
NEXUS_MODE=replay FIXLOOP_SCENARIO=demo-broken-import npm run dev
```

Everything else runs for real — the test shopper, the safety gate, the Vercel
preview and rollback, the GitHub PR, the approval email, the undo. When access
opens, `NEXUS_MODE=record` captures real answers into the same fixture files
and `live` uses the API directly. Nothing else changes.

A replayed call is marked `replayed: true` in `model_calls`, and
`GET /api/incidents/:id` returns `totals.live: false` when any call was
replayed — so a recorded figure can never reach the screen dressed as a
measured one.

## Source reaches the patch step unaltered

The patch model copies its anchor text out of what it was shown. If that text
had been redacted, the anchor would exist only in the redacted copy, match
nothing in the real file, and the fix would fail to apply with nothing saying
why. So the patch step's prompt is sent exactly as written (`verbatim: true`
in `callNexus`).

Secrets are still kept out of it, two ways: secret and settings files are
dropped by path before anything is read, and the prompt is scanned for shapes
that are a credential wherever they appear — a private key block, a JWT, an
AWS key id, a provider key, a bearer token, or one of Fixloop's own settings
values. A hit is a refusal naming the file, not a quiet rewrite. Every other
step is redacted as before.

## When a fix is never approved

An incident waiting on a person does not block the site forever. A passing
check closes it, because the break is over — the pull request stays open on
GitHub for the owner to merge or close, and nothing is merged on its own.
If no check passes either, `APPROVAL_TIMEOUT_HOURS` (default 6) applies: past
that, the incident is stopped with `stop_reason = 'approval_timeout'` and the
next failure opens a fresh one. Without this, an unapproved fix would swallow
every later break on that site in silence.

## Guardrails

- Secrets and settings files never reach a model (`src/lib/secrets.ts`):
  env files, keys, certificates, lockfiles and cloud settings are blocked by
  path, and a secret file in a commit diff keeps its name but never its
  contents. Text is redacted twice: where it is read, and again on the whole
  prompt inside `callNexus`, the one call path. Redaction covers the values
  of this app's own secret settings, known key shapes, private key blocks,
  JWTs, passwords in connection strings and secret-named literals. Error
  text is redacted before it is stored, so the feed never shows a key.
- `MAX_FIX_ATTEMPTS` tries per problem (same failing step and error shape),
  counted across incidents over 24 hours, then it stops and says what it
  found.
- Daily spend cap per site (`sites.daily_spend_cap_cents`), checked inside
  `callNexus` before every model call. Replayed calls cost nothing and do not
  count.
- A guard that stops the work marks the incident `gave_up` with a
  `stop_reason` (`daily_spend_cap` or `tries_used`) and emails the owner once.
- The test shopper stops before payment, so it never places a real order.
- Approval and undo links are HMAC-signed.

## Error feed and orders-lost counter

Every check the shopper reports is stored. A failed check joins the open
incident for that site, or opens one: one incident per break, until a
passing check resolves it. Further failures during a break are counted and
linked, and start no new AI work.

The orders-lost counter is the site's `orders_per_hour` times the minutes
since the first failure. It runs while the incident is open and freezes
when a passing check resolves it. A bot block counts nothing, since only our
checker was stopped.

## Watching a shop that has no hooks

`src/lib/journey.ts` lists, per element, the ways to find it: the site's
`data-testid` hook first, then what a buyer would look for (a button that
says "Add to cart", a link to /cart), then a last-resort selector. The
walk reports which one found each element, so a shop quietly running on
fallbacks is visible rather than assumed.

Verified against the demo shop both ways — with hooks, and with every
testid finder removed so the walk has only buyer-visible cues. Both pass,
and bugs 04, 05 and 09 still fail at the right step in both modes.

A site with its own recorded journey passes `JOURNEY_JSON`, merged over
these defaults; anything it does not mention keeps the default list.

## Registering a site

Nothing is watched until a site exists:

```bash
npm run seed -- --name "Night Market" --url https://your-shop.vercel.app \
  --repo Kingnanaweb3/night-market --owner you@example.com
```

It prints `SITE_ID=...` for the shopper. `POST /api/sites` does the same
over HTTP; registering the same URL twice updates it.

## Running the shopper on a schedule

`.github/workflows/shopper.yml` walks the shop every five minutes and can
be run by hand from the Actions tab for a demo. It needs four repository
secrets: `SITE_ID`, `SHOP_URL`, `FIXLOOP_URL`, and `JOURNEY_JSON` if the
shop needs its own journey. GitHub's scheduler is best effort and often
runs late — fine for a watcher, not the five minutes a paying customer
would be sold, which is why production belongs on a worker.

## Run it

```bash
cp .env.example .env            # fill in Nexus, GitHub, Vercel, Resend
npm install
npm run db:push                 # psql, creates the schema
npm run typecheck && npm test   # guards, no network needed
DATABASE_URL=... npm run test:db # feed, counter and guards against a real Postgres
npm run dev

# the test shopper, against the demo shop
SITE_ID=... SHOP_URL=... FIXLOOP_URL=http://localhost:3000 npm run shopper
```

## API

| Route | What |
|---|---|
| `POST /api/checks/report` | the shopper reports every run; a failure starts the loop |
| `GET /api/feed?siteId=&limit=` | error feed: failed checks, newest first, under their incident, with its orders-lost counter |
| `GET /api/incidents` | incident list for the dashboard, with each orders-lost counter |
| `GET /api/incidents/:id` | steps, models, timers and cost for the live fix screen |
| `GET /api/fixes/:id/approve?t=` | the one-tap link in the owner's email |
| `POST /api/fixes/:id/rollback?t=` | one-tap undo for a fix already live |

## Confirm before the video

- Exact Nexus base URL and whether Auto can select Ultra-fast, or the patch
  step must keep naming DeepSeek V4.1 Flash itself.
- Every rate in `src/lib/prices.ts` — `PLACEHOLDER_RATES` is still `true`,
  and a wrong rate is a wrong claim on screen.
