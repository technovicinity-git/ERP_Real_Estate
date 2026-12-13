// Sales — general (P7-06): the customer statement — choose a customer and a period, see the
// opening balance, invoices, credit notes and receipts with the running balance, what is owed
// at the end, the aging and the open invoices (overdue days shown); a period ending before it
// starts is refused on the screen. The sales report index lists the register, aging and VAT
// output summary. EN + BN.
// The API is mocked (e2e/mock-sales-general.ts); erp-api's test/api/sales-general.test.ts covers
// the server.
import { ALL_MENU_PERMISSIONS, meFixture } from '../test/fixtures/me';
import { expect, expectNoA11yViolations, ready, screenshot, test } from './support';

const PERMISSIONS = [
  ...ALL_MENU_PERMISSIONS,
  'menu.sal.statement',
  'menu.sal.reports',
  'sal.statement.read',
  'sal.statement.print',
  'sal.invoice.read',
  'report.sal.register',
  'report.sal.receivables_aging',
  'report.sal.vat_output',
];

test.describe('sales — general', () => {
  test.beforeEach(({ api }) => {
    api.me = meFixture({ permissions: PERMISSIONS });
    api.salesGeneral.on = true;
  });

  test.describe('in English', () => {
    test.use({ locale: 'en-US' });

    test('the customer statement runs the balance and ages what is owed', async ({ page, api }) => {
      await page.goto('/sales/statement');
      await ready(page);
      await expect(
        page.getByRole('heading', { name: 'Customer statement', level: 1 }),
      ).toBeVisible();
      await expect(page.getByRole('heading', { name: 'Choose a customer' })).toBeVisible();
      await expectNoA11yViolations(page);

      await page.getByRole('combobox', { name: 'Customer' }).click();
      await page.getByRole('option', { name: /Acme Ltd/ }).click();
      await expect(page.getByRole('heading', { name: 'CUS-ACME — Acme Ltd' })).toBeVisible();
      const lines = page.getByRole('region', { name: 'Statement lines' });
      await expect(lines).toContainText('INV-2026-27-00001');
      await expect(lines).toContainText('SCN-2026-27-00001');
      await expect(lines).toContainText('SR-2026-27-00001');
      await expect(lines.getByRole('row').last()).toContainText('16,565.00');
      await expect(page.getByText('35 days overdue')).toBeVisible();
      await expect(page.getByRole('link', { name: 'INV-2026-27-00002' }).first()).toHaveAttribute(
        'href',
        /\/e\/sales\/invoice\//,
      );
      expect(api.salesGeneral.asked.length).toBeGreaterThan(0);
      await expectNoA11yViolations(page);
      await screenshot(page, 'sal-statement');

      // A period ending before it starts is refused before asking the server.
      await page.getByLabel('To', { exact: true }).fill('2000-01-01');
      await expect(page.getByText('The period ends before it starts.')).toBeVisible();
      await expect(page.getByRole('heading', { name: 'CUS-ACME — Acme Ltd' })).toBeHidden();
    });

    test('the sales report index lists the register, aging and VAT output', async ({ page }) => {
      await page.goto('/sales/reports');
      await ready(page);
      await expect(page.getByRole('heading', { name: 'Sales reports', level: 1 })).toBeVisible();
      await expect(page.getByRole('link', { name: 'Sales register' })).toHaveAttribute(
        'href',
        '/reports/sal.register',
      );
      await expect(page.getByRole('link', { name: 'Receivables aging' })).toBeVisible();
      await expect(page.getByRole('link', { name: 'VAT output summary' })).toBeVisible();
      await expectNoA11yViolations(page);
      await screenshot(page, 'sal-reports');
    });
  });

  test.describe('in Bangla', () => {
    test.use({ locale: 'bn-BD' });

    test('the statement and report index read in Bangla', async ({ page }) => {
      await page.goto('/sales/statement');
      await ready(page);
      await expect(page.getByRole('heading', { name: 'গ্রাহকের বিবরণী', level: 1 })).toBeVisible();
      await page.getByRole('combobox', { name: 'গ্রাহক' }).click();
      await page.getByRole('option', { name: /Acme Ltd/ }).click();
      await expect(page.getByText('শেষে বকেয়া').first()).toBeVisible();
      await expect(page.getByText('খোলা চালান').first()).toBeVisible();
      await expectNoA11yViolations(page);
      await screenshot(page, 'sal-statement-bn');

      await page.goto('/sales/reports');
      await ready(page);
      await expect(page.getByRole('heading', { name: 'বিক্রয়ের রিপোর্ট', level: 1 })).toBeVisible();
      await expect(page.getByRole('link', { name: 'বিক্রয় রেজিস্টার' })).toBeVisible();
      await expectNoA11yViolations(page);
      await screenshot(page, 'sal-reports-bn');
    });
  });
});
