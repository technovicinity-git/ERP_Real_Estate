// License state (docs/05 §3.3, P3-05): pure evaluation of a verified license, the last verified
// heartbeat answer, the install's fingerprint and the trusted time. Worst component wins:
//   active → grace (works, warned) → readonly (view/report/export only) ; invalid refuses to run.
// Never deletes or encrypts data — read-only is the strongest consequence.
import type { HeartbeatAnswer, LicensePayload } from './license.js';

export type LicenseState = 'active' | 'grace' | 'readonly' | 'invalid';

export type LicenseReason =
  | 'not_yet_valid'
  | 'expired'
  | 'heartbeat_overdue'
  | 'not_activated'
  | 'fingerprint_mismatch'
  | 'revoked'
  | 'clock_rollback'
  /** A modified runtime (05 §6): read-only once the delay has passed. */
  | 'integrity_failed';

export interface LicenseEvaluation {
  state: LicenseState;
  reasons: LicenseReason[];
  /** When grace ends (earliest of the running grace periods), else null. */
  graceUntil: Date | null;
}

export interface EvaluateInput {
  license: LicensePayload;
  /** The latest heartbeat answer (signature already verified) for THIS license, if any. */
  heartbeat: HeartbeatAnswer | null;
  /** The install's current fingerprint (`sha256:…`). */
  fingerprint: string;
  /** Trusted time (see `trustedNow`). */
  now: Date;
  /** Trusted time was taken from stored/server time because the system clock went back. */
  clockRolledBack?: boolean;
  /** Since when an integrity check (files or metadata) has been failing; null = passing. */
  integrityFailedSince?: Date | null;
}

const DAY = 86_400_000;
const HOUR = 3_600_000;
const RANK: Record<LicenseState, number> = { active: 0, grace: 1, readonly: 2, invalid: 3 };

export function evaluateLicense(input: EvaluateInput): LicenseEvaluation {
  const { license, heartbeat, now } = input;
  const t = now.getTime();
  let state: LicenseState = 'active';
  const reasons = new Set<LicenseReason>();
  const graces: number[] = [];
  const worse = (s: LicenseState, reason: LicenseReason) => {
    reasons.add(reason);
    if (RANK[s] > RANK[state]) state = s;
  };
  /** Grace until `deadline`, read-only after it. */
  const graceThen = (deadline: number, reason: LicenseReason) => {
    if (t > deadline) worse('readonly', reason);
    else {
      worse('grace', reason);
      graces.push(deadline);
    }
  };

  if (input.clockRolledBack) reasons.add('clock_rollback');
  if (t < new Date(license.notBefore).getTime() - 5 * 60_000) worse('invalid', 'not_yet_valid');

  // Expiry: grace for `grace.expiryDays`, then read-only.
  const expires = new Date(license.expiresAt).getTime();
  if (t > expires) graceThen(expires + license.grace.expiryDays * DAY, 'expired');

  const answer = heartbeat && heartbeat.lid === license.lid ? heartbeat : null;
  if (answer?.status === 'revoked') worse('readonly', 'revoked');

  // Heartbeat freshness: from the last good answer (or issue time on a fresh install).
  const lastOk =
    answer && (answer.status === 'ok' || answer.status === 'renewed')
      ? new Date(answer.serverTime).getTime()
      : new Date(license.issuedAt).getTime();
  const heartbeatDeadline = lastOk + license.grace.heartbeatDays * DAY;
  if (t > lastOk + license.heartbeat.intervalHours * 2 * HOUR)
    graceThen(heartbeatDeadline, 'heartbeat_overdue');

  // Binding: not activated yet, or another machine (or the server asked to re-activate).
  if (!license.fingerprint)
    graceThen(
      new Date(license.issuedAt).getTime() + license.grace.heartbeatDays * DAY,
      'not_activated',
    );
  else if (license.fingerprint !== input.fingerprint || answer?.status === 'reactivate')
    graceThen(heartbeatDeadline, 'fingerprint_mismatch');

  // Integrity (05 §6): silent for the license's heartbeat grace days (the failure is reported to
  // the vendor; no visible signal), then read-only.
  if (input.integrityFailedSince) {
    const deadline = input.integrityFailedSince.getTime() + license.grace.heartbeatDays * DAY;
    if (t > deadline) worse('readonly', 'integrity_failed');
  }

  return {
    state,
    reasons: [...reasons],
    graceUntil: graces.length ? new Date(Math.min(...graces)) : null,
  };
}

/** Clock-rollback tolerance (05 §4): system time may lag the trusted time by this much. */
export const CLOCK_TOLERANCE_MS = 5 * 60_000;

/**
 * Trusted time (05 §4): the system clock, unless it is behind the largest time already seen
 * (stored max-seen, the last signed server time) by more than the tolerance — then that time.
 */
export function trustedNow(
  system: Date,
  known: (Date | null | undefined)[],
): { now: Date; rolledBack: boolean } {
  const max = Math.max(
    ...known.filter((d): d is Date => d instanceof Date).map((d) => d.getTime()),
    0,
  );
  if (max - system.getTime() > CLOCK_TOLERANCE_MS) return { now: new Date(max), rolledBack: true };
  return { now: system, rolledBack: false };
}
