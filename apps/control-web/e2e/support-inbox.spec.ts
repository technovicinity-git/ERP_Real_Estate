// Support inbox (P9-13): feedback forwarded by client installations — new items first, opening
// one marks it read and shows its screenshot, "Mark as done", the status filter, the nav entry
// only with `cp.support.read`, EN + BN, axe and the phone layout. The API side is covered by
// apps/control-api/test/api/support.test.ts and the agent's flow test.
import { expect, expectNoA11yViolations, heading, ready, screenshot, test } from './support';

test.use({ locale: 'en-US' });

test('inbox: open marks read, screenshot, mark done, filter (EN + BN)', async ({
  page,
  api,
  context,
  baseURL,
}) => {
  await page.goto('/support');
  await ready(page);
  await expect(heading(page)).toHaveText('User feedback');
  await expect(page.getByText('New: 1')).toBeVisible();
  const row = page.getByRole('row', { name: /ABC Properties/ });
  await expect(row).toHaveCount(1);
  await expect(row).toContainText('Something is not working');
  await expectNoA11yViolations(page);
  await screenshot(page, 'support-inbox');

  await row
    .getByRole('button', { name: 'Open the feedback from Salma Akter (ABC Properties)' })
    .click();
  const sheet = page.getByRole('dialog', { name: 'Something is not working' });
  await expect(sheet).toContainText('/collections/receipts');
  await expect(sheet.getByRole('img', { name: 'Screenshot sent with the feedback' })).toBeVisible();
  await expect.poll(() => api.console.support[0]!.status).toBe('read');
  await expectNoA11yViolations(page);
  await sheet.getByRole('button', { name: 'Mark as done' }).click();
  await expect(page.getByText('Marked as done')).toBeVisible();
  expect(api.console.support[0]!.status).toBe('done');
  await page.keyboard.press('Escape');

  await page.getByLabel('Status').selectOption('done');
  await expect(page.getByRole('row', { name: /Rahim Uddin|ABC Properties/ })).toHaveCount(2);

  await context.addCookies([{ name: 'nexus_locale', value: 'bn', url: baseURL ?? '' }]);
  await page.reload();
  await ready(page);
  await expect(heading(page)).toHaveText('ব্যবহারকারীর মতামত');
  await expectNoA11yViolations(page);
  await screenshot(page, 'support-inbox-bn');
});

test('no support keys: no nav entry', async ({ page, api }) => {
  api.permissions = ['cp.client.read'];
  await page.goto('/');
  await ready(page);
  await expect(page.getByRole('link', { name: 'User feedback' })).toHaveCount(0);
});
