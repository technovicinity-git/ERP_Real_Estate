// The Express application (docs/02-ARCHITECTURE.md §3). Pipeline:
//   request id → access log → /healthz /readyz → ctx → JSON body
//   → /api/v1 [authenticate → permissions → rate limit → CSRF → auth routes → module routes]
//   → 404 → errors
import { getTranslator } from '@nexus/i18n';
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
import { PasswordResetService, type ResetMail } from './auth/password-reset.js';
import type { AuthService } from './auth/service.js';
import { ViewAsService } from './auth/view-as.js';
import { ctxMiddleware } from './context.js';
import type { FilesService } from './files/files-service.js';
import { filesRoutes } from './files/routes.js';
import { healthRouter, type Readiness } from './health.js';
import type { MessagingService } from './messaging/messaging-service.js';
import { type MessagingRouteDeps, messagingRoutes } from './messaging/routes.js';
import { errorHandler, notFound } from './middleware/errors.js';
import { httpLogger } from './middleware/http-logger.js';
import { requestId } from './middleware/request-id.js';
import type { NotificationService } from './notifications/notification-service.js';
import { notificationRoutes } from './notifications/routes.js';
import type { NumberSeriesAdmin } from './numbering/number-series-admin.js';
import { numberSeriesRoutes } from './numbering/routes.js';
import { permissionContext } from './rbac/http.js';
import type { PermissionService } from './rbac/permission-service.js';

export interface MessagingDeps extends MessagingRouteDeps {
  notifications: NotificationService;
}

/** The reset code goes out at once through the client's e-mail provider (or server SMTP). */
export function resetMailSender(messaging: MessagingService) {
  return async (mail: ResetMail): Promise<void> => {
    const t = await getTranslator(mail.locale);
    const { outcome } = await messaging.sendNow(mail.tenantId, {
      channel: 'email',
      to: mail.to,
      template: 'core.password_reset',
      vars: { name: mail.fullName, code: mail.code, minutes: mail.minutes, app: t('app.name') },
      locale: mail.locale,
    });
    if (outcome.status !== 'sent') throw new Error(`Reset e-mail not sent: ${outcome.error ?? ''}`);
  };
}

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
    /** Effective permissions per request (P1-04). */
    permissions: PermissionService;
    /** Messages, the client's providers, templates, the bell (P1-10). */
    messaging: MessagingDeps;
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
    const { service, counters, permissions, messaging } = deps.auth;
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
        sendResetMail: resetMailSender(messaging.messaging),
      }),
    );
    api.use(notificationRoutes(messaging.notifications));
    api.use(messagingRoutes(messaging));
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
