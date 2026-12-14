// Performance settings written to .env (docs/10 §9, P9-09): PostgreSQL memory from the server's
// RAM, erp-api replicas from its CPUs, the app's connection pool, and the optional PgBouncer.
// Only keys that are missing are added, so an operator's own values survive installs and updates
// (an update also adds them to installs made before P9-09).
import os from 'node:os';

import type { EnvFile } from './env-file.js';

export interface Host {
  memoryBytes: number;
  cpus: number;
}

export const thisHost = (): Host => ({ memoryBytes: os.totalmem(), cpus: os.cpus().length });

const MB = 1024 * 1024;
const mb = (bytes: number) => `${Math.max(1, Math.floor(bytes / MB))}MB`;

/** The values for a host; `pgbouncer` routes the app through the pooler. */
export function tuningFor(host: Host, pgbouncer = false): Record<string, string> {
  const ram = host.memoryBytes;
  return {
    // A quarter of RAM for PostgreSQL's cache (capped: the app and Chromium need memory too),
    // and what the OS page cache is likely to hold besides.
    PG_SHARED_BUFFERS: mb(Math.min(ram * 0.25, 8 * 1024 * MB)),
    PG_EFFECTIVE_CACHE_SIZE: mb(ram * 0.6),
    PG_WORK_MEM: '16MB',
    PG_MAINTENANCE_WORK_MEM: mb(Math.min(Math.max(ram * 0.05, 64 * MB), 1024 * MB)),
    PG_MAX_CONNECTIONS: '100',
    PG_SHM_SIZE: `${Math.min(Math.max(Math.floor((ram * 0.1) / MB), 256), 2048)}mb`,
    // Two erp-api processes from 4 CPUs (Node uses one core per process).
    API_REPLICAS: host.cpus >= 4 ? '2' : '1',
    DATABASE_POOL_MAX: '20',
    DB_HOST: pgbouncer ? 'pgbouncer' : 'postgres',
    DB_PORT: pgbouncer ? '6432' : '5432',
  };
}

/** Adds the missing performance keys; returns the keys it added. */
export function addTuning(env: EnvFile, host: Host = thisHost(), pgbouncer = false): string[] {
  const added: string[] = [];
  const values = tuningFor(host, pgbouncer);
  if (env.get('PG_SHARED_BUFFERS') === undefined)
    env.comment('').comment('Performance (docs/10 §9): PostgreSQL memory, API processes, pooling');
  for (const [key, value] of Object.entries(values)) {
    if (env.get(key) !== undefined) continue;
    env.set(key, value);
    added.push(key);
  }
  if (pgbouncer) {
    const profiles = (env.get('COMPOSE_PROFILES') ?? '').split(',').filter(Boolean);
    if (!profiles.includes('pgbouncer'))
      env.set('COMPOSE_PROFILES', [...profiles, 'pgbouncer'].join(','));
  }
  return added;
}
