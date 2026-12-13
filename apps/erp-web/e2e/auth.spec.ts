// P1-02 web side: sign in, forced password change, expired session, sign out — keyboard,
// EN/BN, axe. The API is mocked (e2e/mock-api.ts, same shapes as erp-api); the real API's
// rules (lockout, expiry, CSRF) are tested in apps/erp-api/test/api/auth.test.ts.
import type { Page } from '@playwright/test';

import { E2E_LOCKED_USER, E2E_PASSWORD, E2E_TEMP_PASSWORD } from './mock-api';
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

test.use({ locale: 'en-US', signedIn: false });

// These flows receive error answers on purpose, and land on menu pages that aren't built
// yet (404); Chromium logs each one.
test.beforeEach(({ page }) => {
  allowConsoleError(page, AUTH_ERROR_LOAD);
  allowConsoleError(page, NOT_FOUND_LOAD);
});

const isPhone = () => test.info().project.name === 'phone';
const username = (page: Page) => page.getByLabel('Username or e-mail');
const password = (page: Page) => page.getByLabel('Password', { exact: true });
/** The form's message (Next's route announcer is also role="alert", outside <main>). */
const formAlert = (page: Page) => page.getByRole('main').getByRole('alert');

async function signIn(page: Page, user: string, pass: string) {
  await username(page).fill(user);
  await password(page).fill(pass);
  await page.getByRole('button', { name: 'Sign in' }).click();
}

test.describe('sign in', () => {
  test('a page without a session redirects to sign-in, and back there afterwards', async ({
    page,
  }) => {
    await page.goto('/real-estate/units?tab=open');
    await expect(page).toHaveURL(/\/login\?next=%2Freal-estate%2Funits%3Ftab%3Dopen$/);
    await expect(heading(page)).toHaveText('Sign in');
    await expect(username(page)).toBeFocused();
    await expectNoA11yViolations(page);
    await screenshot(page, 'en-login');

    await signIn(page, 'salma', E2E_PASSWORD);
    await expect(page).toHaveURL(/\/real-estate\/units\?tab=open$/);
  });

  test('keyboard only: type, Tab, Enter → the shell, with the real user and company', async ({
    page,
  }) => {
    test.skip(isPhone(), 'Phones have no physical keyboard');
    await page.goto('/login');
    await expect(username(page)).toBeFocused();
    await page.keyboard.type('salma');
    await page.keyboard.press('Tab');
    await page.keyboard.type(E2E_PASSWORD);
    await page.keyboard.press('Enter');
    await expect(page).toHaveURL(/\/$/);
    await ready(page);
    await expect(page.getByRole('button', { name: 'Account: Salma Begum' })).toBeVisible();
    await expect(page.getByTestId('current-company')).toHaveText(
      'Current company: Nexus Developers Ltd.',
    );
  });

  test('a wrong password is explained inline; the password is cleared and focused', async ({
    page,
  }) => {
    await page.goto('/login');
    await signIn(page, 'salma', 'wrong-password');
    await expect(formAlert(page)).toHaveText('The username or password is incorrect.');
    await expect(password(page)).toHaveValue('');
    await expect(password(page)).toBeFocused();
    await expect(page).toHaveURL(/\/login$/);
  });

  test('a locked account says when to try again', async ({ page }) => {
    await page.goto('/login');
    await signIn(page, E2E_LOCKED_USER, 'anything-at-all');
    await expect(formAlert(page)).toHaveText('Too many failed attempts. Try again in 14 minutes.');
  });

  test('empty fields are caught before calling the server', async ({ page, api }) => {
    await page.goto('/login');
    await page.getByRole('button', { name: 'Sign in' }).click();
    await expect(formAlert(page)).toHaveText('Enter your username and password.');
    expect(api.calls.filter((c) => c === 'POST /auth/login')).toEqual([]);
  });

  test('the password can be shown and hidden', async ({ page }) => {
    await page.goto('/login');
    await password(page).fill('Secret-pass-1');
    await expect(password(page)).toHaveAttribute('type', 'password');
    await page.getByRole('button', { name: 'Show password' }).click();
    await expect(password(page)).toHaveAttribute('type', 'text');
  });

  test('"next" never leads to another site', async ({ page }) => {
    await page.goto('/login?next=//evil.test/steal');
    await signIn(page, 'salma', E2E_PASSWORD);
    await expect(page).toHaveURL(/^http:\/\/127\.0\.0\.1:3100\/$/);
  });

  test('Bangla sign-in page is complete and accessible', async ({ page, context, baseURL }) => {
    await context.addCookies([{ name: 'nexus_locale', value: 'bn', url: baseURL ?? '' }]);
    await page.goto('/login');
    await expect(heading(page)).toHaveText('সাইন ইন');
    await expect(page.getByLabel('ইউজারনেম বা ই-মেইল')).toBeVisible();
    await expectNoA11yViolations(page);
    await screenshot(page, 'bn-login');
  });
});

test.describe('forced password change', () => {
  test('a temporary password leads to the change form; afterwards the app opens', async ({
    page,
  }) => {
    // Return to a built page: an unbuilt one is a full page load, which would drop the toast.
    await page.goto('/login?next=%2Faccess-denied');
    await signIn(page, 'salma', E2E_TEMP_PASSWORD);
    await expect(page).toHaveURL(/\/change-password\?next=%2Faccess-denied$/);
    await expect(heading(page)).toHaveText('Change your password');
    await expect(page.getByText('For your security, choose a new password')).toBeVisible();
    await expectNoA11yViolations(page);
    await screenshot(page, 'en-change-password');

    const current = page.getByLabel('Current password');
    const next = page.getByLabel('New password', { exact: true });
    const confirm = page.getByLabel('Confirm new password');
    await current.fill(E2E_TEMP_PASSWORD);
    await next.fill('New-password-123');
    await confirm.fill('New-password-124');
    await page.getByRole('button', { name: 'Change password' }).click();
    await expect(page.getByText("The two new passwords don't match.")).toBeVisible();
    await expect(confirm).toBeFocused();

    await confirm.fill('New-password-123');
    await page.getByRole('button', { name: 'Change password' }).click();
    await expect(
      page.getByText('Password changed. Other devices have been signed out.'),
    ).toBeVisible();
    await expect(page).toHaveURL(/\/access-denied$/);
  });

  test('the server rejecting the current password marks that field', async ({ page }) => {
    await page.goto('/login');
    await signIn(page, 'salma', E2E_TEMP_PASSWORD);
    await expect(heading(page)).toHaveText('Change your password');
    await page.getByLabel('Current password').fill('not-the-current-one');
    await page.getByLabel('New password', { exact: true }).fill('New-password-123');
    await page.getByLabel('Confirm new password').fill('New-password-123');
    await page.getByRole('button', { name: 'Change password' }).click();
    await expect(page.getByText('The current password is incorrect.')).toBeVisible();
    await expect(page.getByLabel('Current password')).toHaveAttribute('aria-invalid', 'true');
  });
});

test.describe('signed in', () => {
  test.use({ signedIn: true });

  test('an expired session sends the user to sign in, with a notice', async ({ page, api }) => {
    api.sessionState = 'expired';
    await page.goto('/real-estate/bookings');
    await expect(page).toHaveURL(/\/login\?expired=1&next=%2Freal-estate%2Fbookings$/);
    await expect(page.getByRole('status').filter({ hasText: 'Your session ended' })).toBeVisible();
  });

  test('sign out from the account menu', async ({ page }) => {
    await page.goto('/');
    await ready(page);
    await page.getByRole('button', { name: 'Account: Salma Begum' }).click();
    const menu = page.getByRole('dialog', { name: 'Salma Begum' });
    await expect(menu.getByText('salma@demo.test')).toBeVisible();
    await expectNoA11yViolations(page);
    await menu.getByRole('button', { name: 'Sign out' }).click();
    await expect(page).toHaveURL(/\/login\?signedOut=1$/);
    await expect(page.getByText('You have signed out.')).toBeVisible();
    // The session cookie is gone: app pages redirect again.
    await page.goto('/');
    await expect(page).toHaveURL(/\/login$/);
  });

  test('a user who must change the password cannot use the app until they do', async ({
    page,
    api,
  }) => {
    api.me = (await import('../test/fixtures/me')).meFixture({ mustChangePassword: true });
    await page.goto('/real-estate/units');
    await expect(page).toHaveURL(/\/change-password\?next=%2Freal-estate%2Funits$/);
  });
});
