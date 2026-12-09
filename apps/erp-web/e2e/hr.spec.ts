// HR (P7-01, P7-02): the employee form's Service record tab lists joining and the approved
// promotion with what it changed; the Leave tab shows the year's balances (carried, accrued,
// adjusted, used, pending, left) and someone with `hr.leave.adjust` adjusts one with a reason
// (a negative balance refused); the Holidays page adds the year's fixed-date holidays and offers
// the leave setup actions. P7-03/04: the Attendance tab shows the month's days and the figures
// payroll uses; Import attendance reads a device sheet, suggests the columns and lists the rows
// it couldn't read; the Bank and pay tab shows the salary in force with its breakdown; a salary
// structure previews a gross. EN + BN.
// The API is mocked with the module's real metadata (e2e/mock-hr.ts).
import { ALL_MENU_PERMISSIONS, meFixture } from '../test/fixtures/me';
import { EMPLOYEE_ID, STRUCTURE_ID } from './mock-hr';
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
  'menu.hr.employees',
  'menu.hr.events',
  'menu.hr.holidays',
  'menu.hr.leaves',
  'menu.hr.leave_types',
  'hr.employee.read',
  'hr.employee.update',
  'hr.event.read',
  'hr.event.create',
  'hr.leave.read',
  'hr.leave.create',
  'hr.leave.adjust',
  'hr.leave_type.create',
  'hr.holiday.read',
  'hr.holiday.create',
  'menu.hr.attendance',
  'menu.hr.attendance_import',
  'menu.hr.salaries',
  'menu.hr.salary_structures',
  'hr.attendance.read',
  'hr.attendance.import',
  'hr.attendance_adjustment.create',
  'hr.salary.read',
  'hr.salary.create',
  'hr.salary_structure.read',
  'hr.salary_structure.create',
];

test.describe('hr', () => {
  test.use({ locale: 'en-US' });
  test.beforeEach(({ api }) => {
    api.me = meFixture({ permissions: PERMISSIONS });
  });

  test('the service record lists joining and the promotion with its changes', async ({ page }) => {
    await page.goto(`/e/hr_payroll/employee/${EMPLOYEE_ID}`);
    await ready(page);
    await page.getByRole('tab', { name: 'Service record' }).click();
    const card = page.getByRole('region', { name: 'Service record' });
    await expect(card).toContainText('Promotion');
    await expect(card).toContainText('Engineer → Senior engineer');
    await expect(card).toContainText('Joined');
    await expect(card.getByRole('link', { name: 'HRE-00001' })).toBeVisible();
    await expect(card.getByRole('link', { name: 'New event' })).toHaveAttribute(
      'href',
      '/e/hr_payroll/employee_event/new',
    );
    await expectNoA11yViolations(page);
    await screenshot(page, 'hr-service-record');
  });

  test('leave balances; an adjustment needs a reason and never goes below zero', async ({
    page,
  }) => {
    // The below-zero adjustment is refused by the API (422), shown in the card.
    allowConsoleError(page, /status of 422/);
    await page.goto(`/e/hr_payroll/employee/${EMPLOYEE_ID}`);
    await ready(page);
    await page.getByRole('tab', { name: 'Leave' }).click();
    const table = page.getByRole('region', { name: 'Leave balances of 2026' });
    await expect(table.getByRole('row', { name: /CL · Casual leave/ })).toContainText('6');
    await expect(table.getByRole('row', { name: /UL · Leave without pay/ })).toContainText(
      'Unpaid',
    );
    const form = page.getByRole('group', { name: 'Adjust a balance' });
    await form.getByLabel('Days').fill('2');
    await form.getByRole('button', { name: 'Adjust balance' }).click();
    await expect(form.getByText('Say why the balance changes.')).toBeVisible();
    await form.getByLabel('Reason').fill('Opening balance');
    await form.getByLabel('Days').fill('-20');
    await form.getByRole('button', { name: 'Adjust balance' }).click();
    await expect(form.getByText("the balance can't go below zero", { exact: false })).toBeVisible();
    await form.getByLabel('Days').fill('1.5');
    await form.getByRole('button', { name: 'Adjust balance' }).click();
    await expect(page.getByText('Balance adjusted: 7.5 days left.')).toBeVisible();
    await expect(table.getByRole('row', { name: /CL · Casual leave/ })).toContainText('7.5');
    await expectNoA11yViolations(page);
    await screenshot(page, 'hr-leave-balances');
  });

  test('holidays: the fixed-date ones are added for the year; leave setup', async ({ page }) => {
    await page.goto('/hr/holidays');
    await ready(page);
    await expect(page.getByRole('heading', { name: 'Holidays', level: 1 })).toBeVisible();
    await expect(page.getByText('No holidays in 2026 yet')).toBeVisible();
    await expectNoA11yViolations(page);
    await page.getByRole('button', { name: 'Add fixed-date holidays of 2026' }).click();
    await expect(page.getByText('3 holidays added, 0 already there.')).toBeVisible();
    const list = page.getByRole('region', { name: 'Holidays in 2026' });
    await expect(list.getByRole('row', { name: /Victory Day/ })).toContainText('16 Dec 2026');
    await expect(page.getByRole('link', { name: 'Add holiday' })).toHaveAttribute(
      'href',
      '/e/hr_payroll/holiday/new',
    );
    await page.getByRole('button', { name: 'Add standard leave types' }).click();
    await expect(page.getByText('Leave types added: EL, ML.')).toBeVisible();
    await page.getByRole('button', { name: 'Update balances now' }).click();
    await expect(page.getByText('Balances updated: 1 employees, 3 balances.')).toBeVisible();
    await expectNoA11yViolations(page);
    await screenshot(page, 'hr-holidays');
  });

  test('without the adjust permission there is no adjustment form', async ({ page, api }) => {
    api.me = meFixture({
      permissions: PERMISSIONS.filter((p) => p !== 'hr.leave.adjust'),
    });
    await page.goto(`/e/hr_payroll/employee/${EMPLOYEE_ID}`);
    await ready(page);
    await page.getByRole('tab', { name: 'Leave' }).click();
    await expect(page.getByRole('region', { name: 'Leave balances of 2026' })).toBeVisible();
    await expect(page.getByRole('group', { name: 'Adjust a balance' })).toHaveCount(0);
  });
});

test.describe('attendance and salary', () => {
  test.use({ locale: 'en-US' });
  test.beforeEach(({ api }) => {
    api.me = meFixture({ permissions: PERMISSIONS });
  });

  test('the Attendance tab shows the month and the figures for payroll', async ({ page }) => {
    await page.goto(`/e/hr_payroll/employee/${EMPLOYEE_ID}`);
    await ready(page);
    await page.getByRole('tab', { name: 'Attendance' }).click();
    const card = page.getByRole('region', { name: /^Attendance for / });
    const days = card.getByRole('region', { name: 'Days of the month' });
    await expect(days.getByRole('row', { name: /02 Dec 2026/ })).toContainText('Late');
    await expect(days.getByRole('row', { name: /03 Dec 2026/ })).toContainText('Corrected');
    await expect(days.getByRole('row', { name: /05 Dec 2026/ })).toContainText('Absent');
    await expect(card.getByText('Payable days')).toBeVisible();
    await expect(card.getByRole('link', { name: 'Correct a day' })).toHaveAttribute(
      'href',
      '/e/hr_payroll/attendance_adjustment/new',
    );
    await expectNoA11yViolations(page);
    await screenshot(page, 'hr-attendance-month');
  });

  test('the salary in force with its breakdown and history', async ({ page }) => {
    await page.goto(`/e/hr_payroll/employee/${EMPLOYEE_ID}`);
    await ready(page);
    await page.getByRole('tab', { name: 'Bank and pay' }).click();
    const card = page.getByRole('region', { name: 'Salary', exact: true });
    await expect(card).toContainText('In force from 01 Jul 2026 (SAL-00002)');
    const breakdown = card.getByRole('region', { name: 'Salary breakdown' });
    await expect(breakdown.getByRole('row', { name: /House rent/ })).toContainText('16,500');
    await expect(breakdown.getByRole('row', { name: /Net pay/ })).toContainText('51,700');
    await expect(card.getByText('from an increment')).toBeVisible();
    await expect(card.getByRole('link', { name: 'Assign a salary' })).toBeVisible();
    await expectNoA11yViolations(page);
    await screenshot(page, 'hr-employee-salary');
  });

  test('a salary structure previews a gross', async ({ page }) => {
    await page.goto(`/e/hr_payroll/salary_structure/${STRUCTURE_ID}`);
    await ready(page);
    const card = page.getByRole('region', { name: 'Try a gross' });
    await card.getByLabel('Gross salary').fill('30000');
    await card.getByRole('button', { name: 'Show the breakdown' }).click();
    const result = card.getByRole('region', { name: 'Breakdown for the gross' });
    await expect(result.getByRole('row', { name: /Conveyance/ })).toContainText('1,200');
    await expect(result.getByRole('row', { name: /Net pay/ })).toContainText('28,200');
    await expect(result).toContainText('Worked out by the payroll');
    await card.getByLabel('Gross salary').fill('12.345');
    await expect(card.getByText('A positive amount, up to two decimals')).toBeVisible();
    await expect(card.getByRole('button', { name: 'Show the breakdown' })).toBeDisabled();
    await expectNoA11yViolations(page);
    await screenshot(page, 'hr-salary-preview');
  });

  test('attendance import: columns suggested, rows not read listed', async ({ page }) => {
    await page.goto('/hr/attendance/import');
    await ready(page);
    await expect(page.getByRole('heading', { name: 'Import attendance', level: 1 })).toBeVisible();
    await expect(page.getByText('No imports yet.')).toBeVisible();
    await expectNoA11yViolations(page);
    await page.locator('input[type=file]').setInputFiles({
      name: 'device.csv',
      mimeType: 'text/csv',
      buffer: Buffer.from('Emp ID,Date,Check In,Check Out\n'),
    });
    await expect(
      page.getByRole('heading', { name: '2. Match the columns of device.csv (3 rows)' }),
    ).toBeVisible();
    await expect(page.getByLabel('Employee ID column')).toHaveValue('Emp ID');
    await expect(page.getByLabel('In-time column')).toHaveValue('Check In');
    await expect(page.getByRole('region', { name: 'First rows of the file' })).toContainText(
      '9:25 AM',
    );
    await expectNoA11yViolations(page);
    await screenshot(page, 'hr-attendance-import-map');
    await page.getByLabel('Employee ID column').selectOption('');
    await page.getByRole('button', { name: 'Import', exact: true }).click();
    await expect(page.getByText('Choose the Employee ID column.')).toBeVisible();
    await page.getByLabel('Employee ID column').selectOption('Emp ID');
    await page.getByRole('button', { name: 'Import', exact: true }).click();
    await expect(
      page.getByRole('heading', { name: 'Imported 01 Dec 2026 to 02 Dec 2026' }),
    ).toBeVisible();
    await expect(page.getByRole('region', { name: 'Rows not read' })).toContainText(
      'No employee X-9',
    );
    await expect(page.getByRole('region', { name: 'Recent imports' })).toContainText('device.csv');
    await expectNoA11yViolations(page);
    await screenshot(page, 'hr-attendance-import-done');
  });
});

test.describe('hr in Bangla', () => {
  test.use({ locale: 'bn-BD' });

  test('the service record, balances and holidays read in Bangla', async ({ page, api }) => {
    api.me = meFixture({ permissions: PERMISSIONS });
    await page.goto(`/e/hr_payroll/employee/${EMPLOYEE_ID}`);
    await ready(page);
    await page.getByRole('tab', { name: 'চাকরির ইতিহাস' }).click();
    await expect(page.getByRole('region', { name: 'চাকরির ইতিহাস' })).toContainText('পদোন্নতি');
    await expectNoA11yViolations(page);
    await screenshot(page, 'hr-service-record-bn');
    await page.getByRole('tab', { name: 'ছুটি' }).click();
    await expect(page.getByRole('region', { name: '২০২৬ সালের ছুটির ব্যালান্স' })).toContainText(
      'নৈমিত্তিক ছুটি',
    );
    await expectNoA11yViolations(page);
    await screenshot(page, 'hr-leave-balances-bn');
    await page.goto('/hr/holidays');
    await ready(page);
    await expect(page.getByRole('heading', { name: 'ছুটির দিন', level: 1 })).toBeVisible();
    await page.getByRole('button', { name: '২০২৬ সালের নির্দিষ্ট তারিখের ছুটি যোগ করুন' }).click();
    await expect(page.getByRole('region', { name: '২০২৬ সালের ছুটির দিন' })).toContainText(
      'বিজয় দিবস',
    );
    await expectNoA11yViolations(page);
    await screenshot(page, 'hr-holidays-bn');
  });

  test('attendance, salary and the import read in Bangla', async ({ page, api }) => {
    api.me = meFixture({ permissions: PERMISSIONS });
    await page.goto(`/e/hr_payroll/employee/${EMPLOYEE_ID}`);
    await ready(page);
    await page.getByRole('tab', { name: 'হাজিরা' }).click();
    await expect(page.getByRole('region', { name: 'মাসের দিনসমূহ' })).toContainText('দেরি');
    await expectNoA11yViolations(page);
    await screenshot(page, 'hr-attendance-month-bn');
    await page.getByRole('tab', { name: 'ব্যাংক ও বেতন' }).click();
    await expect(page.getByRole('region', { name: 'বেতনের বিভাজন' })).toContainText('বাড়িভাড়া');
    await expectNoA11yViolations(page);
    await screenshot(page, 'hr-employee-salary-bn');
    await page.goto('/hr/attendance/import');
    await ready(page);
    await expect(page.getByRole('heading', { name: 'হাজিরা ইমপোর্ট', level: 1 })).toBeVisible();
    await page.locator('input[type=file]').setInputFiles({
      name: 'device.csv',
      mimeType: 'text/csv',
      buffer: Buffer.from('Emp ID\n'),
    });
    await expect(page.getByLabel('কর্মী আইডির কলাম')).toHaveValue('Emp ID');
    await expectNoA11yViolations(page);
    await screenshot(page, 'hr-attendance-import-bn');
  });
});
