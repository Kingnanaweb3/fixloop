export const metadata = { title: 'Fixloop', description: 'Auto-Repair for Web Apps' };

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return <html lang="en"><body>{children}</body></html>;
}
