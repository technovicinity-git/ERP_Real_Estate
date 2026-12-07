// Group housing (P5b-02, P5b-03): a deal land’s units are generated (the last ones are the
// landowner's and can't be picked), reserved and released from the land's units grid; a person
// already on file is offered instead of a duplicate when registering a member; the Group builder
// adds a unit holder of the land and removes one with a reason (kept in the history); land units
// are sold in one step and paid (never more than is due); a group project is created with its
// joint account and a stayed Group joins it, emptying the unassigned list. The API is mocked with
// the module's real unit plan, pricing and metadata (e2e/mock-group-housing.ts).
import type { Page } from '@playwright/test';

import { ALL_MENU_PERMISSIONS, meFixture } from '../test/fixtures/me';
import { GROUP_ID, KNOWN_PARTY, LAND_ID, MockGroupHousing } from './mock-group-housing';
import {
  allowConsoleError,
  expect,
  expectNoA11yViolations,
  ready,
  screenshot,
  test,
} from './support';

test.use({ locale: 'en-US' });

/** Stacked toasts fade behind each other (contrast): check the page once they're gone. */
const noToasts = async (page: Page) => {
  // A pointer resting over the toaster (after a click near it) pauses the toasts.
  await page.mouse.move(0, 0);
  await expect(page.locator('[data-sonner-toast]')).toHaveCount(0, { timeout: 15_000 });
};

const PERMISSIONS = [
  ...ALL_MENU_PERMISSIONS,
  'menu.gh.lands',
  'menu.gh.members',
  'menu.gh.groups',
  'gh.land.read',
  'gh.land.update',
  'gh.land_unit.reserve',
  'gh.land_unit.release',
  'gh.member.read',
  'gh.member.create',
  'gh.group.read',
  'gh.group.update',
];
const SALES_PROJECTS = [
  ...PERMISSIONS,
  'menu.gh.unit_sales',
  'menu.gh.projects',
  'menu.gh.unassigned',
  'gh.unit_sale.read',
  'gh.unit_sale.create',
  'gh.unit_sale.collect',
  'gh.unit_sale.cancel',
  'gh.project.read',
  'gh.project.create',
  'gh.project.update',
];

test.describe('group housing', () => {
  test.beforeEach(({ api }) => {
    api.me = meFixture({ permissions: PERMISSIONS });
  });

  test('a deal land’s units are generated, reserved and released; landowner units are not for sale', async ({
    page,
    api,
  }) => {
    await page.goto(`/e/group_housing/land/${LAND_ID}`);
    await ready(page);
    await expect(page.getByText('No units yet', { exact: false })).toBeVisible();

    await page.getByRole('button', { name: 'Generate units' }).click();
    const dialog = page.getByRole('dialog', { name: 'Generate units' });
    await expect(dialog).toContainText("The last units are the landowner's share");
    // Wrong counts are stopped before the round trip.
    await dialog.getByLabel('Total units').fill('3');
    await dialog.getByLabel("Landowner's units").fill('3');
    await dialog.getByRole('button', { name: 'Generate', exact: true }).click();
    await expect(dialog.getByLabel("Landowner's units")).toBeFocused();
    await dialog.getByLabel('Total units').fill('10');
    await dialog.getByLabel("Landowner's units").fill('2');
    await expectNoA11yViolations(page);
    await dialog.getByRole('button', { name: 'Generate', exact: true }).click();
    await expect(page.getByText('10 units generated.')).toBeVisible();
    expect(api.groupHousing.calls[0]).toMatchObject({
      action: 'generate',
      body: { totalUnits: 10, ownerUnits: 2 },
    });

    const grid = page.getByRole('list', { name: 'Units' });
    await expect(grid.getByRole('listitem')).toHaveCount(10);
    await expect(
      page.getByText("10 units: 8 for sale, 2 landowner's.", { exact: false }),
    ).toBeVisible();
    // The landowner's units have no checkbox: they can't be reserved or sold.
    const unit = (code: string) => grid.getByRole('listitem').filter({ hasText: code });
    await expect(unit('LND-0007/U-10')).toContainText("Landowner's");
    await expect(unit('LND-0007/U-10').getByRole('checkbox')).toHaveCount(0);

    await page.getByRole('checkbox', { name: 'Select unit LND-0007/U-01' }).check();
    await page.getByRole('checkbox', { name: 'Select unit LND-0007/U-02' }).check();
    await expect(page.getByText('2 selected')).toBeVisible();
    await page.getByRole('button', { name: 'Reserve', exact: true }).click();
    await expect(page.getByText('2 units reserved.')).toBeVisible();
    await expect(unit('LND-0007/U-01')).toContainText('Reserved');
    // Units in use can't be regenerated.
    await expect(page.getByRole('button', { name: 'Regenerate units' })).toBeDisabled();
    await noToasts(page);
    await expectNoA11yViolations(page);
    await screenshot(page, 'land-units');

    await page.getByRole('checkbox', { name: 'Select unit LND-0007/U-02' }).check();
    await page.getByRole('button', { name: 'Release', exact: true }).click();
    await expect(page.getByText('1 units released.')).toBeVisible();
    await expect(unit('LND-0007/U-02')).toContainText('Available');
    expect(api.groupHousing.calls.map((c) => c.action)).toEqual(['generate', 'reserve', 'release']);
  });

  test('registering a person already on file offers that person instead of a duplicate', async ({
    page,
    api,
  }) => {
    // The duplicate check answers 422: the browser logs the failed request.
    allowConsoleError(page, /status of 422/);
    await page.goto('/group-housing/members/new');
    await ready(page);
    await page.getByRole('button', { name: 'Register', exact: true }).click();
    await expect(page.getByLabel('Name', { exact: true })).toBeFocused();
    await page.getByLabel('Name', { exact: true }).fill('Rahim');
    await page.getByLabel('Phone').fill(KNOWN_PARTY.phone);
    await expectNoA11yViolations(page);
    await page.getByRole('button', { name: 'Register', exact: true }).click();

    await expect(page.getByText('This person is already on file')).toBeVisible();
    await expect(
      page.getByText(`${KNOWN_PARTY.name} (${KNOWN_PARTY.code}) has this phone`),
    ).toBeVisible();
    await screenshot(page, 'register-member-match');
    await page
      .getByRole('button', { name: `Register ${KNOWN_PARTY.code} ${KNOWN_PARTY.name} as a member` })
      .click();
    await expect(page).toHaveURL(/\/e\/group_housing\/member\/[0-9a-f-]{36}$/);
    expect(api.groupHousing.calls.at(-1)).toMatchObject({
      action: 'register',
      body: { partyId: KNOWN_PARTY.id },
    });
  });

  test('the Group builder adds a unit holder and removes a member with a reason', async ({
    page,
    api,
  }) => {
    api.groupHousing = new MockGroupHousing().withSoldUnits();
    await page.goto(`/e/group_housing/group/${GROUP_ID}`);
    await ready(page);
    await expect(page.getByText('No members yet', { exact: false })).toBeVisible();
    await expect(page.getByText('2 units: LND-0007/U-01, LND-0007/U-02')).toBeVisible();

    await page.getByRole('button', { name: 'Add Nasima Akter' }).click();
    await expect(page.getByText('Nasima Akter added to the Group.')).toBeVisible();
    await expect(page.getByText('1 members holding 2 units', { exact: false })).toBeVisible();
    await page.getByRole('button', { name: 'Add Kamal Hossain' }).click();
    await expect(page.getByText('Every buyer of this land is in the Group.')).toBeVisible();
    await noToasts(page);
    await expectNoA11yViolations(page);
    await screenshot(page, 'group-builder');

    await page.getByRole('button', { name: 'Remove Kamal Hossain' }).click();
    const dialog = page.getByRole('dialog', { name: 'Remove Kamal Hossain from the Group?' });
    await dialog.getByRole('button', { name: 'Remove from Group' }).click();
    await expect(dialog.getByText('This is required.')).toBeVisible();
    await dialog.getByLabel('Reason').fill('Sold the unit to his brother');
    await dialog.getByRole('button', { name: 'Remove from Group' }).click();
    await expect(page.getByText('Kamal Hossain removed from the Group.')).toBeVisible();
    await page.getByText('Membership history (1)').click();
    await expect(page.getByText('Sold the unit to his brother', { exact: false })).toBeVisible();
    expect(api.groupHousing.calls.at(-1)).toMatchObject({
      action: 'remove',
      body: { reason: 'Sold the unit to his brother' },
    });
  });
});

test.describe('group housing sales and projects', () => {
  test.beforeEach(({ api }) => {
    api.me = meFixture({ permissions: SALES_PROJECTS });
    api.groupHousing = new MockGroupHousing().withSoldUnits();
  });

  test('land units are sold in one step and a payment is received (never more than is due)', async ({
    page,
    api,
  }) => {
    allowConsoleError(page, /status of 400/);
    await page.goto('/group-housing/unit-sales/new');
    await ready(page);
    // Nothing chosen: every problem is shown before the round trip.
    await page.getByRole('button', { name: 'Confirm sale' }).click();
    await expect(page.getByText('Pick at least one unit.')).toBeVisible();
    expect(api.groupHousing.calls).toEqual([]);

    await page.getByLabel('Land', { exact: true }).selectOption(LAND_ID);
    await page.getByRole('button', { name: 'LND-0007/U-04' }).click();
    await page.getByRole('button', { name: 'LND-0007/U-05' }).click();
    await expect(page.getByText('2 selected')).toBeVisible();
    await page.getByRole('combobox', { name: 'Member' }).click();
    await page.getByRole('option', { name: /M-0003/ }).click();
    // The land's price per unit × 2 units.
    await expect(page.getByText('70,00,000.00').first()).toBeVisible();
    await expectNoA11yViolations(page);
    await screenshot(page, 'unit-sale-new');
    await page.getByRole('button', { name: 'Confirm sale' }).click();

    await expect(page).toHaveURL(/\/group-housing\/unit-sales\/[0-9a-f-]{36}$/);
    await expect(page.getByRole('heading', { name: 'Land unit sale LUS-00001' })).toBeVisible();
    expect(api.groupHousing.calls.at(-1)).toMatchObject({
      action: 'sell',
      body: { landId: LAND_ID, unitPrice: '3500000.00' },
    });

    await page.getByRole('button', { name: 'Receive payment' }).click();
    const dialog = page.getByRole('dialog', { name: 'Receive from Shirin Sultana' });
    await dialog.getByLabel('Amount').fill('8000000');
    await dialog.getByRole('button', { name: 'Receive payment' }).click();
    await expect(dialog.getByText('Not more than is due (7000000.00).')).toBeVisible();
    await dialog.getByLabel('Amount').fill('1500000');
    await dialog.getByRole('button', { name: 'Receive payment' }).click();
    await expect(page.getByText('Payment received: receipt LR-00001.')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Print receipt LR-00001' })).toBeVisible();
    // A sale with payments can't be cancelled (the button is gone).
    await expect(page.getByRole('button', { name: 'Cancel sale' })).toHaveCount(0);
    await noToasts(page);
    await expectNoA11yViolations(page);
    await screenshot(page, 'unit-sale');
    expect(api.groupHousing.calls.at(-1)).toMatchObject({
      action: 'receive',
      body: { amount: '1500000', mode: 'cash', version: 1 },
    });
  });

  test('a group project opens its joint account; a stayed Group joins and nothing is left unassigned', async ({
    page,
    api,
  }) => {
    await page.goto('/group-housing/unassigned');
    await ready(page);
    await expect(page.getByText('Lands without a project (1)')).toBeVisible();
    await expect(page.getByText('Stayed Groups without a project (1)')).toBeVisible();
    await expectNoA11yViolations(page);

    await page.goto('/group-housing/projects');
    await ready(page);
    await expect(page.getByText('No group projects yet')).toBeVisible();
    await page.getByRole('link', { name: 'New group project' }).first().click();
    await expect(page).toHaveURL(/\/group-housing\/projects\/new$/);
    await page.getByLabel('Project code').fill('LVG');
    await page.getByLabel('Project name', { exact: true }).fill('Lake View Group Project');
    await page.getByLabel(/LND-0007 · Lake View plot 7/).check();
    await expectNoA11yViolations(page);
    await page.getByRole('button', { name: 'Create project' }).click();

    await expect(page).toHaveURL(/\/group-housing\/projects\/[0-9a-f-]{36}$/);
    await expect(page.getByText('Joint account LVG-JA')).toBeVisible();
    await page
      .getByLabel('Add a stayed Group')
      .selectOption({ label: 'GRP-0004 · River Bank Group (LND-0009)' });
    await page.getByRole('button', { name: 'Add', exact: true }).click();
    await expect(page.getByText('Group joined: 3 members added to the roster.')).toBeVisible();
    await expect(page.getByText('3 members joined')).toBeVisible();
    await noToasts(page);
    await expectNoA11yViolations(page);
    await screenshot(page, 'group-project');
    expect(api.groupHousing.calls.map((c) => c.action)).toEqual(['project', 'joinGroup']);

    await page.goto('/group-housing/unassigned');
    await expect(page.getByText('Every land is in a project or closed.')).toBeVisible();
    await expect(page.getByText('Every stayed Group is in a project.')).toBeVisible();
  });
});

test.describe('group housing in Bangla', () => {
  test.use({ locale: 'bn-BD' });

  test('the unassigned list and a new project read in Bangla', async ({ page, api }) => {
    api.me = meFixture({ permissions: SALES_PROJECTS });
    await page.goto('/group-housing/unassigned');
    await ready(page);
    await expect(
      page.getByText('প্রকল্পবিহীন জমি (১)').or(page.getByText('প্রকল্পবিহীন জমি (1)')),
    ).toBeVisible();
    await expectNoA11yViolations(page);
    await screenshot(page, 'unassigned-bn');
    await page.goto('/group-housing/projects/new');
    await ready(page);
    await expect(page.getByRole('heading', { name: 'নতুন গ্রুপ প্রকল্প' })).toBeVisible();
    await expectNoA11yViolations(page);
    await screenshot(page, 'group-project-new-bn');
  });
});
