// Purchase (P6-03): the comparative statement shows the suppliers' offers side by side with the
// lowest marked; picking another offer needs a reason before the choice is saved; an approved
// statement makes one draft order per chosen supplier; the requisition's "Quotations and orders"
// tab shows what is ordered and left and makes a draft order without quotations. P6-04: the
// order's "Receipts and bills" tab receives goods and makes a draft bill for a supplier invoice
// (entered once); the bill's "Match and posting" tab shows 3-way and 2-way lines, a price above
// the order and the journal it posts. EN + BN. The API is mocked with the module's real metadata
// (e2e/mock-purchase.ts).
import { ALL_MENU_PERMISSIONS, meFixture } from '../test/fixtures/me';
import { APPROVED_CS_ID, BILL_ID, DRAFT_CS_ID, ORDER_ID, REQUISITION_ID } from './mock-purchase';
import {
  allowConsoleError,
  expect,
  expectNoA11yViolations,
  ready,
  screenshot,
  test,
} from './support';

const PERMISSIONS = [
  ...ALL_MENU_PERMISSIONS,
  'menu.pur.requisitions',
  'menu.pur.quotations',
  'menu.pur.comparisons',
  'menu.pur.orders',
  'pur.requisition.read',
  'pur.quotation.read',
  'pur.comparison.read',
  'pur.comparison.update',
  'pur.order.read',
  'pur.order.create',
  'menu.pur.receipts',
  'menu.pur.bills',
  'pur.grn.read',
  'pur.grn.create',
  'pur.bill.read',
  'pur.bill.create',
];

test.describe('purchase', () => {
  test.use({ locale: 'en-US' });
  test.beforeEach(({ api }) => {
    api.me = meFixture({ permissions: PERMISSIONS });
  });

  test('comparative statement: lowest marked, another choice needs a reason, the choice is saved', async ({
    page,
    api,
  }) => {
    // The first save is refused on purpose (no reason for a dearer offer).
    allowConsoleError(page, /422/);
    await page.goto(`/e/purchase/comparison/${DRAFT_CS_ID}`);
    await ready(page);
    const card = page.getByRole('region', { name: 'Offers side by side' });
    await expect(card).toBeVisible();
    const matrix = page.getByRole('region', { name: 'Offers per item' });
    const cement = matrix.getByRole('row', { name: /CEM-OPC/ });
    await expect(cement).toContainText('Lowest');
    await expect(cement).toContainText('VAT 7.5%');

    await page.getByRole('radio', { name: 'Choose Akij Cement for CEM-OPC Cement (OPC)' }).check();
    await page
      .getByRole('radio', { name: 'Choose Bashundhara Steel for MS-ROD-16 MS rod 16 mm' })
      .check();
    // 109,650 + 1,134,000
    await expect(card.getByText('Chosen total')).toContainText('12,43,650.00');
    await page.getByRole('button', { name: 'Save choice' }).click();
    await expect(cement.getByRole('alert')).toContainText('Not the lowest offer');
    await page
      .getByRole('textbox', { name: 'Why this offer for CEM-OPC Cement (OPC)' })
      .fill('Akij delivers in 3 days');
    await page.getByRole('button', { name: 'Save choice' }).click();
    await expect(page.getByText('Choice saved.')).toBeVisible();
    expect(api.purchase.saves.at(-1)).toMatchObject({
      version: 1,
      lines: [{ reason: 'Akij delivers in 3 days' }, { reason: null }],
    });
    await expect(
      page.getByText('submit the statement for approval', { exact: false }),
    ).toBeVisible();
    await expectNoA11yViolations(page);
    await screenshot(page, 'pur-comparison');
  });

  test('an approved statement makes one draft order per chosen supplier', async ({ page }) => {
    await page.goto(`/e/purchase/comparison/${APPROVED_CS_ID}`);
    await ready(page);
    await expect(page.getByRole('radio')).toHaveCount(0);
    await expect(page.getByText('Delivers in 3 days')).toBeVisible();
    await page.getByRole('button', { name: 'Make purchase orders' }).click();
    await expect(page.getByText('2 draft purchase orders made.')).toBeVisible();
    await expect(page.getByRole('link', { name: 'PO-00001 · Akij Cement' })).toBeVisible();
    await expect(page.getByRole('link', { name: 'PO-00002 · Bashundhara Steel' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Make purchase orders' })).toHaveCount(0);
    await expectNoA11yViolations(page);
    await screenshot(page, 'pur-comparison-approved');
  });

  test('the requisition’s quotations and orders; a draft order without quotations', async ({
    page,
    api,
  }) => {
    api.purchase.suppliersOn = true;
    await page.goto(`/e/purchase/requisition/${REQUISITION_ID}`);
    await ready(page);
    await page.getByRole('tab', { name: 'Quotations and orders' }).click();
    const lines = page.getByRole('region', { name: 'Requested, ordered and left per item' });
    await expect(lines.getByRole('row', { name: /MS-ROD-16/ })).toContainText('12,000');
    await expect(page.getByRole('link', { name: 'Comparative statement CS-00002' })).toBeVisible();
    await expect(page.getByRole('link', { name: 'PO-00001 · Akij Cement' })).toBeVisible();

    await page.getByRole('button', { name: 'Make draft order' }).click();
    await expect(page.getByText('Choose the supplier.')).toBeVisible();
    await page.getByRole('combobox', { name: 'Supplier' }).click();
    await page.getByRole('option', { name: /Bashundhara Steel/ }).click();
    await page.getByRole('button', { name: 'Make draft order' }).click();
    await expect(page.getByText('Draft purchase order made.')).toBeVisible();
    await expect(
      page.getByRole('link', { name: 'PO-00003 · Bashundhara Steel' }).first(),
    ).toBeVisible();
    await expectNoA11yViolations(page);
    await screenshot(page, 'pur-requisition-ordering');
  });

  test('the order’s receipts and bills: a bill needs the supplier’s invoice number, once', async ({
    page,
    api,
  }) => {
    // The repeated invoice number is refused on purpose.
    allowConsoleError(page, /422/);
    await page.goto(`/e/purchase/order/${ORDER_ID}`);
    await ready(page);
    await page.getByRole('tab', { name: 'Receipts and bills' }).click();
    const lines = page.getByRole('region', { name: 'Ordered, received and billed per item' });
    await expect(lines.getByRole('row', { name: /CEM-OPC/ })).toContainText('42 bag');
    await expect(lines.getByRole('row', { name: /SRV-SOIL/ })).toContainText('Not kept in stock');
    await expect(page.getByRole('link', { name: 'GRN-00001 · CH-7781' })).toBeVisible();

    await page.getByRole('button', { name: 'Make draft bill' }).click();
    await expect(page.getByText('Enter the supplier’s invoice number.')).toBeVisible();
    const invoice = page.getByRole('textbox', { name: 'Supplier’s invoice no.' });
    await invoice.fill('AK-1001');
    await page.getByRole('button', { name: 'Make draft bill' }).click();
    await expect(page.getByRole('alert').filter({ hasText: 'already entered' })).toBeVisible();
    await expectNoA11yViolations(page);
    await screenshot(page, 'pur-order-receiving');

    await invoice.fill('AK-1002');
    await page.getByRole('button', { name: 'Make draft bill' }).click();
    await expect(page).toHaveURL(new RegExp(`/e/purchase/bill/${BILL_ID}`));
    expect(api.purchase.bills.at(-1)).toMatchObject({ supplierInvoiceNo: 'AK-1002' });
  });

  test('receiving goods opens a draft goods receipt', async ({ page }) => {
    await page.goto(`/e/purchase/order/${ORDER_ID}`);
    await ready(page);
    await page.getByRole('tab', { name: 'Receipts and bills' }).click();
    await page.getByRole('button', { name: 'Receive goods' }).click();
    await expect(page).toHaveURL(/\/e\/purchase\/grn\/[0-9a-f-]{36}/);
    await expect(page.getByText('GRN-00002').first()).toBeVisible();
  });

  test('the bill’s match: 3-way and 2-way lines, a price above the order, the journal', async ({
    page,
  }) => {
    await page.goto(`/e/purchase/bill/${BILL_ID}`);
    await ready(page);
    await page.getByRole('tab', { name: 'Match and posting' }).click();
    await expect(page.getByText('priced more than 0% above the order')).toBeVisible();
    const lines = page.getByRole('region', { name: 'Bill lines against the order and receipts' });
    const cement = lines.getByRole('row', { name: /CEM-OPC/ });
    await expect(cement).toContainText('Above the order');
    await expect(cement).toContainText('3.07% difference');
    await expect(cement).toContainText('3-way');
    await expect(lines.getByRole('row', { name: /SRV-SOIL/ })).toContainText('2-way');
    await expect(page.getByRole('heading', { name: 'Journal it will post' })).toBeVisible();
    const journal = page.getByRole('region', { name: 'Journal lines of the bill' });
    await expect(journal.getByRole('row', { name: /2108/ })).toContainText('26,448.00');
    await expect(journal.getByRole('row', { name: /Total/ })).toContainText('40,804.50');
    await expectNoA11yViolations(page);
    await screenshot(page, 'pur-bill-match');
  });
});

test.describe('purchase in Bangla', () => {
  test.use({ locale: 'bn-BD' });

  test('the statement and the requisition card read in Bangla', async ({ page, api }) => {
    api.me = meFixture({ permissions: PERMISSIONS });
    await page.goto(`/e/purchase/comparison/${DRAFT_CS_ID}`);
    await ready(page);
    await expect(page.getByRole('region', { name: 'দর পাশাপাশি' })).toBeVisible();
    await expect(page.getByText('সর্বনিম্ন').first()).toBeVisible();
    await expect(page.getByRole('button', { name: 'বাছাই সংরক্ষণ' })).toBeDisabled();
    await expectNoA11yViolations(page);
    await screenshot(page, 'pur-comparison-bn');
    await page.goto(`/e/purchase/requisition/${REQUISITION_ID}`);
    await ready(page);
    await page.getByRole('tab', { name: 'দরপত্র ও অর্ডার' }).click();
    await expect(page.getByRole('heading', { name: 'দরপত্র ছাড়া অর্ডার' })).toBeVisible();
    await expectNoA11yViolations(page);
    await screenshot(page, 'pur-requisition-ordering-bn');
  });

  test('receipts, bills and the bill’s match read in Bangla', async ({ page, api }) => {
    api.me = meFixture({ permissions: PERMISSIONS });
    await page.goto(`/e/purchase/order/${ORDER_ID}`);
    await ready(page);
    await page.getByRole('tab', { name: 'গ্রহণ ও বিল' }).click();
    await expect(page.getByRole('button', { name: 'পণ্য গ্রহণ করুন' })).toBeVisible();
    await expectNoA11yViolations(page);
    await screenshot(page, 'pur-order-receiving-bn');
    await page.goto(`/e/purchase/bill/${BILL_ID}`);
    await ready(page);
    await page.getByRole('tab', { name: 'মিলানো ও পোস্টিং' }).click();
    await expect(page.getByRole('heading', { name: 'অর্ডার ও গ্রহণের সাথে মিল' })).toBeVisible();
    await expect(
      page
        .getByRole('region', { name: 'অর্ডার ও গ্রহণের সাথে বিলের লাইন' })
        .getByText('অর্ডারের চেয়ে বেশি'),
    ).toBeVisible();
    await expectNoA11yViolations(page);
    await screenshot(page, 'pur-bill-match-bn');
  });
});
