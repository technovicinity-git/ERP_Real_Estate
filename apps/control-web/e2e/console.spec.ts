// Console screens (P3-02/P3-02b/P3-04): create a client; choose features with dependency
// auto-select, the "remove dependents?" prompt and the "what will be removed" panel, live price
// total; issue a license (activation key shown once) and revoke it; registry pull tokens (P9-04).
// API mocked.
import { VENDOR_PERMISSIONS } from '@nexus/control-contracts';

import { CLIENT_ID, INSTANCE_ID } from './mock-console';
import { expect, expectNoA11yViolations, heading, ready, screenshot, test } from './support';

test.use({ locale: 'en-US' });

test.beforeEach(({ api }) => {
  api.permissions = VENDOR_PERMISSIONS.map((p) => p.key);
  api.user = { ...api.user, role: 'owner' };
});

test('clients: empty list, create a client, land on it', async ({ page, api }) => {
  await page.goto('/clients');
  await ready(page);
  await expect(heading(page)).toHaveText('Clients');
  await expect(page.getByText('No clients yet')).toBeVisible();
  await page.getByRole('button', { name: 'New client' }).click();
  const dialog = page.getByRole('dialog', { name: 'New client' });
  await dialog.getByLabel('Code').fill('ab');
  await dialog.getByRole('button', { name: 'Save' }).click();
  await expect(dialog.getByText('This is required.')).toBeVisible();
  await dialog.getByLabel('Code').fill('ABC');
  await dialog.getByLabel('Name', { exact: true }).fill('ABC Properties');
  await dialog.getByLabel('Legal name').fill('ABC Properties Ltd.');
  await expectNoA11yViolations(page);
  await dialog.getByRole('button', { name: 'Save' }).click();
  await expect(page).toHaveURL(new RegExp(`/clients/${CLIENT_ID}$`));
  await expect(heading(page)).toHaveText('ABC Properties');
  expect(api.console.bodies['POST /clients']?.[0]).toMatchObject({
    code: 'ABC',
    name: 'ABC Properties',
    legalName: 'ABC Properties Ltd.',
    contacts: [],
  });
});

test('feature selection: dependencies, the removal prompt, price total (EN + BN)', async ({
  page,
  api,
  context,
  baseURL,
}) => {
  api.console.seedClient();
  await page.goto(`/clients/${CLIENT_ID}/subscriptions/new`);
  await ready(page);
  await expect(heading(page)).toHaveText('New subscription');
  await expect(page.getByLabel('Core & administration', { exact: true })).toBeChecked();
  await expect(page.getByLabel('Core & administration', { exact: true })).toBeDisabled();

  // Ticking a sub-feature selects its parent feature and modules, and says so.
  await page.getByRole('button', { name: 'Show what Payroll contains' }).click();
  await page.getByLabel('Provident fund', { exact: true }).check();
  await expect(page.getByText(/Provident fund needs .* — selected too\./)).toBeVisible();
  await expect(page.getByLabel('Payroll', { exact: true })).toBeChecked();
  await expect(page.getByLabel('HR & payroll', { exact: true })).toBeChecked();
  await expect(page.getByLabel('Accounting', { exact: true })).toBeChecked();
  await expect(page.getByTestId('catalog-total')).toContainText('4,500.00');

  // Unticking Payroll asks first, listing the sub-feature and what disappears.
  await page.getByLabel('Payroll', { exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Remove Payroll?' });
  await expect(dialog.getByText('Provident fund')).toBeVisible();
  await expect(dialog.getByText('What the client will no longer have')).toBeVisible();
  await expect(dialog.getByText('hr.pf.*')).toBeVisible();
  await expectNoA11yViolations(page);
  await screenshot(page, 'cascade');
  await dialog.getByRole('button', { name: 'Keep it' }).click();
  await expect(page.getByLabel('Payroll', { exact: true })).toBeChecked();
  await page.getByLabel('Payroll', { exact: true }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Remove all 2' }).click();
  await expect(page.getByLabel('Provident fund', { exact: true })).not.toBeChecked();
  await expect(page.getByLabel('Payroll', { exact: true })).not.toBeChecked();
  await expect(page.getByTestId('catalog-total')).toContainText('2,500.00');

  await page.getByRole('button', { name: 'Use this amount' }).click();
  await page.getByLabel('Status').click();
  await page.getByRole('option', { name: 'Active' }).click();
  await expectNoA11yViolations(page);
  await screenshot(page, 'subscription');
  await page.getByRole('button', { name: 'Save' }).click();
  await expect(page).toHaveURL(/\/subscriptions\/0190f5a2-0000-7000-8000-0000000000e2$/);
  expect(api.console.bodies[`POST /clients/${CLIENT_ID}/subscriptions`]?.[0]).toMatchObject({
    amount: '2500.00',
    status: 'active',
    selection: { modules: ['core_admin', 'accounting', 'hr_payroll'], features: [] },
  });

  await context.addCookies([{ name: 'nexus_locale', value: 'bn', url: baseURL ?? '' }]);
  await page.goto(`/clients/${CLIENT_ID}/subscriptions/new`);
  await ready(page);
  await expect(heading(page)).toHaveText('নতুন সাবস্ক্রিপশন');
  await expect(page.getByLabel('মানবসম্পদ ও বেতন', { exact: true })).toBeVisible();
  await expectNoA11yViolations(page);
  await screenshot(page, 'subscription-bn');
});

test('licenses: issue from an active subscription, key shown once, revoke with a reason', async ({
  page,
  api,
}) => {
  api.console.seedClient();
  await page.goto(`/instances/${INSTANCE_ID}`);
  await ready(page);
  await expect(heading(page)).toHaveText('Production');
  await expect(page.getByText('No licenses yet')).toBeVisible();
  await page.getByRole('button', { name: 'Issue license' }).click();
  const dialog = page.getByRole('dialog', { name: 'Issue license' });
  await dialog.getByLabel('Subscription').click();
  await page.getByRole('option').first().click();
  await dialog.getByRole('button', { name: 'Issue license' }).click();
  await expect(page.getByTestId('activation-key')).toHaveText('NX-ABCDE-FGHJK-LMNPQ-RSTUV-WXYZ2');
  await expect(page.getByRole('cell', { name: /lic_0123456789ab/ })).toBeVisible();
  await expectNoA11yViolations(page);
  await screenshot(page, 'licenses');
  await page.getByRole('button', { name: 'I have saved it' }).click();
  await expect(page.getByTestId('activation-key')).toHaveCount(0);

  await page.getByRole('button', { name: 'Revoke' }).click();
  const confirm = page.getByRole('alertdialog').or(page.getByRole('dialog'));
  await confirm.getByLabel('Reason').fill('Contract ended');
  await confirm.getByRole('button', { name: 'Revoke' }).click();
  await expect(page.getByText('Contract ended')).toBeVisible();
  expect(api.console.bodies[`POST /licenses/0190f5a2-0000-7000-8000-0000000000f1/revoke`]).toEqual([
    { reason: 'Contract ended' },
  ]);
});

test('registry access: token shown once with its user name, revoke with a reason (EN + BN)', async ({
  page,
  api,
  context,
  baseURL,
}) => {
  api.console.seedClient();
  await page.goto(`/instances/${INSTANCE_ID}`);
  await ready(page);
  const section = page.getByRole('region', { name: 'Registry access' });
  await expect(section.getByText('No registry tokens')).toBeVisible();
  await section.getByRole('button', { name: 'New token' }).click();
  const dialog = page.getByRole('dialog', { name: 'New token' });
  await dialog.getByLabel('Label').fill('Main VPS');
  await dialog.getByLabel('Label').press('Enter');
  await expect(page.getByTestId('registry-token')).toHaveText(
    'nxr_AbCdEfGhIjKlMnOpQrStUvWxYz0123456789abcdefg',
  );
  await expect(section.getByText(`instance-${INSTANCE_ID}`)).toBeVisible();
  await expect(section.getByRole('cell', { name: /Main VPS/ })).toBeVisible();
  expect(api.console.bodies[`POST /instances/${INSTANCE_ID}/registry-tokens`]).toEqual([
    { label: 'Main VPS' },
  ]);
  await expectNoA11yViolations(page);
  await screenshot(page, 'registry-access');
  await section.getByRole('button', { name: 'I have saved it' }).click();
  await expect(page.getByTestId('registry-token')).toHaveCount(0);

  await section.getByRole('button', { name: 'Revoke' }).click();
  const confirm = page.getByRole('alertdialog').or(page.getByRole('dialog'));
  await confirm.getByLabel('Reason').fill('Server replaced');
  await confirm.getByRole('button', { name: 'Revoke' }).click();
  await expect(section.getByText('Server replaced')).toBeVisible();

  await context.addCookies([{ name: 'nexus_locale', value: 'bn', url: baseURL ?? '' }]);
  await page.goto(`/instances/${INSTANCE_ID}`);
  await ready(page);
  await expect(page.getByRole('region', { name: 'রেজিস্ট্রি অ্যাক্সেস' })).toBeVisible();
  await expect(page.getByText('Server replaced')).toBeVisible();
  await expectNoA11yViolations(page);
  await screenshot(page, 'registry-access-bn');
});

test('instance updates: applied and rolled back with the reason (EN + BN)', async ({
  page,
  api,
  context,
  baseURL,
}) => {
  api.console.seedClient();
  await page.goto(`/instances/${INSTANCE_ID}`);
  await ready(page);
  const updates = page.getByRole('heading', { name: 'Updates' }).locator('..');
  await expect(updates.getByText('1.0.0 → 1.0.1')).toHaveCount(2);
  await expect(updates.getByText('Applied')).toBeVisible();
  await expect(updates.getByText('Rolled back')).toBeVisible();
  await expect(updates.getByText('erp-api did not become healthy within 120 s')).toBeVisible();
  await expectNoA11yViolations(page);
  await screenshot(page, 'instance-updates');

  await context.addCookies([{ name: 'nexus_locale', value: 'bn', url: baseURL ?? '' }]);
  await page.goto(`/instances/${INSTANCE_ID}`);
  await ready(page);
  await expect(page.getByRole('heading', { name: 'আপডেট' })).toBeVisible();
  await expect(page.getByText('আগের সংস্করণে ফেরানো হয়েছে')).toBeVisible();
  await expectNoA11yViolations(page);
  await screenshot(page, 'instance-updates-bn');
});
