import Link from 'next/link';

export default function AppLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className="shell">
      <nav className="side">
        <div className="brand"><span className="brand-dot" aria-hidden="true" />Fixloop</div>
        <Link href="/dashboard" className="nav on">Incidents</Link>
        <Link href="/" className="nav">Home page</Link>
        <p className="side-note">
          Nothing reaches a live site without a person tapping approve.
        </p>
      </nav>
      <main className="main">{children}</main>
    </div>
  );
}
