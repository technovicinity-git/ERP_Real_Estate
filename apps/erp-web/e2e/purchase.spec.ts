// Purchase (P6-03): the comparative statement shows the suppliers' offers side by side with the
// lowest marked; picking another offer needs a reason before the choice is saved; an approved
// statement makes one draft order per chosen supplier; the requisition's "Quotations and orders"
// tab shows what is ordered and left and makes a draft order without quotations. P6-04: the
// order's "Receipts and bills" tab receives goods and makes a draft bill for a supplier invoice
// (entered once); the bill's "Match and posting" tab shows 3-way and 2-way lines, a price above
// the order and the journal it posts. P6-06: the work order's "Bills and advances" tab shows the
// BOQ billed to date, its running bills and advances, pays an advance (refused above what is left)
// and makes the next running bill; the running bill's "Measurement and posting" tab shows this
// bill against the previous ones, the deductions and the journal. P6-07: the purchase report index
// and the pending deliveries report run. EN + BN. The API is mocked with the module's real metadata
// (e2e/mock-purchase.ts).
import { ALL_MENU_PERMISSIONS, meFixture } from '../test/fixtures/me';
import {
  APPROVED_CS_ID,
  BILL_ID,
  DRAFT_CS_ID,
  ORDER_ID,
  REQUISITION_ID,
  RUNNING_BILL_ID,
  WORK_ORDER_ID,
} from './mock-purchase';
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
  'menu.pur.work_orders',
  'menu.pur.contractor_advances',
  'menu.pur.running_bills',
  'pur.work_order.read',
  'pur.contractor_advance.read',
  'pur.contractor_advance.create',
  'pur.running_bill.read',
  'pur.running_bill.create',
  'menu.pur.reports',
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

  test('work order: billed to date, bills and advances; an advance above what is left is refused', async ({
    page,
    api,
  }) => {
    allowConsoleError(page, /422/);
    await page.goto(`/e/purchase/work_order/${WORK_ORDER_ID}`);
    await ready(page);
    await page.getByRole('tab', { name: 'Bills and advances' }).click();
    const card = page.getByRole('region', { name: 'Bills and advances' });
    await expect(card).toBeVisible();
    await expect(card.getByText('Contract value').locator('..')).toContainText('13,30,000.00');
    await expect(card.getByText('Advance still to recover').locator('..')).toContainText(
      '1,54,000.00',
    );
    const boq = page.getByRole('region', { name: 'Bill of quantities billed to date' });
    await expect(boq.getByRole('row', { name: /RCC in columns/ })).toContainText('40%');
    await expect(card.getByText('Running bill RB-00002 is still open')).toBeVisible();
    await expect(card.getByRole('button', { name: 'New running bill' })).toHaveCount(0);

    const advance = page.getByRole('region', { name: 'Pay an advance' });
    await advance.getByRole('button', { name: 'Make advance' }).click();
    await expect(advance.getByText('Enter an amount above zero')).toBeVisible();
    await advance.getByRole('textbox', { name: 'Amount' }).fill('150000');
    await advance.getByRole('textbox', { name: 'Amount' }).press('Enter');
    await expect(advance.getByRole('alert')).toContainText('More than the advance agreed');
    await advance.getByRole('textbox', { name: 'Amount' }).fill('50000');
    await advance.getByRole('textbox', { name: 'Cheque / transaction no.' }).fill('CHQ 448812');
    await expectNoA11yViolations(page);
    await screenshot(page, 'pur-work-order-progress');
    await advance.getByRole('button', { name: 'Make advance' }).click();
    await expect(page).toHaveURL(/\/e\/purchase\/contractor_advance\/[0-9a-f-]{36}/);
    expect(api.purchase.advances.at(-1)).toMatchObject({
      amount: '50000',
      referenceNo: 'CHQ 448812',
      advanceDate: null,
    });
  });

  test('a new running bill opens it once the last one is finished', async ({ page, api }) => {
    api.purchase.billClosed = true;
    await page.goto(`/e/purchase/work_order/${WORK_ORDER_ID}`);
    await ready(page);
    await page.getByRole('tab', { name: 'Bills and advances' }).click();
    await page.getByRole('button', { name: 'New running bill' }).click();
    await expect(page).toHaveURL(/\/e\/purchase\/running_bill\/[0-9a-f-]{36}/);
    expect(api.purchase.runningBills).toBe(1);
  });

  test('running bill: this bill against the previous ones, deductions and the journal', async ({
    page,
  }) => {
    await page.goto(`/e/purchase/running_bill/${RUNNING_BILL_ID}`);
    await ready(page);
    await page.getByRole('tab', { name: 'Measurement and posting' }).click();
    await expect(
      page.getByRole('heading', { name: 'RA-2: measurement and deductions' }),
    ).toBeVisible();
    const lines = page.getByRole('region', { name: 'Work measured per BOQ item' });
    const rcc = lines.getByRole('row', { name: /RCC in columns/ });
    await expect(rcc).toContainText('5,10,000.00');
    await expect(page.getByText('Less: retention (5%)').locator('..')).toContainText('43,500.00');
    await expect(page.getByText('Less: advance recovered (10%)').locator('..')).toContainText(
      '87,000.00',
    );
    await expect(page.getByText('Payable to the contractor').locator('..')).toContainText(
      '6,09,000.00',
    );
    const journal = page.getByRole('region', { name: 'Journal lines of the bill' });
    await expect(journal.getByRole('row', { name: /1142/ })).toContainText('8,70,000.00');
    await expect(journal.getByRole('row', { name: /2109/ })).toContainText('21,750.00');
    await expectNoA11yViolations(page);
    await screenshot(page, 'pur-running-bill-measure');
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

  test('the work order and the running bill read in Bangla', async ({ page, api }) => {
    api.me = meFixture({ permissions: PERMISSIONS });
    await page.goto(`/e/purchase/work_order/${WORK_ORDER_ID}`);
    await ready(page);
    await page.getByRole('tab', { name: 'বিল ও অগ্রিম' }).click();
    await expect(page.getByRole('region', { name: 'অগ্রিম প্রদান' })).toBeVisible();
    await expect(
      page.getByRole('region', { name: 'বিল ও অগ্রিম' }).getByText('চুক্তিমূল্য'),
    ).toBeVisible();
    await expectNoA11yViolations(page);
    await screenshot(page, 'pur-work-order-progress-bn');
    await page.goto(`/e/purchase/running_bill/${RUNNING_BILL_ID}`);
    await ready(page);
    await page.getByRole('tab', { name: 'পরিমাপ ও পোস্টিং' }).click();
    await expect(page.getByRole('heading', { name: /পরিমাপ ও কর্তন/ })).toBeVisible();
    await expect(
      page.getByRole('region', { name: /পরিমাপ ও কর্তন/ }).getByText('ঠিকাদারের প্রাপ্য'),
    ).toBeVisible();
    await expectNoA11yViolations(page);
    await screenshot(page, 'pur-running-bill-measure-bn');
  });
});

test.describe('purchase reports (P6-07)', () => {
  test.beforeEach(({ api }) => {
    api.me = meFixture({ permissions: PERMISSIONS });
    api.purchase.reportsOn = true;
    api.purchase.suppliersOn = true;
  });

  test.describe('in English', () => {
    test.use({ locale: 'en-US' });

    test('the index lists the purchase reports; pending deliveries shows what is late', async ({
      page,
    }) => {
      await page.goto('/purchase/reports');
      await ready(page);
      await expect(page.getByRole('heading', { name: 'Purchase reports', level: 1 })).toBeVisible();
      await expect(page.getByRole('link', { name: 'Purchase order register' })).toHaveAttribute(
        'href',
        '/reports/pur.order_register',
      );
      await expect(page.getByRole('link', { name: 'Contractor bill summary' })).toBeVisible();
      await expect(page.getByText('party ledger', { exact: false }).first()).toBeVisible();
      await expectNoA11yViolations(page);
      await screenshot(page, 'pur-reports');
      await page.getByRole('link', { name: 'Pending deliveries' }).click();
      await expect(
        page.getByRole('heading', { name: 'Pending deliveries', level: 1 }),
      ).toBeVisible();
      await page.getByRole('button', { name: 'Run' }).click();
      await expect(page.getByRole('cell', { name: 'PO-2026-27-00007' }).last()).toBeVisible();
      await expect(page.getByRole('columnheader', { name: 'Still to come' }).first()).toBeVisible();
      await expectNoA11yViolations(page);
      await screenshot(page, 'pur-pending-deliveries');
    });
  });

  test.describe('in Bangla', () => {
    test.use({ locale: 'bn-BD' });

    test('the index and pending deliveries read in Bangla', async ({ page }) => {
      await page.goto('/purchase/reports');
      await ready(page);
      await expect(page.getByRole('heading', { name: 'ক্রয়ের রিপোর্ট', level: 1 })).toBeVisible();
      await expect(page.getByRole('link', { name: 'ঠিকাদারের বিলের সারসংক্ষেপ' })).toBeVisible();
      await expectNoA11yViolations(page);
      await screenshot(page, 'pur-reports-bn');
      await page.getByRole('link', { name: 'বাকি সরবরাহ' }).click();
      await page.getByRole('button', { name: 'চালান' }).click();
      await expect(page.getByRole('cell', { name: 'PO-2026-27-00007' }).last()).toBeVisible();
      await expect(page.getByRole('columnheader', { name: 'বাকি' }).first()).toBeVisible();
      await expectNoA11yViolations(page);
      await screenshot(page, 'pur-pending-deliveries-bn');
    });
  });
});
