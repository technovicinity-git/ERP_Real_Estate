// Worker configuration from the environment (docs/11 §1: Zod at every boundary). Same names as
// erp-api for the shared parts (DATABASE_URL, VALKEY_URL, ERP_TENANT_CODE, LOG_LEVEL).
import { z } from 'zod';

const EnvSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info'),
  DATABASE_URL: z.string().min(1),
  /** Connections this process keeps to PostgreSQL (or PgBouncer) — docs/10 §9, P9-09. */
  DATABASE_POOL_MAX: z.coerce.number().int().min(2).max(200).default(10),
  VALKEY_URL: z.string().min(1),
  ERP_TENANT_CODE: z.string().min(1).max(64),
  /** Event handler jobs processed in parallel. */
  WORKER_CONCURRENCY: z.coerce.number().int().min(1).max(64).default(4),
  /** How often the outbox relay looks for committed events. */
  WORKER_RELAY_INTERVAL_MS: z.coerce.number().int().min(100).max(60_000).default(1000),
  /** Uploaded files, the same folder as erp-api's (P1-08). */
  FILES_DIR: z.string().min(1).default('./data/files'),
  /** The agent's state folder (P3-05), shared with erp-api and the agent. */
  LICENSE_STATE_DIR: z.string().min(1).default('./data/license'),
  PRIMARY_DOMAIN: z.string().min(1).default('localhost'),
  /** Same key as erp-api: opens the client's sealed provider secrets (P1-10). */
  AUTH_SECRET_KEY: z
    .string()
    .min(1)
    .refine((v) => Buffer.from(v, 'base64').length === 32, 'must be 32 bytes, base64-encoded'),
  /** The server's SMTP: e-mail only while the client has no e-mail provider of their own. */
  SMTP_HOST: z.string().min(1).default('localhost'),
  SMTP_PORT: z.coerce.number().int().min(1).max(65_535).default(1025),
  SMTP_SECURE: z
    .enum(['true', 'false', '1', '0'])
    .transform((v) => v === 'true' || v === '1')
    .default(false),
  SMTP_USER: z.string().optional(),
  SMTP_PASS: z.string().optional(),
  MAIL_FROM: z.string().min(3).default('Nexus ERP <no-reply@nexus.local>'),
});

/** `Name <addr@x>` or `addr@x`. */
export function parseMailFrom(value: string): { name: string; address: string } {
  const m = /^\s*(.*?)\s*<([^>]+)>\s*$/.exec(value);
  return m
    ? { name: m[1]!.replace(/^"|"$/g, ''), address: m[2]! }
    : { name: '', address: value.trim() };
}

export interface WorkerConfig {
  nodeEnv: 'development' | 'test' | 'production';
  logLevel: string;
  databaseUrl: string;
  databasePoolMax: number;
  valkeyUrl: string;
  tenantCode: string;
  concurrency: number;
  relayIntervalMs: number;
  filesDir: string;
  license: { stateDir: string; domain: string };
  secretKey: Buffer;
  mail: {
    host: string;
    port: number;
    secure: boolean;
    user: string | undefined;
    pass: string | undefined;
    from: { name: string; address: string };
  };
}

export function loadWorkerConfig(env: NodeJS.ProcessEnv = process.env): WorkerConfig {
  // `NAME=` in .env means not set (defaults apply), as in erp-api.
  const parsed = EnvSchema.safeParse(
    Object.fromEntries(Object.entries(env).filter(([, v]) => v !== '')),
  );
  if (!parsed.success) {
    const lines = parsed.error.issues.map((i) => `  - ${i.path.join('.')}: ${i.message}`);
    throw new Error(`Invalid environment configuration:\n${lines.join('\n')}`);
  }
  const e = parsed.data;
  return {
    nodeEnv: e.NODE_ENV,
    logLevel: e.LOG_LEVEL,
    databaseUrl: e.DATABASE_URL,
    databasePoolMax: e.DATABASE_POOL_MAX,
    valkeyUrl: e.VALKEY_URL,
    tenantCode: e.ERP_TENANT_CODE,
    concurrency: e.WORKER_CONCURRENCY,
    relayIntervalMs: e.WORKER_RELAY_INTERVAL_MS,
    filesDir: e.FILES_DIR,
    license: { stateDir: e.LICENSE_STATE_DIR, domain: e.PRIMARY_DOMAIN },
    secretKey: Buffer.from(e.AUTH_SECRET_KEY, 'base64'),
    mail: {
      host: e.SMTP_HOST,
      port: e.SMTP_PORT,
      secure: e.SMTP_SECURE,
      user: e.SMTP_USER,
      pass: e.SMTP_PASS,
      from: parseMailFrom(e.MAIL_FROM),
    },
  };
}
