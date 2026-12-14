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

## Guardrails

- Secrets and settings files never reach a model (`src/lib/secrets.ts`), and
  key-shaped strings in error logs are redacted.
- `MAX_FIX_ATTEMPTS` tries per incident, then it stops and says what it found.
- Daily spend cap per site, checked before the loop starts.
- The test shopper stops before payment, so it never places a real order.
- Approval and undo links are HMAC-signed.

## Run it

```bash
cp .env.example .env            # fill in Nexus, GitHub, Vercel, Resend
npm install
npm run db:push                 # psql, creates the schema
npm run typecheck && npm test   # guards, no network needed
npm run dev

# the test shopper, against the demo shop
SITE_ID=... SHOP_URL=... FIXLOOP_URL=http://localhost:3000 npm run shopper
```

## API

| Route | What |
|---|---|
| `POST /api/checks/report` | the shopper reports every run; a failure starts the loop |
| `GET /api/incidents` | incident list for the dashboard |
| `GET /api/incidents/:id` | steps, models, timers and cost for the live fix screen |
| `GET /api/fixes/:id/approve?t=` | the one-tap link in the owner's email |
| `POST /api/fixes/:id/rollback?t=` | one-tap undo for a fix already live |

## Confirm before the video

- Exact Nexus base URL and whether Auto can select Ultra-fast, or the patch
  step must keep naming DeepSeek V4.1 Flash itself.
- Every rate in `src/lib/prices.ts` — `PLACEHOLDER_RATES` is still `true`,
  and a wrong rate is a wrong claim on screen.
