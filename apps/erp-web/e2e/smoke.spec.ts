// AC (P0-06): the app renders in EN and BN with a toggle. Also covers the docs/14 §13
// UX checklist: keyboard path, light/dark, axe (WCAG 2.2 AA), no console errors, and
// EN + BN screenshots per viewport.
import type { Page } from '@playwright/test';

import {
  allowConsoleError,
  expect,
  expectNoA11yViolations,
  heading,
  NOT_FOUND_LOAD,
  screenshot,
  test,
} from './support';

const EN = { title: 'Welcome to Nexus ERP', current: 'Current language: English' };
const BN = { title: 'Nexus ERP-তে স্বাগতম', current: 'বর্তমান ভাষা: বাংলা' };

// Chromium derives Accept-Language from the `locale` option, so set the locale (a header
// override would be replaced by it).
test.describe('English browser', () => {
  test.use({ locale: 'en-US' });

  test('renders English, switches to Bangla instantly without a reload, and remembers it', async ({
    page,
  }) => {
    await page.goto('/');
    await expect(page.locator('html')).toHaveAttribute('lang', 'en');
    await expect(heading(page)).toHaveText(EN.title);
    await expect(page.getByTestId('current-language')).toHaveText(EN.current);
    await screenshot(page, 'en-light');

    // Marker on window: survives a soft navigation, lost on a full reload.
    await page.evaluate(() => {
      (window as unknown as { __noReload: boolean }).__noReload = true;
    });

    await page.getByRole('button', { name: 'Switch language to বাংলা' }).click();

    // The toast first: it shows at once and lasts 4 s, while the server refresh below can
    // take longer than that on a busy machine.
    await expect(page.getByText('ভাষা পরিবর্তন করে বাংলা করা হয়েছে')).toBeVisible();
    await expect(page.locator('html')).toHaveAttribute('lang', 'bn');
    await expect(heading(page)).toHaveText(BN.title);
    await expect(page.getByTestId('current-language')).toHaveText(BN.current);
    expect(
      await page.evaluate(() => (window as unknown as { __noReload?: boolean }).__noReload),
    ).toBe(true);
    await expect(page.getByRole('button', { name: 'ভাষা পরিবর্তন করে English করুন' })).toBeVisible();
    await screenshot(page, 'bn-light');

    // The choice is remembered (cookie) — a fresh load stays Bangla despite the EN browser.
    await page.reload();
    await expect(heading(page)).toHaveText(BN.title);

    // …and switches back.
    await page.getByRole('button', { name: 'ভাষা পরিবর্তন করে English করুন' }).click();
    await expect(heading(page)).toHaveText(EN.title);
    await expect(page.locator('html')).toHaveAttribute('lang', 'en');
  });

  test('is fully usable with the keyboard', async ({ page, browserName }) => {
    test.skip(test.info().project.name === 'phone', 'Phones have no physical keyboard');
    expect(browserName).toBe('chromium');
    await page.goto('/');

    await page.keyboard.press('Tab');
    const skip = page.getByRole('link', { name: 'Skip to main content' });
    await expect(skip).toBeFocused();
    await expect(skip).toBeVisible(); // becomes visible on focus

    // The skip link jumps over the sidebar and topbar to the content…
    await page.keyboard.press('Enter');
    await expect(page.locator('main#main')).toBeFocused();

    // …and the topbar controls are right before it: the account menu, then the language switch.
    await page.keyboard.press('Shift+Tab');
    await expect(page.getByRole('button', { name: 'Account: Salma Begum' })).toBeFocused();
    await page.keyboard.press('Shift+Tab');
    const languageButton = page.getByRole('button', { name: 'Switch language to বাংলা' });
    await expect(languageButton).toBeFocused();
    await page.keyboard.press('Shift+Tab');
    await expect(page.getByRole('button', { name: 'Dark mode' })).toBeFocused();

    await page.keyboard.press('Tab');
    await expect(languageButton).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(heading(page)).toHaveText(BN.title);
  });

  test('toggles dark mode', async ({ page }) => {
    await page.goto('/');
    const toggle = page.getByRole('button', { name: 'Dark mode' });
    await expect(toggle).toHaveAttribute('aria-pressed', 'false');
    await toggle.click();
    await expect(page.locator('html')).toHaveClass(/\bdark\b/);
    await expect(toggle).toHaveAttribute('aria-pressed', 'true');
    await screenshot(page, 'en-dark');
    await toggle.click();
    await expect(page.locator('html')).not.toHaveClass(/\bdark\b/);
  });

  for (const theme of ['light', 'dark'] as const) {
    for (const lang of ['en', 'bn'] as const) {
      test(`has no WCAG 2.2 AA violations (${lang}, ${theme})`, async ({ page, context }) => {
        await context.addCookies([
          { name: 'nexus_locale', value: lang, url: 'http://127.0.0.1:3100' },
        ]);
        await page.emulateMedia({ colorScheme: theme });
        await page.goto('/');
        await expect(page.locator('html')).toHaveAttribute('lang', lang);
        if (theme === 'dark') await expect(page.locator('html')).toHaveClass(/\bdark\b/);
        if (lang === 'bn' && theme === 'dark') await screenshot(page, 'bn-dark');
        await expectNoA11yViolations(page);
      });
    }
  }

  test('shows a translated 404 page', async ({ page }) => {
    // Chromium reports the deliberate 404 document load itself; nothing else is allowed.
    allowConsoleError(page, NOT_FOUND_LOAD);
    const response = await page.goto('/no-such-page');
    expect(response?.status()).toBe(404);
    await expect(heading(page)).toHaveText('Page not found');
    await page.getByRole('link', { name: 'Go to the home page' }).click();
    await expect(heading(page)).toHaveText(EN.title);
  });
});

test.describe('Bangla browser', () => {
  test.use({ locale: 'bn-BD' });

  test('renders Bangla on the first visit, without a cookie', async ({ page }) => {
    await page.goto('/');
    await expect(page.locator('html')).toHaveAttribute('lang', 'bn');
    await expect(heading(page)).toHaveText(BN.title);
  });
});

// P0-10: display preferences come from the `nexus_prefs` cookie and are rendered by the
// server, so the first paint is already right (no flash, no hydration mismatch).
test.describe('display preferences', () => {
  const rowHeight = (page: Page) =>
    page.evaluate(() =>
      getComputedStyle(document.documentElement).getPropertyValue('--row-height').trim(),
    );

  test('renders compact density on first paint from the cookie', async ({
    page,
    context,
    baseURL,
  }) => {
    await context.addCookies([
      { name: 'nexus_prefs', value: 'density=compact&sidebar=0', url: baseURL ?? '' },
    ]);
    const response = await page.goto('/');
    // In the server HTML itself, not added later by script:
    expect(await response?.text()).toMatch(/<html[^>]*data-density="compact"/);
    await expect(page.locator('html')).toHaveAttribute('data-density', 'compact');
    expect(await rowHeight(page)).toBe('34px');
  });

  test('defaults to comfortable without a cookie, and ignores a bad one', async ({
    page,
    context,
    baseURL,
  }) => {
    await page.goto('/');
    await expect(page.locator('html')).toHaveAttribute('data-density', 'comfortable');
    expect(await rowHeight(page)).toBe('44px');

    await context.addCookies([
      { name: 'nexus_prefs', value: 'density=huge&sidebar=maybe', url: baseURL ?? '' },
    ]);
    await page.reload();
    await expect(page.locator('html')).toHaveAttribute('data-density', 'comfortable');
  });
});
