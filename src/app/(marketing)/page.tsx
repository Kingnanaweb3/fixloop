import Link from 'next/link';
import './marketing.css';

export const dynamic = 'force-static';

const STEPS = [
  { t: 'It notices', ai: null,
    d: 'A test shopper walks your shop every few minutes like a buyer — product, cart, checkout — and stops before payment. It never places an order.' },
  { t: 'It works out what kind of break', ai: 'GLM 5.3 Flash',
    d: 'A one-pass check: is checkout really down, and is this your code, your host, or your payment provider?' },
  { t: 'It finds the cause', ai: 'Nexus Auto',
    d: 'It reads the error and your last few commits. Most outages come from a recent change, so it looks there first.' },
  { t: 'It writes the fix', ai: 'Ultra-fast',
    d: 'The smallest change that fixes it, written at 485 tokens a second while you watch.' },
  { t: 'It checks its own work', ai: null,
    d: 'Four mechanical checks, no AI in any of them. A model does not get to decide its own change is safe.' },
  { t: 'It asks you', ai: 'GLM 5.3 Flash',
    d: 'One message, two plain sentences: what broke and what the fix does. One button.' },
  { t: 'You tap approve', ai: null,
    d: 'It merges, your host redeploys, and the shopper checks again. If checkout got worse, it puts the old version back.' },
];

const GATE = [
  { t: 'Small enough to read', d: 'Within a line limit, and only in the files the diagnosis pointed at. Nothing wanders.' },
  { t: 'It builds', d: 'Your host builds the change on a private preview link before anyone sees it.' },
  { t: 'Checkout works there', d: 'The same test shopper walks cart and checkout on that preview and has to pass.' },
  { t: 'It still looks right', d: 'The preview is compared to your live site pixel by pixel, so a fix cannot quietly break your layout.' },
];

export default function Landing() {
  return (
    <div className="m">
      <header className="m-hero">
        <nav className="m-nav">
          <span className="m-logo"><span className="m-logo-dot" aria-hidden="true" />Fixloop</span>
          <div className="m-nav-links">
            <a href="#how">How it works</a>
            <a href="#gate">The safety gate</a>
            <a href="#limits">What it cannot do</a>
          </div>
          <Link href="/dashboard" className="m-cta" style={{ height: 40, marginTop: 0, padding: '0 20px' }}>
            See it running
          </Link>
        </nav>

        <div className="m-hero-mid wrap">
          <h1>Your checkout breaks at <em>3am</em>. This fixes it before you wake up.</h1>
          <p className="m-hero-sub">
            Fixloop watches your shop like a buyer. When checkout stops working it finds the
            cause, writes the fix, tests it on a preview, and sends you one message with one
            button.
          </p>
          <Link href="/dashboard" className="m-cta">See it running</Link>
          <p className="m-cta-note">Nothing reaches your live site until you tap approve.</p>
        </div>

        <div className="m-shots">
          <div className="m-shot side">
            <img src="/shop.png" alt="A shop Fixloop watches" />
          </div>
          <div className="m-shot lead">
            <img src="/dashboard.png" alt="The Fixloop incident screen" />
          </div>
        </div>
      </header>

      <div className="m-strip wrap">
        <span>Works with GitHub</span>
        <span>Vercel</span>
        <span>Next.js</span>
        <span>Fireworks Nexus</span>
      </div>

      <section className="m-section wrap" id="how">
        <div className="m-head">
          <h2>Seven steps. Four of them think.</h2>
          <p>
            The thinking runs through Fireworks Nexus, which picks a model for each step.
            Everything that decides whether a change is safe is deliberately mechanical.
          </p>
        </div>
        <div className="m-steps">
          {STEPS.map((s, i) => (
            <article className="m-step" key={s.t}>
              <span className="m-step-n">{String(i + 1).padStart(2, '0')}</span>
              <div>
                <h3>{s.t}{s.ai && <span className="ai">{s.ai}</span>}</h3>
                <p>{s.d}</p>
              </div>
            </article>
          ))}
        </div>
      </section>

      <section className="m-section wrap" id="gate">
        <div className="m-card m-split">
          <div>
            <p className="m-eyebrow">The safety gate</p>
            <h2>A model does not get to mark its own homework.</h2>
            <p className="m-body">
              Every fix has to pass four checks before you are even asked. None of them
              involve AI. If any one fails, the change is thrown away and it tries again.
              After three tries it stops and tells you what it found.
            </p>
          </div>
          <div className="m-grid">
            {GATE.map((g, i) => (
              <div className={`m-tile ${i === 3 ? 'lime' : ''}`} key={g.t}>
                <h3>{g.t}</h3>
                <p>{g.d}</p>
              </div>
            ))}
          </div>
        </div>
      </section>

      <section className="m-section wrap">
        <div className="m-head">
          <h2>What it costs to fix something</h2>
          <p>Measured on this build, not estimated. Every model call is recorded with the model Nexus served, the tokens, the time and the cost.</p>
        </div>
        <div className="m-figs">
          <div className="m-fig">
            <span className="m-fig-n">485</span>
            <p>Tokens a second writing the fix on Ultra-fast, against 209 on Standard. Measured from Lagos.</p>
          </div>
          <div className="m-fig">
            <span className="m-fig-n">4</span>
            <p>Model calls in a fix: sort it, find the cause, write it, explain it.</p>
          </div>
          <div className="m-fig">
            <span className="m-fig-n">3</span>
            <p>Tries per problem. Then it stops rather than thrashing your repository.</p>
          </div>
          <div className="m-fig">
            <span className="m-fig-n">1</span>
            <p>Button. Approving is the only way a change reaches your live site.</p>
          </div>
        </div>
      </section>

      <section className="m-section wrap" id="limits">
        <div className="m-plain">
          <h2>What it cannot do</h2>
          <p style={{ marginTop: '1rem', color: 'rgba(234,243,238,0.72)', maxWidth: '54ch', lineHeight: 1.65 }}>
            Worth knowing before you trust it with a shop.
          </p>
          <ul>
            <li><span>—</span><span>It cannot fix your host being down, your database being down, or your payment provider rejecting cards. It tells you who is down and stops.</span></li>
            <li><span>—</span><span>It needs your code. A shop on Shopify or Wix can be watched, but there is nothing for Fixloop to change.</span></li>
            <li><span>—</span><span>It will not always get it right. Some breaks it misses, some fixes fail the gate. Both are reported rather than hidden.</span></li>
            <li><span>—</span><span>It never touches payment or customer data. It reads code and error logs, and the test shopper stops before paying.</span></li>
          </ul>
        </div>
      </section>

      <footer className="m-foot wrap">
        <span>Fixloop — built for the Fireworks Ultra-fast Buildathon, December 2026.</span>
        <Link href="/dashboard">See it running</Link>
      </footer>
    </div>
  );
}
