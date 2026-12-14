import type { NextConfig } from 'next';

const config: NextConfig = {
  // playwright and pg must stay server-side, never bundled for the browser
  serverExternalPackages: ['playwright', 'pg', 'pngjs'],
};

export default config;
