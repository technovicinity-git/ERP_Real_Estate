// Inter-book transfers (P5b-01): money moves between the company's book and a project joint
// account (a fund book). A transfer is drafted in the paying book and someone else approves it,
// which posts a payment voucher in the paying book and a receipt voucher in the receiving book.
// The drafter can't approve their own transfer; a draft can be cancelled with a reason. The API
// is mocked with the real joint-account chart (e2e/mock-fund-books.ts).
import { ALL_MENU_PERMISSIONS, meFixture } from '../test/fixtures/me';
import { expect, expectNoA11yViolations, heading, ready, screenshot, test } from './support';

test.use({ locale: 'en-US' });

const PERMISSIONS = [
  ...ALL_MENU_PERMISSIONS,
  'menu.acc.inter_book_transfers',
  'acc.inter_book_transfer.read',
  'acc.inter_book_transfer.create',
  'acc.inter_book_transfer.approve',
  'acc.inter_book_transfer.cancel',
  'acc.account.read',
];

test.describe('inter-book transfers', () => {
  test.beforeEach(({ api }) => {
    api.me = meFixture({ permissions: PERMISSIONS });
  });

  test('a transfer to the joint account is drafted, approved by someone else and posted', async ({
    page,
    api,
  }) => {
    await page.goto('/accounting/inter-book-transfers');
    await ready(page);
    await expect(heading(page)).toHaveText('Inter-book transfers');
    const row = (no: string) => page.getByRole('row').filter({ hasText: no });
    await expect(row('IBT-2026-27-00001')).toContainText('Waiting for approval');
    await expectNoA11yViolations(page);

    // A new transfer: required fields are named before the round trip.
    await page.getByRole('button', { name: 'New transfer' }).first().click();
    const dialog = page.getByRole('dialog', { name: 'New inter-book transfer' });
    await dialog.getByRole('button', { name: 'Save for approval' }).click();
    await expect(dialog.getByLabel('Transfer to')).toBeFocused();
    await dialog.getByLabel('Transfer to').selectOption({ label: 'Lake View Group · fund book' });
    // The receiving book's defaults come from its account mapping.
    await expect(dialog.getByText(/Default: 1111/).first()).toBeVisible();
    await dialog.getByLabel('Amount').fill('120000');
    await dialog.getByLabel('Pay from (cash or bank)').selectOption({ index: 1 });
    await dialog.getByLabel('Purpose').fill('Brick work advance');
    await expectNoA11yViolations(page);
    await dialog.getByRole('button', { name: 'Save for approval' }).click();
    await expect(
      page.getByText('Transfer IBT-2026-27-00002 saved', { exact: false }),
    ).toBeVisible();
    const created = api.accounting.fundBooks.calls.find((c) => c.action === 'create');
    expect(created?.body).toMatchObject({ amount: '120000', purpose: 'Brick work advance' });

    // The drafter can't approve their own transfer.
    await expect(
      page.getByRole('button', { name: 'Approve transfer IBT-2026-27-00002' }),
    ).toBeDisabled();

    // Someone else's draft is approved: both vouchers are posted.
    await page.getByRole('button', { name: 'Approve transfer IBT-2026-27-00001' }).click();
    const approve = page.getByRole('dialog', { name: 'Approve transfer IBT-2026-27-00001' });
    await expect(approve).toContainText('a receipt voucher in Lake View Group · fund book');
    await approve.getByRole('button', { name: 'Approve and post' }).click();
    await expect(row('IBT-2026-27-00001')).toContainText('Posted');
    await expect(row('IBT-2026-27-00001')).toContainText('PV-2026-27-00001');
    await expect(row('IBT-2026-27-00001')).toContainText('RV-2026-27-00002');
    await screenshot(page, 'inter-book-transfers');

    // A draft is cancelled with a reason.
    await page.getByRole('button', { name: 'Cancel transfer IBT-2026-27-00002' }).click();
    const cancel = page.getByRole('dialog', { name: 'Cancel transfer IBT-2026-27-00002' });
    await cancel.getByRole('button', { name: 'Cancel the transfer' }).click();
    await expect(cancel.getByLabel('Reason')).toBeFocused();
    await cancel.getByLabel('Reason').fill('Paid by cheque instead');
    await cancel.getByRole('button', { name: 'Cancel the transfer' }).click();
    await expect(row('IBT-2026-27-00002')).toContainText('Cancelled');
    await expect(row('IBT-2026-27-00002')).toContainText('Paid by cheque instead');
  });
});
