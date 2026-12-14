// BD compliance (P8-01, P8-03): Tax setup — VDS / TDS withheld and not yet deposited, how
// property sales carry VAT, the rate counts with links to their lists, and loading the standard
// rates (shown only to those who may add VAT rates; a second load adds nothing). EN + BN.
// The API is mocked (e2e/mock-bd.ts); erp-api's test/api/bd-compliance.test.ts covers the server.
import { ALL_MENU_PERMISSIONS, meFixture } from '../test/fixtures/me';
import { expect, expectNoA11yViolations, ready, screenshot, test } from './support';

const READ = [...ALL_MENU_PERMISSIONS, 'menu.bd.setup', 'bd.vat_rate.read'];
const PERMISSIONS = [...READ, 'bd.vat_rate.create'];

test.describe('tax setup', () => {
  test.beforeEach(({ api }) => {
    api.me = meFixture({ permissions: PERMISSIONS });
    api.bd.on = true;
  });

  test.describe('in English', () => {
    test.use({ locale: 'en-US' });

    test('shows what is to deposit and loads the standard rates once', async ({ page, api }) => {
      await page.goto('/bd/setup');
      await ready(page);
      await expect(page.getByRole('heading', { name: 'Tax setup', level: 1 })).toBeVisible();
      await expect(page.getByText('VDS to deposit')).toBeVisible();
      await expect(page.getByText('BDT 15,750.00')).toBeAttached();
      await expect(page.getByText(/2 deductions, the oldest from/)).toBeVisible();
      await expect(page.getByText('Nothing waiting to be deposited.')).toBeVisible();
      await expect(page.getByText(/Added on top of the price/)).toBeVisible();
      await expect(page.getByRole('link', { name: 'Deductions at source' })).toHaveAttribute(
        'href',
        '/e/bd_compliance/withholding',
      );
      await expect(page.getByText(/No rates yet/)).toBeVisible();
      await expectNoA11yViolations(page);
      await screenshot(page, 'bd-setup-empty');

      await page.getByRole('button', { name: 'Load the standard rates' }).click();
      await expect(
        page.getByText('4 rates added. Check them against the current law.'),
      ).toBeVisible();
      await expect(page.getByRole('link', { name: '11' })).toHaveAttribute(
        'href',
        '/e/bd_compliance/withholding_rate',
      );
      await expect(page.getByText(/whose codes you don’t have yet/)).toBeVisible();
      // On a phone the success toast can lie over the button: click once it has gone (a
      // pointer resting over the toaster pauses it).
      await page.mouse.move(0, 0);
      await expect(page.locator('[data-sonner-toast]')).toHaveCount(0, { timeout: 15_000 });
      await page.getByRole('button', { name: 'Load the standard rates' }).click();
      await expect(page.getByText('You already have every standard rate.')).toBeVisible();
      expect(api.bd.loads).toBe(2);
      await expectNoA11yViolations(page);
      await screenshot(page, 'bd-setup');
    });

    test('without the right to add rates there is no load button', async ({ page, api }) => {
      api.me = meFixture({ permissions: READ });
      await page.goto('/bd/setup');
      await ready(page);
      await expect(page.getByText('VDS to deposit')).toBeVisible();
      await expect(page.getByRole('button', { name: 'Load the standard rates' })).toHaveCount(0);
    });
  });

  test.describe('in Bangla', () => {
    test.use({ locale: 'bn-BD' });

    test('the tax setup reads in Bangla', async ({ page }) => {
      await page.goto('/bd/setup');
      await ready(page);
      await expect(page.getByRole('heading', { name: 'কর সেটআপ', level: 1 })).toBeVisible();
      await expect(page.getByText('জমা দিতে হবে এমন ভিডিএস')).toBeVisible();
      await expect(page.getByRole('button', { name: 'সাধারণ হারগুলো যোগ করুন' })).toBeVisible();
      await expectNoA11yViolations(page);
      await screenshot(page, 'bd-setup-bn');
    });
  });
});
