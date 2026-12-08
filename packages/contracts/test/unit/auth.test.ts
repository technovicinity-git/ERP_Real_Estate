import { describe, expect, it } from 'vitest';

import {
  ChangePasswordRequestSchema,
  CSRF_COOKIE,
  CSRF_HEADER,
  ForgotPasswordRequestSchema,
  LoginRequestSchema,
  LoginResponseSchema,
  MeResponseSchema,
  MfaDisableRequestSchema,
  MfaVerifyRequestSchema,
  ResetPasswordRequestSchema,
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
  mfaEnabled: false,
  kind: 'staff' as const,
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
      mfaRequired: false,
      user: { ...USER, passwordHash: '$argon2id$…', status: 'active', mfaSecretEnc: 'v1.x' },
      mustChangePassword: false,
      extra: 1,
    });
    expect(parsed).toEqual({ mfaRequired: false, user: USER, mustChangePassword: false });
  });

  it('login response: the MFA step carries nothing but the flag', () => {
    expect(LoginResponseSchema.parse({ mfaRequired: true, user: USER })).toEqual({
      mfaRequired: true,
    });
    expect(LoginResponseSchema.safeParse({ user: USER, mustChangePassword: false }).success).toBe(
      false,
    );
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
      mfa: { enabled: false, recoveryCodesRemaining: 0 },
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

describe('MFA and password-reset contracts (P1-03)', () => {
  it('verify takes a 6-digit code (spaces removed) or a recovery code — exactly one', () => {
    expect(MfaVerifyRequestSchema.parse({ code: '123 456' })).toEqual({ code: '123456' });
    expect(MfaVerifyRequestSchema.parse({ recoveryCode: ' abcde-fghjk ' })).toEqual({
      recoveryCode: 'abcde-fghjk',
    });
    for (const bad of [
      {},
      { code: '12345' },
      { code: '12a456' },
      { recoveryCode: 'short' },
      { code: '123456', recoveryCode: 'abcde-fghjk' },
    ]) {
      expect(MfaVerifyRequestSchema.safeParse(bad).success).toBe(false);
    }
  });

  it('disable needs a password and a code', () => {
    expect(MfaDisableRequestSchema.safeParse({ password: 'x', code: '123456' }).success).toBe(true);
    expect(MfaDisableRequestSchema.safeParse({ password: '', code: '123456' }).success).toBe(false);
    expect(MfaDisableRequestSchema.safeParse({ password: 'x', code: '12' }).success).toBe(false);
  });

  it('forgot/reset normalise the e-mail; the reset code is 6 digits', () => {
    expect(ForgotPasswordRequestSchema.parse({ email: ' Salma@Demo.TEST ' })).toEqual({
      email: 'salma@demo.test',
    });
    expect(ForgotPasswordRequestSchema.safeParse({ email: 'nope' }).success).toBe(false);
    expect(
      ResetPasswordRequestSchema.parse({ email: 'a@b.test', code: '012345', newPassword: 'x' }),
    ).toEqual({ email: 'a@b.test', code: '012345', newPassword: 'x' });
    expect(
      ResetPasswordRequestSchema.safeParse({ email: 'a@b.test', code: '1234', newPassword: 'x' })
        .success,
    ).toBe(false);
  });
});
