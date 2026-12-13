// AC (P1-03): TOTP MFA — setup → enable (recovery codes), sign-in second step on a pending
// session, replay protection, recovery codes, lockout, regenerate, disable (09 §1, 07 §4.1).
import {
  MeResponseSchema,
  MfaSetupResponseSchema,
  RecoveryCodesResponseSchema,
  SESSION_COOKIE,
} from '@nexus/contracts';
import { base32Decode, hotp, totpStep } from '@nexus/core-auth';
import { auditLog, sessions, userRecoveryCodes, users, withTenant } from '@nexus/db';
import { and, asc, eq, gt, isNull, max } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { MFA_PENDING_MINUTES } from '../../src/auth/service.js';
import { expectError } from '../support/app.js';
import { type AuthWorld, Browser, buildAuthApp, SALES, startAuthWorld } from '../support/auth.js';

let world: AuthWorld;
/** Audit rows written before the current test are ignored. */
let auditMark = 0;

beforeAll(async () => {
  world = await startAuthWorld();
});

afterAll(async () => {
  await world?.close();
});

beforeEach(async () => {
  // Salma starts each test without MFA, unlocked, signed out everywhere.
  await world.owner.db
    .update(users)
    .set({
      mfaEnabled: false,
      mfaSecretEnc: null,
      mfaLastStep: null,
      failedLoginCount: 0,
      lockedUntil: null,
    })
    .where(eq(users.id, world.salesId));
  await world.owner.db.delete(userRecoveryCodes).where(eq(userRecoveryCodes.userId, world.salesId));
  await world.owner.db
    .update(sessions)
    .set({ revokedAt: world.clock.now, revokedReason: 'logout' })
    .where(and(eq(sessions.userId, world.salesId), isNull(sessions.revokedAt)));
  const [last] = await world.owner.db.select({ id: max(auditLog.id) }).from(auditLog);
  auditMark = last?.id ?? 0;
  // Move to a fresh 30-second step so a code from the previous test isn't a replay.
  world.clock.advanceMinutes(1);
});

const setupOf = (res: { body: unknown }) => MfaSetupResponseSchema.parse(res.body);
const codesOf = (res: { body: unknown }) =>
  RecoveryCodesResponseSchema.parse(res.body).recoveryCodes;

const codeFor = (secret: string, offsetSteps = 0) =>
  hotp(base32Decode(secret), totpStep(world.clock.now) + offsetSteps);

async function signedIn(config = {}) {
  const { app } = await buildAuthApp(world, { config });
  const browser = new Browser(app);
  expect((await browser.login(SALES.username, SALES.password)).status).toBe(200);
  return browser;
}

/** Signs in and turns MFA on; returns the browser, secret and recovery codes. */
async function withMfa() {
  const browser = await signedIn();
  const setup = await browser.post('/auth/mfa/setup');
  expect(setup.status).toBe(200);
  const { secret } = setupOf(setup);
  const enable = await browser.post('/auth/mfa/enable', { code: codeFor(secret) });
  expect(enable.status).toBe(200);
  world.clock.advanceMinutes(1); // the enabling code's step is now used
  return { browser, secret, recoveryCodes: codesOf(enable) };
}

async function salmaRow() {
  const [row] = await world.owner.db.select().from(users).where(eq(users.id, world.salesId));
  return row!;
}

async function actions() {
  const rows = await withTenant({ db: world.owner.db, tenantId: world.tenantId }, (tx) =>
    tx
      .select({ action: auditLog.action, after: auditLog.after })
      .from(auditLog)
      .where(and(eq(auditLog.userId, world.salesId), gt(auditLog.id, auditMark)))
      .orderBy(asc(auditLog.id)),
  );
  return rows;
}

describe('setup and enable', () => {
  it('setup returns a base32 secret and an otpauth URI; the secret is stored sealed', async () => {
    const browser = await signedIn();
    const res = await browser.post('/auth/mfa/setup');
    expect(res.status).toBe(200);
    const body = setupOf(res);
    expect(body.secret).toMatch(/^[A-Z2-7]{32}$/);
    const uri = new URL(body.otpauthUri);
    expect(uri.protocol).toBe('otpauth:');
    expect(uri.searchParams.get('secret')).toBe(body.secret);
    expect(uri.searchParams.get('issuer')).toBe('Nexus ERP');
    expect(decodeURIComponent(uri.pathname)).toContain(SALES.email);

    const row = await salmaRow();
    expect(row.mfaEnabled).toBe(false);
    expect(row.mfaSecretEnc).toMatch(/^v1\./);
    expect(row.mfaSecretEnc).not.toContain(body.secret);
  });

  it('enable with a wrong code fails on `code`; with the right one returns 10 recovery codes once', async () => {
    const browser = await signedIn();
    const body = setupOf(await browser.post('/auth/mfa/setup'));
    const wrong = await browser.post('/auth/mfa/enable', { code: '000000' });
    expect(expectError(wrong, 400, 'VALIDATION_FAILED').details?.[0]?.path).toBe('code');

    const ok = await browser.post('/auth/mfa/enable', { code: codeFor(body.secret) });
    expect(ok.status).toBe(200);
    const issued = codesOf(ok);
    expect(issued).toHaveLength(10);
    for (const c of issued) expect(c).toMatch(/^[a-z0-9]{5}-[a-z0-9]{5}$/);

    const stored = await world.owner.db
      .select({ hash: userRecoveryCodes.codeHash })
      .from(userRecoveryCodes)
      .where(eq(userRecoveryCodes.userId, world.salesId));
    expect(stored).toHaveLength(10);
    for (const { hash } of stored) {
      expect(hash).toMatch(/^[0-9a-f]{64}$/);
      expect(issued).not.toContain(hash);
    }

    const me = MeResponseSchema.parse((await browser.get('/auth/me')).body);
    expect(me.user.mfaEnabled).toBe(true);
    expect(me.mfa).toEqual({ enabled: true, recoveryCodesRemaining: 10 });
    expect((await actions()).map((a) => a.action)).toContain('mfa_enabled');
  });

  it('enable ends the other sessions, keeps this one', async () => {
    const other = await signedIn();
    const { browser } = await withMfa();
    expect((await browser.get('/auth/me')).status).toBe(200);
    expectError(await other.get('/auth/me'), 401, 'SESSION_EXPIRED');
  });

  it('setup or enable while MFA is on → 409 INVALID_STATE; enable before setup → 409', async () => {
    const { browser, secret } = await withMfa();
    expectError(await browser.post('/auth/mfa/setup'), 409, 'INVALID_STATE');
    expectError(
      await browser.post('/auth/mfa/enable', { code: codeFor(secret) }),
      409,
      'INVALID_STATE',
    );
    await world.owner.db
      .update(users)
      .set({ mfaEnabled: false, mfaSecretEnc: null })
      .where(eq(users.id, world.salesId));
    const fresh = await signedIn();
    expectError(await fresh.post('/auth/mfa/enable', { code: '123456' }), 409, 'INVALID_STATE');
  });

  it('a non-numeric code is rejected by the contract', async () => {
    const browser = await signedIn();
    await browser.post('/auth/mfa/setup');
    expectError(
      await browser.post('/auth/mfa/enable', { code: 'abcdef' }),
      400,
      'VALIDATION_FAILED',
    );
  });
});

describe('sign-in with MFA', () => {
  it('password → pending session (only verify/logout) → code → signed in with new cookies', async () => {
    const { secret } = await withMfa();
    const { app } = await buildAuthApp(world);
    const browser = new Browser(app);

    const login = await browser.login(SALES.username, SALES.password);
    expect(login.status).toBe(200);
    expect(login.body).toEqual({ mfaRequired: true });
    const pendingCookie = browser.cookies.get(SESSION_COOKIE)!;
    const [pending] = await world.owner.db
      .select({ stage: sessions.stage, expiresAt: sessions.expiresAt })
      .from(sessions)
      .where(
        and(
          eq(sessions.userId, world.salesId),
          eq(sessions.stage, 'mfa'),
          isNull(sessions.revokedAt),
        ),
      );
    expect(pending?.stage).toBe('mfa');
    expect(pending!.expiresAt.getTime() - world.clock.now.getTime()).toBe(
      MFA_PENDING_MINUTES * 60_000,
    );

    expectError(await browser.get('/auth/me'), 401, 'MFA_REQUIRED');
    expectError(await browser.post('/probe'), 401, 'MFA_REQUIRED');
    expectError(await browser.post('/auth/password/change', {}), 401, 'MFA_REQUIRED');

    const verify = await browser.post('/auth/mfa/verify', { code: codeFor(secret) });
    expect(verify.status).toBe(200);
    expect(verify.body).toMatchObject({
      mfaRequired: false,
      user: { username: 'salma', mfaEnabled: true },
      mustChangePassword: false,
    });
    expect(browser.cookies.get(SESSION_COOKIE)).not.toBe(pendingCookie);
    expect((await browser.get('/auth/me')).status).toBe(200);
    expectError(
      await browser.post('/auth/mfa/verify', { code: codeFor(secret, 1) }),
      409,
      'INVALID_STATE',
    );

    // The pending cookie no longer works.
    const stale = new Browser(app);
    stale.cookies.set(SESSION_COOKIE, pendingCookie);
    expectError(await stale.get('/auth/me'), 401, 'SESSION_EXPIRED');

    const log = (await actions()).slice(-1);
    expect(log[0]).toEqual({ action: 'login', after: { mfa: 'totp' } });
  });

  it('a code from the previous or next 30 s step works; the same step twice does not (replay)', async () => {
    const { secret } = await withMfa();
    const first = await signedIn();
    expect((await first.post('/auth/mfa/verify', { code: codeFor(secret, -1) })).status).toBe(200);

    const second = await signedIn();
    const replay = await second.post('/auth/mfa/verify', { code: codeFor(secret, -1) });
    expect(expectError(replay, 400, 'VALIDATION_FAILED').details?.[0]?.path).toBe('code');
    expect((await second.post('/auth/mfa/verify', { code: codeFor(secret, 1) })).status).toBe(200);
  });

  it('a recovery code signs in once (any case, without the dash) and is audited', async () => {
    const { recoveryCodes } = await withMfa();
    const code = recoveryCodes[3]!;
    const browser = await signedIn();
    const ok = await browser.post('/auth/mfa/verify', {
      recoveryCode: code.replace('-', '').toUpperCase(),
    });
    expect(ok.status).toBe(200);
    const me = MeResponseSchema.parse((await browser.get('/auth/me')).body);
    expect(me.mfa.recoveryCodesRemaining).toBe(9);
    expect((await actions()).slice(-2).map((a) => a.action)).toEqual([
      'login',
      'mfa_recovery_used',
    ]);

    const again = await signedIn();
    const reused = await again.post('/auth/mfa/verify', { recoveryCode: code });
    expect(expectError(reused, 400, 'VALIDATION_FAILED').details?.[0]?.path).toBe('recoveryCode');
  });

  it('wrong codes count toward the lockout: the 5th locks, ends the pending session and clears cookies', async () => {
    const { secret } = await withMfa();
    const browser = await signedIn();
    for (let i = 1; i <= 4; i++) {
      expectError(
        await browser.post('/auth/mfa/verify', { code: '000000' }),
        400,
        'VALIDATION_FAILED',
      );
    }
    const fifth = await browser.post('/auth/mfa/verify', { code: '000000' });
    expectError(fifth, 403, 'ACCOUNT_LOCKED');
    expect(fifth.headers['retry-after']).toBe('900');
    expect(browser.cookies.has(SESSION_COOKIE)).toBe(false);

    // Even the right password and code don't help while locked.
    expectError(await browser.login(SALES.username, SALES.password), 403, 'ACCOUNT_LOCKED');
    const log = (await actions()).map((a) => a.action);
    expect(log.filter((a) => a === 'mfa_failed')).toHaveLength(5);
    expect(log.at(-1)).toBe('lockout');

    world.clock.advanceMinutes(16);
    const later = await signedIn();
    expect((await later.post('/auth/mfa/verify', { code: codeFor(secret) })).status).toBe(200);
    expect((await salmaRow()).failedLoginCount).toBe(0);
  });

  it('wrong passwords before the code also count: password failures + code failures lock together', async () => {
    await withMfa();
    const { app } = await buildAuthApp(world);
    const browser = new Browser(app);
    for (let i = 0; i < 3; i++) await browser.login(SALES.username, 'wrong-password-x');
    expect((await browser.login(SALES.username, SALES.password)).body).toEqual({
      mfaRequired: true,
    });
    await browser.post('/auth/mfa/verify', { code: '000000' });
    expectError(await browser.post('/auth/mfa/verify', { code: '000000' }), 403, 'ACCOUNT_LOCKED');
  });

  it('the pending session ends after 5 minutes', async () => {
    const { secret } = await withMfa();
    const browser = await signedIn();
    world.clock.advanceMinutes(MFA_PENDING_MINUTES);
    expectError(
      await browser.post('/auth/mfa/verify', { code: codeFor(secret) }),
      401,
      'SESSION_EXPIRED',
    );
  });

  it('sign out from the pending step works', async () => {
    await withMfa();
    const browser = await signedIn();
    expect((await browser.post('/auth/logout')).status).toBe(204);
    expect(browser.cookies.has(SESSION_COOKIE)).toBe(false);
  });

  it('verify with neither or both fields is a validation error', async () => {
    await withMfa();
    const browser = await signedIn();
    expectError(await browser.post('/auth/mfa/verify', {}), 400, 'VALIDATION_FAILED');
    expectError(
      await browser.post('/auth/mfa/verify', { code: '123456', recoveryCode: 'abcde-fghjk' }),
      400,
      'VALIDATION_FAILED',
    );
  });
});

describe('recovery codes and disable', () => {
  it('regenerate needs a TOTP code; the old codes stop working', async () => {
    const { browser, secret, recoveryCodes } = await withMfa();
    expectError(
      await browser.post('/auth/mfa/recovery-codes', { code: '000000' }),
      400,
      'VALIDATION_FAILED',
    );
    const res = await browser.post('/auth/mfa/recovery-codes', { code: codeFor(secret) });
    expect(res.status).toBe(200);
    const fresh = codesOf(res);
    expect(fresh).toHaveLength(10);
    expect(fresh).not.toContain(recoveryCodes[0]);

    const other = await signedIn();
    const old = await other.post('/auth/mfa/verify', { recoveryCode: recoveryCodes[0] });
    expectError(old, 400, 'VALIDATION_FAILED');
    expect((await other.post('/auth/mfa/verify', { recoveryCode: fresh[0] })).status).toBe(200);
    expect((await actions()).map((a) => a.action)).toContain('mfa_recovery_regenerated');
  });

  it('disable needs the password and a code; then sign-in is password-only again', async () => {
    const { browser, secret } = await withMfa();
    const badPassword = await browser.post('/auth/mfa/disable', {
      password: 'not-my-password',
      code: codeFor(secret),
    });
    expect(expectError(badPassword, 400, 'VALIDATION_FAILED').details?.[0]?.path).toBe('password');
    const badCode = await browser.post('/auth/mfa/disable', {
      password: SALES.password,
      code: '000000',
    });
    expect(expectError(badCode, 400, 'VALIDATION_FAILED').details?.[0]?.path).toBe('code');

    const ok = await browser.post('/auth/mfa/disable', {
      password: SALES.password,
      code: codeFor(secret),
    });
    expect(ok.status).toBe(204);
    const row = await salmaRow();
    expect(row).toMatchObject({ mfaEnabled: false, mfaSecretEnc: null, mfaLastStep: null });
    const left = await world.owner.db
      .select()
      .from(userRecoveryCodes)
      .where(eq(userRecoveryCodes.userId, world.salesId));
    expect(left).toEqual([]);
    expect((await actions()).at(-1)?.action).toBe('mfa_disabled');

    const again = await buildAuthApp(world).then(({ app }) => new Browser(app));
    const login = await again.login(SALES.username, SALES.password);
    expect(login.body).toMatchObject({ mfaRequired: false, user: { mfaEnabled: false } });
  });

  it('disable accepts a recovery code instead of a TOTP code', async () => {
    const { browser, recoveryCodes } = await withMfa();
    const ok = await browser.post('/auth/mfa/disable', {
      password: SALES.password,
      code: recoveryCodes[0],
    });
    expect(ok.status).toBe(204);
  });

  it('too many wrong answers from a signed-in session → 429 with Retry-After', async () => {
    const { browser, secret } = await withMfa();
    for (let i = 0; i < 5; i++) {
      await browser.post('/auth/mfa/disable', { password: 'nope-nope-nope', code: '000000' });
    }
    const blocked = await browser.post('/auth/mfa/disable', {
      password: SALES.password,
      code: codeFor(secret),
    });
    expectError(blocked, 429, 'RATE_LIMITED');
    expect(Number(blocked.headers['retry-after'])).toBeGreaterThan(0);
  });

  it('regenerate or disable while MFA is off → 409 INVALID_STATE', async () => {
    const browser = await signedIn();
    expectError(
      await browser.post('/auth/mfa/recovery-codes', { code: '123456' }),
      409,
      'INVALID_STATE',
    );
    expectError(
      await browser.post('/auth/mfa/disable', { password: SALES.password, code: '123456' }),
      409,
      'INVALID_STATE',
    );
  });
});
