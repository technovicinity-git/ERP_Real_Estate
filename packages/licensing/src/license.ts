// The signed license (docs/05 §3.1) and the agent ↔ license server messages (05 §4). Shared by
// control-api (issues, answers) and the runtime (verifies, P3-05/P3-06). The license is
// authoritative: `features` lists EVERY enabled feature (04 §3.3) — no implicit defaults.
import { z } from 'zod';

export const LICENSE_JWS_TYPE = 'nexus-license+jws';
export const HEARTBEAT_JWS_TYPE = 'nexus-heartbeat+jws';
export const ACTIVATION_JWS_TYPE = 'nexus-activation+jws';

const DataMode = z.enum(['readonly', 'hidden']);

export const LicensePayloadSchema = z.object({
  lid: z.string().regex(/^lic_[0-9a-f]{32}$/),
  kid: z.string(),
  clientId: z.uuid(),
  clientName: z.string(),
  instanceId: z.uuid(),
  /** Bound at activation; null until then. */
  installId: z.string().nullable(),
  fingerprint: z.string().nullable(),
  /** The agent's Ed25519 public key (PEM), bound at activation: heartbeats must be signed with it. */
  agentPublicKey: z.string().nullable(),
  edition: z.string(),
  modules: z.array(z.string()),
  features: z.array(z.string()),
  disabledItems: z.array(z.string()),
  disabledFeatureData: z.record(z.string(), DataMode),
  limits: z.object({
    namedUsers: z.number().int().positive(),
    companies: z.number().int().positive(),
    branches: z.number().int().positive(),
  }),
  issuedAt: z.iso.datetime(),
  notBefore: z.iso.datetime(),
  expiresAt: z.iso.datetime(),
  heartbeat: z.object({ intervalHours: z.number().int().positive() }),
  grace: z.object({ expiryDays: z.number().int().min(0), heartbeatDays: z.number().int().min(0) }),
  channel: z.enum(['stable', 'beta']),
  watermark: z.string(),
});
export type LicensePayload = z.infer<typeof LicensePayloadSchema>;

/** Installer → license server (05 §4). Fingerprint factors arrive already hashed. */
export const ActivateRequestSchema = z.object({
  licenseKey: z.string().regex(/^NX(-[A-Z0-9]{5}){5}$/),
  installId: z.string().min(8).max(100),
  fingerprint: z.string().regex(/^sha256:[0-9a-f]{64}$/),
  domain: z.string().min(1).max(253),
  agentPublicKey: z.string().includes('BEGIN PUBLIC KEY').max(2000),
});
export type ActivateRequest = z.infer<typeof ActivateRequestSchema>;

export const ActivateResponseSchema = z.object({
  /** The signed license, now bound to this install. */
  license: z.string(),
  serverTime: z.iso.datetime(),
});
export type ActivateResponse = z.infer<typeof ActivateResponseSchema>;

/** Agent → license server every `heartbeat.intervalHours`; the body is signed with the agent key. */
export const HeartbeatRequestSchema = z.object({
  lid: z.string(),
  installId: z.string(),
  fingerprint: z.string(),
  version: z.string().max(40),
  packageVersion: z.number().int().min(0).nullable(),
  activeUsers: z.number().int().min(0),
  namedUsers: z.number().int().min(0),
  companies: z.number().int().min(0),
  dbSizeMb: z.number().int().min(0).optional(),
  diskFreeMb: z.number().int().min(0).optional(),
  /** Size of the data disk, for the "disk free < 10%" rule (04 §6). */
  diskTotalMb: z.number().int().min(0).optional(),
  errors24h: z.number().int().min(0).optional(),
  /** Result of the last backup run by the agent, when it runs backups. */
  lastBackup: z.object({ at: z.iso.datetime(), ok: z.boolean() }).optional(),
  /** Integrity self-checks of the runtime (05 §6, P9-02): files of each app, metadata. */
  integrity: z
    .object({
      status: z.enum(['ok', 'failed']),
      failedSince: z.iso.datetime().nullable(),
      /** `erp-api: modified: server.jsc` … */
      problems: z.array(z.string().max(300)).max(50),
    })
    .optional(),
  nonce: z.string().regex(/^[A-Za-z0-9_-]{16,64}$/),
  ts: z.iso.datetime(),
});
export type HeartbeatRequest = z.infer<typeof HeartbeatRequestSchema>;

/** Header carrying the agent's detached signature of `canonicalJson(body)`. */
export const AGENT_SIGNATURE_HEADER = 'X-Agent-Signature';

/** The payload of the signed heartbeat answer (JWS `nexus-heartbeat+jws`). */
export const HeartbeatAnswerSchema = z.object({
  status: z.enum(['ok', 'renewed', 'revoked', 'reactivate']),
  lid: z.string(),
  /** Echo of the request nonce: the answer belongs to this heartbeat. */
  nonce: z.string(),
  /** Trusted time (clock-rollback detection, 05 §4). */
  serverTime: z.iso.datetime(),
  newLicense: z.string().optional(),
  reason: z.string().optional(),
});
export type HeartbeatAnswer = z.infer<typeof HeartbeatAnswerSchema>;
