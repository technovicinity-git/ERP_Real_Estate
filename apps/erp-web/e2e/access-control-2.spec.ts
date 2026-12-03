// AC (P1-04c): view-as shows exactly the target's menus and records, is read-only and audited;
// importing an exported role reproduces it; a high-risk grant waits for a second admin. Plus
// compare, restrictions, branch access, Bangla, axe, keyboard and phone layout. The API is
// mocked (e2e/mock-admin.ts applies the same rules as erp-api, whose own tests cover them).
import { readFile } from 'node:fs/promises';

import type { Page } from '@playwright/test';

import { DEVELOPERS } from '../test/fixtures/me';
import { BRANCHES, SALMA_ID } from './mock-admin';
import type { MockApi } from './mock-api';
import {
  allowConsoleError,
  AUTH_ERROR_LOAD,
  expect,
  expectNoA11yViolations,
  hasRail,
  heading,
  ready,
  screenshot,
  test,
} from './support';

test.use({ locale: 'en-US' });

test.beforeEach(({ page }) => {
  allowConsoleError(page, AUTH_ERROR_LOAD); // deliberate 403 answers (read-only view-as)
  allowConsoleError(page, /status of (409|422)/);
});

const isPhone = () => test.info().project.name === 'phone';
const saveBar = (page: Page) => page.getByRole('region', { name: 'Unsaved changes' });

/** Salma gets "Sales viewer": view users (this company), the Users menu, e-mail masked. */
function giveSalmaSalesViewer(api: MockApi) {
  const id = '0190f5a2-0000-7000-8000-0000000000d1';
  api.admin.roles.push({
    id,
    key: 'sales_viewer',
    name: { en: 'Sales viewer', bn: 'বিক্রয় দর্শক' },
    isSystem: false,
    isSuperAdmin: false,
    active: true,
    grants: [
      { key: 'core.user.read', scope: 'company', amountLimit: null },
      { key: 'core.user.update', scope: 'company', amountLimit: null },
      { key: 'menu.admin.users', scope: 'all', amountLimit: null },
    ],
    fields: [{ entity: 'core.user', field: 'email', access: 'mask' }],
    updatedAt: '2026-12-03T06:00:00.000Z',
  });
  api.admin.assignments.set(SALMA_ID, [[id, null]]);
  return id;
}

test.describe('AC: view as user', () => {
  test('shows exactly Salma’s menus and records, refuses changes, and is audited', async ({
    page,
    api,
  }) => {
    allowConsoleError(page, /status of 403/);
    giveSalmaSalesViewer(api);
    api.actAs('admin');
    await page.goto(`/admin/users/${SALMA_ID}`);
    await expect(heading(page)).toHaveText('Salma Begum');
    await page.getByRole('button', { name: 'View as this user' }).click();
    const dialog = page.getByRole('dialog', { name: 'View as Salma Begum?' });
    await expect(dialog).toContainText('Nothing can be changed');
    await expectNoA11yViolations(page);
    await dialog.getByRole('button', { name: 'View as this user' }).click();
    await expect(page).toHaveURL(/\/$/);
    await ready(page);

    const banner = page.getByRole('status').filter({ hasText: 'Viewing as Salma Begum.' });
    await expect(banner).toContainText('Read-only');
    await expect(banner).toContainText('min left');

    // Her menus only: Users, not Roles or Separation of duties (the rail shows them).
    if (hasRail(page)) {
      const nav = page.getByRole('navigation', { name: 'Main navigation' });
      await expect(nav.getByRole('link', { name: 'Users' })).toBeVisible();
      await expect(nav.getByRole('link', { name: 'Roles & permissions' })).toHaveCount(0);
      await expect(nav.getByRole('link', { name: 'Separation of duties' })).toHaveCount(0);
    }
    await expectNoA11yViolations(page);
    await screenshot(page, 'en-view-as-home');

    // Her records and fields: e-mails masked, no "New user".
    await page.goto('/admin/users');
    await expect(heading(page)).toHaveText('Users');
    await expect(page.getByText(/^\*{5,}test$/).first()).toBeVisible();
    await expect(page.getByText('karim@demo.test')).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'New user' })).toHaveCount(0);
    await screenshot(page, 'en-view-as-users');

    // She may edit profiles, but nothing can be changed while viewing as her.
    await page.getByRole('link', { name: 'Karim Ahmed' }).click();
    await page.getByLabel('Name', { exact: true }).fill('Karim A.');
    await saveBar(page).getByRole('button', { name: 'Save' }).click();
    await expect(
      page.getByRole('alert').filter({ hasText: 'viewing as another user' }),
    ).toBeVisible();
    expect(api.admin.users.find((u) => u.username === 'karim')?.fullName).toBe('Karim Ahmed');

    await banner.getByRole('button', { name: 'Stop viewing' }).click();
    await expect(page).toHaveURL(new RegExp(`/admin/users/${SALMA_ID}$`));
    await expect(page.getByText('Viewing as Salma Begum.')).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'View as this user' })).toBeVisible();
    expect(api.admin.viewAsAudit.map((a) => a.event)).toEqual(['start', 'stop']);
  });

  test('a user with access the administrator lacks can’t be viewed as', async ({ page, api }) => {
    allowConsoleError(page, /status of 403/);
    // Karim may view as others but can't approve access changes; Rafi (Super Admin) can.
    api.admin.addSecondAdmin();
    const viewer = api.admin.roles.find((r) => r.key === 'assigner')!;
    viewer.grants.push({ key: 'core.rbac.view_as', scope: 'all', amountLimit: null });
    api.actAs('karim');
    await page.goto('/admin/users');
    await page.getByRole('link', { name: 'Rafi Hasan' }).click();
    await page.getByRole('button', { name: 'View as this user' }).click();
    const dialog = page.getByRole('dialog', { name: 'View as Rafi Hasan?' });
    await dialog.getByRole('button', { name: 'View as this user' }).click();
    await expect(dialog.getByRole('alert')).toContainText('access you don');
    await expect(dialog.getByRole('alert')).toContainText('core.user.create');
    expect(api.admin.viewAs).toBeNull();
  });
});

test.describe('AC: export and import a role', () => {
  test.skip(isPhone, 'File download and upload run on desktop and tablet');

  test('an exported role imports back as an identical new role', async ({ page, api }) => {
    api.actAs('admin');
    await page.goto('/admin/roles');
    await page.getByRole('link', { name: 'Role assigner' }).click();
    await expect(heading(page)).toHaveText('Role assigner');
    const [download] = await Promise.all([
      page.waitForEvent('download'),
      page.getByRole('button', { name: 'Export JSON' }).click(),
    ]);
    expect(download.suggestedFilename()).toBe('role-assigner.json');
    const file = await download.path();

    await page.goto('/admin/roles');
    await page.getByRole('button', { name: 'Import role' }).click();
    const dialog = page.getByRole('dialog', { name: 'Import a role' });
    await dialog.getByLabel('Role file').setInputFiles({
      name: 'role-assigner.json',
      mimeType: 'application/json',
      buffer: await readFile(file),
    });
    await expect(dialog).toContainText('Role assigner: 4 permissions, 0 field rules.');
    await expect(dialog).toContainText('Nothing changes');
    await expectNoA11yViolations(page);
    await screenshot(page, 'en-role-import');
    await dialog.getByRole('combobox', { name: 'What to do' }).click();
    await page.getByRole('option', { name: 'Create a new role' }).click();
    await expect(dialog.getByLabel('Key')).toHaveValue('assigner_copy');
    await dialog.getByRole('button', { name: 'Import', exact: true }).click();
    await expect(heading(page)).toHaveText('Copy of Role assigner');

    const original = api.admin.roles.find((r) => r.key === 'assigner')!;
    const copy = api.admin.roles.find((r) => r.key === 'assigner_copy')!;
    expect(copy.grants).toEqual(original.grants);
    expect(copy.fields).toEqual(original.fields);
  });

  test('compare two roles: differences only', async ({ page, api }) => {
    giveSalmaSalesViewer(api);
    api.actAs('admin');
    await page.goto('/admin/roles');
    await page.getByRole('link', { name: 'Compare' }).click();
    await expect(heading(page)).toHaveText('Compare roles');
    await page.getByRole('combobox', { name: 'First role' }).click();
    await page.getByRole('option', { name: 'Role assigner' }).click();
    await page.getByRole('combobox', { name: 'Second role' }).click();
    await page.getByRole('option', { name: 'Sales viewer' }).click();
    await expect(page.getByRole('status').filter({ hasText: 'differences' })).toBeVisible();
    await expect(page.getByRole('cell', { name: /core\.role\.assign/ })).toBeVisible();
    // Both grant "View users" the same way: hidden while "Differences only" is on.
    await expect(page.getByRole('cell', { name: /core\.user\.read/ })).toHaveCount(0);
    await page.getByRole('checkbox', { name: 'Differences only' }).uncheck();
    await expect(page.getByRole('cell', { name: /core\.user\.read/ })).toBeVisible();
    await expectNoA11yViolations(page);
    await screenshot(page, 'en-role-compare');
  });
});

test.describe('AC: a high-risk grant waits for a second admin', () => {
  test('ticked by one admin, approved by another', async ({ page, api }) => {
    test.skip(isPhone(), 'Matrix editing is covered on larger screens');
    api.admin.addSecondAdmin();
    api.actAs('admin');
    await page.goto('/admin/approvals');
    await expect(heading(page)).toHaveText('Access approvals');
    await expect(page.getByText('2 people can approve')).toBeVisible();
    const setting = page.getByRole('checkbox', {
      name: 'High-risk grants need a second administrator',
    });
    await setting.click();
    await expect(setting).toBeChecked();
    await expect(page.getByText('Nothing is waiting for approval')).toBeVisible();
    expect(api.admin.highRiskApproval).toBe(true);

    await page.goto('/admin/roles');
    await page.getByRole('link', { name: 'Role assigner' }).click();
    await page.getByRole('checkbox', { name: 'Delete roles (high risk)' }).check();
    await saveBar(page).getByRole('button', { name: 'Save' }).click();
    await expect(page.getByText('Sent for approval')).toBeVisible();
    await expect(saveBar(page)).toBeHidden();
    const assigner = () => api.admin.roles.find((r) => r.key === 'assigner')!;
    expect(assigner().grants.map((g) => g.key)).not.toContain('core.role.delete');

    await page.goto('/admin/approvals');
    const card = page.getByRole('listitem').filter({ hasText: 'Role permissions: Role assigner' });
    await expect(card).toContainText('core.role.delete');
    await expect(card).toContainText('another administrator must decide it');
    await expect(card.getByRole('button', { name: 'Approve' })).toHaveCount(0);
    await expectNoA11yViolations(page);
    await screenshot(page, 'en-approvals-pending');

    // The second administrator approves.
    api.actAs('rafi');
    await page.reload();
    await card.getByRole('button', { name: 'Approve' }).click();
    await expect(page.getByText('Approved and applied')).toBeVisible();
    expect(assigner().grants.map((g) => g.key)).toContain('core.role.delete');
    expect(api.admin.changes[0]).toMatchObject({ status: 'applied' });
  });

  test('reject asks for a reason', async ({ page, api }) => {
    api.admin.addSecondAdmin();
    api.admin.highRiskApproval = true;
    api.admin.changes.push({
      id: '0190f5a2-0000-7000-8000-0000000000e1',
      kind: 'role_permissions',
      status: 'pending',
      roleId: api.admin.roles.find((r) => r.key === 'assigner')!.id,
      grants: [],
      requestedBy: api.admin.users.find((u) => u.username === 'admin')!.id,
      decidedBy: null,
      note: null,
      highRiskKeys: ['core.role.delete'],
      changes: [],
    });
    api.actAs('rafi');
    await page.goto('/admin/approvals');
    await page.getByRole('button', { name: 'Reject' }).click();
    const dialog = page.getByRole('dialog', { name: 'Reject this change?' });
    await dialog.getByRole('button', { name: 'Reject' }).click();
    await expect(dialog.getByText('Give a reason.')).toBeVisible();
    await dialog.getByLabel('Reason').fill('Too wide for this team');
    await dialog.getByRole('button', { name: 'Reject' }).click();
    await expect(page.getByText('Nothing is waiting for approval')).toBeVisible();
    expect(api.admin.changes[0]).toMatchObject({
      status: 'rejected',
      note: 'Too wide for this team',
    });
  });
});

test.describe('restrictions and branches', () => {
  test('a time window on a permission, set from the matrix with the keyboard', async ({
    page,
    api,
  }) => {
    test.skip(isPhone(), 'Matrix editing is covered on larger screens');
    api.actAs('admin');
    await page.goto('/admin/roles');
    await page.getByRole('link', { name: 'Role assigner' }).click();
    await page.getByRole('button', { name: /Restrictions of View users$/ }).focus();
    await page.keyboard.press('Enter');
    const dialog = page.getByRole('dialog', { name: 'Restrictions: View users' });
    await expect(dialog).toContainText('take effect only when the rules engine is enabled');
    await dialog.getByRole('checkbox', { name: 'Only during these hours' }).check();
    await dialog.getByLabel('From').fill('09:00');
    await dialog.getByLabel('To').fill('18:00');
    await dialog.getByRole('checkbox', { name: 'Fri' }).check();
    await expectNoA11yViolations(page);
    await screenshot(page, 'en-role-restrictions');
    await dialog.getByRole('button', { name: 'Apply' }).click();
    await expect(page.getByRole('button', { name: /Restrictions of View users$/ })).toContainText(
      'restricted',
    );
    await saveBar(page).getByRole('button', { name: 'Save' }).click();
    await expect(saveBar(page)).toBeHidden();
    const grant = api.admin.roles
      .find((r) => r.key === 'assigner')!
      .grants.find((g) => g.key === 'core.user.read');
    expect(grant?.timeWindow).toEqual({ hours: { from: '09:00', to: '18:00' }, weekdays: [5] });
  });

  test('branch access: only the Dhaka office in Nexus Developers', async ({ page, api }) => {
    api.actAs('admin');
    await page.goto(`/admin/users/${SALMA_ID}`);
    await page.getByRole('tab', { name: 'Companies' }).click();
    await page.getByRole('checkbox', { name: `All branches of ${DEVELOPERS.name}` }).uncheck();
    await page.getByRole('checkbox', { name: 'Chattogram office' }).uncheck();
    await saveBar(page).getByRole('button', { name: 'Save' }).click();
    await expect(saveBar(page)).toBeHidden();
    const salma = api.admin.users.find((u) => u.id === SALMA_ID)!;
    expect(salma.branches?.[DEVELOPERS.id]).toEqual([BRANCHES[DEVELOPERS.id]![0]!.id]);
    await expectNoA11yViolations(page);
  });

  test('assignments and delegation tabs explain what isn’t available yet', async ({
    page,
    api,
  }) => {
    api.actAs('admin');
    await page.goto(`/admin/users/${SALMA_ID}`);
    await page.getByRole('tab', { name: 'Assignments' }).click();
    await expect(page.getByText('Available when the module is installed.').first()).toBeVisible();
    await page.getByRole('tab', { name: 'Delegation' }).click();
    await expect(page.getByText('No delegations.')).toBeVisible();
    await expect(page.getByRole('heading', { name: /Delegate Salma Begum/ })).toBeVisible();
    await expectNoA11yViolations(page);
  });
});

test.describe('Bangla and phone', () => {
  test('Bangla: approvals and view-as are complete and accessible', async ({
    page,
    api,
    context,
    baseURL,
  }) => {
    giveSalmaSalesViewer(api);
    api.actAs('admin');
    await context.addCookies([{ name: 'nexus_locale', value: 'bn', url: baseURL ?? '' }]);
    await page.goto('/admin/approvals');
    await expect(heading(page)).toHaveText('অ্যাক্সেস অনুমোদন');
    await expectNoA11yViolations(page);
    await screenshot(page, 'bn-approvals');
    await page.goto(`/admin/users/${SALMA_ID}`);
    await page.getByRole('button', { name: 'এই ব্যবহারকারী হিসেবে দেখুন' }).click();
    await page
      .getByRole('dialog')
      .getByRole('button', { name: 'এই ব্যবহারকারী হিসেবে দেখুন' })
      .click();
    await expect(page.getByText('Salma Begum হিসেবে দেখছেন।')).toBeVisible();
    await expectNoA11yViolations(page);
    await screenshot(page, 'bn-view-as-home');
  });

  test('phone: approvals and compare never scroll sideways', async ({ page, api }) => {
    test.skip(!isPhone(), 'Phone layout');
    api.actAs('admin');
    for (const url of ['/admin/approvals', '/admin/roles/compare']) {
      await page.goto(url);
      await expect(heading(page)).toBeVisible();
      const overflow = await page.evaluate(
        () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
      );
      expect(overflow).toBeLessThanOrEqual(0);
    }
    await screenshot(page, 'en-approvals');
  });
});
