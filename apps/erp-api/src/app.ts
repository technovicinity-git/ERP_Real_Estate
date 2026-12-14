// The Express application (docs/02-ARCHITECTURE.md §3). Pipeline:
//   request id → access log → /healthz /readyz → ctx → JSON body
//   → /api/v1 [authenticate → permissions → rate limit → CSRF → auth routes → module routes]
//   → 404 → errors
import type { ModuleSet } from '@nexus/core-metadata';
import { getTranslator } from '@nexus/i18n';
import type { RuntimeLicense } from '@nexus/licensing';
import { securityHeaders } from '@nexus/server-kit';
import express, { type Express, type Router } from 'express';
import type { Logger } from 'pino';

import { type AdminRouteDeps, adminRoutes } from './admin/routes.js';
import type { CounterStore } from './auth/counters.js';
import {
  apiRateLimit,
  authenticate,
  authRoutes,
  csrfProtection,
  loginRateLimit,
  RATE_LIMITED_ROUTES,
} from './auth/http.js';
import { InvitationService } from './auth/invitations.js';
import { MfaService } from './auth/mfa.js';
import { PasswordResetService, type ResetMail } from './auth/password-reset.js';
import type { AuthService } from './auth/service.js';
import { ViewAsService } from './auth/view-as.js';
import { ctxMiddleware } from './context.js';
import { dashboardRoutes } from './dashboards/routes.js';
import type { DashboardService } from './dashboards/service.js';
import type { CommentService } from './entities/comments.js';
import { entityRoutes } from './entities/routes.js';
import type { EntityService } from './entities/service.js';
import { feedbackRoutes } from './feedback/routes.js';
import type { FeedbackService } from './feedback/service.js';
import type { FilesService } from './files/files-service.js';
import { filesRoutes } from './files/routes.js';
import { healthRouter, type Readiness } from './health.js';
import { importRoutes } from './imports/routes.js';
import type { ImportService } from './imports/service.js';
import type { MessagingService } from './messaging/messaging-service.js';
import { type MessagingRouteDeps, messagingRoutes } from './messaging/routes.js';
import { metaRoutes } from './meta/routes.js';
import type { MetaService } from './meta/service.js';
import { errorHandler, notFound } from './middleware/errors.js';
import { httpLogger } from './middleware/http-logger.js';
import { requestId } from './middleware/request-id.js';
import { moduleRouteGuard } from './modules/guard.js';
import { licenseGuard } from './modules/license-guard.js';
import type { NotificationService } from './notifications/notification-service.js';
import { notificationRoutes } from './notifications/routes.js';
import type { NumberSeriesAdmin } from './numbering/number-series-admin.js';
import { numberSeriesRoutes } from './numbering/routes.js';
import { printRoutes } from './print/routes.js';
import type { PrintService } from './print/service.js';
import { permissionContext } from './rbac/http.js';
import type { PermissionService } from './rbac/permission-service.js';
import { reportRoutes } from './reports/routes.js';
import type { ReportService } from './reports/service.js';
import type { SettingsService } from './settings/settings-service.js';
import { setupRoutes } from './setup/routes.js';
import type { SetupService } from './setup/service.js';
import { workflowRoutes } from './workflow/routes.js';
import type { WorkflowService } from './workflow/service.js';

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
  /**
   * Sessionless endpoints under /api/v1/public (crm web lead capture): mounted before session
   * auth and CSRF; each authenticates itself (API key) and rate-limits.
   */
  publicRoutes?: Router;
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
  /** Company profile and the setup checklist (P9-10); needs `auth`. */
  setup?: SetupService;
  /** In-app feedback (P9-13); needs `auth`. */
  feedback?: FeedbackService;
  /** Access Control & user administration (P1-04b); needs `auth`. */
  admin?: AdminRouteDeps;
  /** Generic entity CRUD `/e/:entity` (P2-07) and record comments (P2-11); needs `auth`. */
  entities?: { service: EntityService; comments: CommentService };
  /** Dashboards (P2-16); needs `auth`. */
  dashboards?: DashboardService;
  /** Reports, exports, schedules (P2-15); needs `auth`. */
  reports?: ReportService;
  /** File imports into any entity (P2-17); needs `auth`. */
  imports?: ImportService;
  /** Print templates, previews, PDFs and background jobs (P2-14); needs `auth`. */
  print?: PrintService;
  /** Workflow transitions and the approval inbox (P2-12); needs `auth`. */
  workflow?: WorkflowService;
  /** Metadata API /meta/* and the client's settings (P2-08); needs `auth`. */
  meta?: { service: MetaService; settings: SettingsService };
  /** The licensed module set (P2-03): routes of deselected modules/features answer 402. */
  modules?: ModuleSet;
  /** The installation's license (P3-05): read-only mode refuses writes (402 LICENSE_READONLY). */
  license?: RuntimeLicense;
  /** Express `trust proxy`: which proxies' X-Forwarded-For to believe for req.ip. */
  trustProxy?: string;
  /** The build watermark (05 §7, P9-03): `X-Nexus-Build` on every response, `GET /build`. */
  build?: () => string;
}

export function createApp(deps: AppDeps): Express {
  const app = express();
  app.disable('x-powered-by');
  if (deps.trustProxy) app.set('trust proxy', deps.trustProxy);

  app.use(requestId());
  app.use(securityHeaders());
  if (deps.build) {
    const build = deps.build;
    app.use((_req, res, next) => {
      res.setHeader('X-Nexus-Build', build());
      next();
    });
    // For erp-web's page meta tag (no session needed; the header already says the same).
    app.get(`${API_PREFIX}/build`, (_req, res) => {
      res.json({ build: build() });
    });
  }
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
    api.use(apiRateLimit(counters, service.config.apiRatePerMinute));
    api.post(RATE_LIMITED_ROUTES, loginRateLimit(counters, service.config.loginRatePerMinute));
    api.use(csrfProtection());
    if (deps.license) api.use(licenseGuard(deps.license));
    if (deps.modules) api.use(moduleRouteGuard(deps.modules));
    api.use(
      authRoutes({
        auth: service,
        viewAs: new ViewAsService(service, permissions),
        mfa: new MfaService(service),
        passwordReset: new PasswordResetService(service),
        invitations: new InvitationService(service),
        sendResetMail: resetMailSender(messaging.messaging),
        ...(deps.license ? { license: deps.license } : {}),
      }),
    );
    api.use(notificationRoutes(messaging.notifications));
    api.use(messagingRoutes(messaging));
    if (deps.admin) api.use(adminRoutes(deps.admin));
    if (deps.files) api.use(filesRoutes(deps.files));
    if (deps.numberSeries) api.use(numberSeriesRoutes(deps.numberSeries));
    if (deps.setup) api.use(setupRoutes(deps.setup));
    if (deps.feedback) api.use(feedbackRoutes(deps.feedback));
    // Workflow routes first: `/e/:entity/:id/workflow` would otherwise not be reached.
    if (deps.workflow) api.use(workflowRoutes(deps.workflow));
    // Before entity routes: `/e/:entity/export` would match `/e/:entity/:id`.
    if (deps.reports) api.use(reportRoutes(deps.reports));
    if (deps.imports) api.use(importRoutes(deps.imports));
    if (deps.entities) api.use(entityRoutes(deps.entities.service, deps.entities.comments));
    if (deps.meta) api.use(metaRoutes(deps.meta.service, deps.meta.settings));
    if (deps.print) api.use(printRoutes(deps.print));
    if (deps.dashboards) api.use(dashboardRoutes(deps.dashboards));
  } else if (deps.modules) {
    api.use(moduleRouteGuard(deps.modules));
  }
  deps.registerRoutes?.(api);
  if (deps.publicRoutes) app.use(`${API_PREFIX}/public`, deps.publicRoutes);
  app.use(API_PREFIX, api);

  app.use(notFound());
  app.use(errorHandler());
  return app;
}
