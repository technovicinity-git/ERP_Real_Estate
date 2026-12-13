// Express app of the Control Plane (docs/04, 07 §5): base `/cp/v1`, vendor auth with MFA.
import {
  type CounterStore,
  errorHandler,
  healthRouter,
  httpLogger,
  notFound,
  type Readiness,
  requestId,
} from '@nexus/server-kit';
import express, { type Express, Router } from 'express';
import type { Logger } from 'pino';

import {
  authenticate,
  authRoutes,
  csrfProtection,
  ipAllowlist,
  RATE_LIMITED_ROUTES,
  signInRateLimit,
} from './auth/http.js';
import type { VendorAuthService } from './auth/service.js';
import { agentRoutes } from './routes/agent.js';
import { consoleRoutes, type ConsoleServices } from './routes/console.js';
import { registryTokenRoutes } from './routes/registry.js';

export const API_BASE = '/cp/v1';

export interface ControlAppDeps {
  logger: Logger;
  readiness: Readiness;
  auth: VendorAuthService;
  counters: CounterStore;
  /** Express `trust proxy` (control-web's rewrite in dev, the reverse proxy in production). */
  trustProxy?: string;
  /** Optional client-IP allowlist (04 §7). */
  ipAllowlist?: readonly string[];
  /** Clients, catalog, subscriptions, licenses (P3-02/P3-04) and the agent endpoints. */
  services?: ConsoleServices;
  /** More `/cp/v1` routes, behind the session gate (tests). */
  registerRoutes?: (router: Router) => void;
}

export function createApp(deps: ControlAppDeps): Express {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', deps.trustProxy ?? 'loopback');
  app.use(requestId());
  app.use(httpLogger(deps.logger));
  app.use((_req, res, next) => {
    // An API: nothing here is ever framed, sniffed or cached.
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Cache-Control', 'no-store');
    next();
  });
  app.use(healthRouter(deps.readiness));

  const api = Router();
  api.use(ipAllowlist(deps.ipAllowlist ?? []));
  // A release registration carries every module's manifest (over 1 MB with ten modules); only
  // that route gets the larger limit — it's vendor-only and needs `cp.release.write`.
  api.post('/releases', express.json({ limit: '8mb' }));
  api.use(express.json({ limit: '1mb' }));
  api.use(RATE_LIMITED_ROUTES, signInRateLimit(deps.counters, deps.auth.config.loginRatePerMinute));
  api.use(authenticate(deps.auth));
  api.use(csrfProtection());
  api.use(authRoutes(deps.auth));
  if (deps.services) api.use(consoleRoutes(deps.services));
  deps.registerRoutes?.(api);
  app.use(API_BASE, api);
  // License server for installers and agents (05 §4): /v1/activate, /v1/heartbeat.
  if (deps.services)
    app.use(
      '/v1',
      agentRoutes(deps.services.licenses, deps.counters, {
        studio: deps.services.studio,
        releases: deps.services.releases,
      }),
    );
  // Token server of our image registry (P9-04): /v1/registry/token.
  if (deps.services?.registry?.enabled)
    app.use('/v1', registryTokenRoutes(deps.services.registry, deps.counters));

  app.use(notFound());
  app.use(errorHandler());
  return app;
}
