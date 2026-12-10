// Online payments (P8-04, P8-05): the gateway set-up (password write-only, Test connection, the IPN
// address), making a payment link for a sale's dues (shown once, SMS), the customer's public pay
// page and the result after the gateway, and importing a settlement report. EN + BN.
// The API is mocked (e2e/mock-payments.ts); erp-api's test/api/payments.test.ts covers the server.
import { ALL_MENU_PERMISSIONS, meFixture } from '../test/fixtures/me';
import { PAY_TOKEN } from './mock-payments';
import {
  allowConsoleError,
  AUTH_ERROR_LOAD,
  expect,
  expectNoA11yViolations,
  NOT_FOUND_LOAD,
  ready,
  screenshot,
  test,
} from './support';

const PERMISSIONS = [
  ...ALL_MENU_PERMISSIONS,
  'menu.pay.gateway',
  'menu.pay.new_link',
  'menu.pay.settlement_import',
  'pay.gateway.read',
  'pay.gateway.update',
  'pay.link.send',
  'pay.settlement.import',
  're.collection.read',
];

test.describe('online payments', () => {
  test.beforeEach(({ api }) => {
    api.me = meFixture({ permissions: PERMISSIONS });
    api.payments.on = true;
  });

  test.describe('in English', () => {
    test.use({ locale: 'en-US' });

    test('gateway set-up: saved, the password write-only, tested, the IPN address shown', async ({
      page,
      api,
    }) => {
      await page.goto('/payments/gateway');
      await ready(page);
      await expect(page.getByRole('heading', { name: 'Gateway set-up', level: 1 })).toBeVisible();
      await expect(page.getByText('Shown after you save this ERP’s address.')).toBeVisible();
      await expectNoA11yViolations(page);
      await page.getByLabel('Store id').fill('nexus0test');
      await page.getByLabel('Store password').fill('secret@ssl');
      await page.getByLabel('This ERP’s address').fill('https://erp.example.com');
      await page.getByRole('checkbox', { name: 'Take online payments' }).check();
      await page.getByRole('button', { name: 'Save' }).click();
      await expect(page.getByText('Saved.', { exact: true })).toBeVisible();
      expect(api.payments.lastSave).toMatchObject({
        mode: 'sandbox',
        storeId: 'nexus0test',
        storePassword: 'secret@ssl',
        publicUrl: 'https://erp.example.com',
        active: true,
      });
      await expect(page.getByLabel('Store password')).toHaveValue('');
      await expect(
        page.getByText('Saved. Leave empty to keep it; type to replace it.'),
      ).toBeVisible();
      await expect(
        page.getByText('https://erp.example.com/api/v1/public/payments/sslcommerz/ipn'),
      ).toBeVisible();
      await page.getByRole('button', { name: 'Test connection' }).click();
      await expect(
        page.getByText('Connected: SSLCommerz accepted the store id and password'),
      ).toBeVisible();
      await expectNoA11yViolations(page);
      await screenshot(page, 'pay-gateway');
    });

    test('a payment link for what is due now, sent by SMS, shown once', async ({ page, api }) => {
      await page.goto('/payments/links/new?q=A-1');
      await ready(page);
      await expect(page.getByRole('heading', { name: 'New payment link', level: 1 })).toBeVisible();
      await page.getByRole('button', { name: /SA-2026-27-00012/ }).click();
      await expect(
        page.getByRole('checkbox', { name: 'Send it by SMS to 01711-555201' }),
      ).toBeChecked();
      await expectNoA11yViolations(page);
      await page.getByRole('button', { name: 'Make the link' }).click();
      await expect(page.getByRole('heading', { name: 'The payment link' })).toBeVisible();
      await expect(page.getByRole('textbox', { name: 'Link' })).toHaveValue(
        `https://erp.example.com/pay/${PAY_TOKEN}`,
      );
      await expect(page.getByText('01711-555201')).toBeVisible();
      expect(api.payments.linksMade[0]).toMatchObject({ amountKind: 'due_now', send: true });
      await expectNoA11yViolations(page);
      await screenshot(page, 'pay-link-made');
    });

    test('a settlement report: columns guessed, rows checked, posted', async ({ page, api }) => {
      await page.goto('/payments/settlements/import');
      await ready(page);
      await expect(
        page.getByRole('heading', { name: 'Import a gateway settlement', level: 1 }),
      ).toBeVisible();
      await page.locator('input[type=file]').setInputFiles({
        name: 'sslcommerz-settlement.csv',
        mimeType: 'text/csv',
        buffer: Buffer.from('Tran ID,Amount,Store Amount,Bank Charge\n'),
      });
      await expect(page.getByLabel('Transaction id')).toHaveValue('0');
      await expect(page.getByRole('region', { name: 'Rows of the report' })).toContainText(
        'No such transaction',
      );
      await page
        .getByLabel('Bank account')
        .selectOption({ label: '1111 — Bank — current account' });
      await expectNoA11yViolations(page);
      await screenshot(page, 'pay-settlement-import');
      await page.getByRole('button', { name: 'Post 1 payments' }).click();
      await expect(
        page.getByRole('heading', { name: 'Settlement GS-2026-27-00001 posted' }),
      ).toBeVisible();
      expect(api.payments.imported).toBe(1);
    });
  });

  test.describe('in Bangla', () => {
    test.use({ locale: 'bn-BD' });

    test('the set-up reads in Bangla', async ({ page }) => {
      await page.goto('/payments/gateway');
      await ready(page);
      await expect(page.getByRole('heading', { name: 'গেটওয়ে সেটআপ', level: 1 })).toBeVisible();
      await expectNoA11yViolations(page);
      await screenshot(page, 'pay-gateway-bn');
    });
  });
});

test.describe('the customer’s pay page (no sign-in)', () => {
  test.use({ signedIn: false });
  test.beforeEach(({ api, page }) => {
    api.payments.on = true;
    // No session: the shell's /auth/me answers 401; an unknown link 404.
    allowConsoleError(page, AUTH_ERROR_LOAD);
    allowConsoleError(page, NOT_FOUND_LOAD);
  });

  test.describe('in English', () => {
    test.use({ locale: 'en-US' });

    test('the customer pays from the public page and sees the receipt', async ({ page, api }) => {
      await page.goto(`/pay/${PAY_TOKEN}`);
      await expect(page.getByRole('heading', { name: 'Pay your dues', level: 1 })).toBeVisible();
      await expect(page.getByText('Rahim Uddin')).toBeVisible();
      await expect(page.getByRole('table')).toContainText('Booking money');
      await expect(page.getByText('Test store: no real money is taken.')).toBeVisible();
      await expectNoA11yViolations(page);
      await screenshot(page, 'pay-page');
      await page.getByRole('button', { name: /Pay online/ }).click();
      await expect(page).toHaveURL(/\/pay\/result\?t=/);
      await expect(
        page.getByText('Payment received. Money receipt MR-2026-27-00042 — thank you.'),
      ).toBeVisible();
      expect(api.payments.started).toBe(1);
      await expectNoA11yViolations(page);
      await screenshot(page, 'pay-result');
    });

    test('an unknown link says so', async ({ page }) => {
      await page.goto(`/pay/${'x'.repeat(43)}`);
      await expect(page.getByText(/This payment link is not valid/)).toBeVisible();
    });
  });

  test.describe('in Bangla', () => {
    test.use({ locale: 'bn-BD' });

    test('the pay page reads in Bangla', async ({ page }) => {
      await page.goto(`/pay/${PAY_TOKEN}`);
      await expect(
        page.getByRole('heading', { name: 'আপনার বকেয়া পরিশোধ করুন', level: 1 }),
      ).toBeVisible();
      await expect(page.getByRole('button', { name: /অনলাইনে পরিশোধ করুন/ })).toBeVisible();
      await expectNoA11yViolations(page);
      await screenshot(page, 'pay-page-bn');
    });
  });
});
