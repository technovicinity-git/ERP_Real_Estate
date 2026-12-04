// P1-09: the Number series screen — create a series with the live preview (problems shown while
// typing), set the company's {FY} style, a series in use keeps its numbering, read-only users see
// no edit buttons. Plus axe, keyboard, EN/BN screenshots and phone layout. The API is mocked
// (e2e/mock-numbering.ts uses the same format rules as erp-api, whose tests cover the database).
import type { Page } from '@playwright/test';

import { ALL_MENU_PERMISSIONS, meFixture } from '../test/fixtures/me';
import type { MockApi } from './mock-api';
import { expect, expectNoA11yViolations, heading, ready, screenshot, test } from './support';

test.use({ locale: 'en-US' });

const ALL = [
  ...ALL_MENU_PERMISSIONS,
  'core.number_series.read',
  'core.number_series.create',
  'core.number_series.update',
];

function signIn(api: MockApi, permissions: string[] = ALL) {
  api.me = meFixture({ permissions });
}

async function open(page: Page) {
  await page.goto('/admin/number-series');
  await ready(page);
  await expect(heading(page)).toHaveText('Number series');
}

const preview = (page: Page) => page.getByTestId('number-preview');

test('create a series: defaults, live preview with problems, then the new row', async ({
  page,
  api,
}) => {
  signIn(api);
  await open(page);
  await expect(page.getByRole('heading', { name: 'No number series yet' })).toBeVisible();
  await expectNoA11yViolations(page);

  await page.getByRole('button', { name: 'New series' }).click();
  const dialog = page.getByRole('dialog', { name: 'New number series' });
  // Prefilled from the first document type.
  await expect(dialog.getByLabel('Format')).toHaveValue('{PREFIX}-{FY}-{#####}');
  await expect(preview(page)).toHaveText('MR-2026-27-00001');

  // A format that would repeat numbers after the yearly reset: explained while typing.
  await dialog.getByLabel('Format').fill('MR-{#####}');
  await expect(dialog.getByText('The number must show the restart period')).toBeVisible();
  // Tokens are inserted at the caret.
  await dialog.getByLabel('Format').fill('MR-');
  await dialog.getByRole('button', { name: /^\{FY\}/ }).click();
  await dialog.getByLabel('Format').press('End');
  await dialog.getByLabel('Format').pressSequentially('/{####}');
  await expect(dialog.getByLabel('Format')).toHaveValue('MR-{FY}/{####}');
  await dialog.getByLabel('First number').fill('120');
  await expect(preview(page)).toHaveText('MR-2026-27/0120');
  await expectNoA11yViolations(page);
  await screenshot(page, 'en-number-series-dialog');

  await dialog.getByRole('button', { name: 'Create series' }).click();
  await expect(dialog).toBeHidden();
  const row = page.getByRole('row', { name: /Money receipt/ });
  await expect(row).toContainText('MR-2026-27/0120');
  await expect(row).toContainText('Active');
  expect(api.numbering.series[0]).toMatchObject({ key: 'money-receipt', startValue: 120 });
});

test('the {FY} style is a company setting and changes the next numbers', async ({ page, api }) => {
  signIn(api);
  api.numbering.seedInUse();
  await open(page);
  const row = page.getByRole('row', { name: /Journal vouchers/ });
  await expect(row).toContainText('JV-2026-27-00042');
  // Keyboard only: focus the style picker and choose 2627.
  await page.getByRole('combobox', { name: 'Style' }).focus();
  await page.keyboard.press('Enter');
  await page.getByRole('option', { name: '2627' }).press('Enter');
  await expect(page.getByText('Fiscal year style saved')).toBeVisible();
  await expect(row).toContainText('JV-2627-00042');
  expect(api.numbering.fiscalYearLabel).toBe('compact');
});

test('a series in use keeps its numbering; name and active can still change', async ({
  page,
  api,
}) => {
  signIn(api);
  api.numbering.seedInUse();
  await open(page);
  await expect(page.getByRole('row', { name: /Journal vouchers/ })).toContainText('In use');
  await page.getByRole('button', { name: 'Edit Journal vouchers' }).click();
  const dialog = page.getByRole('dialog', { name: 'Edit number series' });
  await expect(dialog.getByText('Numbers have been issued.')).toBeVisible();
  await expect(dialog.getByLabel('Format')).toBeDisabled();
  await expect(dialog.getByLabel('First number')).toBeDisabled();
  await expect(dialog.getByRole('group', { name: 'Tokens' })).toHaveCount(0);
  await expect(preview(page)).toHaveText('JV-2026-27-00042');
  await dialog.getByLabel('Name').fill('Journal vouchers (old)');
  await dialog.getByRole('button', { name: 'Save' }).click();
  await expect(dialog).toBeHidden();
  await expect(page.getByRole('row', { name: /Journal vouchers \(old\)/ })).toBeVisible();
});

test('read-only: no new or edit buttons; no permission: access denied', async ({ page, api }) => {
  signIn(api, [...ALL_MENU_PERMISSIONS, 'core.number_series.read']);
  api.numbering.seedInUse();
  await open(page);
  await expect(page.getByRole('row', { name: /Journal vouchers/ })).toBeVisible();
  await expect(page.getByRole('button', { name: 'New series' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: /^Edit / })).toHaveCount(0);
  await expect(page.getByRole('combobox', { name: 'Style' })).toBeDisabled();

  signIn(api, ALL_MENU_PERMISSIONS);
  await page.goto('/admin/number-series');
  await expect(heading(page)).not.toHaveText('Number series');
});

test('Bangla, and the phone layout never scrolls sideways', async ({
  page,
  api,
  context,
  baseURL,
}) => {
  signIn(api);
  api.numbering.seedInUse();
  await context.addCookies([{ name: 'nexus_locale', value: 'bn', url: baseURL ?? '' }]);
  await page.goto('/admin/number-series');
  await ready(page);
  await expect(heading(page)).toHaveText('নম্বর সিরিজ');
  await expectNoA11yViolations(page);
  await screenshot(page, 'bn-number-series');
  await page.getByRole('button', { name: 'নতুন সিরিজ' }).click();
  await expect(page.getByRole('dialog', { name: 'নতুন নম্বর সিরিজ' })).toBeVisible();
  await expectNoA11yViolations(page);
  await screenshot(page, 'bn-number-series-dialog');
  await page.keyboard.press('Escape');
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow).toBeLessThanOrEqual(0);
});
