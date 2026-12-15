// Group housing (P5b-02, P5b-03): a deal land’s units are generated (the last ones are the
// landowner's and can't be picked), reserved and released from the land's units grid; a person
// already on file is offered instead of a duplicate when registering a member; the Group builder
// adds a unit holder of the land and removes one with a reason (kept in the history); land units
// are sold in one step and paid (never more than is due); a group project is created with its
// joint account and a stayed Group joins it, emptying the unassigned list. The API is mocked with
// the module's real unit plan, pricing and metadata (e2e/mock-group-housing.ts).
import type { Page } from '@playwright/test';

import { ALL_MENU_PERMISSIONS, meFixture } from '../test/fixtures/me';
import { ALLOC_PROJECT_ID } from './mock-group-alloc';
import { GROUP_ID, KNOWN_PARTY, LAND_ID, MockGroupHousing } from './mock-group-housing';
import { PLAN_ID, PLAN_PROJECT_ID } from './mock-group-plan';
import {
  allowConsoleError,
  expect,
  expectNoA11yViolations,
  NOT_FOUND_LOAD,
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

const PLANNING = [
  ...SALES_PROJECTS,
  'menu.gh.planning',
  'menu.gh.funding',
  'menu.gh.execution',
  'gh.plan.read',
  'gh.plan.edit',
  'gh.plan.submit',
  'gh.plan.approve',
  'gh.installment_plan.derive',
  'gh.deposit.read',
  'gh.deposit.create',
  'gh.deposit.cancel',
  'print.gh_deposit_receipt',
  'gh.reconcile.run',
  'gh.task.read',
  'gh.task.create',
  'gh.task.update',
  'gh.task.fund',
  'gh.expense.create',
  'gh.overrun.approve',
];

test.describe('group housing planning, joint account and task board', () => {
  test.beforeEach(({ api }) => {
    api.me = meFixture({ permissions: PLANNING });
    api.groupHousing = new MockGroupHousing();
  });

  test('BOQ & budget editor: amounts from the server, submit only when reconciled', async ({
    page,
    api,
  }) => {
    await page.goto(`/group-housing/plan-versions/${PLAN_ID}`);
    await ready(page);
    await expect(page.getByText(/difference 90000\.00/)).toBeVisible();
    await expect(page.getByRole('button', { name: 'Submit for approval' })).toBeDisabled();
    await page.getByRole('button', { name: 'Use BOQ + contingency' }).click();
    await expect(page.getByText('✓ Reconciled')).toBeVisible();

    // A line typed by keyboard in Structure; its amount comes back from the server.
    // Desktop has the category list; tablet and phone a select.
    const categories = page.getByRole('combobox', { name: 'BOQ categories' });
    if (await categories.isVisible()) await categories.selectOption('structure');
    else await page.getByRole('button', { name: /^Structure/ }).click();
    await page.getByRole('heading', { name: /Structure · 0 lines/ }).click();
    await page.keyboard.press('a');
    await page.getByRole('textbox', { name: 'Code', exact: true }).fill('ST-01');
    await page.getByRole('textbox', { name: 'Description', exact: true }).fill('RCC column M25');
    await page.getByRole('textbox', { name: 'Unit', exact: true }).fill('cum');
    await page.getByRole('textbox', { name: 'Qty', exact: true }).fill('412.5');
    await page.getByRole('textbox', { name: 'Rate', exact: true }).fill('9800');
    await page.getByRole('heading', { name: /Lake View Tower/ }).click();
    await expect(page.locator('td').getByText('40,42,500.00').first()).toBeVisible();
    expect(api.groupHousing.plan.calls.find((c) => c.action === 'item')).toMatchObject({
      body: { category: 'structure', code: 'ST-01', quantity: '412.5', rate: '9800' },
    });
    // The new line un-reconciles the budget again: submit waits.
    await expect(page.getByRole('button', { name: 'Submit for approval' })).toBeDisabled();
    await page.getByRole('button', { name: 'Use BOQ + contingency' }).click();
    await expect(page.getByText('✓ Reconciled')).toBeVisible();
    await noToasts(page);
    await expectNoA11yViolations(page);
    await screenshot(page, 'boq-budget-editor');

    await page.getByRole('button', { name: 'Submit for approval' }).click();
    const dialog = page.getByRole('dialog', { name: 'Submit plan v1' });
    await dialog.getByRole('button', { name: 'Submit plan v1' }).click();
    await expect(page.getByText('Waiting for approval').first()).toBeVisible();
  });

  test('joint account: figures, the reconciliation difference and a deposit paying the oldest month', async ({
    page,
    api,
  }) => {
    await page.goto(`/group-housing/funding/${PLAN_PROJECT_ID}`);
    await ready(page);
    await expect(
      page.getByRole('heading', { name: 'Joint account · Lake View Tower' }),
    ).toBeVisible();
    await expect(
      page.getByText('Deposit DP-2026-00098 has no voucher', { exact: false }),
    ).toBeVisible();
    await expectNoA11yViolations(page);
    await screenshot(page, 'joint-account-dashboard');

    await page.getByRole('button', { name: 'Record deposit' }).first().click();
    const dialog = page.getByRole('dialog', { name: 'Record deposit' });
    await dialog
      .getByLabel('Member')
      .selectOption({ label: 'M-0042 · Rahim Uddin · 01711-000111' });
    await expect(dialog.getByLabel('Amount')).toHaveValue('35000.00');
    await expectNoA11yViolations(page);
    await dialog.getByRole('button', { name: 'Save deposit' }).click();
    await expect(
      page.getByRole('dialog', { name: 'Deposit DP-2026-00313 recorded' }),
    ).toBeVisible();
    await expect(page.getByText(/Pays Nov 2026/)).toBeVisible();
    // The installment money receipt prints from here (P5b-13).
    await expect(page.getByRole('button', { name: 'Print receipt' })).toBeVisible();
    expect(api.groupHousing.plan.calls.at(-1)).toMatchObject({
      action: 'deposit',
      body: { amount: '35000.00', mode: 'cash' },
    });
    await page.getByRole('button', { name: 'Done' }).click();
  });

  test('task board: a task short of money can’t be funded; the Fund dialog shows the check', async ({
    page,
    api,
  }) => {
    await page.goto(`/group-housing/execution/${PLAN_PROJECT_ID}`);
    await ready(page);
    await expect(page.getByText('Blocked by funds: short ৳6,80,000.00')).toBeVisible();
    const fund = page.getByRole('button', { name: 'Fund ▸' });
    await expect(fund).toHaveCount(2);
    await expect(fund.nth(1)).toBeDisabled();
    await expectNoA11yViolations(page);
    await screenshot(page, 'execution-task-board');

    await fund.first().click();
    const dialog = page.getByRole('dialog', { name: 'Fund “4th floor slab”?' });
    await expect(dialog.getByText('54,20,000.00').first()).toBeVisible();
    await dialog.getByRole('button', { name: 'Fund task ▸' }).click();
    await expect(page.getByText('4th floor slab funded')).toBeVisible();
    await expect(page.getByText('Blocked by funds: short ৳40,80,000.00')).toBeVisible();
    expect(api.groupHousing.plan.calls.at(-1)).toMatchObject({
      action: 'fund',
      body: { version: 1 },
    });
  });
});

test.describe('group housing joint account in Bangla', () => {
  test.use({ locale: 'bn-BD' });

  test('the joint account dashboard reads in Bangla', async ({ page, api }) => {
    api.me = meFixture({ permissions: PLANNING });
    api.groupHousing = new MockGroupHousing();
    await page.goto(`/group-housing/funding/${PLAN_PROJECT_ID}`);
    await ready(page);
    await expect(page.getByRole('heading', { name: 'যৌথ হিসাব · Lake View Tower' })).toBeVisible();
    await expectNoA11yViolations(page);
    await screenshot(page, 'joint-account-dashboard-bn');
  });
});

const ALLOC = [
  ...PLANNING,
  'menu.gh.replacement',
  'menu.gh.allocation',
  'gh.replacement.read',
  'gh.replacement.create',
  'gh.replacement.update',
  'gh.replacement.submit',
  'gh.replacement.approve',
  'gh.settlement.update',
  'gh.transfer_checklist.complete',
  'gh.lottery.read',
  'gh.lottery.prepare',
  'gh.lottery.draw',
  'gh.lottery.redraw',
  'gh.allocation.read',
  'gh.allocation.update',
  'gh.closure.read',
  'gh.closure.update',
];

test.describe('group housing replacement and lottery', () => {
  test.beforeEach(({ api }) => {
    api.me = meFixture({ permissions: ALLOC });
    api.groupHousing = new MockGroupHousing();
  });

  test('defaulters board → a submitted replacement is approved with its settlement', async ({
    page,
    api,
  }) => {
    await page.goto(`/group-housing/replacement/${ALLOC_PROJECT_ID}`);
    await ready(page);
    await expect(page.getByText('M-0042 · Rahim Uddin')).toBeVisible();
    await expect(page.getByText('4 months overdue · 2 units')).toBeVisible();
    await expectNoA11yViolations(page);
    await screenshot(page, 'defaulters-board');

    await page.getByRole('link', { name: 'RP-2026-00004' }).first().click();
    await expect(page.getByRole('heading', { name: 'Replacement RP-2026-00004' })).toBeVisible();
    // Settlement from the real calculation: 8,40,000 − 84,000 − 10,000 = 7,46,000.
    await expect(page.getByText('7,46,000.00').first()).toBeVisible();
    await expectNoA11yViolations(page);
    await screenshot(page, 'replacement-submitted');
    await page.getByRole('button', { name: 'Approve ▸' }).click();
    await expect(page.getByText('Replacement approved: settlement posted')).toBeVisible();
    await expect(page.getByText('Posted as JV-2026-00044')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Pay refund' })).toHaveCount(3);
    expect(api.groupHousing.alloc.calls.at(-1)).toMatchObject({
      action: 'approve',
      body: { version: 2 },
    });
  });

  test('lottery: the committed hash, the draw by pool and the verified reveal', async ({
    page,
    api,
  }) => {
    await page.goto(`/group-housing/allocation/${ALLOC_PROJECT_ID}`);
    await ready(page);
    await expect(page.getByText('matches').first()).toBeVisible();
    await expect(page.getByText('Seed committed')).toBeVisible();
    await expectNoA11yViolations(page);

    await page.getByRole('button', { name: 'Run the draw ▸' }).click();
    await page.getByRole('alertdialog').getByRole('button', { name: 'Run the draw ▸' }).click();
    await expect(page.getByRole('heading', { name: 'Result (4)' })).toBeVisible();
    await expect(page.getByText('Allocation register (4)')).toBeVisible();
    await page.getByRole('button', { name: 'Reveal seed ▸' }).click();
    await page.getByRole('alertdialog').getByRole('button', { name: 'Reveal seed ▸' }).click();
    await expect(
      page.getByText('Verified: the revealed seed matches', { exact: false }),
    ).toBeVisible();
    await noToasts(page);
    await expectNoA11yViolations(page);
    await screenshot(page, 'lottery-draw');
    expect(api.groupHousing.alloc.calls.map((c) => c.action)).toEqual(['run', 'reveal']);
  });
});

test.describe('group housing lottery in Bangla', () => {
  test.use({ locale: 'bn-BD' });

  test('the allocation page reads in Bangla', async ({ page, api }) => {
    api.me = meFixture({ permissions: ALLOC });
    api.groupHousing = new MockGroupHousing();
    await page.goto(`/group-housing/allocation/${ALLOC_PROJECT_ID}`);
    await ready(page);
    await expect(page.getByText('সিড প্রতিশ্রুত')).toBeVisible();
    await expectNoA11yViolations(page);
    await screenshot(page, 'lottery-draw-bn');
  });
});

const OVERVIEW = [
  ...ALL_MENU_PERMISSIONS,
  'menu.gh.overview',
  'menu.gh.reports',
  'dashboard.gh.company_home',
  'gh.report.read',
];

test.describe('group housing overview and reports (P5b-13)', () => {
  test.beforeEach(({ api }) => {
    api.me = meFixture({ permissions: OVERVIEW });
    api.groupHousing = new MockGroupHousing();
    api.groupHousing.reports.on = true;
  });

  test('overview: pipeline, this month’s collection and the needs-attention tiles', async ({
    page,
  }) => {
    await page.goto('/group-housing/overview');
    await ready(page);
    await expect(
      page.getByRole('heading', { name: 'Group housing overview', level: 1 }),
    ).toBeVisible();
    const tile = (title: string) => page.locator('[data-widget]').filter({ hasText: title });
    await expect(tile('Lands selling units')).toContainText('3');
    await expect(tile('Installments due this month')).toContainText('24,50,000');
    await expect(tile('Members overdue')).toContainText('3');
    // A tile opens the screen to act on.
    await expect(page.getByRole('link', { name: 'Tasks blocked by funds' })).toHaveAttribute(
      'href',
      '/group-housing/execution',
    );
    await expect(page.getByText('Rahim Uddin')).toBeVisible();
    await expectNoA11yViolations(page);
    await screenshot(page, 'gh-overview');
  });

  test('report index: every report with what its figures cover', async ({ page }) => {
    await page.goto('/group-housing/reports');
    await ready(page);
    await expect(
      page.getByRole('heading', { name: 'Group housing reports', level: 1 }),
    ).toBeVisible();
    await expect(
      page.getByRole('link', { name: 'Land sales & earnings (earned on sale)' }),
    ).toHaveAttribute('href', '/reports/gh.land_sales');
    await expect(page.getByText('Earnings method: on sale', { exact: false })).toBeVisible();
    await expect(page.getByRole('link', { name: 'Joint account statement' })).toBeVisible();
    await expectNoA11yViolations(page);
    await screenshot(page, 'gh-reports');
  });
});

test.describe('group housing overview in Bangla', () => {
  test.use({ locale: 'bn-BD' });

  test('the overview and the report index read in Bangla', async ({ page, api }) => {
    api.me = meFixture({ permissions: OVERVIEW });
    api.groupHousing = new MockGroupHousing();
    api.groupHousing.reports.on = true;
    await page.goto('/group-housing/overview');
    await ready(page);
    await expect(page.getByRole('link', { name: 'বকেয়া সদস্য', exact: true })).toBeVisible();
    await expectNoA11yViolations(page);
    await screenshot(page, 'gh-overview-bn');
    await page.goto('/group-housing/reports');
    await ready(page);
    await expect(page.getByText('আয়ের পদ্ধতি: বিক্রয়ে', { exact: false })).toBeVisible();
    await expectNoA11yViolations(page);
    await screenshot(page, 'gh-reports-bn');
  });
});

test.describe('group project picker', () => {
  test.beforeEach(({ api }) => {
    api.me = meFixture({ permissions: PLANNING });
    api.groupHousing = new MockGroupHousing();
    const summary = (id: string, code: string, name: string, nameBn: string | null) => ({
      id,
      code,
      name,
      nameBn,
      status: 'under_construction',
      fundBook: null,
      lands: 1,
      groups: 1,
      roster: 4,
    });
    api.groupHousing.extraProjects = [
      summary(PLAN_PROJECT_ID, 'LVT', 'Lake View Tower', 'লেক ভিউ টাওয়ার'),
      summary(ALLOC_PROJECT_ID, 'RBG', 'River Bank Group Project', null),
    ];
  });

  test('a section asks once, the tabs switch project on the same tab, then it opens the last one', async ({
    page,
  }) => {
    test.skip(test.info().project.name !== 'desktop', 'One layout is enough for the picker');
    // The mocks have joint-account figures for one project only; the other answers 404.
    allowConsoleError(page, NOT_FOUND_LOAD);
    // Nothing chosen yet: the projects as cards, and a search.
    await page.goto('/group-housing/funding');
    await ready(page);
    await expect(page.getByRole('link', { name: /LVT · Lake View Tower/ })).toBeVisible();
    await page.getByRole('combobox', { name: 'Project' }).click();
    await page.getByPlaceholder('Search by code or name').fill('টাওয়ার');
    await expect(page.getByRole('listbox').getByRole('option')).toHaveText(['LVTLake View Tower']);
    await expectNoA11yViolations(page);
    await page.keyboard.press('Enter');
    await expect(page).toHaveURL(`/group-housing/funding/${PLAN_PROJECT_ID}`);
    await expect(
      page.getByRole('heading', { name: 'Joint account · Lake View Tower' }),
    ).toBeVisible();

    // The tabs' picker: another project, still the joint account tab.
    await page.getByRole('combobox', { name: 'Project: LVT · Lake View Tower' }).click();
    await page
      .getByRole('listbox')
      .getByRole('option', { name: /River Bank/ })
      .click();
    await expect(page).toHaveURL(`/group-housing/funding/${ALLOC_PROJECT_ID}`);
    await page.goBack();
    await expect(page).toHaveURL(`/group-housing/funding/${PLAN_PROJECT_ID}`);

    // Back to the section from the menu: straight to the last project.
    await page.goto('/group-housing/planning');
    await expect(page).toHaveURL(`/group-housing/planning/${PLAN_PROJECT_ID}`);
  });
});
