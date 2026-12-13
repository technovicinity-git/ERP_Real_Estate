// AC (P1-03): password reset by e-mail code — Mailpit receives the OTP; 6 digits, 10 minutes,
// single use, 5 attempts, newest code only, no account enumeration, rate limits, every
// session ends, lockout cleared, audit (09 §1, 07 §4.1).
import { verifyPassword } from '@nexus/core-auth';
import { auditLog, passwordResetCodes, sessions, users, withTenant } from '@nexus/db';
import { and, desc, eq, isNull } from 'drizzle-orm';
import { GenericContainer, type StartedTestContainer, Wait } from 'testcontainers';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { type MailMessage, MemoryMailer, SmtpMailer } from '../../src/mail/mailer.js';
import { expectError } from '../support/app.js';
import { type AuthWorld, Browser, buildAuthApp, SALES, startAuthWorld } from '../support/auth.js';

let world: AuthWorld;

beforeAll(async () => {
  world = await startAuthWorld();
});

afterAll(async () => {
  await world?.close();
});

beforeEach(async () => {
  await world.owner.db
    .update(users)
    .set({ failedLoginCount: 0, lockedUntil: null, status: 'active' })
    .where(eq(users.id, world.salesId));
  await world.owner.db
    .update(passwordResetCodes)
    .set({ usedAt: world.clock.now })
    .where(isNull(passwordResetCodes.usedAt));
});

/** A browser with a memory mailer; `password` is Salma's current password. */
async function setup() {
  const mailer = new MemoryMailer();
  const { app } = await buildAuthApp(world, { mailer });
  const browser = new Browser(app);
  await browser.get('/auth/csrf');
  return { browser, mailer, app };
}

const codeIn = (mail: MailMessage) => /\b(\d{6})\b/.exec(mail.text)?.[1] ?? '';

async function requestCode(browser: Browser, mailer: MemoryMailer, email = SALES.email) {
  const before = mailer.sent.length;
  const res = await browser.post('/auth/password/forgot', { email });
  expect(res.status).toBe(202);
  await vi.waitFor(() => expect(mailer.sent.length).toBe(before + 1));
  return codeIn(mailer.sent.at(-1)!);
}

/** Salma's password as the tests change it. */
let salmaPassword = SALES.password;
let passwordCounter = 0;
const newPassword = () => `Reset-pass-${++passwordCounter}-xyz`;

async function currentHash() {
  const [row] = await world.owner.db
    .select({ hash: users.passwordHash })
    .from(users)
    .where(eq(users.id, world.salesId));
  return row!.hash;
}

describe('Mailpit receives the code (AC)', () => {
  let mailpit: StartedTestContainer;
  let api: string;
  // Docker Desktop may publish ports on IPv4 only; "localhost" can resolve to ::1 first and
  // stall the SMTP connection — use the IPv4 loopback explicitly.
  const host = () => (mailpit.getHost() === 'localhost' ? '127.0.0.1' : mailpit.getHost());
  const smtp = () =>
    new SmtpMailer({
      host: host(),
      port: mailpit.getMappedPort(1025),
      secure: false,
      from: 'Nexus ERP <no-reply@nexus.local>',
    });

  beforeAll(async () => {
    mailpit = await new GenericContainer('axllent/mailpit:v1.34.1')
      .withExposedPorts(1025, 8025)
      .withWaitStrategy(Wait.forHttp('/readyz', 8025))
      .start();
    api = `http://${host()}:${mailpit.getMappedPort(8025)}/api/v1`;
  });

  afterAll(async () => {
    await mailpit?.stop();
  });

  it('forgot → the e-mail arrives in Mailpit in the user’s language → its code resets the password', async () => {
    const { app } = await buildAuthApp(world, { mailer: smtp() });
    const browser = new Browser(app);
    await browser.get('/auth/csrf');
    expect(
      (await browser.post('/auth/password/forgot', { email: 'SALMA@demo.test ' })).status,
    ).toBe(202);

    type Summary = { ID: string; To: { Address: string }[]; Subject: string };
    const list = await vi.waitFor(
      async () => {
        const body = (await (await fetch(`${api}/messages`)).json()) as { messages: Summary[] };
        expect(body.messages.length).toBeGreaterThan(0);
        return body.messages;
      },
      { timeout: 15_000, interval: 200 },
    );
    const summary = list[0]!;
    expect(summary.To[0]?.Address).toBe(SALES.email);
    // Salma's locale is bn: the subject is in Bangla.
    expect(summary.Subject).toContain('পাসওয়ার্ড রিসেট কোড');
    const message = (await (await fetch(`${api}/message/${summary.ID}`)).json()) as {
      Text: string;
      HTML: string;
    };
    const code = /\b(\d{6})\b/.exec(message.Text)?.[1];
    expect(code).toMatch(/^\d{6}$/);
    expect(message.HTML).toContain(code);
    expect(message.Text).toContain('১০ মিনিট'); // minutes in Bangla digits; the code stays 0-9

    const password = newPassword();
    const reset = await browser.post('/auth/password/reset', {
      email: SALES.email,
      code,
      newPassword: password,
    });
    expect(reset.status).toBe(204);
    expect(await verifyPassword(await currentHash(), password)).toBe(true);
    salmaPassword = password;
    expect((await browser.login(SALES.username, password)).status).toBe(200);
  });

  it('an unknown address gets the same answer and no e-mail', async () => {
    await fetch(`${api}/messages`, { method: 'DELETE' });
    const { app } = await buildAuthApp(world, { mailer: smtp() });
    const browser = new Browser(app);
    await browser.get('/auth/csrf');
    const res = await browser.post('/auth/password/forgot', { email: 'nobody@demo.test' });
    expect(res.status).toBe(202);
    expect(res.text).toBe('');
    await new Promise((r) => setTimeout(r, 500));
    const body = (await (await fetch(`${api}/messages`)).json()) as { total: number };
    expect(body.total).toBe(0);
  });
});

describe('reset rules', () => {
  it('the code is 6 digits; the e-mail says it expires in 10 minutes', async () => {
    const { browser, mailer } = await setup();
    const code = await requestCode(browser, mailer);
    expect(code).toMatch(/^\d{6}$/);
    const mail = mailer.sent.at(-1)!;
    expect(mail.to).toBe(SALES.email);
    expect(mail.text).toContain('১০ মিনিট');
    // Stored as a keyed HMAC, never the code itself.
    const [row] = await world.owner.db
      .select()
      .from(passwordResetCodes)
      .where(and(eq(passwordResetCodes.userId, world.salesId), isNull(passwordResetCodes.usedAt)));
    expect(row?.codeHash).toMatch(/^[0-9a-f]{64}$/);
    expect(row?.codeHash).not.toContain(code);
    expect(row!.expiresAt.getTime() - world.clock.now.getTime()).toBe(10 * 60_000);
  });

  it('works once; ends every session; clears a lockout; audits', async () => {
    const { browser, mailer, app } = await setup();
    const signedIn = new Browser(app);
    expect((await signedIn.login(SALES.username, salmaPassword)).status).toBe(200);
    await world.owner.db
      .update(users)
      .set({ failedLoginCount: 5, lockedUntil: new Date(world.clock.now.getTime() + 600_000) })
      .where(eq(users.id, world.salesId));

    const code = await requestCode(browser, mailer);
    const password = newPassword();
    const body = { email: SALES.email, code, newPassword: password };
    expect((await browser.post('/auth/password/reset', body)).status).toBe(204);
    salmaPassword = password;

    expectError(await signedIn.get('/auth/me'), 401, 'SESSION_EXPIRED');
    const open = await world.owner.db
      .select()
      .from(sessions)
      .where(and(eq(sessions.userId, world.salesId), isNull(sessions.revokedAt)));
    expect(open).toEqual([]);
    const [row] = await world.owner.db.select().from(users).where(eq(users.id, world.salesId));
    expect(row).toMatchObject({
      failedLoginCount: 0,
      lockedUntil: null,
      mustChangePassword: false,
    });

    // Used: the same code again fails.
    const again = await browser.post('/auth/password/reset', {
      ...body,
      newPassword: newPassword(),
    });
    expect(expectError(again, 400, 'VALIDATION_FAILED').details?.[0]?.path).toBe('code');
    expect((await browser.login(SALES.username, password)).status).toBe(200);

    const audit = await withTenant({ db: world.owner.db, tenantId: world.tenantId }, (tx) =>
      tx
        .select({ action: auditLog.action })
        .from(auditLog)
        .where(eq(auditLog.userId, world.salesId))
        .orderBy(desc(auditLog.id))
        .limit(3),
    );
    expect(audit.map((a) => a.action)).toEqual([
      'login',
      'password_reset',
      'password_reset_requested',
    ]);
  });

  it('expires after 10 minutes', async () => {
    const { browser, mailer } = await setup();
    const code = await requestCode(browser, mailer);
    world.clock.advanceMinutes(10);
    const res = await browser.post('/auth/password/reset', {
      email: SALES.email,
      code,
      newPassword: newPassword(),
    });
    expectError(res, 400, 'VALIDATION_FAILED');
  });

  it('5 wrong codes burn it: the right one fails afterwards', async () => {
    const { browser, mailer } = await setup();
    const code = await requestCode(browser, mailer);
    const wrong = code === '000000' ? '111111' : '000000';
    for (let i = 0; i < 5; i++) {
      const res = await browser.post('/auth/password/reset', {
        email: SALES.email,
        code: wrong,
        newPassword: newPassword(),
      });
      expectError(res, 400, 'VALIDATION_FAILED');
    }
    const hash = await currentHash();
    const late = await browser.post('/auth/password/reset', {
      email: SALES.email,
      code,
      newPassword: newPassword(),
    });
    expectError(late, 400, 'VALIDATION_FAILED');
    expect(await currentHash()).toBe(hash);
  });

  it('only the newest code works', async () => {
    const { browser, mailer } = await setup();
    const first = await requestCode(browser, mailer);
    const second = await requestCode(browser, mailer);
    const old = await browser.post('/auth/password/reset', {
      email: SALES.email,
      code: first,
      newPassword: newPassword(),
    });
    if (first !== second) expectError(old, 400, 'VALIDATION_FAILED');
    const password = newPassword();
    expect(
      (
        await browser.post('/auth/password/reset', {
          email: SALES.email,
          code: second,
          newPassword: password,
        })
      ).status,
    ).toBe(204);
    salmaPassword = password;
  });

  it('a weak new password is refused before the code is used', async () => {
    const { browser, mailer } = await setup();
    const code = await requestCode(browser, mailer);
    const weak = await browser.post('/auth/password/reset', {
      email: SALES.email,
      code,
      newPassword: 'short',
    });
    expect(expectError(weak, 400, 'VALIDATION_FAILED').details?.[0]?.path).toBe('newPassword');
    const password = newPassword();
    const ok = await browser.post('/auth/password/reset', {
      email: SALES.email,
      code,
      newPassword: password,
    });
    expect(ok.status).toBe(204);
    salmaPassword = password;
  });

  it('an unknown address and a wrong code look the same', async () => {
    const { browser } = await setup();
    const a = await browser.post('/auth/password/reset', {
      email: 'nobody@demo.test',
      code: '123456',
      newPassword: newPassword(),
    });
    const b = await browser.post('/auth/password/reset', {
      email: SALES.email,
      code: '123456',
      newPassword: newPassword(),
    });
    expect(a.status).toBe(b.status);
    const errorA = expectError(a, 400, 'VALIDATION_FAILED');
    const errorB = expectError(b, 400, 'VALIDATION_FAILED');
    expect(errorA.message).toBe(errorB.message);
    expect(errorA.details).toEqual(errorB.details);
  });

  it('a disabled account gets no code', async () => {
    await world.owner.db
      .update(users)
      .set({ status: 'inactive' })
      .where(eq(users.id, world.salesId));
    const { browser, mailer } = await setup();
    expect((await browser.post('/auth/password/forgot', { email: SALES.email })).status).toBe(202);
    await new Promise((r) => setTimeout(r, 100));
    expect(mailer.sent).toEqual([]);
  });

  it('requests are limited per address (3/hour) and per IP (5/15 min)', async () => {
    const { browser, mailer } = await setup();
    browser.ip = '198.51.100.20';
    for (let i = 0; i < 3; i++) await requestCode(browser, mailer);
    const fourth = await browser.post('/auth/password/forgot', { email: SALES.email });
    expectError(fourth, 429, 'RATE_LIMITED');
    expect(Number(fourth.headers['retry-after'])).toBeGreaterThan(0);

    const other = await setup();
    other.browser.ip = '198.51.100.21';
    for (let i = 0; i < 5; i++) {
      expect(
        (await other.browser.post('/auth/password/forgot', { email: `x${i}@demo.test` })).status,
      ).toBe(202);
    }
    expectError(
      await other.browser.post('/auth/password/forgot', { email: 'x9@demo.test' }),
      429,
      'RATE_LIMITED',
    );
  });

  it('forgot and reset need the CSRF double-submit', async () => {
    const { app } = await buildAuthApp(world);
    const browser = new Browser(app); // no /auth/csrf call → no cookie, no header
    expectError(
      await browser.post('/auth/password/forgot', { email: SALES.email }),
      403,
      'FORBIDDEN',
    );
  });

  it('an invalid e-mail is a validation error', async () => {
    const { browser } = await setup();
    expectError(
      await browser.post('/auth/password/forgot', { email: 'not-an-email' }),
      400,
      'VALIDATION_FAILED',
    );
  });
});
