// erp-api entry point: `pnpm --filter @nexus/erp-api dev` (watch) or `start` (built).
import { createJobCatalog, QUEUES, SYSTEM_JOBS, type SystemJobData } from '@nexus/core-events';
import {
  ClamdScanner,
  FileLinkSigner,
  filesPurgeJob,
  LocalStorageDriver,
  NoScanner,
} from '@nexus/core-files';
import { createDb } from '@nexus/db';
import { Queue } from 'bullmq';
import { Redis } from 'ioredis';

import { AuditQueries } from './admin/audit.js';
import { JobsAdmin } from './admin/jobs.js';
import { AdminQueries } from './admin/queries.js';
import { UserAdminService } from './admin/user-admin-service.js';
import { createApp } from './app.js';
import { startAuditPartitionKeeper } from './audit/partition-keeper.js';
import { ValkeyCounterStore } from './auth/counters.js';
import { AuthService } from './auth/service.js';
import { dbCheck, tenantCheck, valkeyCheck } from './checks.js';
import { type Config, loadConfig } from './config.js';
import { FilesService } from './files/files-service.js';
import { createRecordAccess } from './files/record-access.js';
import { Readiness } from './health.js';
import { createLogger } from './logger.js';
import { SmtpMailer } from './mail/mailer.js';
import { createMessaging } from './messaging/create.js';
import { NumberSeriesAdmin } from './numbering/number-series-admin.js';
import { RbacAdminService } from './rbac/admin-service.js';
import { ValkeyPermissionCache } from './rbac/cache.js';
import { createCatalog, moduleLabels } from './rbac/catalog.js';
import { PermissionService } from './rbac/permission-service.js';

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
// Catalog from module manifests + the license (dev provider: all features until P3-05).
const catalog = createCatalog();
const permissions = new PermissionService({ db: database.db, catalog, cache: permissionCache });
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
const files = new FilesService({
  db: database.db,
  driver: fileStorage,
  scanner: config.files.clamav
    ? new ClamdScanner(config.files.clamav.host, config.files.clamav.port)
    : new NoScanner(),
  signer: new FileLinkSigner(config.auth.secretKey),
  records: createRecordAccess(),
  counters,
  maxBytes: config.files.maxBytes,
  requireScan: config.files.requireScan,
  tenant: () => auth.tenant(),
});
// Messages through the client's own providers; the env SMTP only as the e-mail fallback (P1-10).
const messaging = createMessaging({
  db: database.db,
  templates: catalog.messageTemplates,
  secretKey: config.auth.secretKey,
  fallbackMailer: mailer,
});
const app = createApp({
  logger,
  readiness,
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
    users: new UserAdminService(database.db, permissions),
    audit: new AuditQueries(database.db),
    jobs: new JobsAdmin(
      database.db,
      createJobCatalog([...SYSTEM_JOBS, filesPurgeJob(fileStorage)]),
      systemQueue,
    ),
  },
  files,
  // Number series (P1-09): document types of enabled modules/features only.
  numberSeries: new NumberSeriesAdmin(database.db, catalog.documentTypes),
  trustProxy: config.trustProxy,
});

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
