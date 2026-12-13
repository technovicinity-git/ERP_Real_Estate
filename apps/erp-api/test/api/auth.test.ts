// AC (P1-02): login/logout/me, sessions with idle + absolute expiry, lockout, CSRF,
// rate limit, company context, forced password change, audit trail (09 §1, 07 §4.1).
import { CSRF_COOKIE, MeResponseSchema, SESSION_COOKIE } from '@nexus/contracts';
import { auditLog, sessions, users, withTenant } from '@nexus/db';
import { and, asc, eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { expectError } from '../support/app.js';
import {
  ADMIN,
  type AuthWorld,
  Browser,
  buildAuthApp,
  SALES,
  startAuthWorld,
} from '../support/auth.js';

let world: AuthWorld;

beforeAll(async () => {
  world = await startAuthWorld();
});

afterAll(async () => {
  await world?.close();
});

beforeEach(async () => {
  // Each test starts with Salma unlocked and her password unchanged.
  await world.owner.db
    .update(users)
    .set({ failedLoginCount: 0, lockedUntil: null, status: 'active' })
    .where(eq(users.id, world.salesId));
});

async function newBrowser(config = {}) {
  const { app } = await buildAuthApp(world, { config });
  return new Browser(app);
}

async function auditFor(userId: string | null) {
  return withTenant({ db: world.owner.db, tenantId: world.tenantId }, (tx) =>
    tx
      .select({ action: auditLog.action, after: auditLog.after })
      .from(auditLog)
      .where(userId ? eq(auditLog.userId, userId) : eq(auditLog.action, 'login_failed'))
      .orderBy(asc(auditLog.id)),
  );
}

describe('login', () => {
  it('signs in by username, sets HttpOnly session + readable CSRF cookies, and audits', async () => {
    const browser = await newBrowser();
    const res = await browser.login(SALES.username, SALES.password);
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({
      user: { username: 'salma', fullName: 'Salma Begum', locale: 'bn' },
      mustChangePassword: false,
    });
    const setCookies = (res.headers['set-cookie'] as unknown as string[]).join('\n');
    expect(setCookies).toMatch(new RegExp(`${SESSION_COOKIE}=[^;]+;.*HttpOnly.*SameSite=Lax`, 'i'));
    expect(setCookies).toMatch(new RegExp(`${CSRF_COOKIE}=[^;]+;(?!.*HttpOnly)`, 'i'));
    const audit = await auditFor(world.salesId);
    expect(audit.at(-1)?.action).toBe('login');
  });

  it('responses carry exactly the contract fields — never the password hash or lockout state', async () => {
    const browser = await newBrowser();
    const login = await browser.login(SALES.username, SALES.password);
    expect(Object.keys(login.body as object).sort()).toEqual([
      'mfaRequired',
      'mustChangePassword',
      'user',
    ]);
    expect(Object.keys((login.body as { user: object }).user).sort()).toEqual(
      [
        'email',
        'fullName',
        'id',
        'kind',
        'locale',
        'mfaEnabled',
        'mustChangePassword',
        'tz',
        'username',
      ].sort(),
    );
    const me = await browser.get('/auth/me');
    const raw = JSON.stringify([login.body, me.body]);
    for (const secret of [
      'passwordHash',
      'argon2',
      'failedLoginCount',
      'lockedUntil',
      'tokenHash',
      'csrfTokenHash',
      'mfaSecretEnc',
      'mfaLastStep',
    ]) {
      expect(raw).not.toContain(secret);
    }
  });

  it('accepts the e-mail address, case-insensitively', async () => {
    const res = await (await newBrowser()).login('SALMA@Demo.Test', SALES.password);
    expect(res.status).toBe(200);
  });

  it('a wrong password and an unknown user get the same answer', async () => {
    const wrong = await (await newBrowser()).login(SALES.username, 'nope-nope-nope');
    const unknown = await (await newBrowser()).login('nobody', 'nope-nope-nope');
    for (const res of [wrong, unknown]) {
      const error = expectError(res, 401, 'UNAUTHENTICATED');
      expect(error.message).toBe('Invalid username or password');
    }
  });

  it('an inactive account cannot sign in (told only with the right password)', async () => {
    await world.owner.db
      .update(users)
      .set({ status: 'inactive' })
      .where(eq(users.id, world.salesId));
    expectError(await (await newBrowser()).login(SALES.username, SALES.password), 403, 'FORBIDDEN');
    expectError(
      await (await newBrowser()).login(SALES.username, 'wrong-password'),
      401,
      'UNAUTHENTICATED',
    );
  });

  it('validates the body', async () => {
    const browser = await newBrowser();
    await browser.get('/auth/csrf');
    expectError(await browser.post('/auth/login', { username: '' }), 400, 'VALIDATION_FAILED');
  });
});

describe('lockout (AC)', () => {
  it('5 failures lock the account for 15 minutes — even the right password is refused', async () => {
    const browser = await newBrowser();
    for (let i = 0; i < 5; i++) {
      expectError(
        await browser.login(SALES.username, `wrong-${i}-password`),
        401,
        'UNAUTHENTICATED',
      );
    }
    const locked = await browser.login(SALES.username, SALES.password);
    const error = expectError(locked, 403, 'ACCOUNT_LOCKED');
    expect(error.message).toMatch(/15 minutes/);
    expect(locked.headers['retry-after']).toBe('900');

    const audit = (await auditFor(world.salesId)).map((a) => a.action);
    expect(audit.filter((a) => a === 'login_failed').length).toBeGreaterThanOrEqual(5);
    expect(audit).toContain('lockout');

    world.clock.advanceMinutes(14);
    expectError(await browser.login(SALES.username, SALES.password), 403, 'ACCOUNT_LOCKED');
    world.clock.advanceMinutes(1);
    expect((await browser.login(SALES.username, SALES.password)).status).toBe(200);
  });

  it('a successful login resets the counter', async () => {
    const browser = await newBrowser();
    for (let i = 0; i < 4; i++) await browser.login(SALES.username, 'wrong-password-x');
    expect((await browser.login(SALES.username, SALES.password)).status).toBe(200);
    for (let i = 0; i < 4; i++) await browser.login(SALES.username, 'wrong-password-y');
    expect((await browser.login(SALES.username, SALES.password)).status).toBe(200);
  });

  it('an unknown name "locks" the same way (no account enumeration)', async () => {
    const browser = await newBrowser();
    for (let i = 0; i < 5; i++) {
      expectError(await browser.login('ghost', 'wrong-password'), 401, 'UNAUTHENTICATED');
    }
    const res = await browser.login('ghost', 'wrong-password');
    expectError(res, 403, 'ACCOUNT_LOCKED');
    expect(Number(res.headers['retry-after'])).toBeGreaterThan(0);
  });
});

describe('sessions (AC: expiry)', () => {
  async function signedIn() {
    const browser = await newBrowser();
    expect((await browser.login(SALES.username, SALES.password)).status).toBe(200);
    return browser;
  }

  it('GET /auth/me returns the user, companies and session limits', async () => {
    const browser = await signedIn();
    const res = await browser.get('/auth/me');
    expect(res.status).toBe(200);
    const me = MeResponseSchema.parse(res.body);
    expect(me.user.username).toBe('salma');
    expect(me.isSuperAdmin).toBe(false);
    expect(me.companies).toEqual([
      expect.objectContaining({ id: world.companyId, code: 'DEMO', isDefault: true }),
    ]);
    expect(me.defaultCompanyId).toBe(world.companyId);
    expect(me.session.idleTimeoutMinutes).toBe(30);
  });

  it('without a session cookie → 401 UNAUTHENTICATED', async () => {
    expectError(await (await newBrowser()).get('/auth/me'), 401, 'UNAUTHENTICATED');
  });

  it('a forged token → 401 UNAUTHENTICATED', async () => {
    const browser = await newBrowser();
    browser.cookies.set(SESSION_COOKIE, 'forged-token-forged-token-forged-token-forg');
    expectError(await browser.get('/auth/me'), 401, 'UNAUTHENTICATED');
  });

  it('idle for 30 minutes → 401 SESSION_EXPIRED and the cookies are cleared', async () => {
    const browser = await signedIn();
    world.clock.advanceMinutes(29);
    expect((await browser.get('/auth/me')).status).toBe(200); // activity extends the session
    world.clock.advanceMinutes(29);
    expect((await browser.get('/auth/me')).status).toBe(200);
    world.clock.advanceMinutes(31);
    const res = await browser.get('/auth/me');
    expectError(res, 401, 'SESSION_EXPIRED');
    expect(browser.cookies.has(SESSION_COOKIE)).toBe(false);
  });

  it('the absolute limit (12 h) applies even with constant activity', async () => {
    const browser = await signedIn();
    for (let i = 0; i < 40; i++) {
      world.clock.advanceMinutes(25);
      const res = await browser.get('/auth/me');
      if (res.status !== 200) {
        expectError(res, 401, 'SESSION_EXPIRED');
        expect(i * 25 + 25).toBeGreaterThanOrEqual(12 * 60);
        return;
      }
    }
    expect.unreachable('the session should have ended at 12 h');
  });

  it('logout revokes the session; the old cookie no longer works', async () => {
    const browser = await signedIn();
    const token = browser.cookies.get(SESSION_COOKIE)!;
    expect((await browser.post('/auth/logout')).status).toBe(204);
    expect(browser.cookies.has(SESSION_COOKIE)).toBe(false);
    browser.cookies.set(SESSION_COOKIE, token);
    expectError(await browser.get('/auth/me'), 401, 'SESSION_EXPIRED');
    expect((await auditFor(world.salesId)).at(-1)?.action).toBe('logout');
  });

  it('only a hash of the token is stored', async () => {
    const browser = await signedIn();
    const token = browser.cookies.get(SESSION_COOKIE)!;
    const rows = await world.owner.db
      .select({ tokenHash: sessions.tokenHash })
      .from(sessions)
      .where(eq(sessions.userId, world.salesId));
    expect(rows.some((r) => r.tokenHash === token)).toBe(false);
    expect(rows.every((r) => /^[0-9a-f]{64}$/.test(r.tokenHash))).toBe(true);
  });
});

describe('CSRF', () => {
  it('a POST without X-CSRF-Token is refused', async () => {
    const browser = await newBrowser();
    await browser.login(SALES.username, SALES.password);
    expectError(await browser.post('/probe', {}, { 'X-CSRF-Token': '' }), 403, 'FORBIDDEN');
  });

  it('a header that differs from the cookie is refused', async () => {
    const browser = await newBrowser();
    await browser.login(SALES.username, SALES.password);
    expectError(
      await browser.post('/probe', {}, { 'X-CSRF-Token': 'something-else' }),
      403,
      'FORBIDDEN',
    );
  });

  it("a planted cookie + matching header isn't enough: it must be the session's token", async () => {
    const browser = await newBrowser();
    await browser.login(SALES.username, SALES.password);
    browser.cookies.set(CSRF_COOKIE, 'attacker-chosen-token');
    expectError(await browser.post('/probe'), 403, 'FORBIDDEN');
  });

  it('with the right token the request goes through; GET is never checked', async () => {
    const browser = await newBrowser();
    await browser.login(SALES.username, SALES.password);
    expect((await browser.post('/probe')).status).toBe(200);
    expect((await browser.get('/probe', { 'X-CSRF-Token': 'junk' })).status).toBe(200);
  });

  it('login itself needs the double-submit token (login CSRF)', async () => {
    const browser = await newBrowser();
    expectError(
      await browser.post('/auth/login', { username: SALES.username, password: SALES.password }),
      403,
      'FORBIDDEN',
    );
  });
});

describe('login rate limit', () => {
  it('the 11th attempt from one IP within a minute → 429 with Retry-After', async () => {
    const browser = await newBrowser();
    browser.ip = '198.51.100.9';
    for (let i = 0; i < 10; i++) await browser.login(`user${i}`, 'wrong-password');
    const res = await browser.login(SALES.username, SALES.password);
    expectError(res, 429, 'RATE_LIMITED');
    expect(Number(res.headers['retry-after'])).toBeGreaterThan(0);
    browser.ip = '198.51.100.10'; // another IP is unaffected
    expect((await browser.login(SALES.username, SALES.password)).status).toBe(200);
  });
});

describe('signed-in API rate limit and security headers (P9-08)', () => {
  it('limits each user, not the network: the user over the limit gets 429, another user does not', async () => {
    const a = await newBrowser({ apiRatePerMinute: 12 });
    a.ip = '198.51.100.20';
    await a.login(SALES.username, SALES.password);
    let last = await a.get('/probe');
    for (let i = 0; i < 12 && last.status === 200; i++) last = await a.get('/probe');
    expectError(last, 429, 'RATE_LIMITED');
    expect(Number(last.headers['retry-after'])).toBeGreaterThan(0);
    const b = await newBrowser({ apiRatePerMinute: 12 });
    b.ip = '198.51.100.20'; // same office network
    await b.login(ADMIN.username, ADMIN.password);
    expect((await b.get('/auth/me')).status).not.toBe(429);
  });

  it('every API answer carries the security headers', async () => {
    const browser = await newBrowser();
    const res = await browser.get('/auth/me');
    expect(res.headers['x-content-type-options']).toBe('nosniff');
    expect(res.headers['x-frame-options']).toBe('DENY');
    expect(res.headers['content-security-policy']).toBe(
      "default-src 'none'; frame-ancestors 'none'",
    );
    expect(res.headers['cache-control']).toBe('no-store');
    expect(res.headers['referrer-policy']).toBe('no-referrer');
  });
});

describe('company context', () => {
  it('defaults to the user default company; another company id is refused', async () => {
    const browser = await newBrowser();
    await browser.login(SALES.username, SALES.password);
    expect((await browser.get('/probe')).body).toEqual({
      user: { id: world.salesId, username: 'salma' },
      companyId: world.companyId,
    });
    expectError(
      await browser.get('/probe', { 'X-Company-Id': '0190f5a2-0000-7000-8000-00000000dead' }),
      403,
      'FORBIDDEN',
    );
  });

  it('switch-company accepts only a company the user can access', async () => {
    const browser = await newBrowser();
    await browser.login(SALES.username, SALES.password);
    expect(
      (await browser.post('/auth/switch-company', { companyId: world.companyId })).status,
    ).toBe(204);
    expectError(
      await browser.post('/auth/switch-company', {
        companyId: '0190f5a2-0000-7000-8000-00000000dead',
      }),
      403,
      'FORBIDDEN',
    );
  });
});

describe('forced password change (seeded admin)', () => {
  it('only me/logout/password change work until the password is changed', async () => {
    const browser = await newBrowser();
    const login = await browser.login(ADMIN.username, ADMIN.password);
    expect(login.body).toMatchObject({ mustChangePassword: true });
    expect((await browser.get('/auth/me')).body).toMatchObject({ isSuperAdmin: true });
    expectError(await browser.get('/probe'), 403, 'PASSWORD_CHANGE_REQUIRED');

    expectError(
      await browser.post('/auth/password/change', {
        currentPassword: 'wrong-current',
        newPassword: 'New-admin-pass-1',
      }),
      400,
      'VALIDATION_FAILED',
    );
    expectError(
      await browser.post('/auth/password/change', {
        currentPassword: ADMIN.password,
        newPassword: 'short',
      }),
      400,
      'VALIDATION_FAILED',
    );

    // A second device signed in before the change…
    const other = await newBrowser();
    await other.login(ADMIN.username, ADMIN.password);

    const oldToken = browser.cookies.get(SESSION_COOKIE);
    const changed = await browser.post('/auth/password/change', {
      currentPassword: ADMIN.password,
      newPassword: 'New-admin-pass-1',
    });
    expect(changed.status).toBe(204);
    expect(browser.cookies.get(SESSION_COOKIE)).not.toBe(oldToken); // rotated
    expect((await browser.get('/probe')).status).toBe(200); // this device continues
    expectError(await other.get('/auth/me'), 401, 'SESSION_EXPIRED'); // …is signed out

    const [admin] = await world.owner.db
      .select({ must: users.mustChangePassword })
      .from(users)
      .where(eq(users.id, world.adminId));
    expect(admin!.must).toBe(false);
    expect((await auditFor(world.adminId)).map((a) => a.action)).toContain('password_change');
    expect((await (await newBrowser()).login(ADMIN.username, 'New-admin-pass-1')).status).toBe(200);
  });
});

describe('row-level security still applies', () => {
  it('sessions are written by the app role into the instance tenant only', async () => {
    const rows = await world.owner.db
      .select({ tenantId: sessions.tenantId })
      .from(sessions)
      .where(and(eq(sessions.userId, world.salesId)));
    expect(rows.length).toBeGreaterThan(0);
    expect(rows.every((r) => r.tenantId === world.tenantId)).toBe(true);
  });
});
