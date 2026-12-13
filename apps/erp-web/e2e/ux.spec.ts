// AC (P0-12): shell UX — keyboard-only walkthrough of the command palette, favorites with
// Undo, recent, shortcuts sheet, notifications and sidebar shortcut; offline banner; access
// denied page; client branding; axe clean with every overlay open (docs/14 §3, §6, §8, §10).
import { brandTokens } from '@nexus/ui';
import type { Page } from '@playwright/test';

import {
  allowConsoleError,
  expect,
  expectNoA11yViolations,
  hasRail,
  heading,
  NOT_FOUND_LOAD,
  ready,
  screenshot,
  test,
} from './support';

test.use({ locale: 'en-US' });

const isPhone = () => test.info().project.name === 'phone';
const palette = (page: Page) => page.getByRole('dialog', { name: 'Command palette' });
const paletteInput = (page: Page) =>
  palette(page).getByRole('combobox', { name: 'Search pages and actions' });

/** Ctrl+K, type, Enter — the whole palette flow by keyboard. */
async function runCommand(page: Page, query: string) {
  await page.keyboard.press('Control+K');
  await expect(paletteInput(page)).toBeFocused();
  await page.keyboard.type(query);
  await page.keyboard.press('Enter');
  await expect(palette(page)).toBeHidden();
}

/** Opens the palette and checks the options of one group (auto-retrying), then closes it. */
async function expectPaletteGroup(page: Page, name: string, expected: string[]) {
  await page.keyboard.press('Control+K');
  await expect(paletteInput(page)).toBeFocused();
  const options = palette(page).getByRole('group', { name }).getByRole('option');
  if (expected.length > 0) await expect(options).toHaveText(expected);
  else await expect(options).toHaveCount(0);
  await page.keyboard.press('Escape');
  await expect(palette(page)).toBeHidden();
}

test.describe('keyboard only', () => {
  test.skip(isPhone, 'Phones have no physical keyboard');

  test('palette → page → recent; pin → favorites; unpin → Undo; ? sheet; bell; [ sidebar', async ({
    page,
  }) => {
    allowConsoleError(page, NOT_FOUND_LOAD); // menu pages not built yet are 404s
    await page.goto('/');
    await ready(page);

    // Palette: navigate to a page.
    await runCommand(page, 'units');
    await expect(page).toHaveURL(/\/real-estate\/units$/);
    await expect(heading(page)).toHaveText('Page not found');
    // Next loads an unknown URL as a full page (not a client navigation): wait until the
    // reloaded app is interactive again before using the keyboard.
    await ready(page);
    await expectPaletteGroup(page, 'Recent', ['Units', 'Dashboard']);

    // Pin it from the palette; it appears under Favorites.
    await runCommand(page, 'add this page to favorites');
    await expect(page.getByText('Added “Units” to favorites')).toBeVisible();
    await expectPaletteGroup(page, 'Favorites', ['Units']);
    if (hasRail(page)) {
      await expect(
        page.getByRole('list', { name: 'Favorites' }).getByRole('link', { name: 'Units' }),
      ).toBeVisible();
    }

    // Unpin, then reach Undo with the keyboard (Alt+T focuses the messages).
    await runCommand(page, 'remove this page from favorites');
    await expect(page.getByText('Removed “Units” from favorites')).toBeVisible();
    await expectPaletteGroup(page, 'Favorites', []);
    await page.keyboard.press('Alt+T');
    const undo = page.getByRole('button', { name: 'Undo' });
    for (let i = 0; i < 6 && !(await undo.evaluate((el) => el === document.activeElement)); i++) {
      await page.keyboard.press('Tab');
    }
    await expect(undo).toBeFocused();
    await page.keyboard.press('Enter');
    await expectPaletteGroup(page, 'Favorites', ['Units']);

    // "?" opens the shortcuts sheet; Esc closes it.
    await page.locator('main#main').focus();
    await page.keyboard.press('?');
    const sheet = page.getByRole('dialog', { name: 'Keyboard shortcuts' });
    await expect(sheet).toBeVisible();
    await expect(
      sheet.getByRole('row', { name: /Open or close the command palette/ }),
    ).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(sheet).toBeHidden();

    // Notifications: from the content, Shift+Tab back to the bell (account, language, theme, bell).
    await page.locator('main#main').focus();
    await page.keyboard.press('Shift+Tab');
    await page.keyboard.press('Shift+Tab');
    await page.keyboard.press('Shift+Tab');
    await page.keyboard.press('Shift+Tab');
    const bell = page.getByRole('button', { name: 'Notifications, 2 unread' });
    await expect(bell).toBeFocused();
    await page.keyboard.press('Enter');
    const panel = page.getByRole('dialog', { name: 'Notifications' });
    await expect(panel).toBeVisible();
    await panel.getByRole('button', { name: 'Mark all as read' }).focus();
    await page.keyboard.press('Enter');
    await page.keyboard.press('Escape');
    await expect(panel).toBeHidden();
    await expect(page.getByRole('button', { name: 'Notifications', exact: true })).toBeFocused();

    // "[" collapses the sidebar rail.
    if (hasRail(page)) {
      await page.locator('main#main').focus();
      await page.keyboard.press('[');
      await expect(page.locator('aside [data-slot="sidebar"]')).toHaveAttribute(
        'data-collapsed',
        'true',
      );
    }
  });

  test('shortcuts never fire while typing in a field', async ({ page }) => {
    await page.goto('/');
    await ready(page);
    await page.keyboard.press('Control+K');
    await page.keyboard.type('?[');
    await expect(paletteInput(page)).toHaveValue('?[');
    await expect(page.getByRole('dialog', { name: 'Keyboard shortcuts' })).toBeHidden();
    // Ctrl+K still works inside the field: it closes the palette.
    await page.keyboard.press('Control+K');
    await expect(palette(page)).toBeHidden();
  });
});

test.describe('axe with overlays open', () => {
  for (const lang of ['en', 'bn'] as const) {
    test(`palette, shortcuts, notifications are WCAG 2.2 AA clean (${lang})`, async ({
      page,
      context,
      baseURL,
    }) => {
      await context.addCookies([{ name: 'nexus_locale', value: lang, url: baseURL ?? '' }]);
      await page.goto('/');
      await ready(page);
      await expect(page.locator('html')).toHaveAttribute('lang', lang);

      await page.getByRole('button', { name: lang === 'en' ? 'Search…' : 'খুঁজুন…' }).click();
      await expect(
        palette(page).or(page.getByRole('dialog', { name: 'কমান্ড প্যালেট' })),
      ).toBeVisible();
      await expectNoA11yViolations(page);
      await screenshot(page, `${lang}-palette`);
      await page.keyboard.press('Escape');

      await page.getByRole('button', { name: /^(Notifications|নোটিফিকেশন)/ }).click();
      await expect(
        page.getByRole('dialog', { name: /^(Notifications|নোটিফিকেশন)$/ }),
      ).toBeVisible();
      await expectNoA11yViolations(page);
      await screenshot(page, `${lang}-notifications`);
      await page.keyboard.press('Escape');

      if (!isPhone()) {
        await page.locator('main#main').focus();
        await page.keyboard.press('?');
        await expect(
          page.getByRole('dialog', { name: /^(Keyboard shortcuts|কীবোর্ড শর্টকাট)$/ }),
        ).toBeVisible();
        await expectNoA11yViolations(page);
        await screenshot(page, `${lang}-shortcuts`);
      }
    });
  }
});

test.describe('offline', () => {
  test('shows a banner while offline, and "Back online" after reconnecting', async ({
    page,
    context,
  }) => {
    await page.goto('/');
    await ready(page);
    await context.setOffline(true);
    const banner = page.getByRole('status').filter({ hasText: 'You’re offline' });
    await expect(banner).toBeVisible();
    await expectNoA11yViolations(page);
    await screenshot(page, 'en-offline');
    await context.setOffline(false);
    await expect(banner).toBeHidden();
    await expect(page.getByText('Back online')).toBeVisible();
  });
});

test.describe('access denied', () => {
  test('explains, offers a way home, and is accessible', async ({ page }) => {
    await page.goto('/access-denied');
    await expect(heading(page)).toHaveText('You don’t have access to this');
    await expect(page.getByText('Contact your administrator')).toBeVisible();
    await expectNoA11yViolations(page);
    await page.getByRole('link', { name: 'Go to the home page' }).click();
    await expect(page).toHaveURL(/\/$/);
  });
});

test.describe('client branding', () => {
  test('logo and AA-adjusted brand colours are server-rendered (light and dark)', async ({
    page,
  }) => {
    const expected = brandTokens('#0e7490')!;
    const response = await page.goto('/');
    await ready(page);
    expect(await response?.text()).toContain('<style id="brand-tokens">');

    const home = page.getByRole('link', { name: 'Nexus Demo Developers' });
    await expect(home).toBeVisible();
    await expect(home.getByTestId('brand-logo')).toBeVisible();

    const primary = () =>
      page.evaluate(() =>
        getComputedStyle(document.documentElement).getPropertyValue('--primary').trim(),
      );
    expect(await primary()).toBe(expected.light.primary);
    await page.emulateMedia({ colorScheme: 'dark' });
    await page.reload();
    await ready(page);
    await expect(page.locator('html')).toHaveClass(/\bdark\b/);
    expect(await primary()).toBe(expected.dark.primary);
    await expectNoA11yViolations(page);
  });
});

test.describe('phone', () => {
  test.skip(() => !isPhone(), 'Phone layout');

  test('palette from the search button; the notifications panel fits the screen', async ({
    page,
  }) => {
    allowConsoleError(page, NOT_FOUND_LOAD);
    await page.goto('/');
    await ready(page);
    await page.getByRole('button', { name: 'Search…' }).click();
    await palette(page).getByRole('option', { name: 'Bookings' }).click();
    await expect(page).toHaveURL(/\/real-estate\/bookings$/);
    // An unbuilt page loads in full (404): wait until it is interactive before clicking.
    await ready(page);

    await page.getByRole('button', { name: /^Notifications/ }).click();
    const panel = page.getByRole('dialog', { name: 'Notifications' });
    await expect(panel).toBeVisible();
    const box = await panel.boundingBox();
    const width = page.viewportSize()!.width;
    expect(box!.x).toBeGreaterThanOrEqual(0);
    expect(box!.x + box!.width).toBeLessThanOrEqual(width);
  });
});
