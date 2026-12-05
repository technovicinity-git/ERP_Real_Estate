import type { NextConfig } from 'next';

const config: NextConfig = {
  // Self-contained server bundle for the Docker image (docs/10 §3).
  output: 'standalone',
  productionBrowserSourceMaps: false,
  poweredByHeader: false,
  reactStrictMode: true,
  agentRules: false,
  // The browser calls control-api on the same origin (/cp/v1), so its strict SameSite session
  // cookie works without CORS. Production routes /cp at the reverse proxy.
  rewrites() {
    const apiUrl = process.env['CONTROL_API_URL'] ?? 'http://localhost:4100';
    return Promise.resolve([{ source: '/cp/:path*', destination: `${apiUrl}/cp/:path*` }]);
  },
  // The vendor console is never framed or indexed.
  headers() {
    return Promise.resolve([
      {
        source: '/:path*',
        headers: [
          { key: 'X-Frame-Options', value: 'DENY' },
          { key: 'X-Content-Type-Options', value: 'nosniff' },
          { key: 'Referrer-Policy', value: 'same-origin' },
          { key: 'X-Robots-Tag', value: 'noindex, nofollow' },
        ],
      },
    ]);
  },
};

export default config;
