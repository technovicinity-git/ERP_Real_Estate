// AC (P1-04b): an admin creates a role and gives it to a user; that user then sees only the
// allowed menus, records and fields; the last Super Admin can't be removed; a separation-of-
// duties block stops a conflicting role. Plus axe, keyboard, EN/BN screenshots and phone layout.
// The API is mocked (e2e/mock-admin.ts applies the same rules as erp-api).
import type { Page } from '@playwright/test';

import { E2E_PASSWORD } from './mock-api';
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
  allowConsoleError(page, AUTH_ERROR_LOAD); // deliberate 4xx answers (SoD block, guards)
  allowConsoleError(page, /status of (409|422)/);
});

const isPhone = () => test.info().project.name === 'phone';
const saveBar = (page: Page) => page.getByRole('region', { name: 'Unsaved changes' });

async function signInAs(page: Page, username: string) {
  // The form focuses the username once it is interactive (hydrated).
  await expect(page.getByLabel('Username or e-mail')).toBeFocused();
  await page.getByLabel('Username or e-mail').fill(username);
  await page.getByLabel('Password', { exact: true }).fill(E2E_PASSWORD);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page).not.toHaveURL(/\/login/);
}

test.describe('the AC flow: role → user → limited access', () => {
  test.skip(
    isPhone,
    'The long admin flow runs on desktop and tablet; phone layout is checked below',
  );

  test('admin creates "Sales viewer", gives it to Salma; Salma sees only Users, with e-mails masked', async ({
    page,
    api,
  }) => {
    api.actAs('admin');
    await page.goto('/admin/roles');
    await ready(page);
    await expect(heading(page)).toHaveText('Roles & permissions');
    await expectNoA11yViolations(page);
    await screenshot(page, 'en-admin-roles');

    // Create the role.
    await page.getByRole('button', { name: 'New role' }).click();
    const dialog = page.getByRole('dialog', { name: 'New role' });
    await dialog.getByLabel('Name (English)').fill('Sales viewer');
    await expect(dialog.getByLabel('Key')).toHaveValue('sales_viewer');
    await dialog.getByRole('button', { name: 'Create role' }).click();
    await expect(page).toHaveURL(/\/admin\/roles\/[0-9a-f-]+$/);
    await expect(heading(page)).toHaveText('Sales viewer');

    // Permissions: view users (scope: this company).
    await page.getByRole('checkbox', { name: 'View users' }).check();
    await expect(saveBar(page)).toContainText('1 unsaved changes');
    await expect(page.getByRole('combobox', { name: 'Scope for users' })).toHaveText(
      'This company',
    );
    await expectNoA11yViolations(page);
    await screenshot(page, 'en-admin-role-matrix');
    // Menus: the Users menu.
    await page.getByRole('tab', { name: 'Menus & reports' }).click();
    await page.getByRole('checkbox', { name: /^Menu: Users/ }).check();
    await saveBar(page).getByRole('button', { name: 'Save' }).click();
    await expect(saveBar(page)).toBeHidden();
    expect(api.admin.roles.find((r) => r.key === 'sales_viewer')?.grants.map((g) => g.key)).toEqual(
      ['core.user.read', 'menu.admin.users'],
    );

    // Field access: e-mail masked.
    await page.getByRole('tab', { name: 'Field access' }).click();
    await page.getByRole('radio', { name: 'E-mail: Masked' }).check();
    await expectNoA11yViolations(page);
    await saveBar(page).getByRole('button', { name: 'Save' }).click();
    await expect(saveBar(page)).toBeHidden();
    expect(api.admin.roles.find((r) => r.key === 'sales_viewer')?.fields).toEqual([
      { entity: 'core.user', field: 'email', access: 'mask' },
    ]);

    // Give it to Salma.
    await page.goto('/admin/users');
    await page.getByRole('link', { name: 'Salma Begum' }).click();
    await expect(heading(page)).toHaveText('Salma Begum');
    await page.getByRole('tab', { name: 'Roles' }).click();
    await page.getByRole('combobox', { name: 'Role' }).click();
    await page.getByRole('option', { name: 'Sales viewer' }).click();
    await page.getByRole('button', { name: 'Give role' }).click();
    await expect(page.getByRole('cell', { name: 'Sales viewer', exact: true })).toBeVisible();

    // Salma signs in: only the Users menu, e-mails masked, no "New user".
    await page.getByRole('button', { name: 'Account: System Administrator' }).click();
    await page.getByRole('button', { name: 'Sign out' }).click();
    await expect(page).toHaveURL(/\/login/);
    await signInAs(page, 'salma');
    await ready(page);
    if (hasRail(page)) {
      // Only the Administration group, with only Users; every other group is gone.
      const admin = page.getByRole('list', { name: 'Administration' });
      await expect(admin.getByRole('link')).toHaveText(['Users']);
      for (const group of ['Home', 'Real estate', 'Accounting', 'CRM', 'Reports']) {
        await expect(page.getByRole('list', { name: group, exact: true })).toHaveCount(0);
      }
    }
    await page.goto('/admin/users');
    const table = page.getByRole('table', { name: 'Users' });
    await expect(table.getByRole('row', { name: /System Administrator/ })).toContainText(
      '***********test',
    );
    await expect(table).not.toContainText('admin@demo.test');
    await expect(page.getByRole('button', { name: 'New user' })).toHaveCount(0);
    await expectNoA11yViolations(page);
    await screenshot(page, 'en-admin-users-limited');
  });
});

test.describe('guards', () => {
  test('the last active Super Admin can’t be removed (by another administrator)', async ({
    page,
    api,
  }) => {
    api.actAs('karim'); // holds "Role assigner": may view users and give or remove roles
    await page.goto('/admin/users');
    await page.getByRole('link', { name: 'System Administrator' }).click();
    await page.getByRole('tab', { name: 'Roles' }).click();
    await page.getByRole('button', { name: 'Remove role Super Admin' }).click();
    await expect(
      page.getByRole('alert').filter({ hasText: 'last active Super Admin' }),
    ).toBeVisible();
    await expect(
      page.getByRole('cell', { name: 'Super Admin Super Admin', exact: true }),
    ).toBeVisible();
  });

  test('a separation-of-duties block stops a role that would hold both permissions', async ({
    page,
    api,
  }) => {
    test.skip(isPhone(), 'Matrix editing is covered on larger screens');
    api.actAs('admin');
    await page.goto('/admin/sod');
    await expect(heading(page)).toHaveText('Separation of duties');
    await page.getByRole('button', { name: 'New rule' }).click();
    const dialog = page.getByRole('dialog', { name: 'New rule' });
    await dialog.getByLabel('Name').fill('Create users vs assign roles');
    await dialog.getByLabel('First permission').fill('core.user.create');
    await dialog.getByLabel('Second permission').fill('core.role.assign');
    await dialog.getByRole('button', { name: 'Create rule' }).click();
    await expect(
      page.getByRole('cell', { name: 'Create users vs assign roles', exact: true }),
    ).toBeVisible();
    await expectNoA11yViolations(page);

    // "Role assigner" already assigns roles; adding "Create users" must be refused.
    await page.goto('/admin/roles');
    await page.getByRole('link', { name: 'Role assigner' }).click();
    await page.getByRole('checkbox', { name: 'Create users' }).check();
    await saveBar(page).getByRole('button', { name: 'Save' }).click();
    const alert = page.getByRole('alert').filter({ hasText: 'conflicting permissions' });
    await expect(alert).toContainText('core.role.assign + core.user.create');
    await expect(saveBar(page)).toBeVisible(); // nothing was saved
    expect(
      api.admin.roles.find((r) => r.key === 'assigner')?.grants.map((g) => g.key),
    ).not.toContain('core.user.create');
  });

  test('Super Admin is read-only, with the reason shown', async ({ page, api }) => {
    api.actAs('admin');
    await page.goto('/admin/roles');
    await page.getByRole('link', { name: 'Super Admin' }).click();
    await expect(page.getByText('Super Admin is a system role')).toBeVisible();
    await expect(page.getByRole('checkbox', { name: 'View users' })).toBeDisabled();
  });

  test('a user without the permission gets the access-denied page', async ({ page }) => {
    // The default signed-in fixture user holds menu keys only — no core.role.read.
    await page.goto('/admin/roles');
    await expect(heading(page)).toHaveText('You don’t have access to this');
  });
});

test.describe('screens', () => {
  test('effective permissions explain where each permission comes from', async ({ page, api }) => {
    api.actAs('admin');
    await page.goto('/admin/users');
    await page.getByRole('link', { name: 'Karim Ahmed' }).click();
    await page.getByRole('tab', { name: 'Effective permissions' }).click();
    await expect(page.getByText('from role Role assigner').first()).toBeVisible();
    await expectNoA11yViolations(page);
    await screenshot(page, 'en-admin-effective');
  });

  test('keyboard only: tick a permission with Space, save with Enter', async ({ page, api }) => {
    test.skip(isPhone(), 'Phones have no physical keyboard');
    api.actAs('admin');
    await page.goto('/admin/roles');
    await page.getByRole('link', { name: 'Role assigner' }).focus();
    await page.keyboard.press('Enter');
    await expect(heading(page)).toHaveText('Role assigner');
    await page.getByRole('checkbox', { name: 'View units' }).focus();
    await page.keyboard.press('Space');
    await expect(saveBar(page)).toBeVisible();
    await saveBar(page).getByRole('button', { name: 'Save' }).focus();
    await page.keyboard.press('Enter');
    await expect(saveBar(page)).toBeHidden();
    expect(api.admin.roles.find((r) => r.key === 'assigner')?.grants.map((g) => g.key)).toContain(
      're.unit.read',
    );
  });

  test('Bangla: users and the role editor are complete and accessible', async ({
    page,
    api,
    context,
    baseURL,
  }) => {
    api.actAs('admin');
    await context.addCookies([{ name: 'nexus_locale', value: 'bn', url: baseURL ?? '' }]);
    await page.goto('/admin/users');
    await expect(heading(page)).toHaveText('ব্যবহারকারী');
    await expectNoA11yViolations(page);
    await screenshot(page, 'bn-admin-users');
    await page.goto('/admin/roles');
    await page.getByRole('link', { name: 'রোল প্রদানকারী' }).click();
    await expect(page.getByRole('tab', { name: 'অনুমতি' })).toBeVisible();
    await expectNoA11yViolations(page);
    await screenshot(page, 'bn-admin-role-matrix');
  });

  test('phone: the matrix scrolls inside its card; the page never scrolls sideways', async ({
    page,
    api,
  }) => {
    test.skip(!isPhone(), 'Phone layout');
    api.actAs('admin');
    await page.goto('/admin/roles');
    await page.getByRole('link', { name: 'Role assigner' }).click();
    await expect(page.getByRole('checkbox', { name: 'View users' })).toBeVisible();
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    expect(overflow).toBeLessThanOrEqual(0);
    await screenshot(page, 'en-admin-role-matrix');
  });
});
