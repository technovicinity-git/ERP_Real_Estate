// P9-12 UX sweep (docs/14 §8, §12, §13): every screen of erp-web, in English and Bangla, on a
// laptop and a phone, gets the same checks — one page title (h1), the document language, axe
// (WCAG 2.2 AA) in light and dark, no translation key shown as text, no Bangla screen left in
// English, no sideways scroll on the phone, and no browser console errors (support.ts).
// The screen list comes from the app folder itself, so a new page is swept (or must be named
// here with a reason) the moment it is added. Data comes from the mocked API (e2e/mock-*.ts).
import { readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';

import type { Page } from '@playwright/test';

import { meFixture } from '../test/fixtures/me';
import { COMMISSION_ID } from './mock-agents';
import type { MockApi } from './mock-api';
import { ALLOC_PROJECT_ID, REPLACEMENT_ID } from './mock-group-alloc';
import { PLAN_ID as GH_PLAN_ID, PLAN_PROJECT_ID } from './mock-group-plan';
import { memberMe, OWN_RECEIPT } from './mock-group-portal';
import { PAY_TOKEN } from './mock-payments';
import { RUN_ID } from './mock-payroll';
import { BIG_PROJECT_ID } from './mock-real-estate';
import { LEASE_ID } from './mock-rental';
import { SALE_ID } from './mock-sales';
import {
  allowConsoleError,
  AUTH_ERROR_LOAD,
  expect,
  expectNoA11yViolations,
  pageOverflowX,
  test,
} from './support';

const APP_DIR = path.join(process.cwd(), 'src', 'app');
const REPO = path.join(process.cwd(), '..', '..');

/** Every page route of the app, e.g. `/real-estate/sales/[id]` (route groups removed). */
function appRoutes(dir = APP_DIR, prefix = ''): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir)) {
    const full = path.join(dir, name);
    if (statSync(full).isDirectory()) {
      const segment = /^\(.*\)$/.test(name) ? '' : `/${name}`;
      out.push(...appRoutes(full, prefix + segment));
    } else if (name === 'page.tsx') out.push(prefix || '/');
  }
  return out;
}

/**
 * Every permission-shaped string in the code: the sweep's user may do everything, so every
 * screen shows its full state (extra keys are harmless — the UI checks exact keys).
 */
function allPermissionKeys(): string[] {
  const keys = new Set<string>();
  const walk = (dir: string) => {
    for (const name of readdirSync(dir)) {
      if (name === 'node_modules' || name === 'dist' || name.startsWith('.')) continue;
      const full = path.join(dir, name);
      if (statSync(full).isDirectory()) walk(full);
      else if (/\.(ts|tsx)$/.test(name)) {
        for (const m of readFileSync(full, 'utf8').matchAll(
          /['"`]([a-z][a-z0-9_]*(?:\.[a-z0-9_]+){1,4})['"`]/g,
        ))
          keys.add(m[1] ?? '');
      }
    }
  };
  for (const dir of ['apps/erp-web/src', 'apps/erp-web/e2e', 'apps/erp-web/test', 'modules'])
    walk(path.join(REPO, dir));
  return [...keys];
}

type Who = 'staff' | 'member' | 'guest';

interface Screen {
  /** Where the browser goes (a concrete URL), or how to get there from a list. */
  url: string;
  who?: Who;
  /** Open the first link to this kind of record from `url` (ids the mocks don't export). */
  open?: RegExp;
  /** Mock state the screen needs (a record the default data doesn't have); may return its URL. */
  prepare?: (api: MockApi) => string | void;
  /** The h1 is a record name or number — the same in both languages. */
  sameTitle?: boolean;
}

/** Concrete URLs for routes with a parameter; a string = not swept here, with the reason. */
const DYNAMIC: Record<string, Screen | string> = {
  '/admin/roles/[id]': { url: '/admin/roles', open: /^\/admin\/roles\/[0-9a-f-]{36}$/ },
  '/admin/users/[id]': {
    url: '/admin/users',
    open: /^\/admin\/users\/[0-9a-f-]{36}$/,
    sameTitle: true,
    // The user list and detail come from the admin model (signed in as its administrator).
    prepare: (api) => api.actAs('admin'),
  },
  '/dashboards/[key]': { url: '/dashboards/mgmt.home' },
  '/e/[module]/[entity]': { url: '/e/core_admin/party' },
  '/e/[module]/[entity]/[id]': {
    url: '/e/accounting/voucher',
    prepare: (api) => `/e/accounting/voucher/${api.accounting.seedPosted()}`,
    sameTitle: true,
  },
  '/e/[module]/[entity]/new': { url: '/e/core_admin/party/new' },
  '/group-housing/allocation/[projectId]': { url: `/group-housing/allocation/${ALLOC_PROJECT_ID}` },
  '/group-housing/execution/[projectId]': { url: `/group-housing/execution/${PLAN_PROJECT_ID}` },
  '/group-housing/funding/[projectId]': { url: `/group-housing/funding/${PLAN_PROJECT_ID}` },
  '/group-housing/funding/[projectId]/collection': {
    url: `/group-housing/funding/${PLAN_PROJECT_ID}/collection`,
  },
  '/group-housing/funding/[projectId]/ledger/[rosterId]': {
    // The roster member of mock-group-plan.ts (uuid 0x9b05).
    url: `/group-housing/funding/${PLAN_PROJECT_ID}/ledger/0190f5a2-0000-7000-8000-000000009b05`,
    sameTitle: true,
  },
  '/group-housing/plan-versions/[id]': { url: `/group-housing/plan-versions/${GH_PLAN_ID}` },
  '/group-housing/planning/[projectId]': {
    url: `/group-housing/planning/${PLAN_PROJECT_ID}`,
    sameTitle: true,
  },
  '/group-housing/projects/[id]': {
    url: '/group-housing/projects',
    prepare: (api) => `/group-housing/projects/${api.groupHousing.withProject()}`,
    sameTitle: true,
  },
  '/group-housing/replacement/[projectId]': {
    url: `/group-housing/replacement/${ALLOC_PROJECT_ID}`,
  },
  '/group-housing/replacements/[id]': { url: `/group-housing/replacements/${REPLACEMENT_ID}` },
  '/group-housing/unit-sales/[id]': {
    url: '/group-housing/unit-sales',
    prepare: (api) => `/group-housing/unit-sales/${api.groupHousing.withSale()}`,
    sameTitle: true,
  },
  '/help/[slug]': { url: '/help/collections' },
  '/hr/payroll/runs/[id]': {
    url: `/hr/payroll/runs/${RUN_ID}`,
    prepare: (api) => {
      api.hr.payroll.created = true;
    },
  },
  '/pay/[token]': { url: `/pay/${PAY_TOKEN}`, who: 'guest' },
  '/portal/receipts/[id]': { url: `/portal/receipts/${OWN_RECEIPT}`, who: 'member' },
  '/real-estate/bookings/[id]':
    'made by the booking wizard in its flow (bookings.spec.ts: axe, EN/BN, phone)',
  '/real-estate/cancellations/[id]':
    'made by a cancellation in its flow (sales.spec.ts: axe, EN/BN)',
  '/real-estate/collections/[id]':
    'made by receiving a payment in its flow (sales.spec.ts: axe, EN/BN, phone)',
  '/real-estate/commissions/[id]': { url: `/real-estate/commissions/${COMMISSION_ID}` },
  '/real-estate/leases/[id]': { url: `/real-estate/leases/${LEASE_ID}` },
  '/real-estate/projects/[id]/availability': {
    url: `/real-estate/projects/${BIG_PROJECT_ID}/availability`,
  },
  '/real-estate/sales/[id]': { url: `/real-estate/sales/${SALE_ID}`, sameTitle: true },
  '/reports/[key]': { url: '/reports/collection.monthly' },
};

/** Screens outside the signed-in office app. */
const WHO: Record<string, Who> = {
  '/login': 'guest',
  '/forgot-password': 'guest',
  '/pay/result': 'guest',
};

/** Not swept, with the reason (each has its own spec). */
const SKIP: Record<string, string> = {
  '/login/mfa': 'reached only mid sign-in with a pending MFA step (mfa.spec.ts)',
  '/change-password': 'shown only when the session must change its password (auth.spec.ts)',
  '/portal/invite': 'needs a one-time invitation token (portal.spec.ts)',
};

function screens(): [string, Screen][] {
  return (
    appRoutes()
      // A string in DYNAMIC is the reason a route isn't swept here (it has no seeded record).
      .filter((r) => !(r in SKIP) && typeof DYNAMIC[r] !== 'string')
      .map((route): [string, Screen] => {
        const dyn = DYNAMIC[route];
        if (dyn && typeof dyn !== 'string') return [route, dyn];
        if (route.includes('[')) throw new Error(`Name a URL for ${route} in DYNAMIC`);
        const who = route.startsWith('/portal') ? 'member' : WHO[route];
        return [route, { url: route, ...(who ? { who } : {}) }];
      })
  );
}

const PERMISSIONS = allPermissionKeys();
const isPhone = () => test.info().project.name === 'phone';

async function settle(page: Page) {
  // Screens that poll (the availability grid, the bell) never go quiet for long: bounded wait.
  await page.waitForLoadState('networkidle', { timeout: 5_000 }).catch(() => undefined);
  // Skeletons gone: the screen shows its data (or its empty/error state).
  await expect(page.locator('[data-slot="skeleton"]:visible')).toHaveCount(0, { timeout: 15_000 });
}

/** Text that is a translation key (`re.sale.title`) shown instead of words. */
async function rawKeys(page: Page): Promise<string[]> {
  const keys = new Set(
    Object.keys(
      JSON.parse(
        readFileSync(path.join(REPO, 'packages/i18n/src/dictionaries/en.json'), 'utf8'),
      ) as Record<string, string>,
    ),
  );
  const text = await page.locator('body').innerText();
  return [...new Set(text.split(/[\s"'()[\]{}:,]+/))].filter((w) => keys.has(w));
}

async function visit(page: Page, screen: Screen): Promise<string> {
  await page.goto(screen.url);
  await settle(page);
  if (screen.open) {
    const hrefs = await page
      .locator('a[href]')
      .evaluateAll((els) => els.map((e) => e.getAttribute('href') ?? ''));
    const href = hrefs.find((h) => screen.open?.test(h.split('?')[0] ?? ''));
    expect(href, `a link matching ${String(screen.open)} on ${screen.url}`).toBeTruthy();
    await page.goto(href ?? '');
    await settle(page);
  }
  const h1 = page.getByRole('heading', { level: 1 });
  await expect(h1).toHaveCount(1);
  const title = (await h1.innerText()).trim();
  expect(title).not.toBe('');
  return title;
}

for (const [route, screen] of screens()) {
  test.describe(route, () => {
    test.use({ locale: 'en-US', ...(screen.who === 'guest' ? { signedIn: false } : {}) });
    let target = screen;
    test.beforeEach(({ api, page }) => {
      test.setTimeout(120_000);
      target = screen;
      // Signed-out screens ask /auth/me first; its 401 is the expected answer.
      if (screen.who === 'guest') allowConsoleError(page, AUTH_ERROR_LOAD);
      api.catalog.on = true;
      if (screen.who === 'member') api.me = memberMe();
      else if (screen.who !== 'guest') api.me = meFixture({ permissions: PERMISSIONS });
      api.meta.withDashboard = true;
      api.inventory.reportsOn = true;
      api.purchase.suppliersOn = true;
      api.purchase.reportsOn = true;
      api.payments.on = true;
      api.salesGeneral.on = true;
      api.bd.on = true;
      api.groupHousing.reports.on = true;
      const url = screen.prepare?.(api);
      if (url) target = { ...screen, url };
    });

    test('EN and BN: title, language, axe, no raw keys', async ({ page, context, baseURL }) => {
      test.skip(test.info().project.name === 'tablet', 'tablet layouts are covered per module');
      // Name the API calls that failed, so a missing mock reads differently from a broken screen.
      const failed: string[] = [];
      page.on('response', (r) => {
        const expected = screen.who === 'guest' && r.url().endsWith('/auth/me');
        if (r.status() >= 400 && r.url().includes('/api/v1/') && !expected)
          failed.push(`${r.status()} ${r.request().method()} ${new URL(r.url()).pathname}`);
      });
      try {
        await sweep();
      } catch (e) {
        throw new Error(
          `${(e as Error).message}\nFailed API calls: ${failed.join(', ') || 'none'}`,
          { cause: e },
        );
      }
      // Shown with a console-error failure (reported after the test body).
      if (failed.length) console.log(`Failed API calls: ${failed.join(', ')}`);
      async function sweep() {
        const enTitle = await visit(page, target);
        await expect(page.locator('html')).toHaveAttribute('lang', 'en');
        expect(await rawKeys(page), 'translation keys shown as text').toEqual([]);
        await expectNoA11yViolations(page);
        if (isPhone()) expect(await pageOverflowX(page), 'sideways scroll').toBeLessThanOrEqual(0);
        else {
          await page.emulateMedia({ colorScheme: 'dark' });
          await expectNoA11yViolations(page);
          await page.emulateMedia({ colorScheme: 'light' });
        }

        await context.addCookies([{ name: 'nexus_locale', value: 'bn', url: baseURL ?? '' }]);
        const bnTitle = await visit(page, target);
        await expect(page.locator('html')).toHaveAttribute('lang', 'bn');
        if (!screen.sameTitle) expect(bnTitle, 'Bangla title').not.toBe(enTitle);
        expect(await rawKeys(page), 'translation keys shown as text').toEqual([]);
        await expectNoA11yViolations(page);
        if (isPhone()) expect(await pageOverflowX(page), 'sideways scroll').toBeLessThanOrEqual(0);
      }
    });
  });
}

test('every page is swept or named with a reason', () => {
  for (const route of appRoutes()) {
    const swept = !route.includes('[') || route in DYNAMIC;
    expect(swept || route in SKIP, route).toBe(true);
  }
  for (const route of [...Object.keys(DYNAMIC), ...Object.keys(SKIP)])
    expect(appRoutes(), `${route} no longer exists`).toContain(route);
});
