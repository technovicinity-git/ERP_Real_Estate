// P2-11 AC: a new custom entity appears in the UI with NO code — a config package added
// "Site visit": the menu shows it, the list page, the generated form (conditional required
// live, formula), save, the record page with history and comments. Plus the client's settings
// screen. axe + keyboard + EN/BN screenshots. The API is mocked (e2e/mock-meta.ts runs the
// shared rules of @nexus/core-metadata; erp-api's own tests cover the server).
import { ALL_MENU_PERMISSIONS, meFixture } from '../test/fixtures/me';
import {
  allowConsoleError,
  AUTH_ERROR_LOAD,
  expect,
  expectNoA11yViolations,
  heading,
  ready,
  screenshot,
  test,
} from './support';

test.use({ locale: 'en-US' });

test('a custom entity from a package appears in the menu and works end to end', async ({
  page,
  api,
}) => {
  api.meta.customEntity = true;
  api.me = meFixture({ permissions: [...ALL_MENU_PERMISSIONS, 'menu.crm.site_visits'] });
  allowConsoleError(page, AUTH_ERROR_LOAD);

  await page.goto('/');
  await ready(page);
  // Phones keep the menu in a drawer.
  const menuButton = page.getByRole('button', { name: 'Open menu' });
  if (await menuButton.isVisible()) await menuButton.click();
  await page.getByRole('link', { name: 'Site visits' }).click();
  await expect(heading(page)).toHaveText('Site visits');
  await expect(page.getByRole('heading', { name: 'No Site visits yet' })).toBeVisible();
  await expectNoA11yViolations(page);

  await page.getByRole('link', { name: 'New' }).first().click();
  await expect(heading(page)).toHaveText('New Site visit');
  await page.getByLabel(/^Visitor/).fill('Abdur Rahman');
  // The conditional rule: paying by cheque makes "Cheque no." appear, and it is required.
  await expect(page.getByLabel(/^Cheque no\./)).toHaveCount(0);
  await page.getByRole('combobox', { name: /Paid by/ }).click();
  await page.getByRole('option', { name: 'Cheque' }).click();
  await page.getByLabel(/^Budget$/).fill('1000.10');
  await expect(page.locator('[data-field="budget_with_vat"]')).toContainText('1,150.12');
  await page.getByRole('button', { name: 'Save' }).click();
  await expect(page.getByText('Check the highlighted fields.')).toBeVisible();
  await expect(page.getByLabel(/^Cheque no\./)).toHaveAttribute('aria-invalid', 'true');
  await page.getByLabel(/^Cheque no\./).fill('CHQ-0042');
  await expectNoA11yViolations(page);
  await screenshot(page, 'metadata-create');
  await page.getByRole('button', { name: 'Save' }).click();

  // The record page: values, then history and comments.
  await expect(heading(page)).toHaveText('Abdur Rahman');
  await expect(page.getByText('CHQ-0042')).toBeVisible();
  await page.getByRole('tab', { name: 'History' }).click();
  await expect(page.getByRole('tabpanel').getByText('Created')).toBeVisible();
  await page.getByRole('tab', { name: 'Comments' }).click();
  await page.getByLabel('Add a comment').fill('Wants a south-facing unit.');
  await page.getByRole('button', { name: 'Comment', exact: true }).click();
  await expect(page.getByText('Wants a south-facing unit.')).toBeVisible();
  await expectNoA11yViolations(page);

  // Edit with the keyboard-reachable buttons, then back to the list.
  await page.getByRole('tab', { name: 'Details' }).click();
  await page.getByRole('button', { name: 'Edit' }).click();
  await page.getByLabel(/^Visitor/).fill('Abdur Rahman Khan');
  await page.getByRole('button', { name: 'Save' }).click();
  await expect(heading(page)).toHaveText('Abdur Rahman Khan');
  await page.getByRole('link', { name: 'Site visits' }).first().click();
  await expect(page.getByRole('link', { name: 'Abdur Rahman Khan' })).toBeVisible();
  await screenshot(page, 'metadata-list');
});

test('Bangla: the generated screens speak the user’s language', async ({
  page,
  api,
  context,
  baseURL,
}) => {
  api.meta.customEntity = true;
  api.me = meFixture({ permissions: [...ALL_MENU_PERMISSIONS, 'menu.crm.site_visits'] });
  await context.addCookies([{ name: 'nexus_locale', value: 'bn', url: baseURL ?? '' }]);
  await page.goto('/e/x/site_visit/new');
  await ready(page);
  await expect(heading(page)).toHaveText('নতুন সাইট ভিজিট');
  await expect(page.getByLabel(/^দর্শনার্থী/)).toBeVisible();
  await expectNoA11yViolations(page);
  await screenshot(page, 'metadata-create-bn');
});

test('client settings: change a value, see its source, vendor-locked stays read-only', async ({
  page,
  api,
}) => {
  api.me = meFixture({ permissions: [...ALL_MENU_PERMISSIONS] });
  await page.goto('/admin/settings');
  await ready(page);
  await expect(heading(page)).toHaveText('Settings');
  const probation = page.getByLabel('Probation (months)');
  await expect(probation).toHaveValue('6');
  await expect(page.getByLabel('Basic as % of gross')).toBeDisabled();
  await expect(page.getByText('Managed by your vendor')).toBeVisible();
  await probation.fill('3');
  await page.getByRole('button', { name: 'Save' }).first().click();
  await expect(page.getByText('Setting saved')).toBeVisible();
  await expect(page.getByText('Changed by your company')).toBeVisible();
  await page.getByLabel('Record attendance location').click();
  await expect(page.getByLabel('Record attendance location')).toBeChecked();
  await expectNoA11yViolations(page);
  await screenshot(page, 'settings');
});

test('approvals: the inbox shows what waits for me; approve and reject need what they need', async ({
  page,
  api,
}) => {
  api.meta.seedApproval();
  allowConsoleError(page, AUTH_ERROR_LOAD);
  await page.goto('/approvals');
  await ready(page);
  await expect(heading(page)).toHaveText('Approvals');
  await expect(page.getByRole('link', { name: 'Purchase request: Cement 500 bags' })).toBeVisible();
  await expect(
    page.getByRole('listitem').filter({ hasText: 'Step 1: Manager' }).last(),
  ).toContainText('waiting');
  await expectNoA11yViolations(page);
  await screenshot(page, 'approvals');
  await page.getByRole('button', { name: 'Reject' }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByRole('button', { name: 'Reject' }).click();
  await expect(dialog.getByText('Add a comment to continue.').last()).toBeVisible();
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: 'Approve' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Approve' }).click();
  await expect(page.getByText('Approved', { exact: true }).first()).toBeVisible();
  await expect(page.getByText('Nothing waits for your decision.')).toBeVisible();
});

test('a record’s workflow: state badge, a transition that asks for a comment', async ({
  page,
  api,
}) => {
  api.meta.customEntity = true;
  api.me = meFixture({ permissions: [...ALL_MENU_PERMISSIONS, 'menu.crm.site_visits'] });
  api.meta.visits.push({
    id: '0190f5a2-0000-7000-8000-0000000c0001',
    version: 1,
    visitor: 'Rahman',
    mode: 'cash',
  });
  allowConsoleError(page, AUTH_ERROR_LOAD);
  await page.goto('/e/x/site_visit/0190f5a2-0000-7000-8000-0000000c0001');
  await ready(page);
  const bar = page.getByRole('region', { name: 'Status' });
  await expect(bar.getByText('Draft')).toBeVisible();
  await bar.getByRole('button', { name: 'Confirm' }).click();
  await page.getByRole('dialog').getByLabel('Comment').fill('Visited the site');
  await page.getByRole('dialog').getByRole('button', { name: 'Continue' }).click();
  await expect(bar.getByText('Confirmed')).toBeVisible();
  await expect(bar.getByRole('button', { name: 'Confirm' })).toHaveCount(0);
  await expectNoA11yViolations(page);
  // Print (P2-14): the PDF opens in a new tab once the worker has made it.
  const opened = page
    .context()
    .waitForEvent('request', (r) =>
      r.url().includes('/files/0190f5a2-0000-7000-8000-00000000f001/content'),
    );
  await page.getByRole('button', { name: 'Print' }).click();
  await opened;
});

test('home dashboard: KPI with comparison and a chart with a table view (EN + BN)', async ({
  page,
  api,
  context,
  baseURL,
}) => {
  api.meta.withDashboard = true;
  await page.goto('/');
  await ready(page);
  const kpi = page.locator('[data-widget="collected"]');
  await expect(kpi).toContainText('Collected this month');
  await expect(kpi).toContainText('৳41,95,000.50');
  await expect(kpi).toContainText('+20% vs previous period');
  const chart = page.locator('[data-widget="by_project"]');
  await expect(chart.getByRole('group', { name: 'By project' })).toBeVisible();
  await chart.getByLabel('Green View, Collected: ৳12,50,000.00').focus();
  await expect(chart.getByRole('status')).toContainText('৳3,00,000.00');
  await expectNoA11yViolations(page);
  await screenshot(page, 'dashboard');
  await chart.getByRole('button', { name: 'Show table' }).click();
  await expect(chart.getByRole('table')).toContainText('Sky Tower');
  await context.addCookies([{ name: 'nexus_locale', value: 'bn', url: baseURL ?? '' }]);
  await page.reload();
  await ready(page);
  await expect(page.locator('[data-widget="collected"]')).toContainText('এই মাসে আদায়');
  await screenshot(page, 'dashboard-bn');
});

test('reports: required parameters, results as chart + table, CSV export', async ({
  page,
  api,
}) => {
  api.meta.withDashboard = true;
  allowConsoleError(page, AUTH_ERROR_LOAD);
  await page.goto('/reports');
  await ready(page);
  await page.getByRole('link', { name: 'Monthly collection' }).click();
  await expect(heading(page)).toHaveText('Monthly collection');
  await expect(page.getByText('Set the parameters and press Run.')).toBeVisible();
  await page.getByRole('button', { name: 'Run' }).click();
  await expect(page.getByLabel(/^From/)).toHaveAttribute('aria-invalid', 'true');
  await page.getByLabel(/^From/).fill('2026-12-01');
  await page.getByLabel(/^To/).fill('2026-12-31');
  await page.getByRole('button', { name: 'Run' }).click();
  await expect(page.getByRole('cell', { name: 'Lake Side' }).last()).toBeVisible();
  await expect(page.getByRole('cell', { name: '৳8,45,000.50' }).last()).toBeVisible();
  await expectNoA11yViolations(page);
  await screenshot(page, 'report');
  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: 'CSV' }).click();
  expect((await download).suggestedFilename()).toBe('collection.monthly.csv');
});

test('import wizard: upload, match columns, progress, result with the error file (EN + BN)', async ({
  page,
  api,
  context,
  baseURL,
}) => {
  api.meta.customEntity = true;
  api.me = meFixture({ permissions: [...ALL_MENU_PERMISSIONS, 'menu.crm.site_visits'] });
  allowConsoleError(page, AUTH_ERROR_LOAD);
  await page.goto('/e/x/site_visit');
  await ready(page);
  await page.getByRole('button', { name: 'Import' }).click();
  const dialog = page.getByRole('dialog', { name: 'Import Site visits' });
  await expect(dialog.getByText('Step 1 of 3: Choose file')).toBeVisible();
  await dialog.locator('input[type=file]').setInputFiles({
    name: 'visits.csv',
    mimeType: 'text/csv',
    buffer: Buffer.from(
      ['Visitor name,Budget,Remarks', 'Rahim Uddin,125000.50,walk-in', ''].join(
        String.fromCharCode(10),
      ),
    ),
  });

  // Step 2: "Budget" was matched by name; the required Visitor is not yet — Import stays off.
  await expect(dialog.getByText('Step 2 of 3: Match columns')).toBeVisible();
  await expect(dialog.getByText('250 rows found')).toBeVisible();
  await expect(dialog.getByText(/Match a column to every required field: Visitor/)).toBeVisible();
  const start = dialog.getByRole('button', { name: 'Import 250 rows' });
  await expect(start).toBeDisabled();
  await expect(dialog.getByRole('combobox', { name: 'Budget' })).toHaveText('Budget');
  await dialog.getByLabel('Visitor name').click();
  await page.getByRole('option', { name: 'Visitor (required)' }).click();
  await expect(start).toBeEnabled();
  await expectNoA11yViolations(page);
  await screenshot(page, 'import-map');
  await start.click();
  expect(api.meta.importBody).toEqual({
    fileId: '0190f5a2-0000-7000-8000-00000000f010',
    mapping: { 'Visitor name': 'visitor', Budget: 'budget' },
  });

  // Step 3: progress, then the result with the rows that failed.
  await expect(dialog.getByText('248 of 250 rows imported.')).toBeVisible();
  await expect(dialog.getByText(/2 rows were not imported/)).toBeVisible();
  await expect(dialog.getByRole('button', { name: 'Download error file' })).toBeVisible();
  await expectNoA11yViolations(page);
  await screenshot(page, 'import-result');
  await dialog.getByRole('button', { name: 'Close' }).last().click();
  await expect(dialog).toBeHidden();

  // Bangla.
  await context.addCookies([{ name: 'nexus_locale', value: 'bn', url: baseURL ?? '' }]);
  await page.reload();
  await ready(page);
  await page.getByRole('button', { name: 'ইমপোর্ট' }).click();
  await expect(page.getByRole('dialog').getByText(/^ধাপ .+: ফাইল বাছাই$/)).toBeVisible();
});
