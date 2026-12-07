// Agents & commissions (P5-13) and construction (P5-14): a commission's earned stage is paid from
// cash by keyboard; recording roof casting in both towers reaches the milestone (AC "milestone
// triggers dues": the toast says how many instalments got their date) and the budget editor adds
// a cost head that shows budget vs actual. The API is mocked with the module's real progress
// rules (e2e/mock-agents.ts).
import { ALL_MENU_PERMISSIONS, meFixture } from '../test/fixtures/me';
import { COMMISSION_ID } from './mock-agents';
import { expect, expectNoA11yViolations, heading, ready, screenshot, test } from './support';

test.use({ locale: 'en-US' });

const PERMISSIONS = [
  ...ALL_MENU_PERMISSIONS,
  'menu.re.commissions',
  'menu.re.construction',
  're.commission.read',
  're.commission.approve',
  're.construction.read',
  're.construction.create',
  're.construction.update',
  're.booking.read',
  'acc.account.read',
];

test.describe('agents and construction', () => {
  test.beforeEach(({ api }) => {
    api.me = meFixture({ permissions: PERMISSIONS });
  });

  test('an earned commission stage is paid from cash', async ({ page, api }) => {
    await page.goto(`/real-estate/commissions/${COMMISSION_ID}`);
    await ready(page);
    await expect(heading(page)).toHaveText('Commission of Prime Agents on A-3');
    // Back to the list it came from.
    await expect(page.locator('[data-slot="back-link"]')).toHaveAttribute(
      'href',
      '/real-estate/commissions',
    );
    await expect(page.locator('[data-slot="back-link"]')).toHaveText('Commissions');
    await expectNoA11yViolations(page);
    await screenshot(page, 'commission');
    await page.getByRole('button', { name: 'Pay 1' }).filter({ visible: true }).click();
    const dialog = page.getByRole('dialog', { name: 'Pay stage 1' });
    await expect(dialog).toContainText('Prime Agents');
    await dialog.getByRole('button', { name: 'Pay' }).click();
    await expect(page.getByText('Stage 1 paid')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Pay 1' })).toHaveCount(0);
    expect(api.realEstate.agents.payouts).toHaveLength(1);
    expect(api.realEstate.agents.payouts[0]).toMatchObject({ version: 2 });
  });

  test('roof casting in both towers reaches the milestone; the budget shows actuals', async ({
    page,
  }) => {
    await page.goto('/real-estate/construction');
    await ready(page);
    await expect(heading(page)).toHaveText('Construction');
    await expect(page.getByRole('row', { name: /Piling/ })).toContainText('100.00%');
    await expectNoA11yViolations(page);

    const record = async (building: string, note?: string) => {
      await page.getByRole('button', { name: 'Record progress' }).click();
      const dialog = page.getByRole('dialog', { name: 'Record progress' });
      await dialog.getByLabel('Building').selectOption({ label: building });
      await dialog.getByLabel('Work package').selectOption({ label: 'Roof casting' });
      await dialog.getByLabel('Done (%)').fill('100');
      if (note) await dialog.getByLabel('Note').fill(note);
      await dialog.getByRole('button', { name: 'Save' }).click();
      await expect(dialog).toBeHidden();
    };

    // Validation stays in the dialog.
    await page.getByRole('button', { name: 'Record progress' }).click();
    const dialog = page.getByRole('dialog', { name: 'Record progress' });
    await dialog.getByLabel('Done (%)').fill('120');
    await dialog.getByRole('button', { name: 'Save' }).click();
    await expect(dialog.getByText('Enter a percent from 0 to 100')).toBeVisible();
    await page.keyboard.press('Escape');

    await record('A · Tower A');
    await expect(page.getByText('Progress recorded')).toBeVisible();
    await expect(page.getByRole('row', { name: /Roof casting/ })).toContainText('50.00%');
    await record('B · Tower B', 'Tower B roof cast');
    await expect(
      page.getByText('Roof casting reached: 3 instalments now have a due date'),
    ).toBeVisible();
    const milestones = page.getByRole('region', { name: 'Milestones' });
    await expect(milestones).toContainText('Reached');

    await page.getByRole('button', { name: 'Edit budget' }).click();
    const budget = page.getByRole('dialog', { name: 'Edit budget' });
    await budget.getByLabel('Cost head').selectOption({ label: 'Civil works' });
    await budget.getByRole('button', { name: 'Add cost head' }).click();
    const account = budget.getByLabel('Account');
    const civil = await account
      .locator('option', { hasText: /^5104 / })
      .first()
      .textContent();
    await account.selectOption({ label: civil! });
    await budget.getByLabel('Budget', { exact: true }).fill('50000000');
    await budget.getByRole('button', { name: 'Save' }).click();
    await expect(page.getByText('Budget saved')).toBeVisible();
    const table = page.getByRole('table', { name: 'Budget vs actual' });
    await expect(table.getByRole('row', { name: /Civil works/ })).toContainText('12,50,000.00');
    await expect(table.getByRole('row', { name: /Civil works/ })).toContainText('4,87,50,000.00');
    await screenshot(page, 'construction');
  });
});
