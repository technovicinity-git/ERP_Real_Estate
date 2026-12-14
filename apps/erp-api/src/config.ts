// Environment configuration, validated once at startup.
import { z } from 'zod';

/**
 * The AUTH_SECRET_KEY in .env.example — for local development only. Production refuses it:
 * anyone with the repository could decrypt MFA secrets sealed with it.
 */
export const DEV_EXAMPLE_SECRET_KEY = 'ZGV2LW9ubHktbmV4dXMtc2VjcmV0LWtleS0zMmJ5dGU=';

const booleanString = z
  .enum(['true', 'false', '1', '0'])
  .transform((v) => v === 'true' || v === '1');

const EnvSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  ERP_API_PORT: z.coerce.number().int().min(1).max(65_535).default(4000),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info'),
  /** App role (`nexus_api`) — never the owner; see docs/06 §1. */
  DATABASE_URL: z.url({ protocol: /^postgres(ql)?$/ }),
  /** Connections this process keeps to PostgreSQL (or PgBouncer) — docs/10 §9, P9-09. */
  DATABASE_POOL_MAX: z.coerce.number().int().min(2).max(200).default(20),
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
  /** Requests per minute per signed-in user (P9-08). */
  API_RATE_PER_MIN: z.coerce.number().int().min(10).max(100_000).default(600),
  /** `Secure` on cookies. Default: on in production, off in development (http://localhost). */
  COOKIE_SECURE: booleanString.optional(),
  /**
   * Which proxies to trust for the client IP (Express `trust proxy`): erp-web's rewrite in
   * dev, Caddy in production — both on the same host/network. Default: loopback only.
   */
  TRUST_PROXY: z.string().default('loopback'),
  /**
   * 32 random bytes, base64: encrypts MFA secrets and keys the HMAC of one-time codes
   * (09 §1). Generate: node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"
   */
  AUTH_SECRET_KEY: z
    .string()
    .refine((v) => Buffer.from(v, 'base64').length === 32, 'must be 32 bytes, base64-encoded'),
  /** Password-reset code lifetime (09 §1: 10 minutes). */
  AUTH_RESET_CODE_TTL_MIN: z.coerce.number().int().min(1).max(60).default(10),
  /** How long one "view as user" lasts before it ends by itself (09 §2.6 #8). */
  AUTH_VIEW_AS_MIN: z.coerce.number().int().min(1).max(240).default(30),
  /** Name shown in authenticator apps next to the account. */
  AUTH_MFA_ISSUER: z.string().min(1).max(64).default('Nexus ERP'),
  /** Uploaded files (P1-08): the local storage folder (the `files` volume in production). */
  FILES_DIR: z.string().min(1).default('./data/files'),
  /** The agent's state folder (P3-05): license.jws, heartbeat.jws, install-id. Shared with the agent. */
  LICENSE_STATE_DIR: z.string().min(1).default('./data/license'),
  /** Primary domain of this instance (license fingerprint factor, 05 §3.2). */
  PRIMARY_DOMAIN: z.string().min(1).default('localhost'),
  /** Largest upload, in megabytes. */
  FILES_MAX_MB: z.coerce.number().int().min(1).max(1024).default(25),
  /** Refuse uploads when no antivirus scanner answers (default: store them as unscanned). */
  FILES_REQUIRE_SCAN: booleanString.default(false),
  /** ClamAV daemon (optional `antivirus` compose profile); empty = no scanning. */
  CLAMAV_HOST: z.string().optional(),
  CLAMAV_PORT: z.coerce.number().int().min(1).max(65_535).default(3310),
  /** Outgoing e-mail (password-reset codes). Dev: Mailpit on localhost:1025. */
  SMTP_HOST: z.string().min(1).default('localhost'),
  SMTP_PORT: z.coerce.number().int().min(1).max(65_535).default(1025),
  /** Implicit TLS (port 465). STARTTLS on 587 is negotiated automatically when false. */
  SMTP_SECURE: booleanString.default(false),
  SMTP_USER: z.string().optional(),
  SMTP_PASS: z.string().optional(),
  MAIL_FROM: z.string().min(3).default('Nexus ERP <no-reply@nexus.local>'),
});

export interface AuthConfig {
  tenantCode: string;
  idleTimeoutMinutes: number;
  absoluteTimeoutHours: number;
  maxFailedAttempts: number;
  lockMinutes: number;
  loginRatePerMinute: number;
  apiRatePerMinute: number;
  cookieSecure: boolean;
  /** AUTH_SECRET_KEY, decoded (32 bytes). */
  secretKey: Buffer;
  resetCodeTtlMinutes: number;
  mfaIssuer: string;
  viewAsMinutes: number;
}

export interface FilesConfig {
  dir: string;
  maxBytes: number;
  requireScan: boolean;
  clamav: { host: string; port: number } | null;
}

export interface MailConfig {
  host: string;
  port: number;
  secure: boolean;
  user?: string;
  pass?: string;
  from: string;
}

export interface Config {
  nodeEnv: 'development' | 'test' | 'production';
  port: number;
  logLevel: z.infer<typeof EnvSchema>['LOG_LEVEL'];
  databaseUrl: string;
  databasePoolMax: number;
  valkeyUrl: string;
  trustProxy: string;
  auth: AuthConfig;
  mail: MailConfig;
  files: FilesConfig;
  license: { stateDir: string; domain: string };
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
  if (e.NODE_ENV === 'production' && e.AUTH_SECRET_KEY === DEV_EXAMPLE_SECRET_KEY) {
    throw new Error(
      'Invalid environment configuration:\n  - AUTH_SECRET_KEY: the development example key cannot be used in production',
    );
  }
  return {
    nodeEnv: e.NODE_ENV,
    port: e.ERP_API_PORT,
    logLevel: e.LOG_LEVEL,
    databaseUrl: e.DATABASE_URL,
    databasePoolMax: e.DATABASE_POOL_MAX,
    valkeyUrl: e.VALKEY_URL,
    trustProxy: e.TRUST_PROXY,
    auth: {
      tenantCode: e.ERP_TENANT_CODE,
      idleTimeoutMinutes: e.AUTH_IDLE_TIMEOUT_MIN,
      absoluteTimeoutHours: e.AUTH_ABSOLUTE_TIMEOUT_H,
      maxFailedAttempts: e.AUTH_MAX_FAILED,
      lockMinutes: e.AUTH_LOCK_MIN,
      loginRatePerMinute: e.AUTH_LOGIN_RATE_PER_MIN,
      apiRatePerMinute: e.API_RATE_PER_MIN,
      cookieSecure: e.COOKIE_SECURE ?? e.NODE_ENV === 'production',
      secretKey: Buffer.from(e.AUTH_SECRET_KEY, 'base64'),
      resetCodeTtlMinutes: e.AUTH_RESET_CODE_TTL_MIN,
      mfaIssuer: e.AUTH_MFA_ISSUER,
      viewAsMinutes: e.AUTH_VIEW_AS_MIN,
    },
    license: { stateDir: e.LICENSE_STATE_DIR, domain: e.PRIMARY_DOMAIN },
    files: {
      dir: e.FILES_DIR,
      maxBytes: e.FILES_MAX_MB * 1024 * 1024,
      requireScan: e.FILES_REQUIRE_SCAN,
      clamav: e.CLAMAV_HOST ? { host: e.CLAMAV_HOST, port: e.CLAMAV_PORT } : null,
    },
    mail: {
      host: e.SMTP_HOST,
      port: e.SMTP_PORT,
      secure: e.SMTP_SECURE,
      ...(e.SMTP_USER ? { user: e.SMTP_USER } : {}),
      ...(e.SMTP_PASS ? { pass: e.SMTP_PASS } : {}),
      from: e.MAIL_FROM,
    },
  };
}
