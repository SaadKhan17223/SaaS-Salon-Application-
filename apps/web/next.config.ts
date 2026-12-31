import type { NextConfig } from 'next';

// The browser only talks to this origin, so the session cookie stays first-party.
// Rewrites are fixed at build time: set API_URL when building the image.
const config: NextConfig = {
  poweredByHeader: false,
  rewrites: async () => [{ source: '/api/:path*', destination: `${process.env.API_URL ?? 'http://localhost:4000'}/api/:path*` }],
  headers: async () => [
    {
      source: '/:path*',
      headers: [
        { key: 'X-Content-Type-Options', value: 'nosniff' },
        { key: 'X-Frame-Options', value: 'DENY' },
        { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
      ],
    },
  ],
};
export default config;
