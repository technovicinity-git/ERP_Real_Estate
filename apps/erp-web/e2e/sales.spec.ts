// Sale 360° and Receive payment (P5-09, P5-10; wireframes re-sale-360.md §7 and
// re-receive-payment.md §7): a sale with a part-paid overdue due shows the server's cards and
// row statuses; Collections by keyboard, a receipt's allocation; a bounced cheque shows its
// banner. Receive payment keyboard-only from an empty screen to the print preview in under 30 s;
// a double Ctrl+Enter makes one receipt (one Idempotency-Key); partial payment allocates
// oldest-first; cheque mode shows only cheque fields and flags a PDC; phones record a cash
// collection end to end. The API is mocked with the module's real rules (e2e/mock-sales.ts).
import { ALL_MENU_PERMISSIONS, meFixture } from '../test/fixtures/me';
import { BOUNCED_SALE_ID, SALE_BOOKING_ID, SALE_ID } from './mock-sales';
import {
  expect,
  expectNoA11yViolations,
  heading,
  pageOverflowX,
  ready,
  screenshot,
  test,
} from './support';

test.use({ locale: 'en-US' });

const PERMISSIONS = [
  ...ALL_MENU_PERMISSIONS,
  'menu.re.sales',
  'menu.re.collections',
  're.sale.read',
  're.sale.write',
  're.sale.remind',
  're.collection.read',
  're.collection.create',
  're.collection.cancel',
  're.schedule.reschedule',
  're.booking.read',
  're.waiver.create',
  'wf.waiver.apply',
  're.cancellation.create',
  'wf.cancellation.approve',
  're.transfer.create',
  're.registration.create',
  're.registration.update',
  're.handover.create',
  're.handover.update',
  'wf.handover.complete',
];

test.describe('Sale 360°', () => {
  test.beforeEach(({ api }) => {
    api.me = meFixture({ permissions: PERMISSIONS });
  });

  test('cards and row statuses match; Collections by keyboard; a receipt’s allocation', async ({
    page,
  }, info) => {
    test.skip(info.project.name === 'phone', 'Phones: see the receive test below');
    await page.goto(`/real-estate/sales/${SALE_ID}`);
    await ready(page);
    await expect(heading(page)).toHaveText('SA-2026-27-00042');
    const cards = page.getByRole('region', { name: 'Payment summary' });
    // 3 overdue installments (one part-paid) + the late fee; total excludes the late fee.
    await expect(cards).toContainText('41,64,300.00');
    await expect(cards).toContainText('3,99,400.00');
    await expect(cards).toContainText('4 dues');
    await expect(cards).toContainText('1,48,700.00');
    const table = page.getByRole('table', { name: 'Payment schedule' });
    await expect(table.getByRole('row', { name: /Installment 7 of 36/ })).toContainText('Overdue');
    await expect(table.getByRole('row', { name: /Installment 7 of 36/ })).toContainText(
      '50,000.00',
    );
    await expect(table.getByRole('row', { name: /Installment 10 of 36/ })).toContainText(
      'Upcoming',
    );
    await expect(table.getByRole('row', { name: /Booking money/ })).toContainText('Paid');
    await expectNoA11yViolations(page);
    await screenshot(page, 'sale-360');

    // ARIA tabs: arrow keys move between tabs; the URL keeps the tab.
    await page.getByRole('tab', { name: 'Schedule' }).focus();
    await page.keyboard.press('ArrowRight');
    await expect(page.getByRole('tab', { name: 'Collections' })).toHaveAttribute(
      'aria-selected',
      'true',
    );
    await expect(page).toHaveURL(/tab=collections/);
    await page
      .getByRole('button', { name: /^Allocation MR-/ })
      .first()
      .click();
    const dialog = page.getByRole('dialog');
    await expect(dialog).toContainText('Booking money');
    await expect(dialog).toContainText('Down payment');
    await page.keyboard.press('Escape');

    // R = Receive payment.
    await page.getByRole('heading', { level: 1 }).click();
    await page.keyboard.press('r');
    await expect(page).toHaveURL(
      new RegExp(`/real-estate/collections/new\\?booking=${SALE_BOOKING_ID}`),
    );
  });

  test('a bounced cheque shows its banner and the struck-through allocation', async ({ page }) => {
    await page.goto(`/real-estate/sales/${BOUNCED_SALE_ID}?tab=collections`);
    await ready(page);
    await expect(
      page.getByText(/Cheque 004512 bounced on .* its dues were re-opened/),
    ).toBeVisible();
    await expect(page.getByRole('row', { name: /MR-/ }).first()).toContainText('Bounced');
  });

  test('Send reminder: what goes to whom, in the chosen language (P5-17)', async ({
    page,
    api,
  }) => {
    await page.goto(`/real-estate/sales/${SALE_ID}`);
    await ready(page);
    await page.getByRole('button', { name: 'Send reminder' }).click();
    const dialog = page.getByRole('dialog', { name: 'Send a payment reminder' });
    await expect(dialog).toContainText(/By SMS to Rahim Uddin at 01/);
    // Overdue comes before the next due (3 installments and the late fee).
    await expect(dialog).toContainText('Says that 4 installments are overdue');
    await dialog.getByLabel('Language of the SMS').selectOption('bn');
    await expectNoA11yViolations(page);
    await screenshot(page, 'sale-reminder');
    await dialog.getByRole('button', { name: 'Send SMS' }).click();
    await expect(page.getByText(/Reminder sent to 01/)).toBeVisible();
    await expect(dialog).toBeHidden();
    expect(api.realEstate.sales.requests.find((r) => r.kind === 'remind')?.body).toEqual({
      locale: 'bn',
    });
  });
});

test.describe('Receive payment', () => {
  test.beforeEach(({ api }) => {
    api.me = meFixture({ permissions: PERMISSIONS });
  });

  test('keyboard only: find the sale, take the due, Save & print in under 30 s; one receipt for a double submit', async ({
    page,
    api,
  }, info) => {
    test.skip(info.project.name === 'phone', 'Phones: see below');
    const started = Date.now();
    await page.goto('/real-estate/collections/new');
    await ready(page);
    const search = page.getByRole('combobox', { name: /Search unit code/ });
    await expect(search).toBeFocused();
    await page.keyboard.type('A-5');
    await expect(page.getByRole('option', { name: /A-5 · Rahim Uddin/ })).toBeVisible();
    await page.keyboard.press('Enter');
    // The amount: what is due now (overdue + late fee), selected, focused.
    const amount = page.getByLabel('Amount (৳)');
    await expect(amount).toBeFocused();
    await expect(amount).toHaveValue('3,99,400');
    const preview = page.getByRole('region', { name: 'Allocation (preview)' });
    await expect(preview).toContainText('Installment 7 of 36');
    await expect(preview).toContainText('98,700.00');
    await expect(preview).toContainText('Late fee');
    await expectNoA11yViolations(page);
    await screenshot(page, 'receive-payment');

    const popup = page.waitForEvent('popup');
    // A double Ctrl+Enter: the second is ignored while saving, or replays the same key.
    await page.keyboard.press('Control+Enter');
    await page.keyboard.press('Control+Enter');
    const tab = await popup;
    await expect(tab.getByRole('heading', { name: /Money receipt MR-/ })).toBeVisible();
    expect(Date.now() - started).toBeLessThan(30_000);
    await tab.close();

    await expect(page.getByRole('heading', { name: /Money receipt MR-.* saved/ })).toBeFocused();
    await expect(page.getByText('Overdue cleared.')).toBeVisible();
    const keys = new Set(api.realEstate.sales.posts.map((p) => p.key));
    expect(keys.size).toBe(1);
    expect([...keys][0]).toMatch(/^[0-9a-f-]{36}$/);
    const receipts = api.realEstate.sales.sales
      .get(SALE_ID)!
      .receipts.filter((r) => r.amount === '399400.00');
    expect(receipts).toHaveLength(1);

    // N = new collection: back to the focused search.
    await page.keyboard.press('n');
    await expect(page.getByRole('combobox', { name: /Search unit code/ })).toBeFocused();
  });

  test('a partial payment allocates oldest-first; cheque mode shows cheque fields and flags a PDC', async ({
    page,
  }, info) => {
    test.skip(info.project.name === 'phone', 'Phones: see below');
    await page.goto(`/real-estate/collections/new?booking=${SALE_BOOKING_ID}`);
    await ready(page);
    const amount = page.getByLabel('Amount (৳)');
    await expect(amount).toBeFocused();
    await amount.fill('120000');
    const preview = page.getByRole('region', { name: 'Allocation (preview)' });
    await expect(preview).toContainText('Installment 7 of 36');
    await expect(preview).toContainText('Installment 8 of 36');
    await expect(preview.getByRole('listitem')).toHaveCount(2);
    await expect(preview).toContainText('98,700.00');
    await expect(preview).toContainText('21,300.00');

    await expect(page.getByLabel('Cheque no.')).toHaveCount(0);
    await page.getByRole('radio', { name: 'Cash' }).focus();
    await page.keyboard.press('q');
    await expect(page.getByRole('radio', { name: 'Cheque' })).toBeChecked();
    await expect(page.getByLabel('Cheque no.')).toBeVisible();
    await expect(page.getByLabel('Deposit to')).toHaveCount(0);
    const later = new Date(Date.now() + 10 * 86_400_000).toISOString().slice(0, 10);
    await page.getByLabel('Cheque date').fill(later);
    await expect(page.getByText(/PDC: will be deposited on/)).toBeVisible();
    // Required cheque number: inline and in the summary, not only a toast.
    await page.getByRole('button', { name: 'Save', exact: true }).click();
    await expect(page.getByText('Fix these before saving:')).toBeVisible();
  });

  test('phone: record a cash collection end to end', async ({ page, api }, info) => {
    test.skip(info.project.name !== 'phone', 'The phone layout');
    await page.goto(`/real-estate/sales/${SALE_ID}`);
    await ready(page);
    // Nothing widens the page on a phone (screen-reader text inside scrolling tables included).
    expect(await pageOverflowX(page)).toBeLessThanOrEqual(0);
    await page.getByRole('link', { name: 'Receive payment' }).last().click();
    const amount = page.getByLabel('Amount (৳)');
    await expect(amount).toHaveValue('3,99,400');
    await amount.fill('50000');
    await page.getByRole('button', { name: 'Save', exact: true }).click();
    await expect(page.getByRole('heading', { name: /Money receipt MR-.* saved/ })).toBeVisible();
    expect(api.realEstate.sales.posts).toHaveLength(1);
  });
});

test.describe('after the sale (P5-11, P5-12)', () => {
  test.beforeEach(({ api }, info) => {
    test.skip(info.project.name !== 'desktop', 'Dialog flows run on desktop');
    api.me = meFixture({ permissions: PERMISSIONS });
  });

  test('waive a late fee: the request goes for approval', async ({ page, api }) => {
    await page.goto(`/real-estate/sales/${SALE_ID}`);
    await ready(page);
    const table = page.getByRole('table', { name: 'Payment schedule' });
    await table
      .getByRole('row', { name: /Late fee/ })
      .getByRole('button', { name: /^Waive/ })
      .click();
    const dialog = page.getByRole('dialog', { name: 'Waive a late fee or charge' });
    await expect(dialog.getByLabel('Amount (৳)')).toHaveValue('3300.00');
    await dialog.getByRole('button', { name: 'Waive' }).click();
    await expect(dialog.getByText('Required')).toBeVisible();
    await dialog.getByLabel('Reason').fill('First delay, good customer');
    await expectNoA11yViolations(page);
    await dialog.getByRole('button', { name: 'Waive' }).click();
    await expect(page.getByText('Sent for approval')).toBeVisible();
    expect(api.realEstate.sales.requests.map((r) => r.kind)).toEqual([
      'waiver',
      'waiver.transition',
    ]);
    await expect(table.getByRole('row', { name: /Late fee/ })).toContainText('Waiver waiting');
  });

  test('cancel with refund: server figures, a refund plan that must add up, approval', async ({
    page,
    api,
  }) => {
    await page.goto(`/real-estate/sales/${SALE_ID}`);
    await ready(page);
    await page.getByRole('button', { name: 'Cancel sale' }).click();
    const dialog = page.getByRole('dialog', { name: /Cancel sale SA-2026-27-00042/ });
    // 27,27,125 paid; 10% forfeited; the rest refundable in one instalment by default.
    await expect(dialog).toContainText('27,27,125.00');
    await expect(dialog).toContainText('2,72,712.50');
    await expect(dialog).toContainText('24,54,412.50');
    await expect(dialog.getByLabel('Amount, refund 1')).toHaveValue('2454412.50');
    await dialog.getByLabel('Amount, refund 1').fill('1000');
    await expect(dialog.getByRole('status')).toContainText('must add up to');
    await dialog.getByLabel('Amount, refund 1').fill('2454412.50');
    await dialog.getByLabel('Reason').fill('Customer moved abroad');
    await expectNoA11yViolations(page);
    await screenshot(page, 'cancel-sale');
    await dialog.getByRole('button', { name: 'Request cancellation' }).click();
    await expect(page.getByText('Sent for approval')).toBeVisible();
    const req = api.realEstate.sales.requests.find((r) => r.kind === 'cancellation')!.body as {
      refunds: { amount: string }[];
      forfeitureValue: string;
    };
    expect(req.refunds).toEqual([expect.objectContaining({ amount: '2454412.50' })]);
    expect(req.forfeitureValue).toBe('10');
  });

  test('handover with dues open: checklist, reason, approval', async ({ page }) => {
    await page.goto(`/real-estate/sales/${SALE_ID}`);
    await ready(page);
    const card = page.getByRole('region', { name: 'Handover' });
    await card.getByRole('button', { name: 'Start handover' }).click();
    await expect(card.getByText('Still owed:')).toBeVisible();
    for (const item of [
      'Keys handed over',
      'Electricity meter',
      'Gas connection',
      'Water connection',
      'Fittings checked',
      'Documents given',
    ])
      await card.getByLabel(item).check();
    await card
      .getByLabel('Why hand over with dues open?')
      .fill('Bank loan pays the rest next month');
    await card.getByRole('button', { name: 'Hand over' }).click();
    await expect(page.getByText('Sent for approval')).toBeVisible();
    await expect(card.getByText('Handover with dues open is waiting for approval.')).toBeVisible();
  });
});
