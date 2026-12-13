// Release registry and fleet monitoring (docs/04 §5–6, P3-14).
import { z } from 'zod';

import { AlertSchema } from './records.js';

export const SemverSchema = z.string().regex(/^\d+\.\d+\.\d+$/, 'Use a version like 1.2.0');

export const ReleaseSchema = z.object({
  id: z.uuid(),
  version: SemverSchema,
  channel: z.enum(['stable', 'beta']),
  changelog: z.string(),
  /** Image name → sha256 digest (pinned). */
  imageDigests: z.record(z.string(), z.string()),
  minDbVersion: z.string().nullable(),
  /** SHA-256 of the module manifests snapshot (the base metadata of this runtime version). */
  manifestHash: z.string(),
  modules: z.array(z.object({ key: z.string(), version: z.string() })),
  /** Signed release manifest (compact JWS, release key); null until published. */
  kid: z.string().nullable(),
  status: z.enum(['draft', 'published', 'yanked']),
  releasedAt: z.string().nullable(),
  yankedReason: z.string().nullable(),
  instances: z.number().int(),
  createdAt: z.string(),
});
export type Release = z.infer<typeof ReleaseSchema>;

const Digest = z.string().regex(/^sha256:[a-f0-9]{64}$/, 'Use sha256:<64 hex>');
export const CreateReleaseRequestSchema = z.object({
  version: SemverSchema,
  channel: z.enum(['stable', 'beta']).default('stable'),
  changelog: z.string().trim().min(1).max(20_000),
  imageDigests: z.record(z.string().regex(/^[a-z][a-z0-9-]{1,40}$/), Digest).default({}),
  minDbVersion: z.string().max(40).optional(),
});
export const YankReleaseRequestSchema = z.object({ reason: z.string().trim().min(3).max(500) });
export const ReleaseListResponseSchema = z.object({ data: z.array(ReleaseSchema) });
export const ReleaseResponseSchema = z.object({ release: ReleaseSchema });

export const FleetInstanceSchema = z.object({
  id: z.uuid(),
  name: z.string(),
  clientId: z.uuid(),
  clientName: z.string(),
  env: z.string(),
  status: z.string(),
  channel: z.string(),
  runtimeVersion: z.string().nullable(),
  packageVersion: z.number().int().nullable(),
  lastHeartbeatAt: z.string().nullable(),
  /** ok | late (> interval) | missing (≥ 48 h) | lost (≥ 7 d) | never */
  heartbeat: z.enum(['ok', 'late', 'missing', 'lost', 'never']),
  namedUsers: z.number().int().nullable(),
  userLimit: z.number().int().nullable(),
  diskFreePct: z.number().nullable(),
  dbSizeMb: z.number().int().nullable(),
  errors24h: z.number().int().nullable(),
  backupOk: z.boolean().nullable(),
  /** Minor versions behind the latest stable release of the same major (null = unknown). */
  versionsBehind: z.number().int().nullable(),
  openAlerts: z.number().int(),
});
export type FleetInstance = z.infer<typeof FleetInstanceSchema>;

export const MonitoringOverviewSchema = z.object({
  latestStable: z.string().nullable(),
  counts: z.object({
    instances: z.number().int(),
    healthy: z.number().int(),
    heartbeatMissing: z.number().int(),
    outdated: z.number().int(),
    openAlerts: z.number().int(),
    critical: z.number().int(),
  }),
  instances: z.array(FleetInstanceSchema),
  alerts: z.array(AlertSchema),
  evaluatedAt: z.string().nullable(),
});
export type MonitoringOverview = z.infer<typeof MonitoringOverviewSchema>;

export const EvaluateResponseSchema = z.object({
  opened: z.number().int(),
  resolved: z.number().int(),
  evaluatedAt: z.string(),
});
