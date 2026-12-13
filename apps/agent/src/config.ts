// Agent configuration (docs/05 §4, 10 §5, P3-06). The agent runs next to erp-api on the client's
// server (its own container), shares the license state folder with erp-api and erp-worker, and
// talks to the control plane's license server.
import { z } from 'zod';

const EnvSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info'),
  /** The license server (control-api), e.g. https://license.nexus.example */
  CONTROL_PLANE_URL: z.url(),
  /** Shared with erp-api/erp-worker: license.jws, heartbeat.jws, install-id, agent key. */
  LICENSE_STATE_DIR: z.string().min(1).default('./data/license'),
  PRIMARY_DOMAIN: z.string().min(1).default('localhost'),
  /** App role: usage counts for heartbeats. */
  DATABASE_URL: z.string().min(1),
  /** Owner: config package installs (DDL), P3-13. */
  MIGRATION_DATABASE_URL: z.string().min(1),
  ERP_TENANT_CODE: z.string().min(1),
  /** Overrides the license's heartbeat interval (development only). */
  AGENT_HEARTBEAT_INTERVAL_MIN: z.coerce.number().int().min(1).max(10_080).optional(),
  AGENT_PACKAGE_POLL_MIN: z.coerce.number().int().min(1).max(10_080).default(60),
  /** The install's registry pull credentials (P9-04): written by the installer, revocable. */
  REGISTRY_USERNAME: z.string().min(1).optional(),
  REGISTRY_TOKEN: z.string().min(1).optional(),
  /** The nightly backup's result, written by `nexus backup scheduled` on the host (P9-07). */
  BACKUP_STATUS_FILE: z.string().min(1).optional(),
});

export interface AgentConfig {
  production: boolean;
  logLevel: string;
  controlPlaneUrl: string;
  stateDir: string;
  domain: string;
  databaseUrl: string;
  migrationDatabaseUrl: string;
  tenantCode: string;
  heartbeatIntervalMinutes: number | null;
  packagePollMinutes: number;
  registry: { username: string; token: string } | null;
  backupStatusFile: string | null;
}

export function loadAgentConfig(env: NodeJS.ProcessEnv = process.env): AgentConfig {
  const parsed = EnvSchema.safeParse(
    Object.fromEntries(Object.entries(env).filter(([, v]) => v !== '')),
  );
  if (!parsed.success) {
    const lines = parsed.error.issues.map((i) => `  - ${i.path.join('.')}: ${i.message}`);
    throw new Error(`Invalid agent configuration:\n${lines.join('\n')}`);
  }
  const e = parsed.data;
  return {
    production: e.NODE_ENV === 'production',
    logLevel: e.LOG_LEVEL,
    controlPlaneUrl: e.CONTROL_PLANE_URL.replace(/\/$/, ''),
    stateDir: e.LICENSE_STATE_DIR,
    domain: e.PRIMARY_DOMAIN,
    databaseUrl: e.DATABASE_URL,
    migrationDatabaseUrl: e.MIGRATION_DATABASE_URL,
    tenantCode: e.ERP_TENANT_CODE,
    heartbeatIntervalMinutes:
      e.NODE_ENV === 'production' ? null : (e.AGENT_HEARTBEAT_INTERVAL_MIN ?? null),
    packagePollMinutes: e.AGENT_PACKAGE_POLL_MIN,
    registry:
      e.REGISTRY_USERNAME && e.REGISTRY_TOKEN
        ? { username: e.REGISTRY_USERNAME, token: e.REGISTRY_TOKEN }
        : null,
    backupStatusFile: e.BACKUP_STATUS_FILE ?? null,
  };
}
