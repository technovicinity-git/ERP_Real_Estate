// P9-11: in-app help — the index (user and admin guides, search, empty search, guides hidden
// when the menu lacks their screens), a guide with its "On this page" list and anchors, "Help
// for this screen" from the account menu, Bangla, axe, keyboard and the phone layout. The
// guides are files in content/help; only the shell's API calls are mocked.
import { bootstrapFixture } from '../test/fixtures/bootstrap';
import { ALL_MENU_PERMISSIONS, meFixture } from '../test/fixtures/me';
import type { MockApi } from './mock-api';
import {
  expect,
  expectNoA11yViolations,
  heading,
  pageOverflowX,
  ready,
  screenshot,
  test,
} from './support';

test.use({ locale: 'en-US' });

function signIn(api: MockApi) {
  api.me = meFixture({ permissions: ALL_MENU_PERMISSIONS });
}

test('help index: both guides, search and an empty search', async ({ page, api }) => {
  signIn(api);
  await page.goto('/help');
  await ready(page);
  await expect(heading(page)).toHaveText('Help');
  await expect(page.getByRole('heading', { name: 'User guide', level: 2 })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Admin guide', level: 2 })).toBeVisible();
  const main = page.getByRole('main');
  await expect(main.getByRole('link', { name: 'Collections' })).toBeVisible();
  await expect(main.getByRole('link', { name: 'Your server: updates and backups' })).toBeVisible();
  await expectNoA11yViolations(page);
  await screenshot(page, 'en-help-index');

  const search = page.getByLabel('Find a guide');
  await search.fill('cheque');
  await expect(main.getByRole('link', { name: 'Collections' })).toBeVisible();
  await expect(main.getByRole('link', { name: 'CRM: leads and follow-ups' })).toHaveCount(0);
  await search.fill('zzzz');
  await expect(page.getByRole('heading', { name: 'No guide matches' })).toBeVisible();
  await page.getByRole('button', { name: 'Clear search' }).click();
  await expect(page.getByRole('link', { name: 'Getting started' })).toBeVisible();

  // Keyboard: a card's link opens the guide.
  await page.getByRole('link', { name: 'Getting started' }).focus();
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(/\/help\/getting-started$/);
  await expect(heading(page)).toHaveText('Getting started');
});

test('a guide: sections list, anchors, tables, back to Help', async ({ page, api }) => {
  signIn(api);
  await page.goto('/help/collections');
  await ready(page);
  await expect(heading(page)).toHaveText('Collections');
  const toc = page.getByRole('navigation', { name: 'On this page' });
  await expect(toc.getByRole('link')).toHaveCount(8);
  await toc.getByRole('link', { name: 'Cheques and pay orders' }).click();
  await expect(page).toHaveURL(/#cheques$/);
  await expect(page.locator('#cheques')).toBeInViewport();
  await expectNoA11yViolations(page);
  await screenshot(page, 'en-help-guide');

  await page.goto('/help/after-sale');
  await ready(page);
  await expect(page.getByRole('columnheader', { name: 'Card' })).toBeVisible();
  await page.getByRole('link', { name: 'Help', exact: true }).first().click();
  await expect(page).toHaveURL(/\/help$/);

  await page.goto('/help/not-a-guide');
  await expect(heading(page)).not.toHaveText('Help');
});

test('account menu: help for this screen opens the right section', async ({ page, api }) => {
  signIn(api);
  await page.goto('/approvals');
  await ready(page);
  await page.getByRole('button', { name: /^Account:/ }).click();
  await page.getByRole('link', { name: 'Help for this screen' }).click();
  await expect(page).toHaveURL(/\/help\/getting-started#approvals$/);
  await expect(page.locator('#approvals')).toBeInViewport();

  await page.getByRole('button', { name: /^Account:/ }).click();
  await page.getByRole('dialog').getByRole('link', { name: 'Help', exact: true }).click();
  await expect(page).toHaveURL(/\/help$/);
});

test('guides for screens the user does not have are left out', async ({ page, api }) => {
  signIn(api);
  // A menu with the home group only (no real estate, no administration).
  const fixture = bootstrapFixture();
  await page.route('**/api/v1/meta/bootstrap*', (route) =>
    route.fulfill({
      json: {
        ...fixture,
        menu: { ...fixture.menu, groups: fixture.menu.groups.filter((g) => g.key === 'home') },
      },
    }),
  );
  await page.goto('/help');
  await ready(page);
  await expect(page.getByRole('link', { name: 'Getting started' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Collections' })).toHaveCount(0);
  await expect(page.getByRole('link', { name: 'Lists, records and imports' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Admin guide' })).toHaveCount(0);
});

test('Bangla, and the phone layout never scrolls sideways', async ({
  page,
  api,
  context,
  baseURL,
}) => {
  signIn(api);
  await context.addCookies([{ name: 'nexus_locale', value: 'bn', url: baseURL ?? '' }]);
  await page.goto('/help');
  await ready(page);
  await expect(heading(page)).toHaveText('সহায়তা');
  await expect(page.getByRole('heading', { name: 'ব্যবহারকারী নির্দেশিকা' })).toBeVisible();
  await expectNoA11yViolations(page);
  await screenshot(page, 'bn-help-index');
  await page.goto('/help/collections');
  await ready(page);
  await expect(heading(page)).toHaveText('আদায়');
  await expect(page.getByRole('navigation', { name: 'এই পাতায়' })).toBeVisible();
  await expectNoA11yViolations(page);
  await screenshot(page, 'bn-help-guide');

  await page.setViewportSize({ width: 375, height: 800 });
  for (const path of ['/help', '/help/after-sale', '/help/admin-server']) {
    await page.goto(path);
    await ready(page);
    expect(await pageOverflowX(page), path).toBeLessThanOrEqual(0);
  }
});
