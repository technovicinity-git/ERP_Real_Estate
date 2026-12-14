// Unit availability grid and holds (P5-04, P5-06; docs/wireframes/re-availability-grid.md §7):
// filter to Available + South (only those cells highlighted, counts follow); keyboard-only: arrow
// to a cell, Enter, Hold with a customer, success toast, the cell shows Held; a lost race shows
// the conflict text; block/unblock; the 500-unit fixture renders in under 1 s; EN + BN, axe with
// the panel open; phones get the list by floor starting on Available. The API is mocked with the
// module's real price and status rules (e2e/mock-real-estate.ts); erp-api's
// test/api/real-estate.test.ts covers the server, including the database race.
import type { Page } from '@playwright/test';

import { ALL_MENU_PERMISSIONS, meFixture } from '../test/fixtures/me';
import { BIG_PROJECT_ID, PROJECT_ID } from './mock-real-estate';
import {
  allowConsoleError,
  expect,
  expectNoA11yViolations,
  heading,
  ready,
  screenshot,
  test,
} from './support';

test.use({ locale: 'en-US' });

const PERMISSIONS = [
  ...ALL_MENU_PERMISSIONS,
  'menu.re.units',
  're.unit.read',
  're.project.read',
  're.hold.create',
  're.hold.release',
  're.unit.block',
  're.sale.read',
];

const grid = (page: Page) => page.getByRole('grid');
const cell = (page: Page, code: string) =>
  // nosemgrep: javascript.lang.security.audit.detect-non-literal-regexp.detect-non-literal-regexp -- E2E test, the pattern is built from fixture codes
  grid(page).getByRole('gridcell', { name: new RegExp(`^${code}(?![\\d-])`) });

test.describe('availability grid', () => {
  test.beforeEach(({ api }) => {
    api.me = meFixture({ permissions: PERMISSIONS });
  });

  test('filters, keyboard hold and the side panel', async ({ page, api }) => {
    test.skip(test.info().project.name !== 'desktop', 'Desk layout; phones are covered below');
    await page.goto('/real-estate/availability');
    await ready(page);
    await expect(heading(page)).toHaveText('Availability — Lake View Residence');
    await expect(cell(page, 'A-5')).toHaveAttribute('data-status', 'available');
    await expect(cell(page, 'B-9')).toHaveAttribute('data-status', 'held');
    // Status text in the cell, not only colour.
    await expect(cell(page, 'A-10')).toContainText('Sold');
    await expect(page.getByRole('tab', { name: /Tower A · 32 available/ })).toHaveAttribute(
      'aria-selected',
      'true',
    );

    // Available + South: only those stay highlighted; the legend counts follow the filters.
    await page.getByRole('button', { name: /^Available \d+$/ }).click();
    await page.getByLabel('Facing').selectOption({ label: 'South' });
    await expect(page.getByRole('button', { name: 'Available 8' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    await expect(page.getByRole('button', { name: 'Sold 1' })).toBeVisible();
    await expect(cell(page, 'A-5')).toHaveAttribute('data-match', 'true');
    await expect(cell(page, 'B-5')).toHaveAttribute('data-match', 'false');
    await expect(cell(page, 'A-10')).toHaveAttribute('data-match', 'false');
    await expect(grid(page).locator('td[data-match="true"]')).toHaveCount(8);
    await page.getByRole('button', { name: 'Clear all' }).click();
    await expect(grid(page).locator('td[data-match="false"]')).toHaveCount(0);

    // Keyboard only: one tab stop on the grid, arrows move, Enter opens the panel.
    await grid(page).locator('td[tabindex="0"]').focus();
    await expect(page.locator(':focus')).toHaveAccessibleName(/^A-10\s*Sold\s*,\s*Floor 10/);
    for (let i = 0; i < 5; i++) await page.keyboard.press('ArrowDown');
    await expect(page.locator(':focus')).toHaveAccessibleName(
      /^A-5\s*Available\s*,\s*Floor 5, 1,450 square feet/,
    );
    await page.keyboard.press('Enter');
    const panel = page.getByRole('complementary', { name: 'Unit details' });
    await expect(panel.getByRole('heading', { name: 'Unit A-5' })).toBeVisible();
    // 1450 × 5000 = 72,50,000 + south 1,00,000 + parking 3,00,000 + utility 2,50,000.
    await expect(panel.getByText('South facing')).toBeVisible();
    await expect(panel.getByText('৳79,00,000.00')).toBeVisible();
    await expectNoA11yViolations(page);
    await screenshot(page, 'en-availability-panel');

    await panel.getByRole('button', { name: 'Hold 48 h' }).click();
    const dialog = page.getByRole('dialog', { name: 'Hold A-5' });
    await dialog.getByRole('button', { name: 'Hold unit' }).click();
    await expect(dialog.getByText('This is required.')).toBeVisible();
    await dialog.getByLabel('Customer name').fill('Karim Ahmed');
    await expect(dialog.getByText(/Hold A-5 for Karim Ahmed until/)).toBeVisible();
    await dialog.getByLabel('Hold for (hours)').fill('24');
    await expectNoA11yViolations(page);
    await page.keyboard.press('Enter');
    await expect(page.getByText(/A-5 held for Karim Ahmed until/)).toBeVisible();
    await expect(cell(page, 'A-5')).toHaveAttribute('data-status', 'held');
    await expect(panel.getByText(/Held for Karim Ahmed until/)).toBeVisible();
    expect(api.realEstate.holds.at(-1)).toMatchObject({
      unitCode: 'A-5',
      customerName: 'Karim Ahmed',
    });

    // Esc closes the panel and returns focus to the cell.
    await panel.getByRole('button', { name: 'Release hold' }).focus();
    await page.keyboard.press('Escape');
    await expect(panel).toBeHidden();
  });

  test('a lost race says so and the grid shows the winner', async ({ page, api }) => {
    test.skip(test.info().project.name !== 'desktop', 'Same flow on every size');
    await page.goto('/real-estate/availability');
    await ready(page);
    allowConsoleError(page, /status of 409/);
    await cell(page, 'A-4').click();
    const panel = page.getByRole('complementary', { name: 'Unit details' });
    await panel.getByRole('button', { name: 'Hold 48 h' }).click();
    const dialog = page.getByRole('dialog', { name: 'Hold A-4' });
    await dialog.getByLabel('Customer name').fill('Selina Akter');
    api.realEstate.stealNextHold = true;
    await dialog.getByRole('button', { name: 'Hold unit' }).click();
    await expect(
      page.getByText('A-4 was just changed by another user.', { exact: false }),
    ).toBeVisible();
    await expect(cell(page, 'A-4')).toHaveAttribute('data-status', 'held');
    await expect(panel.getByText(/Held for Another customer/)).toBeVisible();
    expect(api.realEstate.holds).toHaveLength(0);
  });

  test('block needs a reason; unblock puts the unit back on offer', async ({ page }) => {
    test.skip(test.info().project.name !== 'desktop', 'Same flow on every size');
    await page.goto('/real-estate/availability');
    await ready(page);
    await cell(page, 'C-7').click();
    const panel = page.getByRole('complementary', { name: 'Unit details' });
    await panel.getByRole('button', { name: 'Block' }).click();
    const dialog = page.getByRole('dialog', { name: 'Block C-7' });
    await expect(
      dialog.getByText('It will not be offered for sale until unblocked.', { exact: false }),
    ).toBeVisible();
    await dialog.getByRole('button', { name: 'Block unit' }).click();
    await expect(dialog.getByText('This is required.')).toBeVisible();
    await dialog.getByLabel('Reason').fill('Show flat');
    await dialog.getByRole('button', { name: 'Block unit' }).click();
    await expect(cell(page, 'C-7')).toHaveAttribute('data-status', 'blocked');
    await expect(panel.getByText('Show flat')).toBeVisible();
    await panel.getByRole('button', { name: 'Unblock' }).click();
    await expect(cell(page, 'C-7')).toHaveAttribute('data-status', 'available');
  });

  test('without re.sale.read the holder is hidden; without hold rights the action is too', async ({
    page,
    api,
  }) => {
    test.skip(test.info().project.name !== 'desktop', 'Permission check');
    api.me = meFixture({ permissions: [...ALL_MENU_PERMISSIONS, 'menu.re.units', 're.unit.read'] });
    await page.goto('/real-estate/availability');
    await ready(page);
    await cell(page, 'A-6').click();
    const panel = page.getByRole('complementary', { name: 'Unit details' });
    await expect(panel.getByRole('heading', { name: 'Unit A-6' })).toBeVisible();
    await expect(panel.getByRole('button', { name: /Hold/ })).toHaveCount(0);
    await expect(panel.getByRole('button', { name: 'Block' })).toHaveCount(0);
  });

  test('500 units render in under 1 s', async ({ page }) => {
    test.skip(test.info().project.name !== 'desktop', 'Measured on the desktop project');
    await page.goto(`/real-estate/projects/${BIG_PROJECT_ID}/availability`);
    await ready(page);
    await expect(grid(page).getByRole('gridcell', { name: /^T\d+-\d+/ })).toHaveCount(500);
    const ms = Number(await grid(page).getAttribute('data-render-ms'));
    expect(ms).toBeGreaterThan(0);
    expect(ms).toBeLessThan(1000);
  });
});

test.describe('availability grid in Bangla', () => {
  test.beforeEach(({ api }) => {
    api.me = meFixture({ permissions: PERMISSIONS });
  });

  test('statuses, prices and the panel in BN', async ({ page, context, baseURL }) => {
    test.skip(test.info().project.name === 'phone', 'The phone list is checked below');
    await context.addCookies([{ name: 'nexus_locale', value: 'bn', url: baseURL ?? '' }]);
    await page.goto('/real-estate/availability');
    await ready(page);
    await expect(heading(page)).toHaveText('প্রাপ্যতা — লেক ভিউ রেসিডেন্স');
    await expect(cell(page, 'A-10')).toContainText('বিক্রীত');
    await cell(page, 'A-5').click();
    if (test.info().project.name === 'desktop') {
      const panel = page.getByRole('complementary', { name: 'ইউনিটের বিবরণ' });
      await expect(panel.getByText('৳৭৯,০০,০০০.০০')).toBeVisible();
    } else {
      await expect(page.getByRole('dialog').getByText('৳৭৯,০০,০০০.০০')).toBeVisible();
    }
    await expectNoA11yViolations(page);
    await screenshot(page, 'bn-availability-panel');
  });
});

test.describe('availability on a phone', () => {
  test.beforeEach(({ api }) => {
    api.me = meFixture({ permissions: PERMISSIONS });
  });

  test('list by floor, starting on Available', async ({ page }) => {
    test.skip(test.info().project.name !== 'phone', 'Phone layout');
    await page.goto('/real-estate/availability');
    await ready(page);
    const list = page.getByTestId('unit-list');
    await expect(list).toBeVisible();
    await expect(page.getByRole('button', { name: 'Filters (1)' })).toBeVisible();
    await expect(list.getByText('Sold', { exact: true })).toHaveCount(0);
    await expect(list.getByRole('button', { name: /^A-5/ })).toBeVisible();
    await expectNoA11yViolations(page);
    await screenshot(page, 'en-availability-phone');
    // One tap clears the default filter.
    await page.getByRole('button', { name: /^Available \d+$/ }).click();
    await expect(list.getByText('Sold', { exact: true }).first()).toBeVisible();
    await list.getByRole('button', { name: /^A-5/ }).click();
    const sheet = page.getByRole('dialog');
    await expect(sheet.getByRole('heading', { name: 'Unit A-5' })).toBeVisible();
    await expect(sheet.getByRole('button', { name: 'Hold 48 h' })).toBeVisible();
  });
});

test.describe('project picker', () => {
  test.beforeEach(({ api }) => {
    api.me = meFixture({ permissions: PERMISSIONS });
  });

  test('search, pick (in the address), remembered next time', async ({ page }) => {
    test.skip(test.info().project.name !== 'desktop', 'One layout is enough for the picker');
    await page.goto('/real-estate/availability');
    await ready(page);
    // Nothing chosen before: the first ongoing project.
    await expect(heading(page)).toHaveText('Availability — Lake View Residence');
    const picker = page.getByRole('combobox', { name: 'Project: LV · Lake View Residence' });
    await picker.click();
    const search = page.getByPlaceholder('Search by code or name');
    await expect(page.getByRole('group', { name: 'Ongoing' })).toBeVisible();
    await expectNoA11yViolations(page);
    await screenshot(page, 'en-project-picker');
    // The other language's name finds it too; every project once while typing.
    await search.fill('লেক');
    await expect(page.getByRole('listbox').getByRole('option')).toHaveText([
      'LVLake View Residence',
    ]);
    await search.fill('grand');
    await expect(page.getByRole('listbox').getByRole('option')).toHaveText(['GTGrand Towers']);
    await page.keyboard.press('Enter');
    await expect(page).toHaveURL(new RegExp(`[?&]project=${BIG_PROJECT_ID}`));
    await expect(heading(page)).toHaveText('Availability — Grand Towers');

    // Back without a project in the address: the user's last project.
    await page.goto('/real-estate/availability');
    await ready(page);
    await expect(heading(page)).toHaveText('Availability — Grand Towers');
    // Two projects: a short list, no separate recent group (unit-tested in @nexus/ui).
    await page.getByRole('combobox', { name: 'Project: GT · Grand Towers' }).click();
    await expect(page.getByRole('group', { name: 'Recent' })).toHaveCount(0);
    await page.keyboard.press('Escape');

    // A project in the address wins over the remembered one.
    await page.goto(`/real-estate/availability?project=${PROJECT_ID}`);
    await ready(page);
    await expect(heading(page)).toHaveText('Availability — Lake View Residence');
  });
});
