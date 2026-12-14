// control-api process: config, database, Valkey, the app, graceful shutdown.
import { createLogger, Readiness, ValkeyCounterStore } from '@nexus/server-kit';
import { sql } from 'drizzle-orm';
import { Redis } from 'ioredis';

import { createApp } from './app.js';
import { VendorAuthService } from './auth/service.js';
import { CatalogService } from './catalog/service.js';
import { ClientService } from './clients/service.js';
import { loadConfig } from './config.js';
import { createControlDb } from './db/client.js';
import { LicenseService } from './licensing/service.js';
import { MonitoringService } from './monitoring/service.js';
import { registryAuthFromFiles, RegistryTokenService } from './registry/service.js';
import { ReleaseService } from './releases/service.js';
import { LocalFileKeyProvider, Signer } from './signing/keyring.js';
import { StudioService } from './studio/service.js';
import { SupportService } from './support/service.js';

const config = loadConfig();
const logger = createLogger({
  logLevel: config.logLevel,
  nodeEnv: config.nodeEnv,
  service: 'control-api',
});
const database = createControlDb(config.databaseUrl);
const valkey = new Redis(config.valkeyUrl, { maxRetriesPerRequest: 1, enableOfflineQueue: false });
valkey.on('error', (err) => logger.warn({ err }, 'Valkey connection error'));
const counters = new ValkeyCounterStore(valkey);

const readiness = new Readiness()
  .register('database', () => database.db.execute(sql`select 1`))
  .register('valkey', () => counters.ping());

const auth = await VendorAuthService.create({ db: database.db, counters, config: config.auth });
// Signing keys from files (dev / vault volume); a KMS-backed provider plugs in here (P3-03).
const signer = new Signer(new LocalFileKeyProvider(config.signingDir));
const clients = new ClientService(database.db);
const catalog = new CatalogService(database.db, clients);
const licenses = new LicenseService(database.db, signer, clients, catalog);
const releases = new ReleaseService(database.db, signer);
await releases.ensureCurrent();
const studio = new StudioService(database.db, clients, catalog, signer, undefined, releases);
const monitoring = new MonitoringService(database.db, releases);
const registry = new RegistryTokenService(database.db, registryAuthFromFiles(config.registry));
const app = createApp({
  logger,
  readiness,
  auth,
  counters,
  trustProxy: config.trustProxy,
  ipAllowlist: config.ipAllowlist,
  services: {
    clients,
    catalog,
    licenses,
    signer,
    studio,
    releases,
    monitoring,
    registry,
    support: new SupportService(database.db),
  },
});

// Monitoring rules (04 §6): every 10 minutes; one instance at a time is enough for a fleet.
const MONITOR_EVERY_MS = 10 * 60_000;
const monitor = setInterval(() => {
  monitoring
    .evaluate()
    .then((r) => {
      if (r.opened || r.resolved) logger.info(r, 'Monitoring rules evaluated');
    })
    .catch((err: unknown) => logger.warn({ err }, 'Monitoring rules failed'));
}, MONITOR_EVERY_MS);
monitor.unref();

const server = app.listen(config.port, () => {
  logger.info(
    { port: config.port, ipAllowlist: config.ipAllowlist.length },
    'control-api listening',
  );
});

function shutdown(signal: NodeJS.Signals) {
  logger.info({ signal }, 'control-api shutting down');
  readiness.markShuttingDown();
  clearInterval(monitor);
  server.close(() => {
    void Promise.allSettled([database.close(), valkey.quit()]).then(() => process.exit(0));
  });
  setTimeout(() => process.exit(1), 10_000).unref();
}
process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);
