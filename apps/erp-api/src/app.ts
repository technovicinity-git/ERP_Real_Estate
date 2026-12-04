// The Express application (docs/02-ARCHITECTURE.md §3). Pipeline:
//   request id → access log → /healthz /readyz → ctx → JSON body
//   → /api/v1 [authenticate → permissions → rate limit → CSRF → auth routes → module routes]
//   → 404 → errors
import express, { type Express, type Router } from 'express';
import type { Logger } from 'pino';

import { type AdminRouteDeps, adminRoutes } from './admin/routes.js';
import type { CounterStore } from './auth/counters.js';
import {
  authenticate,
  authRoutes,
  csrfProtection,
  loginRateLimit,
  RATE_LIMITED_ROUTES,
} from './auth/http.js';
import { MfaService } from './auth/mfa.js';
import { PasswordResetService } from './auth/password-reset.js';
import type { AuthService } from './auth/service.js';
import { ViewAsService } from './auth/view-as.js';
import { ctxMiddleware } from './context.js';
import type { FilesService } from './files/files-service.js';
import { filesRoutes } from './files/routes.js';
import { healthRouter, type Readiness } from './health.js';
import type { Mailer } from './mail/mailer.js';
import { errorHandler, notFound } from './middleware/errors.js';
import { httpLogger } from './middleware/http-logger.js';
import { requestId } from './middleware/request-id.js';
import type { NumberSeriesAdmin } from './numbering/number-series-admin.js';
import { numberSeriesRoutes } from './numbering/routes.js';
import { permissionContext } from './rbac/http.js';
import type { PermissionService } from './rbac/permission-service.js';

export const API_PREFIX = '/api/v1';
export const JSON_BODY_LIMIT = '1mb';

export interface AppDeps {
  logger: Logger;
  readiness: Readiness;
  /** Mounts routes under /api/v1 — the hook module manifests use (02 §2 `routes`). */
  registerRoutes?: (router: Router) => void;
  /** Sessions, CSRF and /auth routes (P1-02). Without it, /api/v1 is unauthenticated (tests). */
  auth?: {
    service: AuthService;
    counters: CounterStore;
    mailer: Mailer;
    /** Effective permissions per request (P1-04). */
    permissions: PermissionService;
  };
  /** Files and attachments (P1-08); needs `auth`. */
  files?: FilesService;
  /** Number series administration (P1-09). */
  numberSeries?: NumberSeriesAdmin;
  /** Access Control & user administration (P1-04b); needs `auth`. */
  admin?: AdminRouteDeps;
  /** Express `trust proxy`: which proxies' X-Forwarded-For to believe for req.ip. */
  trustProxy?: string;
}

export function createApp(deps: AppDeps): Express {
  const app = express();
  app.disable('x-powered-by');
  if (deps.trustProxy) app.set('trust proxy', deps.trustProxy);

  app.use(requestId());
  app.use(httpLogger(deps.logger));
  // Health first: probes must not depend on request headers or body parsing.
  app.use(healthRouter(deps.readiness));
  app.use(ctxMiddleware());
  app.use(express.json({ limit: JSON_BODY_LIMIT }));

  const api = express.Router();
  if (deps.auth) {
    const { service, counters, mailer, permissions } = deps.auth;
    api.use(authenticate(service));
    api.use(permissionContext(permissions));
    api.post(RATE_LIMITED_ROUTES, loginRateLimit(counters, service.config.loginRatePerMinute));
    api.use(csrfProtection());
    api.use(
      authRoutes({
        auth: service,
        viewAs: new ViewAsService(service, permissions),
        mfa: new MfaService(service),
        passwordReset: new PasswordResetService(service),
        mailer,
      }),
    );
    if (deps.admin) api.use(adminRoutes(deps.admin));
    if (deps.files) api.use(filesRoutes(deps.files));
    if (deps.numberSeries) api.use(numberSeriesRoutes(deps.numberSeries));
  }
  deps.registerRoutes?.(api);
  app.use(API_PREFIX, api);

  app.use(notFound());
  app.use(errorHandler());
  return app;
}
