// P1-03 web side: two-step sign-in (code, recovery code, wrong code, pending session),
// password reset by e-mail code, and the Security page (turn on with QR + recovery codes,
// create new codes, turn off) — keyboard, EN/BN, axe. The API is mocked (e2e/mock-api.ts);
// the real rules are tested in apps/erp-api/test/api/{mfa,password-reset}.test.ts.
import type { Page } from '@playwright/test';

import {
  E2E_MFA_USER,
  E2E_NEW_CODES,
  E2E_PASSWORD,
  E2E_RECOVERY_CODE,
  E2E_RESET_CODE,
  E2E_TOTP,
} from './mock-api';
import {
  allowConsoleError,
  AUTH_ERROR_LOAD,
  expect,
  expectNoA11yViolations,
  heading,
  NOT_FOUND_LOAD,
  ready,
  screenshot,
  test,
} from './support';

test.use({ locale: 'en-US' });

test.beforeEach(({ page }) => {
  allowConsoleError(page, AUTH_ERROR_LOAD);
  allowConsoleError(page, NOT_FOUND_LOAD);
});

const isPhone = () => test.info().project.name === 'phone';
const formAlert = (page: Page) => page.getByRole('main').getByRole('alert');

async function signIn(page: Page, user: string, pass: string) {
  await page.getByLabel('Username or e-mail').fill(user);
  await page.getByLabel('Password', { exact: true }).fill(pass);
  await page.getByRole('button', { name: 'Sign in' }).click();
}

test.describe('two-step sign-in', () => {
  test.use({ signedIn: false });

  test('password → code step → a wrong code is explained → the right one opens the app', async ({
    page,
    api,
  }) => {
    await page.goto('/login?next=%2Faccess-denied');
    await signIn(page, E2E_MFA_USER, E2E_PASSWORD);
    await expect(page).toHaveURL(/\/login\/mfa\?next=%2Faccess-denied$/);
    await expect(heading(page)).toHaveText('Two-step verification');
    const code = page.getByLabel('Verification code');
    await expect(code).toBeFocused();
    await expect(code).toHaveAttribute('autocomplete', 'one-time-code');
    await expect(code).toHaveAttribute('inputmode', 'numeric');
    await expectNoA11yViolations(page);
    await screenshot(page, 'en-mfa');

    await code.fill('000000');
    await page.getByRole('button', { name: 'Verify' }).click();
    await expect(formAlert(page)).toContainText("That code didn't work");
    await expect(code).toHaveValue('');
    await expect(code).toBeFocused();

    await code.fill(E2E_TOTP);
    await page.keyboard.press('Enter');
    await expect(page).toHaveURL(/\/access-denied$/);
    expect(api.bodies['POST /auth/mfa/verify']).toEqual([{ code: '000000' }, { code: E2E_TOTP }]);
  });

  test('a short code is caught before calling the server', async ({ page, api }) => {
    await page.goto('/login');
    await signIn(page, E2E_MFA_USER, E2E_PASSWORD);
    await page.getByLabel('Verification code').fill('123');
    await page.getByRole('button', { name: 'Verify' }).click();
    // A malformed code is explained on the field itself (react-hook-form + Zod).
    await expect(page.getByText('Enter the 6-digit code.')).toBeVisible();
    await expect(page.getByLabel('Verification code')).toHaveAttribute('aria-invalid', 'true');
    await expect(page.getByLabel('Verification code')).toBeFocused();
    expect(api.calls.filter((c) => c === 'POST /auth/mfa/verify')).toEqual([]);
  });

  test('a recovery code works instead of the app', async ({ page, api }) => {
    await page.goto('/login');
    await signIn(page, E2E_MFA_USER, E2E_PASSWORD);
    await page.getByRole('button', { name: 'Use a recovery code instead' }).click();
    const field = page.getByLabel('Recovery code');
    await expect(field).toBeFocused();
    await field.fill(E2E_RECOVERY_CODE.toUpperCase());
    await page.getByRole('button', { name: 'Verify' }).click();
    await expect(page).toHaveURL(/\/$/);
    expect(api.bodies['POST /auth/mfa/verify']?.at(-1)).toEqual({
      recoveryCode: E2E_RECOVERY_CODE.toUpperCase(),
    });
  });

  test('an app page during the code step returns to the code step', async ({
    page,
    context,
    baseURL,
  }) => {
    await context.addCookies([{ name: 'nexus_session', value: 'e2e-pending', url: baseURL ?? '' }]);
    await page.goto('/access-denied');
    await expect(page).toHaveURL(/\/login\/mfa\?next=%2Faccess-denied$/);
    await expect(heading(page)).toHaveText('Two-step verification');
  });

  test('"Cancel and sign out" ends the pending step', async ({ page }) => {
    await page.goto('/login');
    await signIn(page, E2E_MFA_USER, E2E_PASSWORD);
    await page.getByRole('button', { name: 'Cancel and sign out' }).click();
    await expect(page).toHaveURL(/\/login$/);
  });

  test('Bangla code step is complete and accessible', async ({ page, context, baseURL }) => {
    await context.addCookies([{ name: 'nexus_locale', value: 'bn', url: baseURL ?? '' }]);
    await page.goto('/login');
    await page.getByLabel('ইউজারনেম বা ই-মেইল').fill(E2E_MFA_USER);
    await page.getByLabel('পাসওয়ার্ড', { exact: true }).fill(E2E_PASSWORD);
    await page.getByRole('button', { name: 'সাইন ইন' }).click();
    await expect(heading(page)).toHaveText('দুই-ধাপের যাচাই');
    await expect(page.getByLabel('যাচাই কোড')).toBeVisible();
    await expectNoA11yViolations(page);
    await screenshot(page, 'bn-mfa');
  });
});

test.describe('password reset', () => {
  test.use({ signedIn: false });

  test('forgot → e-mail → code + new password → sign-in with a notice', async ({ page, api }) => {
    await page.goto('/login');
    await page.getByRole('link', { name: 'Forgot password?' }).click();
    await expect(page).toHaveURL(/\/forgot-password$/);
    await expect(heading(page)).toHaveText('Reset your password');
    const email = page.getByLabel('E-mail address');
    await expect(email).toBeFocused();
    await expectNoA11yViolations(page);
    await screenshot(page, 'en-forgot');

    await email.fill('not-an-email');
    await page.getByRole('button', { name: 'Send code' }).click();
    await expect(page.getByText('Enter a valid e-mail address.')).toBeVisible();
    expect(api.calls.filter((c) => c === 'POST /auth/password/forgot')).toEqual([]);

    await email.fill('Salma@Demo.test');
    await page.getByRole('button', { name: 'Send code' }).click();
    await expect(page.getByRole('status').filter({ hasText: "we've sent a code" })).toBeVisible();
    expect(api.bodies['POST /auth/password/forgot']).toEqual([{ email: 'salma@demo.test' }]);
    const code = page.getByLabel('Code from the e-mail');
    await expect(code).toBeFocused();
    await expect(page.getByRole('button', { name: 'Send a new code' })).toBeDisabled();
    await expectNoA11yViolations(page);
    await screenshot(page, 'en-reset');

    await code.fill('111111');
    await page.getByLabel('New password', { exact: true }).fill('New-password-123');
    await page.getByLabel('Confirm new password').fill('New-password-123');
    await page.getByRole('button', { name: 'Set new password' }).click();
    await expect(page.getByText('The code is incorrect or has expired.')).toBeVisible();
    await expect(code).toBeFocused();

    await code.fill(E2E_RESET_CODE);
    await page.getByRole('button', { name: 'Set new password' }).click();
    await expect(page).toHaveURL(/\/login\?reset=1$/);
    await expect(page.getByText('Your password was changed')).toBeVisible();
  });

  test('passwords that differ are caught before calling the server', async ({ page, api }) => {
    await page.goto('/forgot-password');
    await page.getByLabel('E-mail address').fill('salma@demo.test');
    await page.getByRole('button', { name: 'Send code' }).click();
    await page.getByLabel('Code from the e-mail').fill(E2E_RESET_CODE);
    await page.getByLabel('New password', { exact: true }).fill('New-password-123');
    await page.getByLabel('Confirm new password').fill('New-password-124');
    await page.getByRole('button', { name: 'Set new password' }).click();
    await expect(page.getByText("The two new passwords don't match.")).toBeVisible();
    expect(api.calls.filter((c) => c === 'POST /auth/password/reset')).toEqual([]);
  });

  test('Bangla reset page is complete and accessible', async ({ page, context, baseURL }) => {
    await context.addCookies([{ name: 'nexus_locale', value: 'bn', url: baseURL ?? '' }]);
    await page.goto('/forgot-password');
    await expect(heading(page)).toHaveText('পাসওয়ার্ড রিসেট করুন');
    await page.getByLabel('ই-মেইল ঠিকানা').fill('salma@demo.test');
    await page.getByRole('button', { name: 'কোড পাঠান' }).click();
    await expect(page.getByLabel('ই-মেইলের কোড')).toBeVisible();
    await expectNoA11yViolations(page);
    await screenshot(page, 'bn-reset');
  });
});

test.describe('security page', () => {
  const mfaStatus = (page: Page) =>
    page.locator('[data-slot="status-badge"]').filter({ hasText: /^(On|Off)$/ });

  test('turn on: QR + key, wrong code, recovery codes shown once, then On', async ({
    page,
    api,
  }) => {
    await page.goto('/');
    await ready(page);
    await page.getByRole('button', { name: 'Account: Salma Begum' }).click();
    await page.getByRole('link', { name: 'Security' }).click();
    await expect(page).toHaveURL(/\/account\/security$/);
    await expect(heading(page)).toHaveText('Security');
    await expect(mfaStatus(page)).toHaveText('Off');
    await expectNoA11yViolations(page);
    await screenshot(page, 'en-security');

    await page.getByRole('button', { name: 'Turn on' }).click();
    const dialog = page.getByRole('dialog', { name: 'Turn on two-step verification' });
    await expect(
      dialog.getByRole('img', { name: 'QR code to add Nexus ERP to your authenticator app' }),
    ).toBeVisible();
    await expect(dialog.getByTestId('mfa-secret')).toHaveText(
      'JBSW Y3DP EHPK 3PXP JBSW Y3DP EHPK 3PXP',
    );
    await expectNoA11yViolations(page);
    await screenshot(page, 'en-security-setup');

    const code = dialog.getByLabel('Verification code');
    await code.fill('000000');
    await dialog.getByRole('button', { name: 'Turn on' }).click();
    await expect(dialog.getByText('That code didn')).toBeVisible();
    await code.fill(E2E_TOTP);
    await dialog.getByRole('button', { name: 'Turn on' }).click();

    const codesDialog = page.getByRole('dialog', { name: 'Save your recovery codes' });
    await expect(codesDialog.getByTestId('recovery-codes').getByRole('listitem')).toHaveText(
      E2E_NEW_CODES,
    );
    await expectNoA11yViolations(page);
    await screenshot(page, 'en-security-codes');
    // Shown once: Esc doesn't close it, Done needs the confirmation.
    await page.keyboard.press('Escape');
    await expect(codesDialog).toBeVisible();
    const done = codesDialog.getByRole('button', { name: 'Done' });
    await expect(done).toBeDisabled();
    await codesDialog.getByLabel('I have saved these codes').check();
    await done.click();
    await expect(codesDialog).toBeHidden();
    await expect(mfaStatus(page)).toHaveText('On');
    await expect(page.getByText('10 of 10 recovery codes left.')).toBeVisible();
    expect(api.bodies['POST /auth/mfa/enable']).toEqual([{ code: '000000' }, { code: E2E_TOTP }]);
  });

  test('create new recovery codes, then turn off (wrong password explained)', async ({
    page,
    api,
  }) => {
    api.me = {
      ...api.me,
      user: { ...api.me.user, mfaEnabled: true },
      mfa: { enabled: true, recoveryCodesRemaining: 2 },
    };
    await page.goto('/account/security');
    await expect(mfaStatus(page)).toHaveText('On');
    await expect(
      page.getByRole('status').filter({ hasText: 'Only 2 recovery codes left' }),
    ).toBeVisible();

    await page.getByRole('button', { name: 'Create new recovery codes' }).click();
    const regen = page.getByRole('dialog', { name: 'Create new recovery codes' });
    await expect(regen.getByLabel('Verification code')).toBeFocused();
    await regen.getByLabel('Verification code').fill(E2E_TOTP);
    await regen.getByRole('button', { name: 'Create codes' }).click();
    const codesDialog = page.getByRole('dialog', { name: 'Save your recovery codes' });
    await codesDialog.getByLabel('I have saved these codes').check();
    await codesDialog.getByRole('button', { name: 'Done' }).click();
    await expect(page.getByText('10 of 10 recovery codes left.')).toBeVisible();

    await page.getByRole('button', { name: 'Turn off' }).click();
    const off = page.getByRole('dialog', { name: 'Turn off two-step verification?' });
    await off.getByLabel('Your password').fill('wrong-password');
    await off.getByLabel('Code from the app, or a recovery code').fill(E2E_TOTP);
    await off.getByRole('button', { name: 'Turn off' }).click();
    await expect(off.getByText('The password is incorrect.')).toBeVisible();
    await expect(off.getByLabel('Your password')).toBeFocused();
    await expectNoA11yViolations(page);
    await off.getByLabel('Your password').fill(E2E_PASSWORD);
    await off.getByRole('button', { name: 'Turn off' }).click();
    await expect(off).toBeHidden();
    await expect(mfaStatus(page)).toHaveText('Off');
  });

  test('keyboard only: open setup, type the code, confirm', async ({ page }) => {
    test.skip(isPhone(), 'Phones have no physical keyboard');
    await page.goto('/account/security');
    await expect(mfaStatus(page)).toHaveText('Off');
    await page.getByRole('button', { name: 'Turn on' }).focus();
    await page.keyboard.press('Enter');
    const dialog = page.getByRole('dialog', { name: 'Turn on two-step verification' });
    await expect(dialog.getByTestId('mfa-secret')).toBeVisible();
    await dialog.getByLabel('Verification code').focus();
    await page.keyboard.type(E2E_TOTP);
    await page.keyboard.press('Enter');
    await expect(page.getByRole('dialog', { name: 'Save your recovery codes' })).toBeVisible();
    await page.getByLabel('I have saved these codes').focus();
    await page.keyboard.press('Space');
    await page.keyboard.press('Tab');
    await expect(page.getByRole('button', { name: 'Done' })).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(mfaStatus(page)).toHaveText('On');
  });

  test('Bangla security page and setup dialog are complete and accessible', async ({
    page,
    context,
    baseURL,
  }) => {
    await context.addCookies([{ name: 'nexus_locale', value: 'bn', url: baseURL ?? '' }]);
    await page.goto('/account/security');
    await expect(heading(page)).toHaveText('নিরাপত্তা');
    await page.getByRole('button', { name: 'চালু করুন' }).click();
    await expect(page.getByRole('dialog', { name: 'দুই-ধাপের যাচাই চালু করুন' })).toBeVisible();
    await expectNoA11yViolations(page);
    await screenshot(page, 'bn-security-setup');
  });
});
