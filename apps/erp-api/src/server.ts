// erp-api entry point: `pnpm --filter @nexus/erp-api dev` (watch) or `start` (built).
import { todayIn } from '@nexus/contracts';
import { createJobCatalog, QUEUES, SYSTEM_JOBS, type SystemJobData } from '@nexus/core-events';
import {
  ClamdScanner,
  FileLinkSigner,
  filesPurgeJob,
  LocalStorageDriver,
  NoScanner,
} from '@nexus/core-files';
import { metadataPermissions } from '@nexus/core-metadata';
import { NumberingService } from '@nexus/core-numbering';
import { workflowEscalationJob } from '@nexus/core-workflow';
import { createDb } from '@nexus/db';
import {
  ActionRunner,
  automationScheduleJob,
  buildTag,
  effectiveMessageTemplates,
  installedPackageVerifier,
  installLicenseWriteGuard,
  loadRuntimeLicense,
  modulesForLicense,
  reportIntegrity,
  scheduledReportsJob,
  startIntegrityChecks,
} from '@nexus/engine';
import { licenseKeys } from '@nexus/licensing';
import { Queue } from 'bullmq';
import { Redis } from 'ioredis';

import { AuditQueries } from './admin/audit.js';
import { JobsAdmin } from './admin/jobs.js';
import { AdminQueries } from './admin/queries.js';
import { UserAdminService } from './admin/user-admin-service.js';
import { createApp } from './app.js';
import { startAuditPartitionKeeper } from './audit/partition-keeper.js';
import { ValkeyCounterStore } from './auth/counters.js';
import { InvitationService } from './auth/invitations.js';
import { AuthService } from './auth/service.js';
import { dbCheck, tenantCheck, valkeyCheck } from './checks.js';
import { type Config, loadConfig } from './config.js';
import { DashboardService } from './dashboards/service.js';
import { CommentService } from './entities/comments.js';
import { EntityHookRegistry } from './entities/hooks.js';
import { EntityService } from './entities/service.js';
import { FeedbackService } from './feedback/service.js';
import { FilesService } from './files/files-service.js';
import { createRecordAccess } from './files/record-access.js';
import { Readiness } from './health.js';
import { ImportService, readImportSheet } from './imports/service.js';
import { createLogger } from './logger.js';
import { SmtpMailer } from './mail/mailer.js';
import { createMessaging } from './messaging/create.js';
import { MetaService } from './meta/service.js';
import { MetadataStore, ValkeyMetadataCache } from './metadata/store.js';
import { installModuleRuntimes } from './modules/runtime.js';
import { NumberSeriesAdmin } from './numbering/number-series-admin.js';
import { PrintDataRegistry } from './print/data.js';
import { PrintService } from './print/service.js';
import { RbacAdminService } from './rbac/admin-service.js';
import { AssignmentTargetRegistry } from './rbac/assignment-targets.js';
import { ValkeyPermissionCache } from './rbac/cache.js';
import { createCatalog, moduleLabels } from './rbac/catalog.js';
import { PermissionService } from './rbac/permission-service.js';
import { syncRoleTemplates } from './rbac/role-templates.js';
import { ReportService } from './reports/service.js';
import { SettingsService } from './settings/settings-service.js';
import { SetupService } from './setup/service.js';
import { WorkflowHookRegistry, WorkflowService } from './workflow/service.js';

// Startup in an async function, not top-level await: release builds are CommonJS bundles
// compiled to V8 bytecode (docs/05 §2.1, P9-01).
async function main(): Promise<void> {
  const SHUTDOWN_TIMEOUT_MS = 10_000;

  let config: Config;
  try {
    config = loadConfig();
  } catch (error) {
    process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
    process.exit(1);
  }

  const logger = createLogger(config);
  const database = createDb({
    connectionString: config.databaseUrl,
    max: config.databasePoolMax,
    // An idle connection dropped (e.g. DB restart). The pool reconnects on the next query;
    // /readyz reports the outage while it lasts.
    onPoolError: (err) => logger.warn({ err }, 'Idle database connection failed'),
  });
  const valkey = new Redis(config.valkeyUrl, {
    // Fail fast while Valkey is down instead of queueing logins; /readyz reports it.
    maxRetriesPerRequest: 1,
    enableOfflineQueue: false,
  });
  valkey.on('error', (err) => logger.warn({ err }, 'Valkey connection error'));
  const counters = new ValkeyCounterStore(valkey);
  const auth = await AuthService.create({ db: database.db, counters, config: config.auth });
  const permissionCache = await ValkeyPermissionCache.create(valkey, logger);
  // The license (P3-05): the agent's signed files in LICENSE_STATE_DIR. Invalid → refuse to start;
  // without a license outside production → dev mode (everything on).
  const license = await loadRuntimeLicense({
    db: database.db,
    stateDir: config.license.stateDir,
    domain: config.license.domain,
    production: config.nodeEnv === 'production',
  });
  const licenseStatus = license.status();
  if (licenseStatus.state === 'invalid') {
    logger.fatal({ license: licenseStatus }, 'No valid license — refusing to start');
    process.exit(1);
  }
  logger.info(
    { license: licenseStatus },
    `License: ${licenseStatus.mode} / ${licenseStatus.state}`,
  );
  installLicenseWriteGuard(license);
  // Integrity self-check (05 §6, P9-02): this bundle's files at boot and every 6 h, recorded for
  // the agent's heartbeat; a failure leads to read-only only after a delay — never fatal here.
  const production = config.nodeEnv === 'production';
  await startIntegrityChecks({
    db: database.db,
    component: 'erp-api',
    production,
    onResult: (r) => logger.debug({ integrity: r.status }, 'Integrity check'),
  });
  // Re-read the agent's files every minute (renewals, heartbeats); state changes are logged.
  license.onChange((s) => logger.warn({ license: s }, `License state is now ${s.state}`));
  setInterval(
    () =>
      void license
        .refresh()
        .catch((err: unknown) => logger.error({ err }, 'License refresh failed')),
    60_000,
  ).unref();
  // Modules + features the license selects, resolved once: dependency order, modes, the
  // permission catalog (P2-03). A new license with other modules takes effect on restart.
  const modules = modulesForLicense(license);
  for (const warning of modules.warnings) logger.warn({ warning }, 'License/module warning');
  const catalog = createCatalog();
  const permissions = new PermissionService({ db: database.db, catalog, cache: permissionCache });
  // Effective metadata = licensed base + the installed config package (P2-04). When it changes
  // (a package install noticed within seconds), the permission catalog follows: custom
  // entities, reports, workflow transitions bring their own keys.
  const metadata = new MetadataStore({
    db: database.db,
    modules,
    cache: new ValkeyMetadataCache(valkey),
    // Licensed installs re-verify each installed package's signed token (05 §6, P9-02).
    verify: installedPackageVerifier(license, licenseKeys(production)),
    onIntegrity: (ok, problems) => reportIntegrity(database.db, 'metadata', ok, problems),
    onChange: async (tenantId, loaded) => {
      for (const e of loaded.errors)
        logger.error({ issue: e }, 'Installed package no longer merges');
      // Templates a package added are sendable at once (P2-13).
      messaging.messaging.setTemplates(effectiveMessageTemplates(loaded));
      const tenantCatalog = modules.catalog(metadataPermissions(loaded.metadata));
      // Role templates become roles the admin can assign (09 §2.2, P9-10). A failure is
      // logged and retried with the next metadata change; it never blocks loading.
      try {
        const synced = await syncRoleTemplates({
          db: database.db,
          tenantId,
          templates: loaded.metadata.roleTemplates,
          catalog: tenantCatalog,
        });
        if (synced.created.length || synced.updated.length)
          logger.info({ tenantId, ...synced }, 'Roles updated from role templates');
      } catch (error) {
        logger.error({ err: error, tenantId }, 'Role templates could not be applied');
      }
      return permissions.setCatalog(tenantId, tenantCatalog);
    },
  });
  // Module hooks for generic CRUD (P2-07): modules register theirs as they are built.
  const entityHooks = new EntityHookRegistry();
  const settingsService = new SettingsService(database.db, metadata);
  const numbering = new NumberingService({
    prefixOf: (key) => catalog.documentTypes.find((d) => d.key === key)?.prefix,
  });
  const entityService = new EntityService({
    db: database.db,
    metadata,
    hooks: entityHooks,
    settings: (tenantId) => settingsService.values(tenantId),
    numbering,
  });
  const mailer = new SmtpMailer(config.mail);
  // Not a readiness check: an SMTP outage must not take sign-in down — only password-reset
  // e-mails fail (logged). Checked once at startup so a misconfiguration shows early.
  mailer
    .verify()
    .then(() => logger.info({ host: config.mail.host, port: config.mail.port }, 'SMTP reachable'))
    .catch((err: unknown) => logger.warn({ err }, 'SMTP server not reachable; e-mails will fail'));
  const readiness = new Readiness()
    .register('db', dbCheck(database.pool))
    .register('valkey', valkeyCheck(counters))
    .register('tenant', tenantCheck(auth));
  // "Run now" for scheduled jobs goes to the worker's system queue (P1-07). Its own connection:
  // BullMQ needs no per-request retry limit, unlike the fail-fast login counters.
  const systemQueue = new Queue<SystemJobData>(QUEUES.system, {
    connection: valkey.duplicate({ maxRetriesPerRequest: null, enableOfflineQueue: true }),
  });
  // Files (P1-08): local disk for now; an S3-compatible driver per client at go-live.
  const fileStorage = new LocalStorageDriver(config.files.dir);
  // Coded transition actions (`serviceHook`), registered by modules as they are built (P2-12).
  const workflowHooks = new WorkflowHookRegistry();
  // Messages through the client's own providers; the env SMTP only as the e-mail fallback (P1-10).
  const messaging = createMessaging({
    db: database.db,
    templates: catalog.messageTemplates,
    secretKey: config.auth.secretKey,
    fallbackMailer: mailer,
  });
  // Data modules add to their print templates (P5-17).
  const printData = new PrintDataRegistry();
  // Licensed modules' coded parts: hooks, action routes, public services (P4-01..P4-03).
  const assignmentTargets = new AssignmentTargetRegistry();
  const runtimes = installModuleRuntimes({
    db: database.db,
    modules,
    entityHooks,
    workflowHooks,
    numbering,
    settings: (tenantId) => settingsService.values(tenantId),
    targets: assignmentTargets,
    messages: messaging.messaging,
    printData,
    invitations: new InvitationService(auth),
    sheets: (req, fileId) => readImportSheet(req, database.db, fileStorage, fileId),
    secretKey: config.auth.secretKey,
    publicKit: {
      inTenant: (fn) => auth.inTenant(fn),
      hit: async (key, windowSeconds) => (await counters.hit(key, windowSeconds)).count,
      meta: (req) => ({
        ip: req.ip ?? 'unknown',
        userAgent: req.get('user-agent')?.slice(0, 512) ?? null,
        requestId: req.ctx?.requestId ?? null,
      }),
    },
  });
  // Attachments on any metadata record: the entity's own read/update keys and row scope (P2-07).
  const recordAccess = createRecordAccess().setFallback((entity) =>
    entityService.recordAccessRule(entity, (key) => permissions.catalog.has(key)),
  );
  const files = new FilesService({
    db: database.db,
    driver: fileStorage,
    scanner: config.files.clamav
      ? new ClamdScanner(config.files.clamav.host, config.files.clamav.port)
      : new NoScanner(),
    signer: new FileLinkSigner(config.auth.secretKey),
    records: recordAccess,
    counters,
    maxBytes: config.files.maxBytes,
    requireScan: config.files.requireScan,
    tenant: () => auth.tenant(),
  });
  const actionRunner = new ActionRunner({
    messaging: messaging.messaging,
    notifications: messaging.notifications,
  });
  const reportService = new ReportService(entityService);
  const app = createApp({
    logger,
    readiness,
    registerRoutes: (api) => api.use(runtimes.router),
    publicRoutes: runtimes.publicRouter,
    license,
    build: () => buildTag(license),
    auth: {
      service: auth,
      counters,
      permissions,
      messaging,
    },
    admin: {
      queries: new AdminQueries(database.db, permissions, moduleLabels()),
      rbac: new RbacAdminService(
        database.db,
        permissions,
        undefined,
        messaging.notifications.changeDecisionNotifier(),
      ),
      users: new UserAdminService(database.db, permissions, undefined, () =>
        license.limit('namedUsers'),
      ),
      audit: new AuditQueries(database.db),
      targets: assignmentTargets,
      jobs: new JobsAdmin(
        database.db,
        createJobCatalog([
          ...SYSTEM_JOBS,
          filesPurgeJob(fileStorage),
          workflowEscalationJob,
          // Listed for Auto/Manual and Run now; the worker runs it.
          automationScheduleJob(null),
          scheduledReportsJob(null),
        ]),
        systemQueue,
      ),
    },
    files,
    // Number series (P1-09): document types of enabled modules/features only.
    numberSeries: new NumberSeriesAdmin(database.db, catalog.documentTypes),
    setup: new SetupService({
      db: database.db,
      entities: entityService,
      documentTypes: () => catalog.documentTypes,
    }),
    feedback: new FeedbackService({
      db: database.db,
      flags: (tenantId) => settingsService.flags(tenantId),
    }),
    entities: { service: entityService, comments: new CommentService(entityService) },
    print: new PrintService(entityService, printData),
    imports: new ImportService(entityService, fileStorage),
    reports: reportService,
    dashboards: new DashboardService(entityService, reportService),
    workflow: new WorkflowService({
      entities: entityService,
      hooks: workflowHooks,
      // Transition effects run the automation actions in the transition's transaction (P2-13).
      effects: async ({ repo, model, recordId, record, actions, depth }) => {
        await actionRunner.run(
          {
            repo,
            models: await entityService.models(repo.tenantId),
            model,
            recordId,
            record,
            depth,
            today: todayIn(),
          },
          actions,
        );
      },
    }),
    meta: {
      service: new MetaService({
        db: database.db,
        metadata,
        entities: entityService,
        settings: settingsService,
      }),
      settings: settingsService,
    },
    modules,
    trustProxy: config.trustProxy,
  });

  // Load the effective metadata once before serving (sets the permission catalog).
  try {
    const loaded = await metadata.get(await auth.tenant());
    const missingHooks = entityHooks.missing(loaded.metadata.entities);
    if (missingHooks.length)
      logger.error({ missingHooks }, 'Entity hooks declared but not registered');
    logger.info(
      { hash: loaded.hash.slice(0, 12), packageVersion: loaded.packageVersion },
      'Metadata loaded',
    );
  } catch (err) {
    logger.warn({ err }, 'Metadata not loaded at startup (no tenant yet?)');
  }

  // audit_log months ahead (P1-06): once at startup; the worker's daily job does the rest (P1-07).
  const partitionKeeper = startAuditPartitionKeeper(database.db, logger, { intervalMs: 0 });

  const server = app.listen(config.port, (error?: Error) => {
    if (error) {
      logger.fatal({ err: error }, 'erp-api failed to start');
      process.exit(1);
    }
    logger.info({ port: config.port }, 'erp-api listening');
  });

  function shutdown(signal: NodeJS.Signals): void {
    logger.info({ signal }, 'erp-api shutting down');
    readiness.markShuttingDown();
    setTimeout(() => {
      logger.error('Forced exit: connections did not close in time');
      process.exit(1);
    }, SHUTDOWN_TIMEOUT_MS).unref();
    server.close((error) => {
      partitionKeeper.stop();
      void systemQueue.close();
      void permissionCache.close();
      valkey.disconnect();
      database
        .close()
        .catch((err: unknown) => logger.error({ err }, 'Closing the database pool failed'))
        .finally(() => {
          logger.info('erp-api stopped');
          process.exit(error ? 1 : 0);
        });
    });
  }

  process.once('SIGTERM', shutdown);
  process.once('SIGINT', shutdown);
}

void main();
