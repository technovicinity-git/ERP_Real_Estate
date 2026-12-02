// Mocked erp-api for E2E (deterministic, no database): the /api/v1/auth/* endpoints the
// web app uses, with the same shapes, cookies and error codes as the real API (07 §4.1).
// The real API is covered by apps/erp-api/test/api/auth.test.ts.
import type { MeResponse } from '@nexus/contracts';
import type { BrowserContext, Route } from '@playwright/test';

import { meFixture } from '../test/fixtures/me';

export const E2E_PASSWORD = 'Right-password-1';
export const E2E_TEMP_PASSWORD = 'Temp-password-1';
export const E2E_LOCKED_USER = 'locked';

export class MockApi {
  me: MeResponse = meFixture();
  /** What /auth/me answers for a browser that still has its session cookie. */
  sessionState: 'valid' | 'expired' = 'valid';
  readonly calls: string[] = [];

  private json(route: Route, status: number, body: unknown, headers: Record<string, string> = {}) {
    return route.fulfill({
      status,
      contentType: 'application/json',
      body: JSON.stringify(body),
      headers,
    });
  }

  private error(route: Route, status: number, code: string, message: string, headers = {}) {
    return this.json(route, status, { error: { code, message, requestId: 'req_e2e' } }, headers);
  }

  private sessionCookies(): Record<string, string> {
    return {
      'set-cookie': [
        'nexus_session=e2e-session; Path=/; HttpOnly; SameSite=Lax',
        'nexus_csrf=e2e-csrf; Path=/; SameSite=Lax',
      ].join('\n'),
    };
  }

  async handle(route: Route) {
    const request = route.request();
    const url = new URL(request.url());
    const path = url.pathname.replace(/^\/api\/v1/, '');
    const key = `${request.method()} ${path}`;
    this.calls.push(key);
    const hasSession = (request.headers()['cookie'] ?? '').includes('nexus_session=');

    switch (key) {
      case 'GET /auth/csrf':
        return route.fulfill({
          status: 204,
          headers: { 'set-cookie': 'nexus_csrf=e2e-pre; Path=/; SameSite=Lax' },
        });
      case 'POST /auth/login': {
        const body = request.postDataJSON() as { username: string; password: string };
        if (body.username === E2E_LOCKED_USER) {
          return this.error(route, 403, 'ACCOUNT_LOCKED', 'Locked', { 'retry-after': '840' });
        }
        if (body.password === E2E_PASSWORD || body.password === E2E_TEMP_PASSWORD) {
          this.me = meFixture({ mustChangePassword: body.password === E2E_TEMP_PASSWORD });
          this.sessionState = 'valid';
          return this.json(
            route,
            200,
            { user: this.me.user, mustChangePassword: this.me.user.mustChangePassword },
            this.sessionCookies(),
          );
        }
        return this.error(route, 401, 'UNAUTHENTICATED', 'Invalid username or password');
      }
      case 'GET /auth/me':
        if (!hasSession) return this.error(route, 401, 'UNAUTHENTICATED', 'Sign in to continue');
        if (this.sessionState === 'expired') {
          return this.error(route, 401, 'SESSION_EXPIRED', 'Your session has ended', {
            'set-cookie': 'nexus_session=; Path=/; Expires=Thu, 01 Jan 1970 00:00:00 GMT',
          });
        }
        return this.json(route, 200, this.me);
      case 'POST /auth/logout':
        return route.fulfill({
          status: 204,
          headers: {
            'set-cookie': [
              'nexus_session=; Path=/; Expires=Thu, 01 Jan 1970 00:00:00 GMT',
              'nexus_csrf=; Path=/; Expires=Thu, 01 Jan 1970 00:00:00 GMT',
            ].join('\n'),
          },
        });
      case 'POST /auth/password/change': {
        const body = request.postDataJSON() as { currentPassword: string; newPassword: string };
        if (body.currentPassword !== E2E_TEMP_PASSWORD && body.currentPassword !== E2E_PASSWORD) {
          return this.json(route, 400, {
            error: {
              code: 'VALIDATION_FAILED',
              message: 'Current password is incorrect',
              details: [
                {
                  path: 'currentPassword',
                  code: 'incorrect',
                  message: 'Current password is incorrect',
                },
              ],
              requestId: 'req_e2e',
            },
          });
        }
        this.me = meFixture({ mustChangePassword: false });
        return route.fulfill({ status: 204, headers: this.sessionCookies() });
      }
      case 'POST /auth/switch-company':
        return route.fulfill({ status: 204 });
      default:
        return this.error(route, 404, 'NOT_FOUND', 'Route not found');
    }
  }

  async install(context: BrowserContext) {
    await context.route('**/api/v1/**', (route) => this.handle(route));
  }
}
