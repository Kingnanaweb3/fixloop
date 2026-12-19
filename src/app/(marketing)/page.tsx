import Link from 'next/link';
import Motion from './Motion';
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

const FIGURES = [
  { n: '485', d: 'Tokens a second writing the fix on Ultra-fast, against 209 on Standard. Measured from Lagos.' },
  { n: '4', d: 'Model calls in a fix: sort it, find the cause, write it, explain it.' },
  { n: '3', d: 'Tries per problem. Then it stops rather than thrashing your repository.' },
  { n: '1', d: 'Button. Approving is the only way a change reaches your live site.' },
];

const LIMITS = [
  'It cannot fix your host being down, your database being down, or your payment provider rejecting cards. It tells you who is down and stops.',
  'It needs your code. A shop on Shopify or Wix can be watched, but there is nothing for Fixloop to change.',
  'It will not always get it right. Some breaks it misses, some fixes fail the gate. Both are reported rather than hidden.',
  'It never touches payment or customer data. It reads code and error logs, and the test shopper stops before paying.',
];

function Sparkle({ className }: { className: string }) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <path d="M12 0c.6 6.4 5 10.8 12 12-7 1.2-11.4 5.6-12 12-.6-6.4-5-10.8-12-12 7-1.2 11.4-5.6 12-12Z" fill="currentColor" />
    </svg>
  );
}

export default function Landing() {
  return (
    <div className="m">
      {/* Set before paint so nothing flashes in and then hides itself. */}
      <script dangerouslySetInnerHTML={{ __html: 'document.documentElement.setAttribute("data-js","1")' }} />
      <Motion />

      <header className="m-hero">
        <nav className="m-nav" data-rv="rise">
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

        {/* objects in the gutters, well clear of the text */}
        <svg className="m-float f1" data-p="0.14" data-rv="pop" viewBox="0 0 64 64" fill="none" aria-hidden="true">
          <defs>
            <linearGradient id="cubeTop" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0" stopColor="#e4fb8c" /><stop offset="1" stopColor="#ccf24e" />
            </linearGradient>
          </defs>
          <g style={{ filter: 'drop-shadow(0 8px 14px rgba(0,0,0,.35))' }}>
            <path d="M32 4 58 18 32 32 6 18 32 4Z" fill="url(#cubeTop)" />
            <path d="M6 18 32 32v28L6 46V18Z" fill="#17493a" />
            <path d="M58 18 32 32v28l26-14V18Z" fill="#0d3024" />
          </g>
        </svg>
        <Sparkle className="m-float f2" />
        <svg className="m-float f3" data-p="0.2" data-rv="pop" viewBox="0 0 64 64" fill="none" aria-hidden="true">
          <defs>
            <radialGradient id="tileG" cx="0.3" cy="0.2" r="1">
              <stop offset="0" stopColor="#f0ffb8" /><stop offset="1" stopColor="#b2d932" />
            </radialGradient>
          </defs>
          <g style={{ filter: 'drop-shadow(0 8px 16px rgba(0,0,0,.35))' }}>
            <rect x="6" y="6" width="52" height="52" rx="16" fill="url(#tileG)" />
            <path d="M20 33.5 28.5 42 45 24" stroke="#123a14" strokeWidth="6" strokeLinecap="round" strokeLinejoin="round" />
          </g>
        </svg>
        <svg className="m-float f4" data-p="0.1" data-rv="pop" viewBox="0 0 64 64" fill="none" aria-hidden="true">
          <g style={{ filter: 'drop-shadow(0 8px 14px rgba(0,0,0,.35))' }}>
            <ellipse cx="32" cy="42" rx="24" ry="9" fill="#1d5540" />
            <rect x="8" y="24" width="48" height="18" fill="#1d5540" />
            <ellipse cx="32" cy="24" rx="24" ry="9" fill="#6aa882" />
            <ellipse cx="32" cy="24" rx="15" ry="5.5" fill="#2f7458" />
          </g>
        </svg>

        <div className="m-hero-mid wrap">
          <h1 data-rv="rise"><em>Fix agents</em><br />for your website</h1>
          <p className="m-hero-sub" data-rv="rise" style={{ '--d': '.08s' } as React.CSSProperties}>
            They watch your checkout, find the break, write the fix and test it.
            Nothing goes live until you approve.
          </p>
          <div className="m-cta-wrap" data-rv="tilt" style={{ '--d': '.16s' } as React.CSSProperties}>
            <span className="m-glow" aria-hidden="true" />
            <span className="m-ring r1" aria-hidden="true" />
            <span className="m-ring r2" aria-hidden="true" />
            <span className="m-ring r3" aria-hidden="true" />
            <Sparkle className="m-spark s1" />
            <Sparkle className="m-spark s2" />
            <Link href="/dashboard" className="m-cta">See it running</Link>
          </div>
          <p className="m-cta-note" data-rv="rise" style={{ '--d': '.22s' } as React.CSSProperties}>
            Nothing reaches your live site until you tap approve.
          </p>
        </div>

        <div className="m-shots" data-rv="card" style={{ '--d': '.1s' } as React.CSSProperties}>
          <div className="m-shot side">
            <img src="/shop.png" alt="A shop Fixloop watches" />
          </div>
          <div className="m-shot lead">
            <img src="/dashboard.png" alt="The Fixloop incident screen" />
          </div>
        </div>
      </header>

      <div className="m-strip wrap" data-rv="rise">
        <span>Works with GitHub</span>
        <span>Vercel</span>
        <span>Next.js</span>
        <span>Fireworks Nexus</span>
      </div>

      <section className="m-section wrap" id="how">
        <div className="m-head" data-rv="rise">
          <h2>Seven steps. Four of them think.</h2>
          <p>
            The thinking runs through Fireworks Nexus, which picks a model for each step.
            Everything that decides whether a change is safe is deliberately mechanical.
          </p>
        </div>
        <div className="m-steps">
          {STEPS.map((s, i) => (
            <article className="m-step" key={s.t} data-rv="card" style={{ '--d': `${i * 0.05}s` } as React.CSSProperties}>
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
        <div className="m-card m-split" data-rv="card">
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
              <div className={`m-tile ${i === 3 ? 'lime' : ''}`} key={g.t} data-rv="card" style={{ '--d': `${0.06 + i * 0.06}s` } as React.CSSProperties}>
                <h3>{g.t}</h3>
                <p>{g.d}</p>
              </div>
            ))}
          </div>
        </div>
      </section>

      <section className="m-section wrap">
        <div className="m-head" data-rv="rise">
          <h2>What it costs to fix something</h2>
          <p>Measured on this build, not estimated. Every model call is recorded with the model Nexus served, the tokens, the time and the cost.</p>
        </div>
        <div className="m-figs">
          {FIGURES.map((f, i) => (
            <div className="m-fig" key={f.n} data-rv="card" style={{ '--d': `${i * 0.06}s` } as React.CSSProperties}>
              <span className="m-fig-n">{f.n}</span>
              <p>{f.d}</p>
            </div>
          ))}
        </div>
      </section>

      <section className="m-section wrap" id="limits">
        <div className="m-plain" data-rv="card">
          <h2>What it cannot do</h2>
          <p className="m-plain-lead">Worth knowing before you trust it with a shop.</p>
          <ul>
            {LIMITS.map((l) => (
              <li key={l}><span>—</span><span>{l}</span></li>
            ))}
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
