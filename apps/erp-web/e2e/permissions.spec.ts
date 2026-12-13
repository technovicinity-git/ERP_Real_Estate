// P1-04: the sidebar and command palette show only menu items the user holds `menu.<key>` for
// (09 §2.1). The API enforces permissions itself; this is the UI side.
import { ALL_MENU_PERMISSIONS, meFixture } from '../test/fixtures/me';
import { expect, hasRail, ready, test } from './support';

test.use({ locale: 'en-US' });

test('a user without menu.re.bookings does not see Bookings anywhere in the menu', async ({
  page,
  api,
}) => {
  api.me = meFixture({
    permissions: ALL_MENU_PERMISSIONS.filter((p) => p !== 'menu.re.bookings'),
  });
  await page.goto('/');
  await ready(page);
  const nav = page.getByRole('navigation', { name: 'Main navigation' });
  if (hasRail(page)) {
    await expect(nav.getByRole('link', { name: 'Units' })).toBeVisible();
    await expect(nav.getByRole('link', { name: 'Bookings' })).toHaveCount(0);
  }
  await page.getByRole('button', { name: 'Search…' }).click();
  const palette = page.getByRole('dialog', { name: 'Command palette' });
  await expect(palette.getByRole('option', { name: 'Units' })).toBeVisible();
  await expect(palette.getByRole('option', { name: 'Bookings' })).toHaveCount(0);
});

test('a group with no allowed items disappears', async ({ page, api }) => {
  api.me = meFixture({ permissions: ['menu.home.dashboard', 'menu.re.units'] });
  await page.goto('/');
  await ready(page);
  test.skip(!hasRail(page), 'The rail is the sidebar on desktop and tablet');
  const nav = page.getByRole('navigation', { name: 'Main navigation' });
  await expect(nav.getByRole('link', { name: 'Units' })).toBeVisible();
  await expect(nav.getByText('Accounting', { exact: true })).toHaveCount(0);
  await expect(nav.getByText('CRM', { exact: true })).toHaveCount(0);
});
