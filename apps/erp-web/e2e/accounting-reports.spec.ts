// Financial reports, fixed assets, budget warning and year-end close (P4-07, P4-08): the trial
// balance balances, the balance sheet says "Balanced", CSV export, the general ledger asks for an
// account first; depreciation runs once per month; a disposal previews the gain; the voucher
// grid warns when a line goes over budget; a fiscal year closes and reopens with a reason.
// EN + BN, phones, a11y. The API is mocked (e2e/mock-period-end.ts); erp-api's
// test/api/accounting-reports.test.ts proves the totals reconcile on demo data.
import { ALL_MENU_PERMISSIONS, meFixture } from '../test/fixtures/me';
import { CLOSING_DOC_NO, DEPRECIATION_DOC_NO } from './mock-period-end';
import { expect, expectNoA11yViolations, heading, ready, screenshot, test } from './support';

test.use({ locale: 'en-US' });

const PERMISSIONS = [
  ...ALL_MENU_PERMISSIONS,
  'menu.acc.reports',
  'menu.acc.ledger',
  'menu.acc.assets',
  'menu.acc.periods',
  'acc.report.read',
  'acc.report.export',
  'acc.account.read',
  'acc.asset.read',
  'acc.asset.create',
  'acc.asset.depreciate',
  'acc.asset.dispose',
  'acc.period.read',
  'acc.period.lock',
  'acc.period.close',
];

const desktopOnly = () =>
  test.skip(test.info().project.name !== 'desktop', 'Desk task; phones are covered below');

test.describe('financial reports', () => {
  test.beforeEach(({ api }) => {
    api.me = meFixture({ permissions: PERMISSIONS });
  });

  test('trial balance, balance sheet, cash flow and CSV export', async ({ page, api }) => {
    desktopOnly();
    await page.goto('/accounting/reports');
    await ready(page);
    await expect(heading(page)).toHaveText('Financial reports');
    const totals = page.getByRole('row').filter({ hasText: /^Total/ });
    await expect(totals).toContainText(/5,?50,000\.00/);
    await expect(page.getByRole('cell', { name: /^1111 / })).toBeVisible();
    await expectNoA11yViolations(page);
    await screenshot(page, 'en-trial-balance');

    await page.getByLabel('Report', { exact: true }).selectOption({ label: 'Balance sheet' });
    await expect(page.getByText('Balanced: assets equal liabilities and equity.')).toBeVisible();
    await expectNoA11yViolations(page);

    await page.getByLabel('Report', { exact: true }).selectOption({ label: 'Cash flow' });
    await expect(page.getByText('Cash at the end')).toBeVisible();

    const download = page.waitForEvent('download');
    await page.getByRole('button', { name: 'Export CSV' }).click();
    expect((await download).suggestedFilename()).toBe('cash_flow.csv');
    expect(api.accounting.periodEnd.exports).toEqual(['cash_flow']);
  });

  test('the general ledger asks for an account, then shows the running balance', async ({
    page,
  }) => {
    desktopOnly();
    await page.goto('/accounting/ledger');
    await ready(page);
    await expect(page.getByText('Choose an account to see its ledger')).toBeVisible();
    await page
      .getByLabel('Account', { exact: true })
      .selectOption({ label: '1111 Bank — current account' });
    await expect(page.getByRole('cell', { name: 'By Apartment sales' })).toBeVisible();
    await expect(page.getByRole('link', { name: 'PV-2026-27-00007' })).toHaveAttribute(
      'href',
      /\/e\/accounting\/voucher\/0190f5a2-0000-7000-8000-000000045311$/,
    );
    await expectNoA11yViolations(page);
  });

  test('Bangla balance sheet', async ({ page, context, baseURL }) => {
    desktopOnly();
    await context.addCookies([{ name: 'nexus_locale', value: 'bn', url: baseURL ?? '' }]);
    await page.goto('/accounting/reports');
    await ready(page);
    await expect(heading(page)).toHaveText('আর্থিক রিপোর্ট');
    await page.locator('select').first().selectOption({ label: 'স্থিতিপত্র' });
    await expectNoA11yViolations(page);
    await screenshot(page, 'bn-balance-sheet');
  });

  test('phones: the report scrolls and stays accessible', async ({ page }) => {
    test.skip(test.info().project.name !== 'phone', 'Phone layout');
    await page.goto('/accounting/reports');
    await ready(page);
    await expect(page.getByRole('cell', { name: /^1111 / })).toBeVisible();
    await expectNoA11yViolations(page);
    await screenshot(page, 'phone-trial-balance');
  });
});

test.describe('fixed assets', () => {
  test.beforeEach(({ api }) => {
    api.me = meFixture({ permissions: PERMISSIONS });
  });

  test('run depreciation once per month; dispose with a gain preview', async ({ page, api }) => {
    desktopOnly();
    await page.goto('/accounting/assets');
    await ready(page);
    await expect(heading(page)).toHaveText('Fixed assets');
    await expect(page.getByRole('cell', { name: /^VH-001/ })).toBeVisible();
    await expectNoA11yViolations(page);
    await screenshot(page, 'en-fixed-assets');

    await page.getByRole('button', { name: 'Run depreciation' }).click();
    const run = page.getByRole('dialog', { name: 'Run depreciation' });
    await run.getByLabel('Month').fill('2026-11');
    await expectNoA11yViolations(page);
    await run.getByRole('button', { name: 'Post depreciation' }).click();
    await expect(page.getByText(`posted as ${DEPRECIATION_DOC_NO}`)).toBeVisible();
    expect(api.accounting.periodEnd.runs).toHaveLength(2);
    expect(api.accounting.periodEnd.runs.at(-1)?.total).toBe('45000.00');

    // The same month again: already run, nothing posted.
    await page.getByRole('button', { name: 'Run depreciation' }).click();
    await run.getByLabel('Month').fill('2026-11');
    await run.getByRole('button', { name: 'Post depreciation' }).click();
    await expect(page.getByText(/was already depreciated/)).toBeVisible();
    expect(api.accounting.periodEnd.runs).toHaveLength(2);
    if (await run.isVisible()) await run.getByRole('button', { name: 'Cancel' }).click();

    // Dispose the furniture: book value 210,000.00 after November, sold for 250,000.00.
    await page.getByRole('button', { name: 'Dispose FN-001' }).click();
    const dispose = page.getByRole('dialog', { name: 'Dispose of FN-001' });
    await dispose.getByLabel('Sale proceeds').fill('250000.00');
    await dispose
      .getByLabel('Money received in')
      .selectOption({ label: '1111 Bank — current account' });
    await expect(dispose.getByText('Gain on disposal')).toBeVisible();
    await expectNoA11yViolations(page);
    await dispose.getByRole('button', { name: 'Dispose' }).click();
    await expect(page.getByText(/FN-001 disposed/)).toBeVisible();
    expect(api.accounting.periodEnd.disposals.at(-1)).toMatchObject({ proceeds: '250000.00' });
    await expect(page.getByText('Disposed').first()).toBeVisible();
  });

  test('Bangla and phones', async ({ page, context, baseURL }) => {
    await context.addCookies([{ name: 'nexus_locale', value: 'bn', url: baseURL ?? '' }]);
    await page.goto('/accounting/assets');
    await ready(page);
    await expect(heading(page)).toHaveText('স্থায়ী সম্পদ');
    await expect(page.getByRole('button', { name: 'অবচয় চালান' })).toBeVisible();
    await expectNoA11yViolations(page);
    await screenshot(page, `bn-fixed-assets-${test.info().project.name}`);
  });
});

test.describe('year-end close', () => {
  test.beforeEach(({ api }) => {
    api.me = meFixture({ permissions: PERMISSIONS });
  });

  test('close a fiscal year, then reopen it with a reason', async ({ page, api }) => {
    desktopOnly();
    await page.goto('/accounting/periods');
    await ready(page);
    await expect(heading(page)).toHaveText('Fiscal years');
    await page.getByRole('button', { name: 'Close 2025-26' }).click();
    const close = page.getByRole('dialog', { name: 'Close fiscal year 2025-26' });
    await expect(close.getByText('Every month of the year is locked.')).toBeVisible();
    await expectNoA11yViolations(page);
    await close.getByRole('button', { name: 'Close the year' }).click();
    await expect(
      page.getByText(/2025-26 closed: .*17,?48,850\.00 to retained earnings/),
    ).toBeVisible();
    expect(api.accounting.periodEnd.closes).toHaveLength(1);
    expect(CLOSING_DOC_NO).toMatch(/^JV-/);

    await page.getByRole('button', { name: 'Reopen 2025-26' }).click();
    const reopen = page.getByRole('dialog', { name: 'Reopen fiscal year 2025-26' });
    await reopen.getByRole('button', { name: 'Reopen the year' }).click();
    await expect(reopen.getByText('Required')).toBeVisible();
    await reopen.getByLabel('Reason').fill('Audit adjustment for June');
    await reopen.getByRole('button', { name: 'Reopen the year' }).click();
    await expect(page.getByText('2025-26 reopened.')).toBeVisible();
    expect(api.accounting.periodEnd.reopenReasons).toEqual(['Audit adjustment for June']);
    await expect(page.getByRole('button', { name: 'Close 2025-26' })).toBeVisible();
  });

  test('without acc.period.close there is no close button', async ({ page, api }) => {
    desktopOnly();
    api.me = meFixture({ permissions: PERMISSIONS.filter((p) => p !== 'acc.period.close') });
    await page.goto('/accounting/periods');
    await ready(page);
    await expect(page.getByText('Fiscal year 2025-26')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Close 2025-26' })).toHaveCount(0);
  });
});

test.describe('budget check in voucher entry', () => {
  test('a line over budget shows a warning', async ({ page, api }) => {
    desktopOnly();
    api.me = meFixture({ permissions: [...PERMISSIONS, 'acc.voucher.create', 'acc.voucher.read'] });
    api.meta.extraEntities = [
      {
        key: 'accounting.budget',
        label: { en: 'Budget', bn: 'বাজেট' },
        labelPlural: { en: 'Budgets', bn: 'বাজেট' },
        isCustom: false,
        readonly: false,
        can: { create: true, update: true, delete: true, export: true, import: false },
      },
    ];
    api.accounting.periodEnd.budgetMode = 'warn';
    await page.goto('/e/accounting/voucher/new');
    await ready(page);
    const account1 = page.getByRole('combobox', { name: 'Account of line 1' });
    await account1.focus();
    await page.keyboard.type('5203');
    await page.keyboard.press('Enter');
    await page.getByLabel('Debit of line 1').fill('45000');
    await expect(page.getByText('This voucher goes over the budget:')).toBeVisible();
    await expect(page.getByText(/5203 Electricity: 15,000\.00 over a budget of/)).toBeVisible();
    expect(api.accounting.periodEnd.budgetChecks).toBeGreaterThan(0);
    await expectNoA11yViolations(page);
  });
});
