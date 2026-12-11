// Vendor auth (P3-01 AC: login + MFA works; MFA is mandatory): first sign-in enrols the
// authenticator, the temporary password is changed, later sign-ins need a code (replay-safe,
// recovery codes single use), lockout, timeouts, CSRF, permission keys, IP allowlist, audit.
import { hashPassword } from '@nexus/core-auth';
import { sql } from 'drizzle-orm';
import { Router } from 'express';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { requirePermission } from '../../src/auth/http.js';
import { auditLog, vendorUsers } from '../../src/db/schema.js';
import { Browser, buildApp, startWorld, totp, type World } from '../support/world.js';

const OWNER = { name: 'Owner One', email: 'owner@vendor.test' };
const NEW_PASSWORD = 'Vendor-owner-pass-2026';

let world: World;
let built: Awaited<ReturnType<typeof buildApp>>;
let tempPassword: string;
let secret: string;
let recoveryCodes: string[];

const errorCode = (res: { body: unknown }) =>
  (res.body as { error?: { code?: string } }).error?.code;

/** A route behind a permission key, like the P3-02 routes will be. */
const probe = Router().get(
  '/probe/licenses',
  requirePermission('cp.license.issue'),
  (_req, res) => {
    res.json({ ok: true });
  },
);

beforeAll(async () => {
  world = await startWorld();
  built = await buildApp(world, { routes: probe });
  ({ temporaryPassword: tempPassword } = await built.auth.createOwner(OWNER));
});

afterAll(async () => {
  await world?.close();
});

describe('first sign-in: MFA enrolment is mandatory', () => {
  let browser: Browser;
  const b = () => browser;

  it('the password step never signs in by itself', async () => {
    browser = new Browser(built.app);
    const res = await b().login(OWNER.email.toUpperCase(), tempPassword);
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body).toEqual({ stage: 'enroll' });
    expect(b().cookies.has('cp_session')).toBe(true);
  });

  it('an enrol session can only set up MFA', async () => {
    const me = await b().get('/auth/me');
    expect(me.status).toBe(200);
    expect(me.body).toMatchObject({
      stage: 'enroll',
      permissions: [],
      user: { email: OWNER.email, role: 'owner', mfaEnabled: false },
    });
    const probe = await b().get('/probe/licenses');
    expect(probe.status).toBe(403);
    expect(errorCode(probe)).toBe('MFA_SETUP_REQUIRED');
    expect(
      errorCode(
        await b().post('/auth/password/change', {
          currentPassword: tempPassword,
          newPassword: NEW_PASSWORD,
        }),
      ),
    ).toBe('MFA_SETUP_REQUIRED');
  });

  it('setup gives a secret; a wrong code is refused; the right one finishes sign-in', async () => {
    const setup = await b().post('/auth/mfa/setup');
    expect(setup.status).toBe(200);
    secret = (setup.body as { secret: string }).secret;
    expect((setup.body as { otpauthUri: string }).otpauthUri).toMatch(
      /^otpauth:\/\/totp\/Nexus%20Control:owner%40vendor\.test\?/,
    );
    const bad = await b().post('/auth/mfa/enable', { code: '000000' });
    expect(bad.status).toBe(400);
    expect(errorCode(bad)).toBe('VALIDATION_FAILED');
    const oldSession = b().cookies.get('cp_session');
    const ok = await b().post('/auth/mfa/enable', { code: totp(secret, world.clock.now) });
    expect(ok.status, JSON.stringify(ok.body)).toBe(200);
    recoveryCodes = (ok.body as { recoveryCodes: string[] }).recoveryCodes;
    expect(recoveryCodes).toHaveLength(10);
    expect(ok.body).toMatchObject({ user: { mfaEnabled: true, mustChangePassword: true } });
    expect(b().cookies.get('cp_session')).not.toBe(oldSession);
  });

  it('the temporary password must be changed before anything else', async () => {
    expect(errorCode(await b().get('/probe/licenses'))).toBe('PASSWORD_CHANGE_REQUIRED');
    const weak = await b().post('/auth/password/change', {
      currentPassword: tempPassword,
      newPassword: 'short',
    });
    expect(weak.status).toBe(400);
    const changed = await b().post('/auth/password/change', {
      currentPassword: tempPassword,
      newPassword: NEW_PASSWORD,
    });
    expect(changed.status, JSON.stringify(changed.body)).toBe(204);
    const probe = await b().get('/probe/licenses');
    expect(probe.status).toBe(200);
    const me = await b().get('/auth/me');
    expect((me.body as { permissions: string[] }).permissions).toContain('studio.package.publish');
    expect(me.body).toMatchObject({ stage: 'full', user: { mustChangePassword: false } });
  });

  it('signs out', async () => {
    expect((await b().post('/auth/logout')).status).toBe(204);
    expect(b().cookies.has('cp_session')).toBe(false);
    expect(errorCode(await b().get('/auth/me'))).toBe('UNAUTHENTICATED');
  });
});

describe('later sign-ins need a code', () => {
  it('pending session can only verify; a code works once; recovery codes are single use', async () => {
    world.clock.advanceMinutes(2);
    const b = new Browser(built.app);
    expect((await b.login(OWNER.email, NEW_PASSWORD)).body).toEqual({ stage: 'mfa' });
    expect(errorCode(await b.get('/auth/me'))).toBe('MFA_REQUIRED');
    const code = totp(secret, world.clock.now);
    const ok = await b.post('/auth/mfa/verify', { code });
    expect(ok.status, JSON.stringify(ok.body)).toBe(200);
    expect(ok.body).toMatchObject({ user: { email: OWNER.email } });
    expect((await b.get('/probe/licenses')).status).toBe(200);
    expect(errorCode(await b.post('/auth/mfa/verify', { code }))).toBe('INVALID_STATE');

    // The same code again (another browser, same 30 s step): refused.
    const replay = new Browser(built.app);
    await replay.login(OWNER.email, NEW_PASSWORD);
    expect((await replay.post('/auth/mfa/verify', { code })).status).toBe(400);
    const rc = await replay.post('/auth/mfa/verify', { recoveryCode: recoveryCodes[0]! });
    expect(rc.status, JSON.stringify(rc.body)).toBe(200);

    const again = new Browser(built.app);
    await again.login(OWNER.email, NEW_PASSWORD);
    expect((await again.post('/auth/mfa/verify', { recoveryCode: recoveryCodes[0]! })).status).toBe(
      400,
    );
  });

  it('regenerates recovery codes with a fresh code', async () => {
    world.clock.advanceMinutes(1);
    const b = new Browser(built.app);
    await b.login(OWNER.email, NEW_PASSWORD);
    await b.post('/auth/mfa/verify', { code: totp(secret, world.clock.now) });
    world.clock.advanceMinutes(1);
    const res = await b.post('/auth/mfa/recovery-codes', { code: totp(secret, world.clock.now) });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    const fresh = (res.body as { recoveryCodes: string[] }).recoveryCodes;
    const old = new Browser(built.app);
    await old.login(OWNER.email, NEW_PASSWORD);
    expect((await old.post('/auth/mfa/verify', { recoveryCode: recoveryCodes[1]! })).status).toBe(
      400,
    );
    expect((await old.post('/auth/mfa/verify', { recoveryCode: fresh[0]! })).status).toBe(200);
  });
});

describe('protection', () => {
  it('refuses writes without the CSRF header', async () => {
    const b = new Browser(built.app);
    await b.get('/auth/csrf');
    const res = await b.post(
      '/auth/login',
      { email: OWNER.email, password: NEW_PASSWORD },
      { 'X-CSRF-Token': 'forged' },
    );
    expect(res.status).toBe(403);
  });

  it('answers unknown e-mails like wrong passwords and locks after 5 failures', async () => {
    const b = new Browser(built.app);
    b.ip = '203.0.113.50';
    const unknown = await b.login('nobody@vendor.test', 'x');
    expect(unknown.status).toBe(401);
    const wrong = await b.login(OWNER.email, 'wrong');
    expect(wrong.status).toBe(401);
    expect((wrong.body as { error: { message: string } }).error.message).toBe(
      (unknown.body as { error: { message: string } }).error.message,
    );
    // Wrong codes count toward the same lockout as wrong passwords.
    await b.login(OWNER.email, NEW_PASSWORD);
    expect((await b.post('/auth/mfa/verify', { code: '111111' })).status).toBe(400);
    for (let i = 0; i < 2; i++) await b.login(OWNER.email, 'wrong');
    const fifth = await b.login(OWNER.email, 'wrong');
    expect(fifth.status).toBe(401);
    const locked = await b.login(OWNER.email, NEW_PASSWORD);
    expect(locked.status).toBe(403);
    expect(errorCode(locked)).toBe('ACCOUNT_LOCKED');
    expect(Number(locked.headers['retry-after'])).toBeGreaterThan(0);
    world.clock.advanceMinutes(16);
    expect((await b.login(OWNER.email, NEW_PASSWORD)).body).toEqual({ stage: 'mfa' });
  });

  it('ends sessions after the idle timeout', async () => {
    world.clock.advanceMinutes(1);
    const b = new Browser(built.app);
    await b.login(OWNER.email, NEW_PASSWORD);
    await b.post('/auth/mfa/verify', { code: totp(secret, world.clock.now) });
    world.clock.advanceMinutes(31);
    const res = await b.get('/auth/me');
    expect(errorCode(res)).toBe('SESSION_EXPIRED');
    expect(b.cookies.has('cp_session')).toBe(false);
  });

  it('checks permission keys of the role, never the role name', async () => {
    const [support] = await world.owner.db
      .insert(vendorUsers)
      .values({
        name: 'Support Sam',
        email: 'sam@vendor.test',
        passwordHash: await hashPassword('Support-pass-2026'),
        role: 'support',
        mustChangePassword: false,
      })
      .returning({ id: vendorUsers.id });
    world.clock.advanceMinutes(1);
    const b = new Browser(built.app);
    expect((await b.login('sam@vendor.test', 'Support-pass-2026')).body).toEqual({
      stage: 'enroll',
    });
    const setup = await b.post('/auth/mfa/setup');
    await b.post('/auth/mfa/enable', {
      code: totp((setup.body as { secret: string }).secret, world.clock.now),
    });
    const me = await b.get('/auth/me');
    expect((me.body as { permissions: string[] }).permissions).toContain('cp.support.write');
    expect((me.body as { permissions: string[] }).permissions).not.toContain('cp.license.issue');
    expect((await b.get('/probe/licenses')).status).toBe(403);

    // Disabled: the open session ends at the next request.
    await world.owner.db
      .update(vendorUsers)
      .set({ status: 'disabled' })
      .where(sql`${vendorUsers.id} = ${support!.id}`);
    expect(errorCode(await b.get('/auth/me'))).toBe('SESSION_EXPIRED');
  });

  it('applies the optional IP allowlist', async () => {
    const limited = await buildApp(world, { ipAllowlist: ['198.51.100.0/24'], routes: probe });
    const outside = new Browser(limited.app);
    expect((await outside.get('/auth/csrf')).status).toBe(403);
    const inside = new Browser(limited.app);
    inside.ip = '198.51.100.20';
    expect((await inside.get('/auth/csrf')).status).toBe(204);
  });
});

describe('audit', () => {
  it('records sign-ins, MFA and password events; the app role cannot rewrite them', async () => {
    const rows = await world.owner.db.select({ action: auditLog.action }).from(auditLog);
    const actions = new Set(rows.map((r) => r.action));
    for (const a of [
      'login_password_ok',
      'mfa_enabled',
      'login',
      'password_changed',
      'mfa_failed',
      'login_failed',
      'lockout',
      'logout',
      'vendor_user_created',
    ]) {
      expect(actions.has(a), a).toBe(true);
    }
    await expect(world.app.db.execute(sql`delete from audit_log`)).rejects.toThrow();
    await expect(world.app.db.execute(sql`update audit_log set action = 'x'`)).rejects.toThrow();
  });
});
