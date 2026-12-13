// Payroll runs (P7-05; wireframe hr-payroll-run.md): a new run with its checks; computing on the
// worker (progress, then the payslips); what needs attention (a negative net blocks submitting);
// leaving someone out or adding an adjustment marks the run "recompute needed", which hides
// Submit until it is recomputed; submit → approve → post (the journal shown and balanced) → bank
// advice CSV per bank (rows and total) → mark paid with the accounts paid from. The phone is the
// approver's view (totals, attention, Approve / Reject). EN + BN.
// The API is mocked (e2e/mock-payroll.ts); erp-api's test/api/hr-payroll.test.ts covers the server.
import { readFile } from 'node:fs/promises';

import { ALL_MENU_PERMISSIONS, meFixture } from '../test/fixtures/me';
import { RUN_ID } from './mock-payroll';
import { expect, expectNoA11yViolations, ready, screenshot, test } from './support';

const PERMISSIONS = [
  ...ALL_MENU_PERMISSIONS,
  'menu.hr.payroll_runs',
  'hr.payroll_run.read',
  'hr.payroll_run.create',
  'hr.payroll_run.update',
  'hr.payroll_run.approve',
  'hr.payslip.read',
  'hr.tax_slab.create',
  'wf.hr_payroll_run.submit',
  'wf.hr_payroll_run.reopen',
  'wf.hr_payroll_run.post',
  'wf.hr_payroll_run.pay',
  'wf.hr_payroll_run.cancel',
];

test.describe('payroll', () => {
  test.use({ locale: 'en-US' });
  test.beforeEach(({ api }) => {
    api.me = meFixture({ permissions: PERMISSIONS });
  });

  test('a run from computing to paid', async ({ page }, info) => {
    test.skip(info.project.name === 'phone', 'The phone is the approver’s view');
    await page.goto('/hr/payroll/runs');
    await ready(page);
    await expect(page.getByRole('heading', { name: 'No payroll runs yet' })).toBeVisible();
    await page.getByRole('button', { name: 'New run' }).first().click();
    const dialog = page.getByRole('dialog', { name: 'New run' });
    await expect(dialog).toContainText('3 active employees');
    await expect(dialog).toContainText('Attendance recorded for 3 of 3 employees');
    await expectNoA11yViolations(page);
    await screenshot(page, 'payroll-new-run');
    await dialog.getByRole('button', { name: 'Create run' }).click();
    await expect(page).toHaveURL(new RegExp(`/hr/payroll/runs/${RUN_ID}$`));
    await expect(page.getByText('Not computed yet.')).toBeVisible();

    // Compute: the worker reports progress, then the payslips.
    await page.getByRole('button', { name: 'Compute', exact: true }).click();
    await expect(page.getByRole('tab', { name: 'Needs attention (2)' })).toHaveAttribute(
      'aria-selected',
      'true',
    );
    await expect(page.getByText('2 need attention:')).toContainText('1 Negative net pay');
    await expect(page.getByText('1 payslips have a negative net pay.')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Submit for approval' })).toBeDisabled();
    await expectNoA11yViolations(page);
    await screenshot(page, 'payroll-review');

    // `/` searches; the payslip drawer shows each line's basis and the tax projection.
    await page.keyboard.press('/');
    await expect(page.getByRole('searchbox', { name: /Search code/ })).toBeFocused();
    await page.keyboard.type('karim');
    await page.getByRole('tab', { name: /^All/ }).click();
    await page.getByRole('button', { name: /Karim Uddin/ }).click();
    const drawer = page.getByRole('dialog', { name: 'EMP-00001 · Karim Uddin' });
    await expect(drawer).toContainText('50% of basic');
    await expect(drawer).toContainText('Income tax, income year 2026-27');
    await expectNoA11yViolations(page);
    await screenshot(page, 'payroll-payslip');
    await page.keyboard.press('Escape');
    await expect(page.getByRole('button', { name: /Karim Uddin/ })).toBeFocused();
    await page.getByRole('searchbox', { name: /Search code/ }).fill('');

    // Fix the blocking item: leave Jamal out; the run must be recomputed.
    await page.getByRole('tab', { name: /^Needs attention/ }).click();
    await page.getByRole('button', { name: /Jamal Hossain/ }).click();
    await page.getByRole('button', { name: 'Leave out of this run' }).click();
    await page
      .getByRole('alertdialog')
      .getByRole('button', { name: 'Leave out of this run' })
      .click();
    await expect(page.getByText(/Something changed after computing/)).toBeVisible();
    await expect(page.getByRole('button', { name: 'Submit for approval' })).toHaveCount(0);
    await expect(page.getByText('Left out of this run (1)')).toBeVisible();
    await page.getByRole('button', { name: 'Recompute' }).first().click();
    await expect(page.getByText(/Something changed after computing/)).toHaveCount(0);

    // Submit → approve.
    await page.getByRole('button', { name: 'Submit for approval' }).click();
    await expect(page.getByText('Waiting for approval: Submit for approval')).toBeVisible();
    await page.getByRole('button', { name: 'Approve', exact: true }).click();
    await expect(page.getByText('Approved', { exact: true }).first()).toBeVisible();
    await expect(page.getByText(/Approved runs are read-only/)).toBeVisible();

    // Post: the journal it writes, balanced.
    await page.getByRole('button', { name: 'Post to accounts' }).click();
    const post = page.getByRole('dialog', { name: 'Post to accounts' });
    await expect(post.getByRole('region', { name: 'Accounting entry' })).toContainText(
      '5201 · Salaries and wages',
    );
    await expectNoA11yViolations(page);
    await screenshot(page, 'payroll-post');
    await post.getByRole('button', { name: 'Post to accounts' }).click();
    await expect(page.getByRole('link', { name: 'JV-2026-00042' })).toBeVisible();

    // Bank advice: one CSV per bank (header + its rows) and the cash sheet.
    const advice = page.getByRole('region', { name: 'Bank advice' });
    await expect(advice).toContainText('Dutch-Bangla Bank');
    await expect(advice).toContainText('Cash sheet');
    const downloading = page.waitForEvent('download');
    await advice.locator('[data-bank="Dutch-Bangla Bank"]').click();
    const file = await downloading;
    expect(file.suggestedFilename()).toBe('bank-advice-dutch-bangla-bank-2026-11.csv');
    const csv = (await readFile(await file.path(), 'utf8')).trim().split(/\r?\n/);
    expect(csv).toHaveLength(2);
    expect(csv[1]).toContain('"EMP-00001","Karim Uddin","Dutch-Bangla Bank"');
    expect(csv[1]).toContain('"145256.00"');

    // Mark paid.
    await page.getByRole('button', { name: 'Mark paid' }).click();
    const pay = page.getByRole('dialog', { name: 'Mark paid' });
    await expect(pay).toContainText('Payslips will be e-mailed.');
    await pay.getByRole('button', { name: 'Mark paid' }).click();
    await expect(pay.getByText('Choose the bank account salaries are paid from.')).toBeVisible();
    await pay
      .getByLabel('Paid from bank account')
      .selectOption({ label: '1121 · Dutch-Bangla Bank — salary' });
    await pay.getByLabel('Paid from cash account').selectOption({ label: '1111 · Cash in hand' });
    await expectNoA11yViolations(page);
    await screenshot(page, 'payroll-pay');
    await pay.getByRole('button', { name: 'Mark paid' }).click();
    await expect(page.getByRole('link', { name: 'PV-2026-00017' })).toBeVisible();
    await expect(page.getByText('Paid', { exact: true }).first()).toBeVisible();
    await screenshot(page, 'payroll-paid');
  });

  test('an adjustment after computing needs a recompute before submitting', async ({
    page,
    api,
  }, info) => {
    test.skip(info.project.name === 'phone', 'The phone is the approver’s view');
    Object.assign(api.hr.payroll, { created: true, computeStatus: 'done' });
    api.hr.payroll.excluded.add('0190f5a2-0000-7000-8000-0000000f0003');
    await page.goto(`/hr/payroll/runs/${RUN_ID}`);
    await ready(page);
    await expect(page.getByRole('button', { name: 'Submit for approval' })).toBeEnabled();
    await page.getByRole('tab', { name: /^All/ }).click();
    await page.getByRole('button', { name: /Karim Uddin/ }).click();
    const drawer = page.getByRole('dialog', { name: 'EMP-00001 · Karim Uddin' });
    await drawer.getByRole('button', { name: 'Add adjustment' }).click();
    const form = drawer.getByRole('form', { name: 'Add adjustment' });
    await form.getByRole('button', { name: 'Add', exact: true }).click();
    await expect(form).toContainText('Enter what the payslip should call it.');
    await form.getByLabel('Shown on the payslip as').fill('Arrears for October');
    await form.getByLabel('Amount').fill('5000');
    await form.getByLabel('Reason').fill('Increment from October');
    await expectNoA11yViolations(page);
    await screenshot(page, 'payroll-adjustment');
    await form.getByRole('button', { name: 'Add', exact: true }).click();
    await expect(drawer).toContainText('Arrears for October');
    await expect(drawer).toContainText('Changed since computing');
    await page.keyboard.press('Escape');
    await expect(page.getByText(/Something changed after computing/)).toBeVisible();
    await expect(page.getByRole('button', { name: 'Submit for approval' })).toHaveCount(0);
    expect(api.hr.payroll.submitted).toEqual([]);
  });

  test('the approver’s view on a phone', async ({ page, api }, info) => {
    test.skip(info.project.name !== 'phone', 'Phone only');
    Object.assign(api.hr.payroll, {
      created: true,
      computeStatus: 'done',
      status: 'pending_approval',
    });
    api.hr.payroll.excluded.add('0190f5a2-0000-7000-8000-0000000f0003');
    await page.goto(`/hr/payroll/runs/${RUN_ID}`);
    await ready(page);
    await expect(page.getByText('Net pay').first()).toBeVisible();
    await expect(page.getByText('1 need attention:')).toBeVisible();
    await expect(page.getByRole('table')).toHaveCount(0);
    await expectNoA11yViolations(page);
    await screenshot(page, 'payroll-approver');
    await page.getByRole('button', { name: 'Reject' }).last().click();
    const reject = page.getByRole('dialog', { name: 'Reject' });
    await reject.getByRole('button', { name: 'Continue' }).click();
    await expect(reject).toContainText('Add a comment to continue.');
    await reject.getByLabel('Comment').fill('Check Rahima’s joining date');
    await reject.getByRole('button', { name: 'Continue' }).click();
    await expect(page.getByText('Draft', { exact: true }).first()).toBeVisible();
  });
});

test.describe('payroll in Bangla', () => {
  test.use({ locale: 'bn-BD' });
  test.beforeEach(({ api }) => {
    api.me = meFixture({ permissions: PERMISSIONS });
  });

  test('the run reads in Bangla', async ({ page, api }) => {
    Object.assign(api.hr.payroll, { created: true, computeStatus: 'done' });
    await page.goto('/hr/payroll/runs');
    await ready(page);
    await expect(page.getByRole('heading', { name: 'বেতন প্রস্তুতি', level: 1 })).toBeVisible();
    await expect(page.getByRole('link', { name: 'বেতন · নভেম্বর ২০২৬' })).toBeVisible();
    await expectNoA11yViolations(page);
    await screenshot(page, 'payroll-runs-bn');
    await page.goto(`/hr/payroll/runs/${RUN_ID}`);
    await ready(page);
    await expect(page.getByText('প্রতিষ্ঠানের ব্যয়')).toBeVisible();
    await expect(page.getByText('২ জনের দিকে মনোযোগ দরকার:')).toBeVisible();
    await expectNoA11yViolations(page);
    await screenshot(page, 'payroll-review-bn');
  });
});
