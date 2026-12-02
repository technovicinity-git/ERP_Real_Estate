// Environment configuration, validated once at startup.
import { z } from 'zod';

const booleanString = z
  .enum(['true', 'false', '1', '0'])
  .transform((v) => v === 'true' || v === '1');

const EnvSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  ERP_API_PORT: z.coerce.number().int().min(1).max(65_535).default(4000),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info'),
  /** App role (`nexus_api`) — never the owner; see docs/06 §1. */
  DATABASE_URL: z.url({ protocol: /^postgres(ql)?$/ }),
  /** The instance's tenant (V1: one per instance, 02 §5) — the code given to db:seed. */
  ERP_TENANT_CODE: z.string().regex(/^[a-z0-9][a-z0-9-]{1,31}$/),
  /** Valkey (Redis protocol): login rate limits and failure counters (09 §1). */
  VALKEY_URL: z.url({ protocol: /^rediss?$/ }),
  AUTH_IDLE_TIMEOUT_MIN: z.coerce
    .number()
    .int()
    .min(1)
    .max(24 * 60)
    .default(30),
  AUTH_ABSOLUTE_TIMEOUT_H: z.coerce
    .number()
    .int()
    .min(1)
    .max(24 * 30)
    .default(12),
  AUTH_MAX_FAILED: z.coerce.number().int().min(1).max(100).default(5),
  AUTH_LOCK_MIN: z.coerce
    .number()
    .int()
    .min(1)
    .max(24 * 60)
    .default(15),
  AUTH_LOGIN_RATE_PER_MIN: z.coerce.number().int().min(1).max(10_000).default(10),
  /** `Secure` on cookies. Default: on in production, off in development (http://localhost). */
  COOKIE_SECURE: booleanString.optional(),
  /**
   * Which proxies to trust for the client IP (Express `trust proxy`): erp-web's rewrite in
   * dev, Caddy in production — both on the same host/network. Default: loopback only.
   */
  TRUST_PROXY: z.string().default('loopback'),
});

export interface AuthConfig {
  tenantCode: string;
  idleTimeoutMinutes: number;
  absoluteTimeoutHours: number;
  maxFailedAttempts: number;
  lockMinutes: number;
  loginRatePerMinute: number;
  cookieSecure: boolean;
}

export interface Config {
  nodeEnv: 'development' | 'test' | 'production';
  port: number;
  logLevel: z.infer<typeof EnvSchema>['LOG_LEVEL'];
  databaseUrl: string;
  valkeyUrl: string;
  trustProxy: string;
  auth: AuthConfig;
}

/**
 * Parses the environment. Throws one error that lists every invalid or missing variable.
 * An empty value (`X=` in .env) counts as not set, so defaults apply.
 */
export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const cleaned = Object.fromEntries(Object.entries(env).filter(([, value]) => value !== ''));
  const result = EnvSchema.safeParse(cleaned);
  if (!result.success) {
    const problems = result.error.issues
      .map((issue) => `  - ${issue.path.join('.')}: ${issue.message}`)
      .join('\n');
    throw new Error(`Invalid environment configuration:\n${problems}`);
  }
  const e = result.data;
  return {
    nodeEnv: e.NODE_ENV,
    port: e.ERP_API_PORT,
    logLevel: e.LOG_LEVEL,
    databaseUrl: e.DATABASE_URL,
    valkeyUrl: e.VALKEY_URL,
    trustProxy: e.TRUST_PROXY,
    auth: {
      tenantCode: e.ERP_TENANT_CODE,
      idleTimeoutMinutes: e.AUTH_IDLE_TIMEOUT_MIN,
      absoluteTimeoutHours: e.AUTH_ABSOLUTE_TIMEOUT_H,
      maxFailedAttempts: e.AUTH_MAX_FAILED,
      lockMinutes: e.AUTH_LOCK_MIN,
      loginRatePerMinute: e.AUTH_LOGIN_RATE_PER_MIN,
      cookieSecure: e.COOKIE_SECURE ?? e.NODE_ENV === 'production',
    },
  };
}
