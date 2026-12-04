// Worker configuration from the environment (docs/11 §1: Zod at every boundary). Same names as
// erp-api for the shared parts (DATABASE_URL, VALKEY_URL, ERP_TENANT_CODE, LOG_LEVEL).
import { z } from 'zod';

const EnvSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info'),
  DATABASE_URL: z.string().min(1),
  VALKEY_URL: z.string().min(1),
  ERP_TENANT_CODE: z.string().min(1).max(64),
  /** Event handler jobs processed in parallel. */
  WORKER_CONCURRENCY: z.coerce.number().int().min(1).max(64).default(4),
  /** How often the outbox relay looks for committed events. */
  WORKER_RELAY_INTERVAL_MS: z.coerce.number().int().min(100).max(60_000).default(1000),
  /** Uploaded files, the same folder as erp-api's (P1-08). */
  FILES_DIR: z.string().min(1).default('./data/files'),
});

export interface WorkerConfig {
  nodeEnv: 'development' | 'test' | 'production';
  logLevel: string;
  databaseUrl: string;
  valkeyUrl: string;
  tenantCode: string;
  concurrency: number;
  relayIntervalMs: number;
  filesDir: string;
}

export function loadWorkerConfig(env: NodeJS.ProcessEnv = process.env): WorkerConfig {
  const parsed = EnvSchema.safeParse(env);
  if (!parsed.success) {
    const lines = parsed.error.issues.map((i) => `  - ${i.path.join('.')}: ${i.message}`);
    throw new Error(`Invalid environment configuration:\n${lines.join('\n')}`);
  }
  const e = parsed.data;
  return {
    nodeEnv: e.NODE_ENV,
    logLevel: e.LOG_LEVEL,
    databaseUrl: e.DATABASE_URL,
    valkeyUrl: e.VALKEY_URL,
    tenantCode: e.ERP_TENANT_CODE,
    concurrency: e.WORKER_CONCURRENCY,
    relayIntervalMs: e.WORKER_RELAY_INTERVAL_MS,
    filesDir: e.FILES_DIR,
  };
}
