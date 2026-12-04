// P1-10: platform settings — the client sets up their own SMS gateway from a preset (secrets
// write-only), sends a test, changes a message's wording with a live preview, and resends a
// failed message from the log. Plus axe, keyboard, EN/BN and phone layout. The API is mocked
// (e2e/mock-messaging.ts); erp-api's tests cover delivery, failover and sealing.
import type { Page } from '@playwright/test';

import { ALL_MENU_PERMISSIONS, meFixture } from '../test/fixtures/me';
import type { MockApi } from './mock-api';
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

test.beforeEach(({ page }) => {
  allowConsoleError(page, /status of 400/); // a deliberate invalid URL
});

const ALL = [
  ...ALL_MENU_PERMISSIONS,
  'core.integration.read',
  'core.integration.update',
  'core.message_log.read',
  'core.message_log.retry',
];

const signIn = (api: MockApi, permissions = ALL) => {
  api.me = meFixture({ permissions });
};

async function open(page: Page, path: string, title: string) {
  await page.goto(path);
  await ready(page);
  await expect(heading(page)).toHaveText(title);
}

test('set up an SMS gateway from a preset, keep the key secret, and send a test', async ({
  page,
  api,
}) => {
  signIn(api);
  await open(page, '/admin/integrations', 'Integrations');
  await expect(
    page.getByText('No e-mail provider yet: e-mail goes out through the server'),
  ).toBeVisible();
  await page.getByRole('tab', { name: 'SMS' }).click();
  await expect(page.getByText('No SMS provider: SMS messages are logged as failed')).toBeVisible();
  await expectNoA11yViolations(page);

  await page.getByRole('button', { name: 'Add SMS provider' }).click();
  const dialog = page.getByRole('dialog', { name: 'Add SMS provider' });
  await dialog.getByRole('combobox', { name: 'Ready-made setting' }).click();
  await page.getByRole('option', { name: 'BulkSMSBD' }).click();
  await expect(dialog.getByText('Check these details with your provider.')).toBeVisible();
  await expect(dialog.getByLabel('API address (URL)')).toHaveValue(
    'https://bulksmsbd.net/api/smsapi',
  );
  // A wrong URL is explained on the field (client check).
  await dialog.getByLabel('API address (URL)').fill('bulksmsbd.net');
  await dialog.getByRole('button', { name: 'Save' }).click();
  await expect(
    dialog.getByText('Enter an address starting with https:// or http://'),
  ).toBeVisible();
  await dialog.getByLabel('API address (URL)').fill('https://bulksmsbd.net/api/smsapi');
  await dialog.getByLabel('apiKey').fill('bulk-key-123');
  await dialog.getByLabel('Sender ID / masking').fill('NEXUS');
  await expectNoA11yViolations(page);
  await screenshot(page, 'en-integrations-sms-dialog');
  await dialog.getByRole('button', { name: 'Save' }).click();
  await expect(dialog).toBeHidden();
  await expect(page.getByText('BulkSMSBD').first()).toBeVisible();
  const saved = api.messaging.providers[0]!;
  expect(api.messaging.secrets.get(saved.id)).toEqual({ apiKey: 'bulk-key-123' });

  // Editing without typing the key keeps it.
  await page.getByRole('button', { name: `Edit ${saved.name}` }).click();
  const edit = page.getByRole('dialog', { name: 'Edit provider' });
  await expect(edit.getByLabel('apiKey')).toHaveAttribute('placeholder', 'Saved — type to replace');
  await expect(edit.getByLabel('apiKey')).toHaveValue('');
  await edit.getByRole('button', { name: 'Save' }).click();
  await expect(edit).toBeHidden();
  expect(api.messaging.secrets.get(saved.id)).toEqual({ apiKey: 'bulk-key-123' });

  await page.getByRole('button', { name: `Send a test through ${saved.name}` }).click();
  const test1 = page.getByRole('dialog', { name: `Send a test through ${saved.name}` });
  await test1.getByLabel('Send to (mobile number)').fill('01712345678');
  await test1.getByRole('button', { name: 'Send', exact: true }).click();
  await expect(test1.getByText('Sent in 120 ms.')).toBeVisible();
  await expect(test1.getByText('"status":"SUCCESS"')).toBeVisible();
});

test('change a message’s wording with a live preview, then reset', async ({ page, api }) => {
  signIn(api);
  await open(page, '/admin/message-templates', 'Message templates');
  const en = page.getByRole('article', { name: 'English text' });
  await expect(en.getByTestId('preview-sms-en')).toHaveText(
    'Dear Rahim Uddin, we received Tk 5,00,000.00 (receipt MR-2026-27-00042).',
  );
  await en.getByLabel('Text').fill('Thanks {{customerNam}}');
  await expect(en.getByText('Not a variable of this message:')).toBeVisible();
  await expect(en.getByRole('button', { name: 'Save' })).toBeDisabled();
  await en.getByLabel('Text').fill('Thanks ');
  await en.getByRole('button', { name: /Insert Customer$/ }).click();
  await expect(en.getByTestId('preview-sms-en')).toHaveText('Thanks Rahim Uddin');
  await expectNoA11yViolations(page);
  await en.getByRole('button', { name: 'Save' }).click();
  await expect(
    page.getByRole('article', { name: 'English text' }).getByText('Your wording'),
  ).toBeVisible();
  await page
    .getByRole('article', { name: 'English text' })
    .getByRole('button', { name: 'Reset to default' })
    .click();
  await page.getByRole('alertdialog').getByRole('button', { name: 'Reset to default' }).click();
  await expect(
    page.getByRole('article', { name: 'English text' }).getByText('Default'),
  ).toBeVisible();
});

test('the message log shows status and resends a failed message', async ({ page, api }) => {
  signIn(api);
  api.messaging.seedLog();
  await open(page, '/admin/message-log', 'Message log');
  await expect(page.getByRole('row', { name: /8801812345678/ })).toContainText('Failed');
  await page.getByRole('button', { name: 'Details of the message to +8801812345678' }).click();
  const sheet = page.getByRole('dialog', { name: 'Message' });
  await expect(sheet.getByText('HTTP 503')).toBeVisible();
  await expectNoA11yViolations(page);
  await sheet.getByRole('button', { name: 'Send again' }).click();
  await expect(page.getByText('Queued to send again')).toBeVisible();
  await expect(sheet.getByText('Queued')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('row', { name: /8801812345678/ })).toContainText('Queued');
});

test('without permission: read-only settings, no log', async ({ page, api }) => {
  signIn(api, [...ALL_MENU_PERMISSIONS, 'core.integration.read']);
  await open(page, '/admin/integrations', 'Integrations');
  await expect(page.getByRole('button', { name: 'Add e-mail provider' })).toHaveCount(0);
  await page.goto('/admin/message-log');
  await expect(heading(page)).not.toHaveText('Message log');
});

test('Bangla, and the phone layout never scrolls sideways', async ({
  page,
  api,
  context,
  baseURL,
}) => {
  signIn(api);
  api.messaging.seedLog();
  await context.addCookies([{ name: 'nexus_locale', value: 'bn', url: baseURL ?? '' }]);
  for (const [path, title, shot] of [
    ['/admin/integrations', 'ইন্টিগ্রেশন', 'bn-integrations'],
    ['/admin/message-templates', 'বার্তার টেমপ্লেট', 'bn-message-templates'],
    ['/admin/message-log', 'বার্তা লগ', 'bn-message-log'],
  ] as const) {
    await page.goto(path);
    await ready(page);
    await expect(heading(page)).toHaveText(title);
    await expectNoA11yViolations(page);
    await screenshot(page, shot);
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    expect(overflow).toBeLessThanOrEqual(0);
  }
});
