import type { ReactNode } from 'react';

export function Panel(
  { title, icon, badge, children }:
  { title: string; icon?: ReactNode; badge?: ReactNode; children: ReactNode },
) {
  return (
    <section className="panel">
      <div className="panel-head">
        <h2 className="panel-title">{icon}{title}</h2>
        {badge}
      </div>
      <div className="panel-body">{children}</div>
    </section>
  );
}

export function Stat(
  { title, icon, value, unit, foot }:
  { title: string; icon?: ReactNode; value: string; unit?: string; foot: string },
) {
  return (
    <div className="stat">
      <div className="stat-head">{icon}{title}</div>
      <div className="stat-main">
        <span className="stat-number">
          {value}{unit && <span className="stat-unit">{unit}</span>}
        </span>
      </div>
      <p className="stat-foot">{foot}</p>
    </div>
  );
}

export function Row({ k, v, unit }: { k: string; v: ReactNode; unit?: string }) {
  return (
    <div className="kv">
      <span className="kv-k">{k}</span>
      <span className="val">{v}{unit && <span className="kv-unit">&nbsp;{unit}</span>}</span>
    </div>
  );
}

const TONE: Record<string, string> = {
  open: 'open', confirmed: 'open', fixing: 'open',
  awaiting_approval: 'warn', approved: 'warn',
  live: 'live', resolved: 'live',
  gave_up: 'bad', not_fixable: 'bad', fail: 'bad', gate_failed: 'bad', failed: 'bad',
  pass: 'live', rolled_back: 'warn',
};

const WORDS: Record<string, string> = {
  open: 'Checking', confirmed: 'Broken', fixing: 'Writing a fix',
  awaiting_approval: 'Waiting for you', approved: 'Going live', live: 'Live',
  resolved: 'Working again', gave_up: 'Stopped', not_fixable: 'Not a code problem',
  gate_failed: 'Failed the gate', failed: 'Failed', rolled_back: 'Put back',
  pass: 'Pass', fail: 'Fail', running: 'Running',
};

export function Badge({ status }: { status: string }) {
  return <span className={`badge ${TONE[status] ?? ''}`}>{WORDS[status] ?? status}</span>;
}

export const Icon = {
  pulse: (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7">
      <path d="M3 12h4l3 8 4-16 3 8h4" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  ),
  clock: (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7">
      <circle cx="12" cy="12" r="9" /><path d="M12 7v5l3 2" strokeLinecap="round" />
    </svg>
  ),
  cart: (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7">
      <path d="M3 4h2l2 11h10l2-7H6" strokeLinecap="round" strokeLinejoin="round" />
      <circle cx="9" cy="19" r="1.4" /><circle cx="17" cy="19" r="1.4" />
    </svg>
  ),
  coin: (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7">
      <ellipse cx="12" cy="7" rx="7" ry="3" /><path d="M5 7v10c0 1.7 3.1 3 7 3s7-1.3 7-3V7" />
    </svg>
  ),
  chip: (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7">
      <rect x="7" y="7" width="10" height="10" rx="2" />
      <path d="M10 4v3M14 4v3M10 17v3M14 17v3M4 10h3M4 14h3M17 10h3M17 14h3" strokeLinecap="round" />
    </svg>
  ),
  shield: (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7">
      <path d="M12 3l7 3v6c0 4.5-3 7.6-7 9-4-1.4-7-4.5-7-9V6z" strokeLinejoin="round" />
    </svg>
  ),
  list: (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7">
      <path d="M8 6h12M8 12h12M8 18h12M4 6h.01M4 12h.01M4 18h.01" strokeLinecap="round" />
    </svg>
  ),
  code: (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7">
      <path d="M9 7l-5 5 5 5M15 7l5 5-5 5" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  ),
};
