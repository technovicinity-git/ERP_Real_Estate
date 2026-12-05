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
  /** More `/cp/v1` routes (P3-02 onwards), behind the session gate. */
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
  api.use(express.json({ limit: '1mb' }));
  api.use(RATE_LIMITED_ROUTES, signInRateLimit(deps.counters, deps.auth.config.loginRatePerMinute));
  api.use(authenticate(deps.auth));
  api.use(csrfProtection());
  api.use(authRoutes(deps.auth));
  deps.registerRoutes?.(api);
  app.use(API_BASE, api);

  app.use(notFound());
  app.use(errorHandler());
  return app;
}
