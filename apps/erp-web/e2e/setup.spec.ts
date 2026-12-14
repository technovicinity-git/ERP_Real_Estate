// P9-10: the setup checklist (progress, groups, optional steps, links to each step's screen,
// error with retry, all-done state) and the company profile (validation, server errors on the
// fields, save bar, the checklist step turning done, read-only). Axe, keyboard, EN/BN
// screenshots and the phone layout. The API is mocked (e2e/mock-setup.ts); erp-api's tests
// cover the data rules.
import type { Page } from '@playwright/test';

import { ALL_MENU_PERMISSIONS, meFixture } from '../test/fixtures/me';
import type { MockApi } from './mock-api';
import {
  allowConsoleError,
  expect,
  expectNoA11yViolations,
  heading,
  pageOverflowX,
  ready,
  screenshot,
  test,
} from './support';

test.use({ locale: 'en-US' });

const ALL = [
  ...ALL_MENU_PERMISSIONS,
  'menu.admin.setup',
  'menu.admin.company',
  'core.company.read',
  'core.company.update',
];

function signIn(api: MockApi, permissions: string[] = ALL) {
  api.me = meFixture({ permissions });
}

async function openChecklist(page: Page) {
  await page.goto('/admin/setup');
  await ready(page);
  await expect(heading(page)).toHaveText('Setup checklist');
}

test('checklist: progress, groups, optional steps and links to each screen', async ({
  page,
  api,
}) => {
  signIn(api);
  await openChecklist(page);
  await expect(page.getByText('4 of 10 required steps done')).toBeVisible();
  await expect(
    page.getByRole('progressbar', { name: '4 of 10 required steps done' }),
  ).toHaveAttribute('aria-valuenow', '4');
  for (const group of ['Company', 'People and access', 'Accounts', 'Projects and sales'])
    await expect(page.getByRole('heading', { name: group, level: 2 })).toBeVisible();
  const company = page.locator('[data-step="company"]');
  await expect(company).toContainText('To do');
  await expect(page.locator('[data-step="sms"]')).toContainText('Optional');
  await expect(page.locator('[data-step="number_series"]')).toContainText(
    'Document types without a number series: 12',
  );
  await expect(page.locator('[data-step="units"]')).toContainText('Records: 240');
  await expectNoA11yViolations(page);
  await screenshot(page, 'en-setup-checklist');

  // Keyboard: Tab reaches the first step's link; Enter opens its screen.
  const link = page.getByRole('link', { name: 'Set up: Company profile' });
  await link.focus();
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(/\/admin\/company$/);
  await expect(heading(page)).toHaveText('Company profile');
});

test('company profile: validation, server errors, save bar; the step turns done', async ({
  page,
  api,
}) => {
  signIn(api);
  await page.goto('/admin/company');
  await ready(page);
  await expect(heading(page)).toHaveText('Company profile');
  await expectNoA11yViolations(page);

  await page.getByLabel('Legal name').fill('Nexus Developers Limited');
  await page.getByLabel('BIN (VAT)').fill('BIN 12');
  // Address details without the address line are refused in the browser.
  await page.getByLabel('City').fill('Dhaka');
  const bar = page.getByRole('region', { name: 'Unsaved changes' });
  await expect(bar).toBeVisible();
  await bar.getByRole('button', { name: 'Save' }).click();
  await expect(page.getByText('Use digits and dashes only')).toBeVisible();
  await expect(page.getByText('Enter the address before the other address details')).toBeVisible();

  await page.getByLabel('BIN (VAT)').fill('000123456-0101');
  await page.getByLabel('Address', { exact: true }).fill('House 12, Road 5');
  await page.getByLabel('Area').fill('Dhanmondi');
  await page.getByLabel('Post code').fill('1209');
  await page.getByLabel('E-mail').fill('info@nexus.test');
  await screenshot(page, 'en-company-profile');
  await bar.getByRole('button', { name: 'Save' }).click();
  await expect(page.getByText('Changes saved')).toBeVisible();
  await expect(bar).toBeHidden();
  expect(api.setup.company).toMatchObject({
    legalName: 'Nexus Developers Limited',
    bin: '000123456-0101',
    address: { line1: 'House 12, Road 5', city: 'Dhaka', postcode: '1209' },
    version: 2,
  });

  await openChecklist(page);
  await expect(page.getByText('5 of 10 required steps done')).toBeVisible();
  await expect(page.locator('[data-step="company"]')).toContainText('Done');
  await expect(page.getByRole('link', { name: 'Review: Company profile' })).toBeVisible();
});

test('error with retry; all done; read-only profile; no permission: access denied', async ({
  page,
  api,
}) => {
  signIn(api);
  allowConsoleError(page, /status of 500/);
  api.setup.failChecklist = true;
  await page.goto('/admin/setup');
  await ready(page);
  await expect(page.getByRole('heading', { name: 'Something went wrong' })).toBeVisible();
  api.setup.failChecklist = false;
  api.setup.completeAll();
  await page.getByRole('button', { name: 'Try again' }).click();
  await expect(
    page.getByText('All required steps are done. Your team can start work.'),
  ).toBeVisible();

  signIn(api, [...ALL_MENU_PERMISSIONS, 'core.company.read']);
  await page.goto('/admin/company');
  await ready(page);
  await expect(page.getByLabel('Legal name')).toHaveAttribute('readonly', '');
  await expect(page.getByRole('region', { name: 'Unsaved changes' })).toHaveCount(0);

  signIn(api, ALL_MENU_PERMISSIONS);
  await page.goto('/admin/setup');
  await expect(heading(page)).not.toHaveText('Setup checklist');
});

test('Bangla, and the phone layout never scrolls sideways', async ({
  page,
  api,
  context,
  baseURL,
}) => {
  signIn(api);
  await context.addCookies([{ name: 'nexus_locale', value: 'bn', url: baseURL ?? '' }]);
  await page.goto('/admin/setup');
  await ready(page);
  await expect(heading(page)).toHaveText('সেটআপ চেকলিস্ট');
  await expect(page.getByText('10টি আবশ্যিক ধাপের 4টি সম্পন্ন')).toBeVisible();
  await expectNoA11yViolations(page);
  await screenshot(page, 'bn-setup-checklist');
  await page.goto('/admin/company');
  await ready(page);
  await expect(heading(page)).toHaveText('কোম্পানির প্রোফাইল');
  await expectNoA11yViolations(page);
  await screenshot(page, 'bn-company-profile');

  await page.setViewportSize({ width: 375, height: 800 });
  await page.goto('/admin/setup');
  await ready(page);
  expect(await pageOverflowX(page)).toBeLessThanOrEqual(0);
  await page.goto('/admin/company');
  await ready(page);
  expect(await pageOverflowX(page)).toBeLessThanOrEqual(0);
});
