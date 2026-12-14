// Studio (P3-08/P3-12): add a custom field to a base entity, override a base field, create a custom
// entity, then publish — the diff shows the changes and the package appears in the history.
// The mock runs the real @nexus/core-metadata merge; the server side is covered by
// apps/control-api/test/api/studio.test.ts and apps/agent/test/integration/flow.test.ts.
import { VENDOR_PERMISSIONS } from '@nexus/control-contracts';

import { INSTANCE_ID } from './mock-console';
import { expect, expectNoA11yViolations, heading, ready, screenshot, test } from './support';

test.use({ locale: 'en-US' });

test.beforeEach(({ api }) => {
  api.permissions = VENDOR_PERMISSIONS.map((p) => p.key);
  api.user = { ...api.user, role: 'owner' };
  api.console.seedClient();
});

test('Studio: custom field, base field override, custom entity, publish (EN + BN)', async ({
  page,
  api,
  context,
  baseURL,
}) => {
  await page.goto(`/instances/${INSTANCE_ID}`);
  await ready(page);
  await page.getByRole('link', { name: 'Open Studio' }).click();
  await expect(heading(page)).toHaveText('Studio · Production');
  await expect(page.getByText('Never published')).toBeVisible();
  await page.getByRole('button', { name: /^Employee/ }).click();
  await expect(page.getByRole('heading', { name: /Employee/, level: 2 })).toBeVisible();

  // A custom field on a base entity.
  await page.getByRole('button', { name: 'Add field' }).click();
  let dialog = page.getByRole('dialog', { name: 'Add field' });
  await dialog.getByLabel('Key').fill('Blood Donor');
  await dialog.getByRole('button', { name: 'Save' }).click();
  await expect(
    dialog.getByText('Use lowercase letters, digits and _, starting with a letter.'),
  ).toBeVisible();
  await dialog.getByLabel('Key').fill('blood_donor');
  await dialog.getByLabel('Label (English)').fill('Blood donor');
  await dialog.getByLabel('Label (Bangla)').fill('রক্তদাতা');
  await dialog.getByRole('combobox', { name: 'Type' }).click();
  await page.getByRole('option', { name: 'Yes / no' }).click();
  await expectNoA11yViolations(page);
  await dialog.getByRole('button', { name: 'Save' }).click();
  await expect(page.getByRole('cell', { name: /Blood donor blood_donor/ })).toBeVisible();
  expect(api.console.draft.operations).toEqual([
    {
      op: 'addField',
      entity: 'hr_payroll.employee',
      field: {
        key: 'blood_donor',
        type: 'boolean',
        storage: 'cf',
        label: { en: 'Blood donor', bn: 'রক্তদাতা' },
      },
    },
  ]);

  // Rename a base field and make it required.
  await page.getByRole('button', { name: 'Edit Phone' }).click();
  dialog = page.getByRole('dialog', { name: 'Edit Phone' });
  await dialog.getByLabel('Label (English)').fill('Mobile');
  await dialog.getByLabel('Required').check();
  await dialog.getByRole('button', { name: 'Save' }).click();
  await expect(page.getByRole('cell', { name: /Mobile phone/ })).toBeVisible();
  expect(api.console.draft.operations[1]).toEqual({
    op: 'patchField',
    entity: 'hr_payroll.employee',
    field: 'phone',
    patch: { label: { en: 'Mobile' }, required: true },
  });
  await expectNoA11yViolations(page);
  await screenshot(page, 'studio-fields');

  // A new custom entity.
  await page.getByRole('button', { name: 'New custom entity' }).click();
  dialog = page.getByRole('dialog', { name: 'New custom entity' });
  await dialog.getByLabel('Name (key)').fill('site_visit');
  await expect(dialog.getByText('x.site_visit · x_site_visit')).toBeVisible();
  await dialog.getByLabel('Name (English)').fill('Site visit');
  await dialog.getByLabel('Plural (English)').fill('Site visits');
  await dialog.getByLabel('Title field label').fill('Visitor');
  await dialog.getByRole('button', { name: 'Create' }).click();
  await expect(page.getByRole('heading', { name: /Site visit/, level: 2 })).toBeVisible();
  await expect(page.getByRole('cell', { name: /Visitor name/ })).toBeVisible();

  // Publish: the diff lists the three changes; the package appears.
  await page.getByRole('tab', { name: 'Diff & publish' }).click();
  await expect(page.getByTestId('diff').getByRole('listitem')).toHaveCount(3);
  // English-only labels on the new custom field and entity: warnings, publishing still allowed.
  await expect(page.getByText(/warnings \(publishing is allowed\)/)).toBeVisible();
  await expect(page.getByText(/No Bangla label/).first()).toBeVisible();
  await page.getByLabel('Notes').fill('Blood donor, mobile, site visits');
  await page.getByRole('button', { name: 'Publish' }).click();
  await expect(page.getByRole('cell', { name: 'v1' })).toBeVisible();
  await expect(page.getByText('Waiting to install')).toBeVisible();
  expect(api.console.packages).toHaveLength(1);
  await expectNoA11yViolations(page);
  await screenshot(page, 'studio-publish');

  await context.addCookies([{ name: 'nexus_locale', value: 'bn', url: baseURL ?? '' }]);
  await page.goto(`/instances/${INSTANCE_ID}/studio`);
  await ready(page);
  await expect(heading(page)).toHaveText('স্টুডিও · Production');
  await expectNoA11yViolations(page);
  await screenshot(page, 'studio-bn');
});

test('Studio: a built-in starter template, in English and Bangla, added to the draft (P9-10)', async ({
  page,
  api,
  context,
  baseURL,
}) => {
  await page.goto(`/instances/${INSTANCE_ID}/studio?section=reuse`);
  await ready(page);
  await page.getByRole('combobox', { name: 'Template' }).click();
  await page.getByRole('option', { name: /Plot Developer BD · built-in/ }).click();
  await expect(page.getByText('Land plots in blocks sold by the katha.')).toBeVisible();
  await expectNoA11yViolations(page);
  await page.getByRole('button', { name: 'Add to draft' }).click();
  await expect(page.getByText('Template added to the draft.')).toBeVisible();
  expect(api.console.draft.operations).toEqual([
    { op: 'setSetting', key: 'real_estate.hold_hours', value: 72 },
  ]);

  await context.addCookies([{ name: 'nexus_locale', value: 'bn', url: baseURL ?? '' }]);
  await page.reload();
  await ready(page);
  await page.getByRole('combobox', { name: 'টেমপ্লেট' }).click();
  await page.getByRole('option', { name: /প্লট ডেভেলপার \(বাংলাদেশ\) · বিল্ট-ইন/ }).click();
  await expect(page.getByText('ব্লকে কাঠা হিসেবে বিক্রি হওয়া প্লট।')).toBeVisible();
  await screenshot(page, 'bn-studio-starter-template');
});
