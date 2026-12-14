// Rental (P5-15): a draft lease is activated (deposit and months due invoiced), rent is received
// by keyboard and pays the oldest invoices first, more than owed is stopped in the dialog, a
// receipt is cancelled with a reason, and the lease ends. The API is mocked with the module's
// real billing and allocation rules (e2e/mock-rental.ts).
import { ALL_MENU_PERMISSIONS, meFixture } from '../test/fixtures/me';
import { LEASE_ID } from './mock-rental';
import { expect, expectNoA11yViolations, heading, ready, screenshot, test } from './support';

test.use({ locale: 'en-US' });

const PERMISSIONS = [
  ...ALL_MENU_PERMISSIONS,
  'menu.re.leases',
  're.lease.read',
  're.lease.create',
  're.lease.update',
  're.lease.collect',
  're.lease.cancel',
  'acc.account.read',
];

test.describe('rental', () => {
  test.beforeEach(({ api }) => {
    api.me = meFixture({ permissions: PERMISSIONS });
  });

  test('a lease is activated, rent received oldest first, a receipt cancelled, the lease ended', async ({
    page,
    api,
  }) => {
    await page.goto(`/real-estate/leases/${LEASE_ID}`);
    await ready(page);
    await expect(heading(page)).toHaveText('Draft lease · G-12');
    await expect(page.locator('[data-slot="back-link"]')).toHaveAttribute(
      'href',
      '/real-estate/leases',
    );
    await expect(page.getByText('Invoices start when the lease is activated.')).toBeVisible();
    await expectNoA11yViolations(page);

    await page.getByRole('button', { name: 'Activate' }).click();
    await expect(heading(page)).toHaveText('Lease LS-2026-27-00001 · G-12');
    await expect(page.getByText('Lease activated', { exact: false })).toBeVisible();
    const invoices = api.realEstate.rental;
    expect(invoices.calls[0]).toMatchObject({ action: 'activate', body: { version: 1 } });
    // The deposit and the months already due are invoiced.
    // Table rows on wider screens, cards on phones.
    const invoice = (text: RegExp) =>
      page.locator('tr, li').filter({ hasText: text, visible: true });
    await expect(invoice(/Security deposit/)).toHaveCount(1);
    await expect(invoice(/Rent \d{4}-\d{2}/).first()).toBeVisible();
    await expectNoA11yViolations(page);
    await screenshot(page, 'lease');

    // Receive rent: more than owed is stopped before the round trip.
    await page.getByRole('button', { name: 'Receive rent' }).click();
    const dialog = page.getByRole('dialog', { name: 'Receive rent from Karim Traders' });
    await dialog.getByLabel('Amount (৳)').fill('99999999');
    await dialog.getByRole('button', { name: 'Receive rent' }).click();
    await expect(dialog.getByText(/More than the tenant owes/)).toBeVisible();
    await dialog.getByLabel('Amount (৳)').fill('60000');
    await dialog.getByLabel('Paid by').selectOption({ label: 'Cheque' });
    await dialog.getByLabel('Cheque no.').fill('445566');
    await dialog.getByLabel('Cheque no.').press('Enter');
    await expect(dialog).toBeHidden();
    await expect(page.getByText('Rent received', { exact: false })).toBeVisible();
    const sent = invoices.calls.find((c) => c.action === 'receipts')!.body as Record<
      string,
      unknown
    >;
    expect(sent).toMatchObject({ amount: '60000', mode: 'cheque', chequeNo: '445566' });
    // Oldest due first: the rent is paid in full, the deposit (due today) gets what is left.
    // The lease started 40 days ago, so one or two rent months are due depending on the date:
    // the deposit is then unpaid or part paid, never paid.
    await expect(
      invoice(/Rent \d{4}-\d{2}/)
        .last()
        .getByText('Paid', { exact: true }),
    ).toBeVisible();
    await expect(invoice(/Security deposit/).getByText(/^(Unpaid|Part paid)$/)).toBeVisible();

    // Cancel the receipt: a reason is required.
    await page.getByRole('button', { name: /Cancel receipt MR-/ }).click();
    const cancel = page.getByRole('dialog', { name: /Cancel receipt MR-/ });
    await cancel.getByRole('button', { name: 'Cancel receipt' }).click();
    await expect(cancel.getByText('Write at least 3 characters')).toBeVisible();
    await cancel.getByLabel('Why is it cancelled?').fill('Cheque bounced');
    await cancel.getByRole('button', { name: 'Cancel receipt' }).click();
    await expect(cancel).toBeHidden();
    await expect(page.getByText('Cancelled: Cheque bounced')).toBeVisible();

    // End the lease.
    await page.getByRole('button', { name: 'End lease' }).click();
    const end = page.getByRole('dialog', { name: /End lease LS-/ });
    await end.getByLabel('Reason (optional)').fill('Tenant moved out');
    await end.getByRole('button', { name: 'End lease' }).click();
    await expect(end).toBeHidden();
    await expect(page.getByText(/This lease ended on/)).toBeVisible();
    await expect(page.getByRole('button', { name: 'End lease' })).toHaveCount(0);
  });

  test('Bengali: the lease page reads in Bangla', async ({ page }) => {
    await page.goto(`/real-estate/leases/${LEASE_ID}`);
    await ready(page);
    await page.getByRole('button', { name: 'Switch language to বাংলা' }).click();
    await expect(page.getByRole('button', { name: 'চালু করুন' })).toBeVisible();
    await expect(page.getByText('লিজ চালু হলে চালান শুরু হবে।')).toBeVisible();
    await expectNoA11yViolations(page);
    await screenshot(page, 'lease-bn');
  });
});
