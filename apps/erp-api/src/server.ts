// erp-api entry point: `pnpm --filter @nexus/erp-api dev` (watch) or `start` (built).
import { createDb } from '@nexus/db';

import { createApp } from './app.js';
import { dbCheck } from './checks.js';
import { type Config, loadConfig } from './config.js';
import { Readiness } from './health.js';
import { createLogger } from './logger.js';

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
const readiness = new Readiness().register('db', dbCheck(database.pool));
const app = createApp({ logger, readiness });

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
