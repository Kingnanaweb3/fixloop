# Demo video script

Target 2 min 30 s. Record at 1440 wide. Two tabs open before you start:
the shop and the Fixloop dashboard. Terminal in a third window.

Say the numbers out loud only where they are on screen. Every figure here is
one we measured; do not round them up.

---

### 0:00 — 0:15 · The thing that pays you

**Screen:** Night Market, scroll the menu, add a jollof to the cart, open the
cart, click through to checkout. Stop on the payment form.

> "This is a late-night food shop. This is the only page on it that makes
> money. If this one page breaks, nobody tells you. You find out from the
> orders that never came."

### 0:15 — 0:30 · Break it

**Screen:** terminal, `node bugs/break.mjs 04`, then the push. Cut to the shop,
reload the cart. The total is gone.

> "I'm going to break it the way it really happens: one commit that looks fine
> and ships fine. The build passes. The total just stops rendering."

### 0:30 — 1:00 · It notices

**Screen:** run the shopper. Let the lines print. Cut to the dashboard as the
incident appears.

> "A test shopper walks the shop like a buyer every few minutes. Product, cart,
> checkout. It stops before payment, always — it never places an order."
>
> "It failed at the cart. One thing to notice: it walks a second time before it
> reports anything, because the first walk once caught a cold start and raised
> an incident on a shop that was fine."

### 1:00 — 1:40 · What Nexus did  ← the heart of it

**Screen:** the incident page, routing table visible.

> "Four model calls, and Nexus chose for each one. Triage went to GLM 5.3
> Flash. The first diagnosis to GLM 5.3. Writing the diff went to DeepSeek V4.1
> Flash on the Ultra-fast router — and I didn't name that router, Nexus Auto
> picked it."
>
> "Measured from Lagos: 485 tokens a second on Ultra-fast against 209 on
> Standard. The whole incident cost three tenths of a cent, against four and a
> half cents on the priciest model Fireworks lists. Fourteen times cheaper."

**Point at the cause text.**

> "And it found it: lineTotal multiplies price by line.quantity, but the type
> calls that field qty. Yesterday this step invented a cause — it only ever saw
> diffs, never the files. It now reads the files it accuses and has to confirm
> against them, and it's allowed to say it can't find it."

### 1:40 — 2:05 · It checks its own work

**Screen:** the diff, then the gate panel with four green rows.

> "Four checks before you're even asked. Small enough to read. It builds. The
> same shopper walks checkout on the preview. And the preview is compared to
> live pixel by pixel, so a fix can't quietly break your layout."
>
> "None of those four use AI. A model doesn't get to decide its own change is
> safe."

### 2:05 — 2:25 · One button

**Screen:** the email on your phone, tap Approve. Cut to the PR merging, Vercel
redeploying, the shopper passing, the incident going to resolved.

> "Two sentences and one button. I tap approve. It merges, the host redeploys,
> the shopper checks again — and if checkout had got worse it would put the old
> version back by itself, once, then wait for me."

### 2:25 — 2:40 · What it cannot do

**Screen:** the "What it cannot do" section of the landing page.

> "It can't fix your host or your payment provider. It needs your code. And it
> cannot see anything that only breaks after payment, because the shopper stops
> at the payment form — one of my ten planted bugs is exactly that, and it's a
> miss. I'd rather show you that than hide it."

---

## Before you hit record

- Shop is in its working state and the dashboard has no stale open incident.
- The approval email is already on the phone you'll film.
- Say "tokens a second", not "tokens per second". Don't say 1,200.
