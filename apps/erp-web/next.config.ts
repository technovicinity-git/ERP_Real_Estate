import type { NextConfig } from 'next';

const config: NextConfig = {
  // Self-contained server bundle for the Docker image (docs/10 §3).
  output: 'standalone',
  // Never ship browser source maps to clients (docs/05 §2.2).
  productionBrowserSourceMaps: false,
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
};

export default config;
