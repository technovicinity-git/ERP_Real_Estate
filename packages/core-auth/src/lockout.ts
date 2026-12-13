// Account lockout rule (09 §1): N consecutive failures → locked for M minutes.
export interface LockoutPolicy {
  maxFailedAttempts: number;
  lockMinutes: number;
}

export const DEFAULT_LOCKOUT: LockoutPolicy = { maxFailedAttempts: 5, lockMinutes: 15 };

/** Is the account locked at `now`? */
export function isLocked(lockedUntil: Date | null, now: Date): boolean {
  return lockedUntil !== null && lockedUntil.getTime() > now.getTime();
}

/**
 * State after one more failed attempt. The counter keeps counting while locked out is
 * prevented by the caller (a locked account never reaches password verification).
 */
export function afterFailure(
  failedCount: number,
  now: Date,
  policy: LockoutPolicy = DEFAULT_LOCKOUT,
): { failedCount: number; lockedUntil: Date | null; lockedNow: boolean } {
  const next = failedCount + 1;
  if (next >= policy.maxFailedAttempts) {
    return {
      failedCount: 0,
      lockedUntil: new Date(now.getTime() + policy.lockMinutes * 60_000),
      lockedNow: true,
    };
  }
  return { failedCount: next, lockedUntil: null, lockedNow: false };
}

/** Whole seconds until the lock ends (for `Retry-After`), at least 1. */
export function retryAfterSeconds(lockedUntil: Date, now: Date): number {
  return Math.max(1, Math.ceil((lockedUntil.getTime() - now.getTime()) / 1000));
}
