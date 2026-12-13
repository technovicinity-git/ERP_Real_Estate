// Environment configuration of control-api, validated once at startup (docs/04 §7, 10).
import { isIP } from 'node:net';

import { z } from 'zod';

/** CP_AUTH_SECRET_KEY in .env.example — development only; production refuses it. */
export const DEV_EXAMPLE_CP_SECRET_KEY = 'ZGV2LW9ubHktbmV4dXMtY29udHJvbC1rZXktMzJieXQ=';

const booleanString = z
  .enum(['true', 'false', '1', '0'])
  .transform((v) => v === 'true' || v === '1');

const minutes = (max: number, def: number) => z.coerce.number().int().min(1).max(max).default(def);

/** `203.0.113.0/24, 198.51.100.7, 2001:db8::/32` → entries; empty = no allowlist. */
const AllowList = z
  .string()
  .default('')
  .transform((raw, ctx) => {
    const entries = raw
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    for (const entry of entries) {
      const [address = '', prefix] = entry.split('/');
      const family = isIP(address);
      const max = family === 6 ? 128 : 32;
      if (!family || (prefix !== undefined && !(/^\d+$/.test(prefix) && Number(prefix) <= max))) {
        ctx.addIssue({ code: 'custom', message: `not an IP address or CIDR: "${entry}"` });
      }
    }
    return entries;
  });

const EnvSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  CONTROL_API_PORT: z.coerce.number().int().min(1).max(65_535).default(4100),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info'),
  /** App role on the control database — never the owner. */
  CONTROL_DATABASE_URL: z.url({ protocol: /^postgres(ql)?$/ }),
  /** Valkey: sign-in rate limits and failure counters. */
  VALKEY_URL: z.url({ protocol: /^rediss?$/ }),
  /** Vendor sessions are shorter than the runtime's (04 §7). */
  CP_IDLE_TIMEOUT_MIN: minutes(24 * 60, 30),
  CP_ABSOLUTE_TIMEOUT_H: minutes(24 * 7, 12),
  CP_MAX_FAILED: z.coerce.number().int().min(1).max(100).default(5),
  CP_LOCK_MIN: minutes(24 * 60, 15),
  CP_LOGIN_RATE_PER_MIN: z.coerce.number().int().min(1).max(10_000).default(10),
  COOKIE_SECURE: booleanString.optional(),
  TRUST_PROXY: z.string().default('loopback'),
  /** Its own key, never the runtime's AUTH_SECRET_KEY: seals vendor MFA secrets. */
  CP_AUTH_SECRET_KEY: z
    .string()
    .refine((v) => Buffer.from(v, 'base64').length === 32, 'must be 32 bytes, base64-encoded'),
  CP_MFA_ISSUER: z.string().min(1).max(64).default('Nexus Control'),
  /** Optional (04 §7): only these client IPs/CIDRs reach the API; empty = everyone. */
  CP_IP_ALLOWLIST: AllowList,
  /** Signing keys per purpose (P3-03): `<dir>/<purpose>/<kid>.key.pem` — an encrypted vault volume. */
  CP_SIGNING_DIR: z.string().min(1).default('./data/signing'),
  /** Registry token server (P9-04): its EC P-256 key (`pnpm registry:key`); unset = endpoint off. */
  REGISTRY_TOKEN_KEY_FILE: z.string().min(1).optional(),
  REGISTRY_TOKEN_ISSUER: z.string().min(1).default('nexus-control'),
  REGISTRY_SERVICE: z.string().min(1).default('nexus-registry'),
  REGISTRY_NAMESPACE: z
    .string()
    .regex(/^[a-z0-9]+(?:[._-][a-z0-9]+)*$/)
    .default('nexus'),
});

export interface ControlAuthConfig {
  idleTimeoutMinutes: number;
  absoluteTimeoutHours: number;
  maxFailedAttempts: number;
  lockMinutes: number;
  loginRatePerMinute: number;
  cookieSecure: boolean;
  secretKey: Buffer;
  mfaIssuer: string;
}

export interface ControlConfig {
  nodeEnv: 'development' | 'test' | 'production';
  port: number;
  logLevel: string;
  databaseUrl: string;
  valkeyUrl: string;
  trustProxy: string;
  ipAllowlist: string[];
  signingDir: string;
  auth: ControlAuthConfig;
  registry: {
    keyFile?: string | undefined;
    issuer: string;
    service: string;
    namespace: string;
  };
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): ControlConfig {
  // `NAME=` in .env means "not set" (as in erp-api): the default applies.
  const cleaned = Object.fromEntries(Object.entries(env).filter(([, value]) => value !== ''));
  const parsed = EnvSchema.safeParse(cleaned);
  if (!parsed.success) {
    const problems = parsed.error.issues
      .map((i) => `  ${i.path.join('.')}: ${i.message}`)
      .join('\n');
    throw new Error(
      `Invalid control-api configuration:\n${problems}\n` +
        'Copy the control-plane block (CONTROL_* and CP_* lines) from .env.example into your .env.',
    );
  }
  const e = parsed.data;
  if (e.NODE_ENV === 'production' && e.CP_AUTH_SECRET_KEY === DEV_EXAMPLE_CP_SECRET_KEY) {
    throw new Error(
      'CP_AUTH_SECRET_KEY is the development example: generate a real key for production',
    );
  }
  return {
    nodeEnv: e.NODE_ENV,
    port: e.CONTROL_API_PORT,
    logLevel: e.LOG_LEVEL,
    databaseUrl: e.CONTROL_DATABASE_URL,
    valkeyUrl: e.VALKEY_URL,
    trustProxy: e.TRUST_PROXY,
    ipAllowlist: e.CP_IP_ALLOWLIST,
    signingDir: e.CP_SIGNING_DIR,
    registry: {
      keyFile: e.REGISTRY_TOKEN_KEY_FILE,
      issuer: e.REGISTRY_TOKEN_ISSUER,
      service: e.REGISTRY_SERVICE,
      namespace: e.REGISTRY_NAMESPACE,
    },
    auth: {
      idleTimeoutMinutes: e.CP_IDLE_TIMEOUT_MIN,
      absoluteTimeoutHours: e.CP_ABSOLUTE_TIMEOUT_H,
      maxFailedAttempts: e.CP_MAX_FAILED,
      lockMinutes: e.CP_LOCK_MIN,
      loginRatePerMinute: e.CP_LOGIN_RATE_PER_MIN,
      cookieSecure: e.COOKIE_SECURE ?? e.NODE_ENV === 'production',
      secretKey: Buffer.from(e.CP_AUTH_SECRET_KEY, 'base64'),
      mfaIssuer: e.CP_MFA_ISSUER,
    },
  };
}
