// Runtime license service (docs/05 §3.3, §10, P3-05). Trusts only signed data: the license JWS
// and the latest heartbeat answer JWS the agent stores in the state folder (a hand-edited file
// fails the signature). Evaluates the state with trusted time, answers module/feature/limit
// questions and guards writes. Without a license file outside production it runs in `dev` mode
// (everything on) — production refuses to run without a valid license.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { AppError } from '@nexus/contracts';

import { fingerprint, readMachineId } from './fingerprint.js';
import { type PublicKeySet, verifyJws } from './jws.js';
import {
  HEARTBEAT_JWS_TYPE,
  type HeartbeatAnswer,
  HeartbeatAnswerSchema,
  LICENSE_JWS_TYPE,
  type LicensePayload,
  LicensePayloadSchema,
} from './license.js';
import { evaluateLicense, type LicenseReason, type LicenseState, trustedNow } from './state.js';

/** Files the agent keeps in the state folder (05 §4). */
export const STATE_FILES = {
  license: 'license.jws',
  heartbeat: 'heartbeat.jws',
  installId: 'install-id',
} as const;

/** DB-backed bits: the database's identity (fingerprint factor) and the max-seen time. */
export interface LicenseStore {
  dbIdentity(): Promise<string>;
  maxSeen(): Promise<Date | null>;
  /** Stores `max(stored, at)` — the trusted clock only moves forward. */
  recordSeen(at: Date): Promise<void>;
  /** Earliest start of a failing integrity check (05 §6), if any (optional for tools). */
  integrityFailedSince?(): Promise<Date | null>;
}

export interface LicenseStatus {
  mode: 'dev' | 'licensed';
  state: LicenseState;
  reasons: (LicenseReason | 'missing' | 'bad_signature' | 'malformed')[];
  lid: string | null;
  instanceId: string | null;
  expiresAt: string | null;
  graceUntil: string | null;
  /** Trusted time used for the evaluation. */
  at: string;
}

export interface RuntimeLicenseOptions {
  stateDir: string;
  keys: PublicKeySet;
  /** Primary domain of the instance (fingerprint factor). */
  domain: string;
  production: boolean;
  store: LicenseStore;
  machineId?: string;
  now?: () => Date;
}

export type LimitKey = 'namedUsers' | 'companies' | 'branches';

function readText(file: string): string | null {
  try {
    return readFileSync(file, 'utf8').trim() || null;
  } catch {
    return null;
  }
}

export class RuntimeLicense {
  private payload: LicensePayload | null = null;
  private heartbeat: HeartbeatAnswer | null = null;
  private problem: LicenseStatus['reasons'][number] | null = null;
  private currentFingerprint = '';
  private maxSeen: Date | null = null;
  private integrityFailedSince: Date | null = null;
  private readonly listeners: ((s: LicenseStatus) => void)[] = [];
  private last: LicenseStatus | null = null;
  private readonly now: () => Date;

  private constructor(private readonly opts: RuntimeLicenseOptions) {
    this.now = opts.now ?? (() => new Date());
  }

  static async load(opts: RuntimeLicenseOptions): Promise<RuntimeLicense> {
    const lic = new RuntimeLicense(opts);
    await lic.refresh();
    return lic;
  }

  get mode(): 'dev' | 'licensed' {
    return this.payload || this.problem !== 'missing' || this.opts.production ? 'licensed' : 'dev';
  }

  get license(): LicensePayload | null {
    return this.payload;
  }

  /**
   * The install's watermark (05 §7) for response headers, PDFs and pages: the license's, `dev`
   * in dev mode, `unlicensed` without a valid license.
   */
  get watermark(): string {
    if (this.payload) return this.payload.watermark;
    return this.mode === 'dev' ? 'dev' : 'unlicensed';
  }

  /** Re-reads the agent's files and the stored clock (call on a timer, e.g. every minute). */
  async refresh(): Promise<LicenseStatus> {
    const dir = this.opts.stateDir;
    const token = readText(join(dir, STATE_FILES.license));
    this.payload = null;
    this.problem = null;
    if (!token) this.problem = 'missing';
    else {
      try {
        const verified = verifyJws<unknown>(token, this.opts.keys, LICENSE_JWS_TYPE);
        const parsed = LicensePayloadSchema.safeParse(verified.payload);
        if (parsed.success) this.payload = parsed.data;
        else this.problem = 'malformed';
      } catch {
        this.problem = 'bad_signature';
      }
    }
    this.heartbeat = null;
    const answer = readText(join(dir, STATE_FILES.heartbeat));
    if (answer && this.payload) {
      try {
        const parsed = HeartbeatAnswerSchema.safeParse(
          verifyJws<unknown>(answer, this.opts.keys, HEARTBEAT_JWS_TYPE).payload,
        );
        if (parsed.success) this.heartbeat = parsed.data;
      } catch {
        // A forged or stale-key answer counts as no heartbeat.
      }
    }
    const installId = readText(join(dir, STATE_FILES.installId)) ?? '';
    this.currentFingerprint = fingerprint({
      installId,
      machineId: this.opts.machineId ?? readMachineId(),
      dbIdentity: await this.opts.store.dbIdentity(),
      domain: this.opts.domain,
    });
    this.maxSeen = await this.opts.store.maxSeen();
    this.integrityFailedSince = (await this.opts.store.integrityFailedSince?.()) ?? null;
    const status = this.status();
    if (status.mode === 'licensed' && status.state !== 'invalid')
      await this.opts.store.recordSeen(new Date(status.at));
    return status;
  }

  /** The install's fingerprint (what activation binds). */
  get fingerprint(): string {
    return this.currentFingerprint;
  }

  status(): LicenseStatus {
    const system = this.now();
    const serverTime = this.heartbeat ? new Date(this.heartbeat.serverTime) : null;
    const { now, rolledBack } = trustedNow(system, [this.maxSeen, serverTime]);
    let status: LicenseStatus;
    if (this.mode === 'dev') {
      status = {
        mode: 'dev',
        state: 'active',
        reasons: [],
        lid: null,
        instanceId: null,
        expiresAt: null,
        graceUntil: null,
        at: now.toISOString(),
      };
    } else if (!this.payload) {
      status = {
        mode: 'licensed',
        state: 'invalid',
        reasons: [this.problem ?? 'missing'],
        lid: null,
        instanceId: null,
        expiresAt: null,
        graceUntil: null,
        at: now.toISOString(),
      };
    } else {
      const e = evaluateLicense({
        license: this.payload,
        heartbeat: this.heartbeat,
        fingerprint: this.currentFingerprint,
        now,
        clockRolledBack: rolledBack,
        integrityFailedSince: this.integrityFailedSince,
      });
      status = {
        mode: 'licensed',
        state: e.state,
        reasons: e.reasons,
        lid: this.payload.lid,
        instanceId: this.payload.instanceId,
        expiresAt: this.payload.expiresAt,
        graceUntil: e.graceUntil?.toISOString() ?? null,
        at: now.toISOString(),
      };
    }
    if (this.last && (this.last.state !== status.state || this.last.lid !== status.lid)) {
      for (const cb of this.listeners) cb(status);
    }
    this.last = status;
    return status;
  }

  onChange(cb: (s: LicenseStatus) => void): void {
    this.listeners.push(cb);
  }

  hasModule(key: string): boolean {
    return this.mode === 'dev' || (this.payload?.modules.includes(key) ?? false);
  }

  hasFeature(key: string): boolean {
    return this.mode === 'dev' || (this.payload?.features.includes(key) ?? false);
  }

  /** Licensed limit; `Infinity` in dev mode. */
  limit(key: LimitKey): number {
    return this.mode === 'dev' ? Number.POSITIVE_INFINITY : (this.payload?.limits[key] ?? 0);
  }

  /** The selection for the module loader; null in dev mode (= everything on). */
  enabled(): {
    modules: string[];
    features: string[];
    disabledItems: string[];
    dataModes: Record<string, 'readonly' | 'hidden'>;
  } | null {
    if (this.mode === 'dev' || !this.payload) return null;
    return {
      modules: this.payload.modules,
      features: this.payload.features,
      disabledItems: this.payload.disabledItems,
      dataModes: this.payload.disabledFeatureData,
    };
  }

  /**
   * Throws unless the license allows `mode`: reads need a valid license; writes also refuse
   * read-only mode (402 LICENSE_READONLY). Called by the API middleware, the repository write
   * path and the worker — removing one check is not enough (05 §3.3).
   */
  assertActive(mode: 'read' | 'write' = 'write'): void {
    const s = this.status();
    if (s.state === 'invalid')
      throw new AppError('LICENSE_READONLY', 'This installation has no valid license', {
        details: s.reasons.map((r) => ({ path: 'license', code: r, message: r })),
      });
    if (mode === 'write' && s.state === 'readonly') {
      throw new AppError(
        'LICENSE_READONLY',
        'The license is in read-only mode: you can view, report and export, but not change data',
        {
          details: s.reasons.map((r) => ({ path: 'license', code: r, message: r })),
        },
      );
    }
  }
}

/** Public keys compiled into the release (05 §3.1); empty in source builds. */
export const EMBEDDED_LICENSE_KEYS: PublicKeySet = {};

/**
 * The verification keys: production uses the embedded keys only (a keys file next to a forged
 * license would defeat the point); development and tests may pass a keys file
 * (`LICENSE_PUBLIC_KEYS_FILE`: JSON `{kid: pem}` — e.g. from `GET /cp/v1/signing/keys`).
 */
export function licenseKeys(
  production: boolean,
  file = process.env['LICENSE_PUBLIC_KEYS_FILE'],
): PublicKeySet {
  if (production || !file) return EMBEDDED_LICENSE_KEYS;
  const text = readText(file);
  return text ? (JSON.parse(text) as Record<string, string>) : EMBEDDED_LICENSE_KEYS;
}
