// Mocked erp-api for E2E (deterministic, no database): the /api/v1/auth/* endpoints the
// web app uses, with the same shapes, cookies and error codes as the real API (07 §4.1).
// The real API is covered by apps/erp-api/test/api/auth.test.ts.
import type { MeResponse } from '@nexus/contracts';
import type { BrowserContext, Route } from '@playwright/test';

import { meFixture } from '../test/fixtures/me';
import { FakeNotifications } from '../test/fixtures/notifications';
import { MockAccounting } from './mock-accounting';
import { MockAdmin } from './mock-admin';
import { MockBd } from './mock-bd';
import { MockCatalog } from './mock-catalog';
import { MockCrm } from './mock-crm';
import { MockFeedback } from './mock-feedback';
import { MockGroupHousing } from './mock-group-housing';
import { memberMe } from './mock-group-portal';
import { MockHr } from './mock-hr';
import { MockInventory } from './mock-inventory';
import { MockMessaging } from './mock-messaging';
import { MockMeta } from './mock-meta';
import { MockNumbering } from './mock-numbering';
import { MockPayments } from './mock-payments';
import { MockPurchase } from './mock-purchase';
import { MockRealEstate } from './mock-real-estate';
import { MockSalesGeneral } from './mock-sales-general';
import { MockSetup } from './mock-setup';

export const E2E_PASSWORD = 'Right-password-1';
export const E2E_TEMP_PASSWORD = 'Temp-password-1';
export const E2E_LOCKED_USER = 'locked';
/** Signs in with E2E_PASSWORD, then needs the second step (P1-03). */
export const E2E_MFA_USER = 'karim';
export const E2E_TOTP = '123456';
export const E2E_RECOVERY_CODE = 'abcde-fghjk';
export const E2E_RESET_CODE = '654321';
// nosemgrep: generic.secrets.security.detected-generic-secret.detected-generic-secret -- the public RFC 6238 example secret, test data only
export const E2E_SECRET = 'JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP';
export const E2E_NEW_CODES = Array.from(
  { length: 10 },
  (_, i) => `k7m2p-x9q${String(i).padStart(2, '2')}`,
);

export class MockApi {
  me: MeResponse = meFixture();
  /** What /auth/me answers for a browser that still has its session cookie. */
  sessionState: 'valid' | 'expired' = 'valid';
  readonly calls: string[] = [];
  /** Request bodies by route key, for assertions. */
  readonly bodies: Record<string, unknown[]> = {};
  /** Access Control model (P1-04b): /admin/* and, when `useAdminModel`, who is signed in. */
  readonly admin = new MockAdmin();
  /** Integrations, templates, message log (P1-10). */
  readonly messaging = new MockMessaging();
  /** The bell (P1-10). */
  readonly notifications = new FakeNotifications();
  /** Number series (P1-09). */
  readonly numbering = new MockNumbering();
  /** In-app feedback (P9-13). */
  readonly feedback = new MockFeedback();
  /** Setup checklist and company profile (P9-10). */
  readonly setup = new MockSetup();
  /** Metadata API, generic records, client settings (P2-08/P2-11). */
  readonly meta = new MockMeta();
  /** Accounting: vouchers, account picker, masters (P4-03). */
  readonly accounting = new MockAccounting(this.meta.approvals);
  readonly realEstate = new MockRealEstate(this.meta.approvals);
  /** CRM leads: the pipeline kanban (P5-05). */
  readonly crm = new MockCrm();
  /** Inventory items and the item stock card (P6-01, P6-02). */
  readonly inventory = new MockInventory();
  readonly hr = new MockHr();
  readonly purchase = new MockPurchase();
  /** General sales: the customer statement and sales reports (P7-06). */
  readonly salesGeneral = new MockSalesGeneral();
  /** BD compliance: the tax setup overview and standard rates (P8-01, P8-03). */
  readonly bd = new MockBd();
  /** Online payments: gateway set-up, links, the public pay page, settlements (P8-04, P8-05). */
  readonly payments = new MockPayments();
  /** Group housing lands, members and Groups (P5b-02/03). */
  groupHousing = new MockGroupHousing();
  /** Real metadata for any other entity, empty lists (the UX sweep turns it on). */
  readonly catalog = new MockCatalog();
  /** Sign-ins resolve users and permissions through `admin` (admin specs turn it on). */
  useAdminModel = false;

  /** Be signed in as this mock user, with permissions from the admin model. */
  actAs(username: string) {
    const user = this.admin.findByUsername(username);
    if (!user) throw new Error(`No mock user ${username}`);
    this.useAdminModel = true;
    this.admin.currentUserId = user.id;
    this.me = this.admin.meFor(user.id);
  }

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

  private validation(route: Route, path: string, message: string) {
    return this.json(route, 400, {
      error: {
        code: 'VALIDATION_FAILED',
        message,
        details: [{ path, code: 'incorrect', message }],
        requestId: 'req_e2e',
      },
    });
  }

  private setMfa(enabled: boolean, codesLeft = enabled ? 10 : 0) {
    this.me = {
      ...this.me,
      user: { ...this.me.user, mfaEnabled: enabled },
      mfa: { enabled, recoveryCodesRemaining: codesLeft },
    };
  }

  private sessionCookies(token = 'e2e-session'): Record<string, string> {
    return {
      'set-cookie': [
        `nexus_session=${token}; Path=/; HttpOnly; SameSite=Lax`,
        'nexus_csrf=e2e-csrf; Path=/; SameSite=Lax',
      ].join('\n'),
    };
  }

  async handle(original: Route) {
    const request = original.request();
    // UX sweep: a 404 from a hand-written mock for metadata it doesn't cover falls back to the
    // real metadata (mock-catalog.ts).
    const route = this.catalog.on ? this.catalog.fallback(original) : original;
    const url = new URL(request.url());
    const path = url.pathname.replace(/^\/api\/v1/, '');
    const key = `${request.method()} ${path}`;
    this.calls.push(key);
    if (request.method() === 'POST') {
      // File uploads (POST /files) send raw bytes, not JSON.
      const json = (request.headers()['content-type'] ?? '').includes('application/json');
      (this.bodies[key] ??= []).push(
        json ? (request.postDataJSON() as unknown) : request.postData(),
      );
    }
    const cookie = request.headers()['cookie'] ?? '';
    const hasSession = cookie.includes('nexus_session=');
    const pending = cookie.includes('nexus_session=e2e-pending');
    if (
      pending &&
      key !== 'POST /auth/mfa/verify' &&
      key !== 'POST /auth/logout' &&
      !path.startsWith('/auth/csrf')
    ) {
      return this.error(route, 401, 'MFA_REQUIRED', 'Enter the code from your authenticator app');
    }

    if (path === '/notifications' || path === '/notifications/read') {
      const fake = await this.notifications.respond(request.url(), {
        method: request.method(),
        body: request.postData() ?? '{}',
      });
      if (fake) {
        return route.fulfill({
          status: fake.status,
          contentType: 'application/json',
          body: await fake.text(),
        });
      }
    }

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
        if (body.username === E2E_MFA_USER && body.password === E2E_PASSWORD) {
          this.me = meFixture();
          this.setMfa(true);
          return this.json(route, 200, { mfaRequired: true }, this.sessionCookies('e2e-pending'));
        }
        const known = this.useAdminModel ? this.admin.findByUsername(body.username) : undefined;
        if (known && body.password === E2E_PASSWORD) {
          this.admin.currentUserId = known.id;
          this.me = this.admin.meFor(known.id);
          this.sessionState = 'valid';
          return this.json(
            route,
            200,
            { mfaRequired: false, user: this.me.user, mustChangePassword: false },
            this.sessionCookies(),
          );
        }
        if (body.password === E2E_PASSWORD || body.password === E2E_TEMP_PASSWORD) {
          this.me = body.username.startsWith('mem-')
            ? memberMe()
            : meFixture({ mustChangePassword: body.password === E2E_TEMP_PASSWORD });
          this.sessionState = 'valid';
          return this.json(
            route,
            200,
            {
              mfaRequired: false,
              user: this.me.user,
              mustChangePassword: this.me.user.mustChangePassword,
            },
            this.sessionCookies(),
          );
        }
        return this.error(route, 401, 'UNAUTHENTICATED', 'Invalid username or password');
      }
      case 'POST /auth/invitation/accept': {
        // Portal invitation (P5b-12): a known e2e token sets the password of member mem-00042.
        const body = request.postDataJSON() as { token: string };
        if (!body.token.startsWith('e2e-'))
          return this.error(
            route,
            400,
            'VALIDATION_FAILED',
            'This invitation has expired or was already used. Ask the office to send a new one.',
          );
        return this.json(route, 200, { username: 'mem-00042' });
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

      // ---------------------------------------------------------------- MFA (P1-03)
      case 'POST /auth/mfa/verify': {
        if (!pending) return this.error(route, 409, 'INVALID_STATE', 'Already signed in');
        const body = request.postDataJSON() as { code?: string; recoveryCode?: string };
        // Like the API: recovery codes ignore case, spaces and the dash.
        const recovery = body.recoveryCode?.toLowerCase().replace(/[\s-]/g, '');
        if (body.code === E2E_TOTP || recovery === E2E_RECOVERY_CODE.replace('-', '')) {
          if (body.recoveryCode) this.setMfa(true, 9);
          return this.json(
            route,
            200,
            { mfaRequired: false, user: this.me.user, mustChangePassword: false },
            this.sessionCookies(),
          );
        }
        return this.validation(route, body.code ? 'code' : 'recoveryCode', 'The code is incorrect');
      }
      case 'POST /auth/mfa/setup':
        return this.json(route, 200, {
          secret: E2E_SECRET,
          otpauthUri: `otpauth://totp/Nexus%20ERP:salma%40demo.test?secret=${E2E_SECRET}&issuer=Nexus+ERP&algorithm=SHA1&digits=6&period=30`,
        });
      case 'POST /auth/mfa/enable': {
        const body = request.postDataJSON() as { code: string };
        if (body.code !== E2E_TOTP) return this.validation(route, 'code', 'The code is incorrect');
        this.setMfa(true);
        return this.json(route, 200, { recoveryCodes: E2E_NEW_CODES });
      }
      case 'POST /auth/mfa/recovery-codes': {
        const body = request.postDataJSON() as { code: string };
        if (body.code !== E2E_TOTP) return this.validation(route, 'code', 'The code is incorrect');
        this.setMfa(true);
        return this.json(route, 200, { recoveryCodes: E2E_NEW_CODES });
      }
      case 'POST /auth/mfa/disable': {
        const body = request.postDataJSON() as { password: string; code: string };
        if (body.password !== E2E_PASSWORD) {
          return this.validation(route, 'password', 'The password is incorrect');
        }
        if (body.code !== E2E_TOTP && body.code !== E2E_RECOVERY_CODE) {
          return this.validation(route, 'code', 'The code is incorrect');
        }
        this.setMfa(false);
        return route.fulfill({ status: 204 });
      }

      // ------------------------------------------------------ password reset (P1-03)
      case 'POST /auth/view-as': {
        const { userId } = request.postDataJSON() as { userId: string };
        const result = this.admin.startViewAs(userId);
        if (result.status !== 204) return this.json(route, result.status, result.body);
        this.me = this.admin.meFor(userId);
        return route.fulfill({ status: 204 });
      }
      case 'POST /auth/view-as/stop':
        this.admin.stopViewAs();
        this.me = this.admin.meFor(this.admin.currentUserId);
        return route.fulfill({ status: 204 });
      case 'POST /auth/password/forgot':
        return route.fulfill({ status: 202 });
      case 'POST /auth/password/reset': {
        const body = request.postDataJSON() as { code: string };
        if (body.code !== E2E_RESET_CODE) {
          return this.validation(route, 'code', 'The code is incorrect or has expired');
        }
        return route.fulfill({ status: 204 });
      }
      default:
        if (
          path.startsWith('/admin/integrations') ||
          path.startsWith('/admin/message-templates') ||
          path.startsWith('/admin/message-log')
        ) {
          return this.messaging.handle(
            route,
            request.method(),
            path,
            request.postDataJSON() as unknown,
          );
        }
        if (this.groupHousing.claims(path)) {
          return this.groupHousing.handle(
            route,
            request.method(),
            path,
            request.method() === 'GET' ? undefined : (request.postDataJSON() as unknown),
          );
        }
        if (this.bd.claims(path)) return this.bd.handle(route, request.method(), path);
        if (this.payments.claims(path))
          return this.payments.handle(
            route,
            request.method(),
            path,
            request.method() === 'GET' ? undefined : (request.postDataJSON() as unknown),
          );
        if (this.salesGeneral.claims(path))
          return this.salesGeneral.handle(route, request.method(), path, url.searchParams);
        if (this.purchase.claims(path)) {
          return this.purchase.handle(
            route,
            request.method(),
            path,
            request.method() === 'GET' ? undefined : (request.postDataJSON() as unknown),
          );
        }
        if (this.hr.claims(path)) {
          return this.hr.handle(
            route,
            request.method(),
            path,
            request.method() === 'GET' ? undefined : (request.postDataJSON() as unknown),
            url.searchParams,
          );
        }
        if (this.inventory.claims(path)) {
          return this.inventory.handle(route, request.method(), path);
        }
        if (this.crm.claims(path)) {
          return this.crm.handle(
            route,
            request.method(),
            path,
            request.method() === 'GET' ? undefined : (request.postDataJSON() as unknown),
          );
        }
        if (this.realEstate.claims(path)) {
          return this.realEstate.handle(
            route,
            request.method(),
            path,
            request.method() === 'GET' ? undefined : (request.postDataJSON() as unknown),
            url.searchParams,
            request.headers(),
          );
        }
        if (this.accounting.claims(path)) {
          return this.accounting.handle(
            route,
            request.method(),
            path,
            request.method() === 'GET' || request.method() === 'DELETE'
              ? undefined
              : (request.postDataJSON() as unknown),
            url.searchParams,
          );
        }
        if (
          path.startsWith('/meta/') ||
          path.startsWith('/e/') ||
          path.startsWith('/admin/settings') ||
          path.startsWith('/approvals') ||
          path.startsWith('/dashboards') ||
          path.startsWith('/reports') ||
          path.startsWith('/print') ||
          path.startsWith('/jobs/') ||
          /^\/files\/[0-9a-f-]{36}\/(link|content)$/.test(path) ||
          (path === '/files' && request.method() === 'POST')
        ) {
          return this.meta.handle(
            route,
            request.method(),
            path,
            request.method() === 'GET' || request.method() === 'DELETE' || path === '/files'
              ? undefined
              : (request.postDataJSON() as unknown),
            url.searchParams,
          );
        }
        if (this.feedback.claims(path)) {
          return this.feedback.handle(
            route,
            request.method(),
            path,
            request.method() === 'POST' ? (request.postDataJSON() as unknown) : undefined,
            url.searchParams,
          );
        }
        if (path === '/setup/checklist' || path === '/admin/company') {
          return this.setup.handle(
            route,
            request.method(),
            path,
            request.method() === 'GET' ? undefined : (request.postDataJSON() as unknown),
          );
        }
        if (path.startsWith('/admin/number-series')) {
          return this.numbering.handle(
            route,
            request.method(),
            path,
            request.postDataJSON() as unknown,
          );
        }
        if (path.startsWith('/admin/')) {
          // Refresh /auth/me answers too: admin writes may change the signed-in user's access.
          await this.admin.handle(route, request.method(), path, request.postDataJSON() as unknown);
          if (this.useAdminModel) this.me = this.admin.meFor(this.admin.currentUserId);
          return;
        }
        return this.error(route, 404, 'NOT_FOUND', 'Route not found');
    }
  }

  async install(context: BrowserContext) {
    await context.route('**/api/v1/**', (route) => this.handle(route));
  }
}
