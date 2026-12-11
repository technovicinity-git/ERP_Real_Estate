// Inventory (P6-01, P6-02): the item form's Stock tab shows what each warehouse and site holds
// (base unit, weighted-average cost, value), the reorder warning and the latest movements; an item
// without stock says how stock comes in; the stock reports index lists the stock balance and the
// stock ledger with what they cover. P6-05: a posted issue to a project reads with its place,
// project, lines and value; a draft stock count is loaded with what the warehouse holds. EN + BN.
// The API is mocked with the module's real metadata (e2e/mock-inventory.ts).
import { ALL_MENU_PERMISSIONS, meFixture } from '../test/fixtures/me';
import { CEMENT_ID, COUNT_ID, ISSUE_ID, SAND_ID } from './mock-inventory';
import { expect, expectNoA11yViolations, ready, screenshot, test } from './support';

const PERMISSIONS = [
  ...ALL_MENU_PERMISSIONS,
  'menu.inv.items',
  'menu.inv.warehouses',
  'menu.inv.openings',
  'menu.inv.reports',
  'menu.inv.categories',
  'menu.inv.uoms',
  'menu.inv.issues',
  'menu.inv.counts',
  'inv.issue.read',
  'inv.count.read',
  'inv.count.update',
  'inv.item.read',
  'inv.item.update',
  'inv.stock.read',
  'report.inv.stock_balance',
  'report.inv.stock_ledger',
];

test.describe('inventory', () => {
  test.use({ locale: 'en-US' });
  test.beforeEach(({ api }) => {
    api.me = meFixture({ permissions: PERMISSIONS });
  });

  test('the item’s stock tab: by warehouse at average cost, reorder warning, latest movements', async ({
    page,
  }) => {
    await page.goto(`/e/inventory/item/${CEMENT_ID}`);
    await ready(page);
    await page.getByRole('tab', { name: 'Stock' }).click();
    const card = page.getByRole('region', { name: 'Stock by warehouse and site' });
    await expect(card).toBeVisible();
    await expect(card.getByRole('row', { name: /GUL · Gulshan site/ })).toContainText('500');
    await expect(card.getByRole('row', { name: /CS · Central store/ })).toContainText('11.2');
    await expect(page.getByText('Reorder now')).toBeVisible();
    const recent = page.getByRole('region', { name: 'Latest movements' });
    await expect(recent).toContainText('ISS-00004');
    await expect(recent).toContainText('Opening stock');
    await expect(page.getByRole('link', { name: 'Stock reports' })).toHaveAttribute(
      'href',
      '/inventory/reports',
    );
    await expectNoA11yViolations(page);
    await screenshot(page, 'inv-item-stock');
  });

  test('an item without stock says how stock comes in', async ({ page }) => {
    await page.goto(`/e/inventory/item/${SAND_ID}`);
    await ready(page);
    await page.getByRole('tab', { name: 'Stock' }).click();
    await expect(page.getByText('No stock yet', { exact: false })).toBeVisible();
  });

  test('the stock reports index', async ({ page, api }) => {
    api.inventory.reportsOn = true;
    await page.goto('/inventory/reports');
    await ready(page);
    await expect(page.getByRole('heading', { name: 'Stock reports', level: 1 })).toBeVisible();
    await expect(page.getByRole('link', { name: 'Stock balance' })).toHaveAttribute(
      'href',
      '/reports/inv.stock_balance',
    );
    await expect(page.getByRole('link', { name: 'Stock ledger' })).toBeVisible();
    await expect(page.getByText('weighted-average cost', { exact: false }).first()).toBeVisible();
    await expectNoA11yViolations(page);
    await screenshot(page, 'inv-reports');
  });

  test('the stock valuation runs as of a date (P6-07)', async ({ page, api }) => {
    api.inventory.reportsOn = true;
    await page.goto('/inventory/reports');
    await ready(page);
    await expect(page.getByRole('link', { name: 'Consumption by project' })).toBeVisible();
    await expect(page.getByRole('link', { name: 'Reorder report' })).toBeVisible();
    await page.getByRole('link', { name: 'Stock valuation' }).click();
    await expect(page.getByRole('heading', { name: 'Stock valuation', level: 1 })).toBeVisible();
    await page.getByLabel(/^As of/).fill('2026-12-08');
    await page.getByRole('button', { name: 'Run' }).click();
    await expect(page.getByRole('cell', { name: 'CEM-OPC' }).last()).toBeVisible();
    await expect(page.getByRole('cell', { name: 'MS rod' }).last()).toBeVisible();
    await expectNoA11yViolations(page);
    await screenshot(page, 'inv-valuation');
  });
});

test.describe('issues and stock counts', () => {
  test.use({ locale: 'en-US' });
  test.beforeEach(({ api }) => {
    api.me = meFixture({ permissions: PERMISSIONS });
  });

  test('a posted issue reads with its store, project, lines and value', async ({ page }) => {
    await page.goto(`/e/inventory/stock_issue/${ISSUE_ID}`);
    await ready(page);
    await expect(page.getByText('SI-00001').first()).toBeVisible();
    await expect(page.getByText('P-GUL · Gulshan Tower').first()).toBeVisible();
    await expect(page.getByText('CS · Central store').first()).toBeVisible();
    await expect(page.getByText('CEM-OPC · Cement (OPC)').first()).toBeVisible();
    await expect(page.getByText('5,500.00').first()).toBeVisible();
    await expectNoA11yViolations(page);
    await screenshot(page, 'inv-issue');
  });

  test('a draft count is loaded with what the warehouse holds', async ({ page }) => {
    await page.goto(`/e/inventory/stock_count/${COUNT_ID}`);
    await ready(page);
    const card = page.getByRole('region', { name: 'Load what the warehouse holds' });
    await expect(card).toContainText('Not loaded yet');
    await card.getByRole('button', { name: 'Load items' }).click();
    await expect(page.getByText('Loaded: 1 new, 1 lines in the count')).toBeVisible();
    await expect(card.getByRole('button', { name: 'Load again' })).toBeVisible();
    await expect(card).toContainText('1 of 1 lines still to count');
    await expect(page.getByText('CEM-OPC · Cement (OPC)').first()).toBeVisible();
    await expectNoA11yViolations(page);
    await screenshot(page, 'inv-count');
  });
});

test.describe('inventory in Bangla', () => {
  test.use({ locale: 'bn-BD' });

  test('the stock tab and the stock reports read in Bangla', async ({ page, api }) => {
    api.me = meFixture({ permissions: PERMISSIONS });
    api.inventory.reportsOn = true;
    await page.goto(`/e/inventory/item/${CEMENT_ID}`);
    await ready(page);
    await page.getByRole('tab', { name: 'মজুদ' }).click();
    await expect(page.getByRole('region', { name: 'গুদাম ও সাইট অনুযায়ী মজুদ' })).toBeVisible();
    await expect(page.getByText('এখনই অর্ডার করুন')).toBeVisible();
    await expectNoA11yViolations(page);
    await screenshot(page, 'inv-item-stock-bn');
    await page.goto('/inventory/reports');
    await ready(page);
    await expect(page.getByRole('link', { name: 'মজুদের পরিমাণ' })).toBeVisible();
    await expectNoA11yViolations(page);
    await screenshot(page, 'inv-reports-bn');
    await page.getByRole('link', { name: 'মজুদ মূল্যায়ন' }).click();
    await expect(page.getByRole('heading', { name: 'মজুদ মূল্যায়ন', level: 1 })).toBeVisible();
    await page.getByRole('button', { name: 'চালান' }).click();
    await expect(page.getByRole('cell', { name: 'CEM-OPC' }).last()).toBeVisible();
    await expect(page.getByRole('columnheader', { name: 'মূল্য' }).first()).toBeVisible();
    await expectNoA11yViolations(page);
    await screenshot(page, 'inv-valuation-bn');
  });

  test('the stock count’s load card reads in Bangla', async ({ page, api }) => {
    api.me = meFixture({ permissions: PERMISSIONS });
    await page.goto(`/e/inventory/stock_count/${COUNT_ID}`);
    await ready(page);
    const card = page.getByRole('region', { name: 'গুদামের মজুদ লোড করুন' });
    await expect(card.getByRole('button', { name: 'পণ্য লোড করুন' })).toBeVisible();
    await expect(card).toContainText('এখনো লোড হয়নি');
    await expectNoA11yViolations(page);
    await screenshot(page, 'inv-count-bn');
  });
});
