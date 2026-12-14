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
  // Never ship browser source maps to clients (docs/05 §2.2).
  productionBrowserSourceMaps: false,
  // Read from disk at request time, so copied into the standalone image next to server.js (its
  // working folder): the help guides (P9-11) and the release notes that every signed-in page's
  // layout loads (P9-13).
  outputFileTracingIncludes: {
    '/help/**': ['./content/help/**/*'],
    '/**/*': ['./content/whats-new/**/*'],
  },
  poweredByHeader: false,
  reactStrictMode: true,
  // `next dev` otherwise writes its own AGENTS.md here when it detects an AI coding agent.
  // The root AGENTS.md/CLAUDE.md is the single rules file; see docs/11 §3.1 for Next 16 notes.
  agentRules: false,
  // The browser calls the API on the same origin (/api/v1), so the session cookie works
  // without CORS. Locally this proxies to erp-api; in production Caddy routes /api itself
  // before requests reach Next (docs/10 §3). Read at build/start time.
  rewrites() {
    const apiUrl = process.env['ERP_API_URL'] ?? 'http://localhost:4000';
    return Promise.resolve([{ source: '/api/:path*', destination: `${apiUrl}/api/:path*` }]);
  },
  // Pages only: /api answers carry erp-api's own headers.
  headers() {
    return Promise.resolve([
      {
        source: '/((?!api/).*)',
        headers: [
          ...(PRODUCTION
            ? [{ key: 'Content-Security-Policy', value: CONTENT_SECURITY_POLICY }]
            : []),
          { key: 'X-Frame-Options', value: 'DENY' },
          { key: 'X-Content-Type-Options', value: 'nosniff' },
          { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
        ],
      },
    ]);
  },
};

export default config;
