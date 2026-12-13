// Cheque register and bank reconciliation (P4-04, P4-05): receive a cheque, a PDC that can't
// clear early, clear and bounce; import a bank statement CSV (columns guessed, preview, import),
// accept the suggested matches, post a bank-only charge, reconciled; EN + BN, phones, a11y.
// The API is mocked with the real parsing/matching rules (e2e/mock-banking.ts); erp-api's
// test/api/banking.test.ts covers the server.
import { addDays } from '@nexus/contracts';

import { ALL_MENU_PERMISSIONS, meFixture } from '../test/fixtures/me';
import { PDC_DATE } from './mock-banking';
import {
  allowConsoleError,
  expect,
  expectNoA11yViolations,
  heading,
  ready,
  screenshot,
  test,
} from './support';

test.use({ locale: 'en-US' });

const PERMISSIONS = [
  ...ALL_MENU_PERMISSIONS,
  'menu.acc.cheques',
  'menu.acc.reconciliation',
  'acc.cheque.read',
  'acc.cheque.create',
  'acc.cheque.clear',
  'acc.cheque.bounce',
  'acc.cheque.cancel',
  'acc.bank.read',
  'acc.bank.reconcile',
  'acc.account.read',
  'acc.voucher.post',
];

const CSV = [
  'Txn Date,Particulars,Cheque No,Withdrawal,Deposit,Balance',
  '02/12/2026,Clearing 555001,555001,,"50,000.00","50,000.00"',
  '03/12/2026,CHQ CA1000003,CA1000003,"12,500.00",,"37,500.00"',
  '03/12/2026,SMS alert charge,,115.00,,"37,385.00"',
].join('\r\n');

test.describe('cheque register', () => {
  test.beforeEach(({ api }) => {
    api.me = meFixture({ permissions: PERMISSIONS });
  });

  test('receive a cheque, a PDC cannot clear early, clear and bounce', async ({ page, api }) => {
    test.skip(test.info().project.name !== 'desktop', 'Desk task; phones are covered below');
    await page.goto('/accounting/cheques');
    await ready(page);
    await expect(heading(page)).toHaveText('Cheque register');
    await expect(page.getByRole('cell', { name: /^7654322/ })).toBeVisible();
    await expect(page.getByText('PDC', { exact: true }).first()).toBeVisible();
    await expectNoA11yViolations(page);
    await screenshot(page, 'en-cheque-register');

    // Receive: keyboard through the dialog.
    await page.getByRole('button', { name: 'Receive cheque' }).click();
    const dialog = page.getByRole('dialog', { name: 'Receive a cheque' });
    await dialog.getByRole('button', { name: 'Receive' }).click();
    await expect(dialog.getByText('Required').first()).toBeVisible();
    await dialog.getByLabel('Cheque no.').fill('998877');
    await dialog.getByLabel('Amount').fill('75,000');
    await dialog.getByRole('button', { name: 'Receive' }).click();
    await expect(dialog.getByText('Enter an amount like 1250.00')).toBeVisible();
    await dialog.getByLabel('Amount').fill('75000.00');
    await dialog.getByLabel('Credit account').selectOption({ label: '1121 Customer receivables' });
    await dialog.getByLabel('Party', { exact: true }).focus();
    await page.keyboard.press('Enter');
    await page.getByRole('option', { name: /Desco Ltd/ }).click();
    await dialog.getByLabel("Drawer's bank").fill('Sonali Bank');
    await expectNoA11yViolations(page);
    await dialog.getByRole('button', { name: 'Receive' }).click();
    await expect(page.getByText('Cheque 998877 received')).toBeVisible();
    expect(api.accounting.banking.cheques.at(-1)).toMatchObject({
      chequeNo: '998877',
      amount: '75000.00',
    });

    // The PDC can't clear before its date (server rule shown).
    await page.getByRole('button', { name: 'Clear cheque 7654322' }).click();
    const clear = page.getByRole('dialog', { name: 'Clear cheque 7654322' });
    allowConsoleError(page, /status of 422/); // the deliberate early clear
    await clear.getByLabel('Cleared on').fill(addDays(PDC_DATE, -5));
    await clear.getByLabel('Bank account').selectOption({ index: 1 });
    await clear.getByRole('button', { name: 'Clear' }).click();
    await expect(page.getByText(/can't clear before then/).first()).toBeVisible();
    await clear.getByLabel('Cleared on').fill(PDC_DATE);
    await clear.getByRole('button', { name: 'Clear' }).click();
    await expect(page.getByText('Cheque 7654322 cleared')).toBeVisible();

    // Bounce needs a reason.
    await page.getByRole('button', { name: 'Bounce cheque 7654321' }).click();
    const bounce = page.getByRole('dialog', { name: 'Cheque 7654321 bounced' });
    await bounce.getByRole('button', { name: 'Mark bounced' }).click();
    await expect(bounce.getByText('Required')).toBeVisible();
    await bounce.getByLabel('Reason').fill('Insufficient funds');
    await bounce.getByRole('button', { name: 'Mark bounced' }).click();
    await expect(page.getByText('Cheque 7654321 marked bounced')).toBeVisible();
    expect(api.accounting.banking.cheques[0]).toMatchObject({
      status: 'bounced',
      reason: 'Insufficient funds',
    });

    // Filter: post-dated only → none left.
    await page.getByLabel('Status').selectOption({ label: 'All' });
    await page.getByLabel('Post-dated only').check();
    await expect(page.getByText('No cheques match')).toBeVisible();
  });

  test('Bangla register', async ({ page, context, baseURL }) => {
    test.skip(test.info().project.name !== 'desktop', 'Desk task');
    await context.addCookies([{ name: 'nexus_locale', value: 'bn', url: baseURL ?? '' }]);
    await page.goto('/accounting/cheques');
    await ready(page);
    await expect(heading(page)).toHaveText('চেক রেজিস্টার');
    await expect(page.getByRole('button', { name: 'চেক গ্রহণ' })).toBeVisible();
    await expectNoA11yViolations(page);
    await screenshot(page, 'bn-cheque-register');
  });

  test('phones: the register scrolls and stays accessible', async ({ page }) => {
    test.skip(test.info().project.name !== 'phone', 'Phone layout');
    await page.goto('/accounting/cheques');
    await ready(page);
    await expect(page.getByRole('cell', { name: /^7654321/ })).toBeVisible();
    await expectNoA11yViolations(page);
    await screenshot(page, 'en-cheque-register-phone');
  });
});

test.describe('bank reconciliation', () => {
  test.beforeEach(({ api }) => {
    api.me = meFixture({ permissions: PERMISSIONS });
  });

  test('import a CSV, accept suggestions, post the charge: reconciled', async ({ page, api }) => {
    test.skip(test.info().project.name !== 'desktop', 'Desk task');
    await page.goto('/accounting/reconciliation');
    await ready(page);
    await expect(heading(page)).toHaveText('Bank reconciliation');
    await expect(page.getByText(/No statement balance yet/)).toBeVisible();
    await expect(
      page.getByText("Import the bank's statement to see its lines here."),
    ).toBeVisible();

    await page.getByRole('button', { name: 'Import statement' }).click();
    const dialog = page.getByRole('dialog', { name: 'Import a bank statement' });
    await dialog.getByLabel('CSV file').setInputFiles({
      name: 'dbbl-dec.csv',
      mimeType: 'text/csv',
      buffer: Buffer.from(CSV),
    });
    await dialog.getByRole('button', { name: 'Preview' }).click();
    await expect(dialog.getByLabel('Withdrawal (money out)')).toHaveValue('Withdrawal');
    await expect(
      dialog.getByText('3 new lines, 0 already imported, 0 balance rows skipped'),
    ).toBeVisible();
    await expectNoA11yViolations(page);
    await screenshot(page, 'en-statement-import');
    await dialog.getByRole('button', { name: 'Import 3 lines' }).click();
    await expect(page.getByText('3 lines imported')).toBeVisible();

    await expect(page.getByRole('heading', { name: 'In the bank, not matched (3)' })).toBeVisible();
    await page.getByRole('button', { name: 'Accept 2 suggested matches' }).click();
    await expect(page.getByText('2 matched', { exact: true })).toBeVisible();
    expect(api.accounting.banking.cheques.find((c) => c.chequeNo === 'CA1000003')?.status).toBe(
      'cleared',
    );

    await page.getByRole('button', { name: /Post bank line .*SMS alert charge/ }).click();
    const post = page.getByRole('dialog', { name: 'Post a bank line' });
    await post.getByRole('button', { name: 'Post and match' }).click();
    await expect(post.getByText('Required')).toBeVisible();
    await post.getByLabel('Account').selectOption({ label: '5401 Bank charges' });
    await post.getByRole('button', { name: 'Post and match' }).click();
    await expect(page.getByText(/Posted as PV-/)).toBeVisible();
    await expect(
      page.getByText('Reconciled: the bank statement agrees with the book.'),
    ).toBeVisible();
    await expectNoA11yViolations(page);
    await screenshot(page, 'en-reconciliation');

    // A mistake can be unmatched.
    await page.getByRole('button', { name: 'Unmatch RV-2026-27-00011' }).click();
    await expect(page.getByText('Unmatched', { exact: true })).toBeVisible();
    await expect(
      page.getByRole('heading', { name: 'In the book, not in the bank (1)' }),
    ).toBeVisible();
  });

  test('Bangla reconciliation', async ({ page, context, baseURL }) => {
    test.skip(test.info().project.name !== 'desktop', 'Desk task');
    await context.addCookies([{ name: 'nexus_locale', value: 'bn', url: baseURL ?? '' }]);
    await page.goto('/accounting/reconciliation');
    await ready(page);
    await expect(heading(page)).toHaveText('ব্যাংক মিলকরণ');
    await expectNoA11yViolations(page);
    await screenshot(page, 'bn-reconciliation');
  });

  test('phones: summary and lists stack', async ({ page }) => {
    test.skip(test.info().project.name !== 'phone', 'Phone layout');
    await page.goto('/accounting/reconciliation');
    await ready(page);
    await expect(page.getByText('Bank should show')).toBeVisible();
    await expectNoA11yViolations(page);
  });
});
