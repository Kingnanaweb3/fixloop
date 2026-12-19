import type { Metadata } from 'next';
import { Geist, Geist_Mono } from 'next/font/google';
import './globals.css';

const sans = Geist({ subsets: ['latin'], variable: '--font-sans', display: 'swap' });
const mono = Geist_Mono({ subsets: ['latin'], variable: '--font-mono', display: 'swap' });

export const metadata: Metadata = {
  title: 'Fixloop — your checkout breaks at 3am, this fixes it',
  description:
    'Fixloop watches your shop like a buyer, writes the fix when checkout breaks, '
    + 'and waits for you to tap approve.',
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  // The font variables sit on :root, because globals.css builds --sans and
  // --mono there. On <body> they resolve to nothing and the whole font
  // shorthand goes invalid, which falls back to a serif.
  return (
    <html lang="en" className={`${sans.variable} ${mono.variable}`}>
      <body>{children}</body>
    </html>
  );
}
