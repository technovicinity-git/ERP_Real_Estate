import { describe, expect, it } from 'vitest';

import { afterFailure, isLocked, retryAfterSeconds } from '../../src/lockout.js';
import { hashToken, newToken, safeEqual } from '../../src/tokens.js';

describe('tokens', () => {
  it('are 43-character base64url strings from 32 random bytes, never repeated', () => {
    const tokens = new Set(Array.from({ length: 1000 }, newToken));
    expect(tokens.size).toBe(1000);
    for (const t of tokens) expect(t).toMatch(/^[A-Za-z0-9_-]{43}$/);
  });

  it('hash to a stable sha256 hex digest', () => {
    expect(hashToken('abc')).toBe(
      'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad',
    );
    expect(hashToken('abc')).not.toBe(hashToken('abd'));
  });

  it('safeEqual compares exactly', () => {
    expect(safeEqual('same-token', 'same-token')).toBe(true);
    expect(safeEqual('same-token', 'same-tokeN')).toBe(false);
    expect(safeEqual('short', 'longer-value')).toBe(false);
    expect(safeEqual('', '')).toBe(true);
  });
});

describe('lockout', () => {
  const now = new Date('2026-12-02T10:00:00Z');

  it('counts failures and locks for 15 minutes on the 5th', () => {
    let state = { failedCount: 0, lockedUntil: null as Date | null, lockedNow: false };
    for (let i = 1; i <= 4; i++) {
      state = afterFailure(state.failedCount, now);
      expect(state).toMatchObject({ failedCount: i, lockedUntil: null, lockedNow: false });
    }
    state = afterFailure(state.failedCount, now);
    expect(state.lockedNow).toBe(true);
    expect(state.lockedUntil?.toISOString()).toBe('2026-12-02T10:15:00.000Z');
    expect(state.failedCount).toBe(0);
  });

  it('honours a custom policy', () => {
    expect(
      afterFailure(1, now, { maxFailedAttempts: 2, lockMinutes: 1 }).lockedUntil?.toISOString(),
    ).toBe('2026-12-02T10:01:00.000Z');
  });

  it('isLocked / retryAfterSeconds', () => {
    const until = new Date('2026-12-02T10:15:00Z');
    expect(isLocked(until, now)).toBe(true);
    expect(isLocked(until, until)).toBe(false);
    expect(isLocked(null, now)).toBe(false);
    expect(retryAfterSeconds(until, now)).toBe(900);
    expect(retryAfterSeconds(until, new Date('2026-12-02T10:14:59.400Z'))).toBe(1);
  });
});
