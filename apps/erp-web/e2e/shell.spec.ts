// AC (P0-11): the app shell — switch company and language — plus the menu from metadata,
// the collapsible rail, the phone drawer, keyboard use and axe (docs/14 §3, §12–13).
import type { Page } from '@playwright/test';

import {
  allowConsoleError,
  expect,
  expectNoA11yViolations,
  hasRail,
  heading,
  NOT_FOUND_LOAD,
  screenshot,
  test,
} from './support';

const DEVELOPERS = 'Nexus Developers Ltd.';
const PROPERTIES = 'Nexus Properties Ltd.';

test.use({ locale: 'en-US' });

const companySwitcher = (page: Page, label = 'Company') =>
  page.getByRole('combobox', { name: new RegExp(`^${label} `) });
const currentCompany = (page: Page) => page.getByTestId('current-company');
const nav = (page: Page, name = 'Main navigation') => page.getByRole('navigation', { name });

/** Shows the navigation: the rail is always there on wide screens, else open the drawer. */
async function showNav(page: Page, openLabel = 'Open menu') {
  if (!hasRail(page)) await page.getByRole('button', { name: openLabel }).click();
}

test.describe('company switch', () => {
  test('switches company; the tab remembers it, a new tab starts at the default', async ({
    page,
    context,
  }) => {
    await page.goto('/');
    await expect(companySwitcher(page)).toHaveText(DEVELOPERS);
    await expect(currentCompany(page)).toHaveText(`Current company: ${DEVELOPERS}`);

    if (test.info().project.name === 'phone') {
      await companySwitcher(page).click();
      await page.getByRole('option', { name: PROPERTIES }).click();
    } else {
      // Keyboard: open, move to the next company, choose it.
      await companySwitcher(page).focus();
      await page.keyboard.press('Enter');
      await expect(page.getByRole('option', { name: DEVELOPERS })).toBeFocused();
      await page.keyboard.press('ArrowDown');
      await expect(page.getByRole('option', { name: PROPERTIES })).toBeFocused();
      await page.keyboard.press('Enter');
      await expect(companySwitcher(page)).toBeFocused();
    }

    await expect(companySwitcher(page)).toHaveText(PROPERTIES);
    await expect(currentCompany(page)).toHaveText(`Current company: ${PROPERTIES}`);
    await expect(page.getByText(`Switched to ${PROPERTIES}`)).toBeVisible(); // toast
    await screenshot(page, 'en-company-switched');

    // This tab keeps its company across a reload (sessionStorage)…
    await page.reload();
    await expect(currentCompany(page)).toHaveText(`Current company: ${PROPERTIES}`);
    await expect(companySwitcher(page)).toHaveText(PROPERTIES);

    // …while another tab works in the user's default company.
    const other = await context.newPage();
    await other.goto('/');
    await expect(currentCompany(other)).toHaveText(`Current company: ${DEVELOPERS}`);
    await other.close();
  });
});

test.describe('language switch', () => {
  test('switches the whole shell to Bangla instantly and keeps it after a reload', async ({
    page,
  }) => {
    await page.goto('/');
    await page.getByRole('button', { name: 'Switch language to বাংলা' }).click();

    await expect(page.locator('html')).toHaveAttribute('lang', 'bn');
    await expect(companySwitcher(page, 'কোম্পানি')).toHaveText(DEVELOPERS);
    await expect(currentCompany(page)).toHaveText(`বর্তমান কোম্পানি: ${DEVELOPERS}`);
    await showNav(page, 'মেনু খুলুন');
    const bnNav = nav(page, 'প্রধান নেভিগেশন');
    await expect(bnNav.getByText('রিয়েল এস্টেট')).toBeVisible();
    await expect(bnNav.getByRole('link', { name: 'ইউনিট' })).toBeVisible();
    await screenshot(page, 'bn-shell');

    await page.reload();
    await expect(page.locator('html')).toHaveAttribute('lang', 'bn');
    await showNav(page, 'মেনু খুলুন');
    await expect(nav(page, 'প্রধান নেভিগেশন').getByRole('link', { name: 'ইউনিট' })).toBeVisible();
  });
});

test.describe('navigation', () => {
  test('menu from metadata: active item, and a screen not built yet shows 404 in the shell', async ({
    page,
  }) => {
    allowConsoleError(page, NOT_FOUND_LOAD);
    await page.goto('/');
    await showNav(page);
    const dashboard = nav(page)
      .getByRole('list', { name: 'Home' })
      .getByRole('link', { name: 'Dashboard' });
    await expect(dashboard).toHaveAttribute('aria-current', 'page');
    await screenshot(page, 'en-shell');

    await nav(page).getByRole('link', { name: 'Units' }).click();
    await expect(heading(page)).toHaveText('Page not found');
    await expect(page).toHaveURL(/\/real-estate\/units$/);
    // The shell stays: navigation and company switcher are still there.
    await expect(companySwitcher(page)).toBeVisible();
    await showNav(page);
    await expect(
      nav(page).getByRole('list', { name: 'Real estate' }).getByRole('link', { name: 'Units' }),
    ).toHaveAttribute('aria-current', 'page');
  });
});

test.describe('sidebar rail (≥ 1024px)', () => {
  test('collapses to icons and stays collapsed after a reload', async ({ page }) => {
    test.skip(!hasRail(page), 'The rail exists from 1024px');
    await page.goto('/');
    const sidebar = page.locator('aside [data-slot="sidebar"]');
    await expect(sidebar).toHaveAttribute('data-collapsed', 'auto');

    await page.getByRole('button', { name: 'Collapse sidebar' }).click();
    await expect(sidebar).toHaveAttribute('data-collapsed', 'true');
    // Labels remain the links' accessible names.
    await expect(nav(page).getByRole('link', { name: 'Units' })).toBeVisible();
    await expectNoA11yViolations(page);

    await page.reload();
    await expect(sidebar).toHaveAttribute('data-collapsed', 'true');
    await page.getByRole('button', { name: 'Expand sidebar' }).click();
    await expect(sidebar).toHaveAttribute('data-collapsed', 'auto');
  });
});

test.describe('navigation drawer (< 1024px)', () => {
  test('opens from the menu button, closes with Escape (focus returns) and on navigation', async ({
    page,
  }) => {
    test.skip(hasRail(page), 'Wide screens show the rail');
    allowConsoleError(page, NOT_FOUND_LOAD);
    await page.goto('/');
    const menuButton = page.getByRole('button', { name: 'Open menu' });
    await expect(menuButton).toHaveAttribute('aria-expanded', 'false');

    await menuButton.click();
    const drawer = page.getByRole('dialog', { name: 'Main navigation' });
    await expect(drawer).toBeVisible();
    await expect(
      drawer.getByRole('list', { name: 'Home' }).getByRole('link', { name: 'Dashboard' }),
    ).toHaveAttribute('aria-current', 'page');
    await expectNoA11yViolations(page);
    await screenshot(page, 'en-drawer');

    await page.keyboard.press('Escape');
    await expect(drawer).toBeHidden();
    await expect(menuButton).toBeFocused();

    await menuButton.click();
    await drawer.getByRole('link', { name: 'Bookings' }).click();
    // The bookings page exists (P5-07); this user lacks re.booking.read.
    await expect(heading(page)).toHaveText('You don’t have access to this');
    await expect(drawer).toBeHidden();
  });
});
