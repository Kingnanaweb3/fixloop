import type { Metadata } from 'next';
import Link from 'next/link';
import { Geist, Geist_Mono } from 'next/font/google';
import './globals.css';

const sans = Geist({ subsets: ['latin'], variable: '--font-sans', display: 'swap' });
const mono = Geist_Mono({ subsets: ['latin'], variable: '--font-mono', display: 'swap' });

export const metadata: Metadata = {
  title: 'Fixloop',
  description: 'Watches your shop, fixes what breaks, waits for your approval.',
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    // The font variables must sit on :root, because globals.css builds
    // --sans and --mono there. On <body> they resolve to nothing and the
    // whole font shorthand goes invalid, which falls back to a serif.
    <html lang="en" className={`${sans.variable} ${mono.variable}`}>
      <body>
        <div className="shell">
          <nav className="side">
            <div className="brand"><span className="brand-dot" aria-hidden="true" />Fixloop</div>
            <Link href="/" className="nav on">Incidents</Link>
            <p className="side-note">
              Nothing reaches a live site without a person tapping approve.
            </p>
          </nav>
          <main className="main">{children}</main>
        </div>
      </body>
    </html>
  );
}
