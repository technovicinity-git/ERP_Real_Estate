// Voucher entry (P4-03, wireframe acc-voucher-entry.md §7): keyboard-only — a 3-line payment
// voucher with account search by code and by name, `=` to balance, Ctrl+S to save, Ctrl+Enter
// to submit; approved by another user; posted vouchers are read-only. An unbalanced draft can't
// be submitted; pasting 10 rows from a spreadsheet gives 10 lines. The API is mocked with the
// real accounting metadata and posting rules (e2e/mock-accounting.ts); erp-api's
// test/api/accounting.test.ts covers the server.
import { ALL_MENU_PERMISSIONS, meFixture } from '../test/fixtures/me';
import { expect, expectNoA11yViolations, heading, ready, screenshot, test } from './support';

test.use({ locale: 'en-US' });

const PERMISSIONS = [
  ...ALL_MENU_PERMISSIONS,
  'menu.acc.vouchers',
  'acc.voucher.read',
  'acc.voucher.create',
  'acc.voucher.update',
  'acc.account.read',
  'wf.voucher.submit',
  'wf.voucher.post',
  'acc.voucher.post',
];

test.describe('voucher entry (desktop: an entry screen; phones view and approve)', () => {
  test.beforeEach(({ api }) => {
    test.skip(test.info().project.name !== 'desktop', 'Entry is a desktop task (wireframe §2)');
    api.me = meFixture({ permissions: PERMISSIONS });
  });

  test('keyboard-only payment voucher: search by code and name, = to balance, save, submit, approve, post', async ({
    page,
    api,
  }) => {
    await page.goto('/e/accounting/voucher/new');
    await ready(page);
    await expect(heading(page)).toHaveText('New Voucher');
    await page.getByRole('combobox', { name: 'Type' }).click();
    await page.getByRole('option', { name: 'Payment voucher' }).click();

    // Line 1: account by code, cost centre by keyboard, debit.
    const account1 = page.getByRole('combobox', { name: 'Account of line 1' });
    await account1.focus();
    await page.keyboard.type('5203');
    await page.keyboard.press('Enter');
    await expect(account1).toHaveValue('5203 Electricity');
    await page.getByLabel('Cost centre of line 1').focus();
    await page.keyboard.press('Enter');
    await page.keyboard.type('lake');
    await expect(page.getByRole('option', { name: /Lake View/ })).toBeVisible();
    await page.keyboard.press('Enter');
    await page.getByLabel('Debit of line 1').focus();
    await page.keyboard.type('45000');
    await page.keyboard.press('Tab');
    await page.keyboard.press('Enter'); // on credit: next line
    // Line 2: account by name.
    await expect(page.getByRole('combobox', { name: 'Account of line 2' })).toBeFocused();
    await page.keyboard.type('electric');
    await page.keyboard.press('Enter');
    await page.getByLabel('Cost centre of line 2').focus();
    await page.keyboard.press('Enter');
    await page.keyboard.type('head');
    await expect(page.getByRole('option', { name: /Head office/ })).toBeVisible();
    await page.keyboard.press('Enter');
    await page.getByLabel('Debit of line 2').focus();
    await page.keyboard.type('12500');
    await page.keyboard.press('Tab');
    await page.keyboard.press('Enter');
    // Line 3: the bank, credit by `=`.
    await expect(page.getByRole('combobox', { name: 'Account of line 3' })).toBeFocused();
    await page.keyboard.type('1111');
    await page.keyboard.press('Enter');
    await expect(page.getByText(/Difference: 57,500\.00 Dr/)).toBeVisible();
    await page.getByLabel('Credit of line 3').focus();
    await page.keyboard.press('=');
    await expect(page.getByLabel('Credit of line 3')).toHaveValue('57500.00');
    await expect(page.getByText('✓ Balanced')).toBeVisible();
    await expect(page.getByTestId('total-credit')).toHaveText('57,500.00');
    await expectNoA11yViolations(page);
    await screenshot(page, 'en-voucher-entry');

    // Ctrl+S saves the draft; Ctrl+Enter submits it.
    await page.keyboard.press('Control+s');
    await expect(page.getByText('Created')).toBeVisible();
    await expect(page.getByRole('button', { name: /Submit/ })).toBeVisible();
    const saved = api.accounting.vouchers[0]!;
    expect(saved['voucher_type']).toBe('payment');
    expect(saved.lines.map((l) => [l['debit'] ?? '', l['credit'] ?? ''])).toEqual([
      ['45000', ''],
      ['12500', ''],
      ['', '57500.00'],
    ]);
    await page.getByRole('heading', { level: 1 }).click(); // focus inside the page, not the URL bar
    await page.keyboard.press('Control+Enter');
    await expect(page.getByText('Waiting for approval: Submit')).toBeVisible();

    // Another user approves in the inbox, then it is posted.
    await page.goto('/approvals');
    await ready(page);
    await page.getByRole('button', { name: 'Approve' }).click();
    await page.getByRole('dialog').getByRole('button', { name: 'Approve' }).click();
    await page.goto(`/e/accounting/voucher/${saved.id}`);
    await ready(page);
    await page.getByRole('button', { name: 'Post' }).click();
    await expect(page.getByRole('button', { name: 'Post' })).toHaveCount(0);
    await page.reload();
    await ready(page);
    // Posted: read-only lines, no edit, the number assigned on post.
    await expect(heading(page)).toHaveText('PV-2026-27-00001');
    await expect(page.getByRole('combobox', { name: 'Account of line 1' })).toHaveCount(0);
    await expect(page.getByRole('cell', { name: '5203 Electricity' }).first()).toBeVisible();
    await expect(page.getByRole('cell', { name: 'Lake View' })).toBeVisible();
    await expectNoA11yViolations(page);
    await screenshot(page, 'en-voucher-posted');
  });

  test('an unbalanced draft is not offered Submit; pasting 10 rows gives 10 lines', async ({
    page,
    api,
  }) => {
    await page.goto('/e/accounting/voucher/new');
    await ready(page);
    const rows = Array.from({ length: 10 }, (_, i) =>
      i < 9 ? `5205\t${100 + i}\t` : `1111\t\t999`,
    ).join('\n');
    await page.getByRole('combobox', { name: 'Account of line 1' }).focus();
    await page.evaluate((text) => {
      const el = document.activeElement as HTMLInputElement;
      const data = new DataTransfer();
      data.setData('text/plain', text);
      el.dispatchEvent(
        new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }),
      );
    }, rows);
    await expect(page.getByRole('combobox', { name: 'Account of line 10' })).toHaveValue(
      '1111 Bank — current account',
    );
    await expect(page.getByRole('combobox', { name: /Account of line 11/ })).toHaveValue('');
    await expect(page.getByText(/Difference: 63\.00 Cr/)).toBeVisible();
    await page.keyboard.press('Control+s');
    await expect(page.getByText('Created')).toBeVisible();
    expect(api.accounting.vouchers[0]!.lines).toHaveLength(10);
    await expect(page.getByRole('button', { name: 'Edit' })).toBeVisible();
    await expect(page.getByRole('button', { name: /Submit/ })).toHaveCount(0);
  });
});

test('Bangla: the voucher form and lines grid', async ({ page, api, context, baseURL }) => {
  test.skip(test.info().project.name !== 'desktop', 'Entry is a desktop task');
  api.me = meFixture({ permissions: PERMISSIONS });
  await context.addCookies([{ name: 'nexus_locale', value: 'bn', url: baseURL ?? '' }]);
  await page.goto('/e/accounting/voucher/new');
  await ready(page);
  await expect(page.getByRole('columnheader', { name: 'ডেবিট' })).toBeVisible();
  const account1 = page.getByRole('combobox', { name: 'লাইন 1-এর হিসাব খাত' });
  await account1.focus();
  await page.keyboard.type('বিদ্যুৎ');
  await page.keyboard.press('Enter');
  await expect(account1).toHaveValue('5203 বিদ্যুৎ বিল');
  await expectNoA11yViolations(page);
  await screenshot(page, 'bn-voucher-entry');
});

test('phones view a posted voucher read-only, lines as cards', async ({ page, api }) => {
  test.skip(test.info().project.name !== 'phone', 'Phone layout');
  api.me = meFixture({ permissions: PERMISSIONS });
  const id = api.accounting.seedPosted();
  await page.goto(`/e/accounting/voucher/${id}`);
  await ready(page);
  await expect(heading(page)).toHaveText('PV-2026-27-00007');
  await expect(page.getByRole('listitem').getByText('5203 Electricity')).toBeVisible();
  await expect(page.getByRole('table')).toBeHidden();
  await expect(page.getByRole('combobox', { name: 'Account of line 1' })).toHaveCount(0);
  await expectNoA11yViolations(page);
  await screenshot(page, 'en-voucher-phone');
});
