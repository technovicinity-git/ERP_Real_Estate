// CRM leads (P5-05): the pipeline is the lead list's kanban view — one lane per stage with its
// count; a card moves to another stage with its "Move to" control (keyboard and screen-reader
// friendly; drag and drop does the same), saving the stage with the lead's version. The lead
// entity and views come from the real CRM manifest (e2e/mock-crm.ts).
import { ALL_MENU_PERMISSIONS, meFixture } from '../test/fixtures/me';
import { expect, expectNoA11yViolations, ready, screenshot, test } from './support';

test.use({ locale: 'en-US' });

test.describe('lead pipeline', () => {
  test.beforeEach(({ api }) => {
    api.me = meFixture({
      permissions: [...ALL_MENU_PERMISSIONS, 'crm.lead.read', 'crm.lead.create', 'crm.lead.update'],
    });
  });

  test('switch to the pipeline and move a lead to the next stage', async ({ page, api }) => {
    await page.goto('/crm/leads');
    await ready(page);
    await page.getByRole('combobox', { name: 'Views' }).click();
    await page.getByRole('option', { name: 'Pipeline' }).click();

    // nosemgrep: javascript.lang.security.audit.detect-non-literal-regexp.detect-non-literal-regexp -- E2E test, the pattern is built from fixture codes
    const lane = (name: string) => page.getByRole('region', { name: new RegExp(`^${name}`) });
    await expect(lane('New')).toContainText('Nusrat Jahan');
    await expect(lane('New').getByRole('listitem')).toHaveCount(2);
    await expect(lane('Won')).toContainText('Nothing here');
    await expectNoA11yViolations(page);
    await screenshot(page, 'crm-pipeline');

    await page.getByLabel('Move Nusrat Jahan to').selectOption({ label: 'Contacted' });
    await expect(lane('Contacted')).toContainText('Nusrat Jahan');
    await expect(lane('New').getByRole('listitem')).toHaveCount(1);
    expect(api.crm.leads[0]).toMatchObject({ status: 'contacted', version: 2 });
  });
});
