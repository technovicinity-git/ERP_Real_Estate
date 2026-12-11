// Vendor console sign-in (P3-01): mandatory MFA enrolment on the first sign-in, the code step,
// the forced password change, the console shell, account security. API mocked (e2e/mock-api.ts).
import { E2E_CODES, E2E_PASSWORD, E2E_RECOVERY, E2E_TOTP, NEW_OWNER, STAFF } from './mock-api';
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

test.describe('signed out', () => {
  test.use({ signedIn: false });

  test('console pages need a session', async ({ page }) => {
    await page.goto('/security');
    await expect(page).toHaveURL(/\/login\?next=%2Fsecurity$/);
    await expect(heading(page)).toHaveText('Sign in');
  });

  test('first sign-in: set up two-step verification, save codes, change the password', async ({
    page,
    api,
  }) => {
    allowConsoleError(page, AUTH_ERROR_LOAD);
    await page.goto('/login');
    await page.getByLabel('Work e-mail').fill(NEW_OWNER);
    await page.getByLabel('Password', { exact: true }).fill('wrong-password');
    await page.getByRole('button', { name: 'Sign in' }).click();
    await expect(page.getByText('The e-mail or password is incorrect.')).toBeVisible();
    await expect(page.getByLabel('Password', { exact: true })).toBeFocused();
    await expectNoA11yViolations(page);
    await screenshot(page, 'login');

    await page.getByLabel('Password', { exact: true }).fill(E2E_PASSWORD);
    await page.getByRole('button', { name: 'Sign in' }).click();
    await expect(heading(page)).toHaveText('Set up two-step verification');
    await expect(page.getByTestId('mfa-secret')).toHaveText(
      'JBSW Y3DP EHPK 3PXP JBSW Y3DP EHPK 3PXP',
    );
    await expect(page.getByRole('img', { name: /QR code/ })).toBeVisible();
    await expectNoA11yViolations(page);
    await screenshot(page, 'enroll');

    await page.getByLabel('Verification code').fill('000000');
    await page.getByRole('button', { name: 'Turn on' }).click();
    await expect(page.getByText(/That code didn't work/)).toBeVisible();
    await page.getByLabel('Verification code').fill(E2E_TOTP);
    await page.getByRole('button', { name: 'Turn on' }).click();
    await expect(page.getByTestId('recovery-codes').getByRole('listitem')).toHaveCount(10);
    await expect(page.getByTestId('recovery-codes')).toContainText(E2E_CODES[0]!);
    const proceed = page.getByRole('button', { name: 'Continue' });
    await expect(proceed).toBeDisabled();
    await page.getByLabel('I have saved these codes').check();
    await expectNoA11yViolations(page);
    await proceed.click();

    await expect(heading(page)).toHaveText('Change your password');
    await page.getByLabel('Current password').fill(E2E_PASSWORD);
    await page.getByLabel('New password', { exact: true }).fill('A-much-better-password');
    await page.getByLabel('Confirm new password').fill('A-much-better-password');
    await page.getByRole('button', { name: 'Change password' }).click();
    await expect(heading(page)).toHaveText('Overview');
    await expect(page.getByText('Welcome, Nadia Rahman.')).toBeVisible();
    expect(api.bodies['POST /auth/mfa/enable']).toEqual([{ code: '000000' }, { code: E2E_TOTP }]);
  });

  test('later sign-ins: the code step, with a recovery code as the way out', async ({ page }) => {
    allowConsoleError(page, AUTH_ERROR_LOAD);
    await page.goto('/login?next=%2Fsecurity');
    await page.getByLabel('Work e-mail').fill(STAFF);
    await page.getByLabel('Password', { exact: true }).fill(E2E_PASSWORD);
    await page.getByRole('button', { name: 'Sign in' }).click();
    await expect(heading(page)).toHaveText('Two-step verification');
    await page.getByLabel('Verification code').fill('111111');
    await page.getByRole('button', { name: 'Verify' }).click();
    await expect(page.getByText(/That code didn't work/)).toBeVisible();
    await page.getByRole('button', { name: 'Use a recovery code instead' }).click();
    await page.getByLabel('Recovery code').fill(E2E_RECOVERY);
    await page.getByRole('button', { name: 'Verify' }).click();
    await expect(heading(page)).toHaveText('Security');
  });
});

test('the console: overview, role, account security, sign out (EN + BN)', async ({
  page,
  context,
  baseURL,
}) => {
  await page.goto('/');
  await ready(page);
  await expect(heading(page)).toHaveText('Overview');
  await expect(page.getByText('Support', { exact: true }).first()).toBeVisible();
  await expect(page.getByText(/Your role opens 4 areas/)).toBeVisible();
  await expectNoA11yViolations(page);
  await screenshot(page, 'overview');

  const menu = page.getByRole('button', { name: 'Open menu' });
  if (await menu.isVisible()) await menu.click();
  await page.getByRole('link', { name: 'Account security' }).click();
  await expect(heading(page)).toHaveText('Security');
  await expect(page.getByText('Required')).toBeVisible();
  await expect(page.getByRole('button', { name: /Turn off/ })).toHaveCount(0);
  await page.getByRole('button', { name: 'Create new recovery codes' }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel('Verification code').fill(E2E_TOTP);
  await dialog.getByRole('button', { name: 'Create codes' }).click();
  await expect(dialog.getByTestId('recovery-codes').getByRole('listitem')).toHaveCount(10);
  await dialog.getByLabel('I have saved these codes').check();
  await dialog.getByRole('button', { name: 'Done' }).click();
  await expect(dialog).toBeHidden();
  await expectNoA11yViolations(page);

  await context.addCookies([{ name: 'nexus_locale', value: 'bn', url: baseURL ?? '' }]);
  await page.goto('/');
  await ready(page);
  await expect(heading(page)).toHaveText('সারসংক্ষেপ');
  await expectNoA11yViolations(page);
  await screenshot(page, 'overview-bn');

  await page.getByRole('button', { name: /^অ্যাকাউন্ট: / }).click();
  await page.getByRole('button', { name: /সাইন আউট|সাইন-আউট/ }).click();
  await expect(page).toHaveURL(/\/login\?signedOut=1$/);
});
