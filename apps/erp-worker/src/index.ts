// erp-worker entry point: `pnpm --filter @nexus/erp-worker dev` (watch) or `start` (built).
import { LocalStorageDriver } from '@nexus/core-files';
import { IntegrationSecretBox, SmtpAdapter } from '@nexus/core-messaging';
import { createDb } from '@nexus/db';
import { sql } from 'drizzle-orm';

import { loadWorkerConfig, type WorkerConfig } from './config.js';
import { createLogger } from './logger.js';
import { createCatalog, createRegistry } from './registry.js';
import { startWorker } from './worker.js';

const SHUTDOWN_TIMEOUT_MS = 30_000;

let config: WorkerConfig;
try {
  config = loadWorkerConfig();
} catch (error) {
  process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
  process.exit(1);
}

const logger = createLogger(config);
const database = createDb({
  connectionString: config.databaseUrl,
  onPoolError: (err) => logger.warn({ err }, 'Idle database connection failed'),
});

// V1: one tenant per instance (02 §5), found through the SECURITY DEFINER lookup.
const { rows } = await database.db.execute<{ id: string | null }>(
  sql`select public.instance_tenant_id(${config.tenantCode}) as id`,
);
const tenantId = rows[0]?.id;
if (!tenantId) {
  logger.fatal({ tenantCode: config.tenantCode }, 'Tenant not found or not active');
  process.exit(1);
}

// BullMQ workers need blocking commands: no per-request retry limit.
const url = new URL(config.valkeyUrl);
const connection = {
  host: url.hostname,
  port: Number(url.port || 6379),
  ...(url.password ? { password: decodeURIComponent(url.password) } : {}),
  ...(url.username ? { username: decodeURIComponent(url.username) } : {}),
  maxRetriesPerRequest: null,
};

const worker = await startWorker({
  db: database.db,
  tenantId,
  connection,
  registry: createRegistry(database.db, {
    secrets: new IntegrationSecretBox(config.secretKey),
    // The server's SMTP (env) while the client has no e-mail provider of their own.
    emailFallback: new SmtpAdapter(
      {
        host: config.mail.host,
        port: config.mail.port,
        security: config.mail.secure ? 'tls' : 'none',
        username: config.mail.user ?? '',
        fromAddress: config.mail.from.address,
        fromName: config.mail.from.name,
      },
      config.mail.pass ? { password: config.mail.pass } : {},
    ),
  }),
  // Same storage as erp-api (FILES_DIR): the orphan purge deletes their bytes (P1-08).
  catalog: createCatalog(new LocalStorageDriver(config.filesDir)),
  logger,
  concurrency: config.concurrency,
  relayIntervalMs: config.relayIntervalMs,
});

function shutdown(signal: NodeJS.Signals): void {
  logger.info({ signal }, 'erp-worker shutting down (finishing running jobs)');
  setTimeout(() => {
    logger.error('Forced exit: jobs did not finish in time');
    process.exit(1);
  }, SHUTDOWN_TIMEOUT_MS).unref();
  worker
    .stop()
    .then(() => database.close())
    .then(() => {
      logger.info('erp-worker stopped');
      process.exit(0);
    })
    .catch((err: unknown) => {
      logger.error({ err }, 'Shutdown failed');
      process.exit(1);
    });
}

process.once('SIGTERM', shutdown);
process.once('SIGINT', shutdown);
