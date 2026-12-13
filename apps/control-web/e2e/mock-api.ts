// Mocked control-api for E2E (deterministic, no database): /cp/v1/auth/* with the same shapes,
// cookies and error codes as the real API (apps/control-api/test/api/auth.test.ts covers it).
import type { VendorMeResponse, VendorUser } from '@nexus/control-contracts';
import type { BrowserContext, Route } from '@playwright/test';

import { MockConsole } from './mock-console';

export const E2E_PASSWORD = 'Right-password-1';
export const E2E_TOTP = '123456';
export const E2E_RECOVERY = 'abcde-fghjk';
// nosemgrep: generic.secrets.security.detected-generic-secret.detected-generic-secret -- the public RFC 6238 example secret, test data only
export const E2E_SECRET = 'JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP';
/** First sign-in: enrolment then password change. */
export const NEW_OWNER = 'new.owner@vendor.test';
/** MFA already on. */
export const STAFF = 'staff@vendor.test';
export const E2E_CODES = Array.from(
  { length: 10 },
  (_, i) => `k7m2p-x9q${String(i).padStart(2, '2')}`,
);

type Stage = 'mfa' | 'enroll' | 'full';

const SUPPORT_PERMISSIONS = [
  'cp.client.read',
  'cp.instance.read',
  'cp.support.read',
  'cp.support.write',
  'cp.monitoring.read',
];

export class MockApi {
  readonly calls: string[] = [];
  readonly bodies: Record<string, unknown[]> = {};
  user: VendorUser = {
    id: '0190f5a2-0000-7000-8000-0000000000a1',
    name: 'Selina Haque',
    email: STAFF,
    role: 'support',
    locale: 'en',
    mfaEnabled: true,
    mustChangePassword: false,
  };
  stage: Stage = 'full';
  permissions: string[] = SUPPORT_PERMISSIONS;
  /** Clients, instances, subscriptions, licenses (P3-02/P3-04). */
  readonly console = new MockConsole();

  async install(context: BrowserContext) {
    await context.route('**/cp/v1/**', (route) => this.handle(route));
  }

  private json(route: Route, status: number, body: unknown, headers: Record<string, string> = {}) {
    return route.fulfill({
      status,
      contentType: 'application/json',
      body: JSON.stringify(body),
      headers,
    });
  }

  private error(route: Route, status: number, code: string, message: string, details?: unknown[]) {
    return this.json(route, status, {
      error: { code, message, requestId: 'req_e2e', ...(details ? { details } : {}) },
    });
  }

  private cookies(stage: Stage): Record<string, string> {
    return {
      'set-cookie': [
        `cp_session=e2e-${stage}; Path=/; HttpOnly; SameSite=Strict`,
        'cp_csrf=e2e-csrf; Path=/; SameSite=Strict',
      ].join('\n'),
    };
  }

  private me(): VendorMeResponse {
    return {
      user: this.user,
      stage: this.stage === 'enroll' ? 'enroll' : 'full',
      permissions: this.stage === 'full' ? this.permissions : [],
    };
  }

  async handle(route: Route) {
    const request = route.request();
    const path = new URL(request.url()).pathname.replace(/^\/cp\/v1/, '');
    const key = `${request.method()} ${path}`;
    this.calls.push(key);
    const body = ['POST', 'PUT', 'PATCH'].includes(request.method())
      ? ((request.postDataJSON() as Record<string, unknown> | null) ?? {})
      : {};
    if (request.method() === 'POST') (this.bodies[key] ??= []).push(body);
    const hasSession = (request.headers()['cookie'] ?? '').includes('cp_session=');

    if (key === 'GET /auth/csrf')
      return route.fulfill({
        status: 204,
        headers: { 'set-cookie': 'cp_csrf=e2e-csrf; Path=/; SameSite=Strict' },
      });
    if (key === 'POST /auth/login') {
      if (body['password'] !== E2E_PASSWORD)
        return this.error(route, 401, 'UNAUTHENTICATED', 'Invalid e-mail or password');
      const isNew = body['email'] === NEW_OWNER;
      this.user = isNew
        ? {
            id: '0190f5a2-0000-7000-8000-0000000000a2',
            name: 'Nadia Rahman',
            email: NEW_OWNER,
            role: 'owner',
            locale: 'en',
            mfaEnabled: false,
            mustChangePassword: true,
          }
        : { ...this.user, email: STAFF };
      this.stage = isNew ? 'enroll' : 'mfa';
      return this.json(route, 200, { stage: this.stage }, this.cookies(this.stage));
    }
    if (!hasSession) return this.error(route, 401, 'UNAUTHENTICATED', 'Sign in to continue');
    if (key === 'POST /auth/logout') {
      this.stage = 'full';
      return route.fulfill({
        status: 204,
        headers: { 'set-cookie': 'cp_session=; Path=/; Expires=Thu, 01 Jan 1970 00:00:00 GMT' },
      });
    }
    if (this.stage === 'mfa' && key !== 'POST /auth/mfa/verify')
      return this.error(route, 401, 'MFA_REQUIRED', 'Enter the code');
    if (
      this.stage === 'enroll' &&
      !['GET /auth/me', 'POST /auth/mfa/setup', 'POST /auth/mfa/enable'].includes(key)
    ) {
      return this.error(route, 403, 'MFA_SETUP_REQUIRED', 'Set up two-step verification');
    }
    switch (key) {
      case 'GET /auth/me':
        return this.json(route, 200, this.me());
      case 'POST /auth/mfa/verify': {
        const ok = body['code'] === E2E_TOTP || body['recoveryCode'] === E2E_RECOVERY;
        if (!ok)
          return this.error(route, 400, 'VALIDATION_FAILED', 'The code is incorrect', [
            { path: 'code', code: 'incorrect', message: 'The code is incorrect' },
          ]);
        this.stage = 'full';
        return this.json(route, 200, { user: this.user }, this.cookies('full'));
      }
      case 'POST /auth/mfa/setup':
        return this.json(route, 200, {
          secret: E2E_SECRET,
          otpauthUri: `otpauth://totp/Nexus%20Control:${encodeURIComponent(this.user.email)}?secret=${E2E_SECRET}&issuer=Nexus%20Control`,
        });
      case 'POST /auth/mfa/enable': {
        if (body['code'] !== E2E_TOTP)
          return this.error(route, 400, 'VALIDATION_FAILED', 'The code is incorrect', [
            { path: 'code', code: 'incorrect', message: 'The code is incorrect' },
          ]);
        this.stage = 'full';
        this.user = { ...this.user, mfaEnabled: true };
        return this.json(
          route,
          200,
          { user: this.user, recoveryCodes: E2E_CODES },
          this.cookies('full'),
        );
      }
      case 'POST /auth/password/change':
        if (body['currentPassword'] !== E2E_PASSWORD) {
          return this.error(route, 400, 'VALIDATION_FAILED', 'Incorrect', [
            { path: 'currentPassword', code: 'incorrect', message: 'Incorrect' },
          ]);
        }
        this.user = { ...this.user, mustChangePassword: false };
        return route.fulfill({ status: 204, headers: this.cookies('full') });
      case 'POST /auth/mfa/recovery-codes':
        if (body['code'] !== E2E_TOTP)
          return this.error(route, 400, 'VALIDATION_FAILED', 'The code is incorrect', [
            { path: 'code', code: 'incorrect', message: 'x' },
          ]);
        return this.json(route, 200, {
          recoveryCodes: E2E_CODES.map((c) => c.replace('k7', 'n4')),
        });
      default: {
        const handled = await this.console.handle(
          route,
          request.method(),
          path,
          body,
          new URL(request.url()).searchParams,
        );
        if (handled) return handled;
        return this.error(route, 404, 'NOT_FOUND', 'Route not found');
      }
    }
  }
}
