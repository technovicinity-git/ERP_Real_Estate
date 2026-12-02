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
};

export default config;
