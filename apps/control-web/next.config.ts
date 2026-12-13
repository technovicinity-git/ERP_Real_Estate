import type { NextConfig } from 'next';

/**
 * Content-Security-Policy (docs/09 §6, P9-08): only this origin may provide scripts, styles,
 * images, fonts and API calls; no plugins, no framing, no foreign form targets, no eval. Inline
 * scripts stay allowed — Next's statically rendered pages carry no per-request nonce — and the
 * app renders no raw HTML (no dangerouslySetInnerHTML), so React's escaping guards data. Off in
 * `next dev`, whose hot reload needs eval.
 */
const CONTENT_SECURITY_POLICY = [
  "default-src 'self'",
  "script-src 'self' 'unsafe-inline'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob:",
  "font-src 'self' data:",
  "connect-src 'self'",
  "worker-src 'self' blob:",
  "frame-src 'none'",
  "frame-ancestors 'none'",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
].join('; ');

const PRODUCTION = process.env['NODE_ENV'] === 'production';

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
        source: '/((?!cp/).*)',
        headers: [
          ...(PRODUCTION
            ? [{ key: 'Content-Security-Policy', value: CONTENT_SECURITY_POLICY }]
            : []),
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
