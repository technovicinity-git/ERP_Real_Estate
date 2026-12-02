import { describe, expect, it } from 'vitest';

import {
  ChangePasswordRequestSchema,
  CSRF_COOKIE,
  CSRF_HEADER,
  LoginRequestSchema,
  LoginResponseSchema,
  MeResponseSchema,
  SESSION_COOKIE,
  SwitchCompanyRequestSchema,
} from '../../src/auth.js';

const USER = {
  id: '0190f5a2-0000-7000-8000-000000000001',
  username: 'salma',
  fullName: 'Salma Begum',
  email: null,
  locale: 'bn',
  tz: 'Asia/Dhaka',
  mustChangePassword: false,
} as const;

describe('auth contracts (07 §4.1)', () => {
  it('cookie and header names', () => {
    expect([SESSION_COOKIE, CSRF_COOKIE, CSRF_HEADER]).toEqual([
      'nexus_session',
      'nexus_csrf',
      'X-CSRF-Token',
    ]);
  });

  it('login request trims the username and requires both fields', () => {
    expect(LoginRequestSchema.parse({ username: '  salma ', password: 'x' })).toEqual({
      username: 'salma',
      password: 'x',
    });
    expect(LoginRequestSchema.safeParse({ username: ' ', password: 'x' }).success).toBe(false);
    expect(LoginRequestSchema.safeParse({ username: 'salma', password: '' }).success).toBe(false);
  });

  it('responses strip unknown fields (nothing internal can leak through them)', () => {
    const parsed = LoginResponseSchema.parse({
      user: { ...USER, passwordHash: '$argon2id$…', status: 'active' },
      mustChangePassword: false,
      extra: 1,
    });
    expect(parsed).toEqual({ user: USER, mustChangePassword: false });
  });

  it('me response validates companies, permissions and session', () => {
    const me = {
      user: USER,
      isSuperAdmin: false,
      roles: [{ key: 'sales', name: { en: 'Sales' } }],
      companies: [
        {
          id: '0190f5a2-0000-7000-8000-000000000002',
          code: 'DEMO',
          name: 'Demo',
          isDefault: true,
          branchIds: null,
        },
      ],
      defaultCompanyId: '0190f5a2-0000-7000-8000-000000000002',
      permissions: [],
      session: { expiresAt: '2026-12-02T16:00:00.000Z', idleTimeoutMinutes: 30 },
    };
    expect(MeResponseSchema.parse(me)).toEqual(me);
    expect(MeResponseSchema.safeParse({ ...me, defaultCompanyId: 'not-a-uuid' }).success).toBe(
      false,
    );
  });

  it('password change and company switch requests', () => {
    expect(
      ChangePasswordRequestSchema.safeParse({ currentPassword: 'a', newPassword: 'b' }).success,
    ).toBe(true);
    expect(
      ChangePasswordRequestSchema.safeParse({ currentPassword: '', newPassword: 'b' }).success,
    ).toBe(false);
    expect(SwitchCompanyRequestSchema.safeParse({ companyId: 'x' }).success).toBe(false);
  });
});
