// Mock of the setup screens (P9-10): /setup/checklist and /admin/company. The checklist turns
// the company step done once the profile has a legal name, BIN or TIN and an address — the same
// rule as erp-api (apps/erp-api/test/api/setup.test.ts covers the database side).
import type { CompanyProfile, SetupStep } from '@nexus/contracts';
import type { Route } from '@playwright/test';

import { DEVELOPERS } from '../test/fixtures/me';

const REG_NO = /^[0-9][0-9-]{3,29}$/;

export class MockSetup {
  company: CompanyProfile = {
    id: DEVELOPERS.id,
    code: 'DEV',
    name: 'Nexus Developers',
    legalName: null,
    bin: null,
    tin: null,
    tradeLicense: null,
    address: null,
    baseCurrency: 'BDT',
    fiscalYearStart: 7,
    version: 1,
  };
  failChecklist = false;
  steps: SetupStep[] = [
    {
      key: 'company',
      group: 'company',
      done: false,
      optional: false,
      count: null,
      href: '/admin/company',
    },
    {
      key: 'number_series',
      group: 'company',
      done: false,
      optional: false,
      count: 12,
      href: '/admin/number-series',
    },
    { key: 'users', group: 'access', done: true, optional: false, count: 4, href: '/admin/users' },
    { key: 'roles', group: 'access', done: false, optional: false, count: 1, href: '/admin/users' },
    {
      key: 'books',
      group: 'accounting',
      done: true,
      optional: false,
      count: 1,
      href: '/accounting/periods',
    },
    {
      key: 'bank_accounts',
      group: 'accounting',
      done: false,
      optional: false,
      count: 0,
      href: '/e/accounting/bank_account',
    },
    {
      key: 'projects',
      group: 'sales',
      done: true,
      optional: false,
      count: 2,
      href: '/e/real_estate/project',
    },
    {
      key: 'units',
      group: 'sales',
      done: true,
      optional: false,
      count: 240,
      href: '/real-estate/availability',
    },
    {
      key: 'price_lists',
      group: 'sales',
      done: false,
      optional: false,
      count: 0,
      href: '/e/real_estate/price_list',
    },
    {
      key: 'payment_plans',
      group: 'sales',
      done: false,
      optional: false,
      count: 0,
      href: '/e/real_estate/payment_plan',
    },
    {
      key: 'lead_sources',
      group: 'sales',
      done: false,
      optional: true,
      count: 0,
      href: '/e/crm/source',
    },
    {
      key: 'sms',
      group: 'messaging',
      done: false,
      optional: true,
      count: null,
      href: '/admin/integrations',
    },
    {
      key: 'email',
      group: 'messaging',
      done: true,
      optional: true,
      count: null,
      href: '/admin/integrations',
    },
  ];

  /** Everything required done (the "all done" state). */
  completeAll() {
    this.steps = this.steps.map((s) => ({ ...s, done: s.optional ? s.done : true }));
  }

  private json(route: Route, status: number, body: unknown) {
    return route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
  }

  private error(route: Route, status: number, code: string, details?: object[]) {
    return this.json(route, status, {
      error: { code, message: code, ...(details ? { details } : {}), requestId: 'req_e2e' },
    });
  }

  async handle(route: Route, method: string, path: string, body: unknown): Promise<void> {
    if (path === '/setup/checklist' && method === 'GET') {
      if (this.failChecklist) return this.error(route, 500, 'INTERNAL');
      const required = this.steps.filter((s) => !s.optional);
      return this.json(route, 200, {
        steps: this.steps,
        done: required.filter((s) => s.done).length,
        total: required.length,
      });
    }
    if (path === '/admin/company' && method === 'GET') return this.json(route, 200, this.company);
    if (path === '/admin/company' && method === 'PUT') {
      const b = body as Omit<CompanyProfile, 'id' | 'code' | 'baseCurrency' | 'fiscalYearStart'>;
      if (b.version !== this.company.version) return this.error(route, 409, 'VERSION_CONFLICT');
      const bad = (['bin', 'tin'] as const).filter((k) => b[k] !== null && !REG_NO.test(b[k]));
      if (bad.length)
        return this.error(
          route,
          400,
          'VALIDATION_FAILED',
          bad.map((path) => ({ path, code: 'invalid_format', message: 'Digits and dashes only' })),
        );
      this.company = { ...this.company, ...b, version: this.company.version + 1 };
      const complete = Boolean(
        this.company.legalName && (this.company.bin || this.company.tin) && this.company.address,
      );
      this.steps = this.steps.map((s) => (s.key === 'company' ? { ...s, done: complete } : s));
      return this.json(route, 200, this.company);
    }
    return this.error(route, 404, 'NOT_FOUND');
  }
}
