// P9-13: in-app feedback (account menu → Send feedback: validation, an attached image scaled to
// JPEG, the page it came from; hidden when the client turned it off), the admin's "Feedback
// sent" list with details and screenshot, "What's new" after an update (once per device) and
// its page, and the home page's "Finish setting up" card. Axe, EN/BN screenshots, phone layout.
import { ALL_MENU_PERMISSIONS, meFixture } from '../test/fixtures/me';
import type { MockApi } from './mock-api';
import { PNG_1PX } from './mock-feedback';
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

function signIn(api: MockApi, extra: string[] = []) {
  api.me = meFixture({ permissions: [...ALL_MENU_PERMISSIONS, ...extra] });
}

test('send feedback: checks the message, attaches an image, sends the page', async ({
  page,
  api,
}) => {
  signIn(api);
  await page.goto('/approvals');
  await ready(page);
  await page.getByRole('button', { name: /^Account:/ }).click();
  await page.getByRole('button', { name: 'Send feedback' }).click();
  const dialog = page.getByRole('dialog', { name: 'Send feedback' });
  await expect(dialog).toBeVisible();

  await dialog.getByRole('button', { name: 'Send', exact: true }).click();
  await expect(dialog.getByText('Write at least 3 characters.')).toBeVisible();
  await expect(dialog.getByLabel('Message')).toBeFocused();

  await dialog.getByLabel('Type').selectOption('idea');
  await dialog.getByLabel('Message').fill('Let me filter approvals by project');
  await dialog
    .locator('input[type=file]')
    .setInputFiles({ name: 'shot.png', mimeType: 'image/png', buffer: PNG_1PX });
  await expect(dialog.getByRole('img', { name: 'Screenshot to be sent' })).toBeVisible();
  await expectNoA11yViolations(page);
  await screenshot(page, 'en-feedback-dialog');

  await dialog.getByRole('button', { name: 'Send', exact: true }).click();
  await expect(page.getByText('Thank you. Your feedback was sent.')).toBeVisible();
  await expect(dialog).toBeHidden();
  expect(api.feedback.sent).toHaveLength(1);
  const sent = api.feedback.sent[0]!;
  expect(sent).toMatchObject({
    kind: 'idea',
    message: 'Let me filter approvals by project',
    page: '/approvals',
    screenshot: { mime: 'image/jpeg' },
  });
  expect(Buffer.from(sent.screenshot!.data, 'base64').subarray(0, 2)).toEqual(
    Buffer.from([0xff, 0xd8]),
  );

  // The next draft starts empty.
  await page.getByRole('button', { name: /^Account:/ }).click();
  await page.getByRole('button', { name: 'Send feedback' }).click();
  await expect(dialog.getByLabel('Message')).toHaveValue('');
});

test('feedback switched off by the client: no menu entry', async ({ page, api }) => {
  signIn(api);
  api.meta.featureFlags = { 'core_admin.feedback': false };
  await page.goto('/');
  await ready(page);
  await page.getByRole('button', { name: /^Account:/ }).click();
  await expect(page.getByRole('link', { name: "What's new" })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Send feedback' })).toHaveCount(0);
});

test('feedback sent: list, details with the screenshot, empty and denied', async ({
  page,
  api,
}) => {
  signIn(api, ['core.feedback.read']);
  await page.goto('/admin/feedback');
  await ready(page);
  await expect(heading(page)).toHaveText('Feedback sent');
  await expect(page.getByRole('heading', { name: 'No feedback sent yet', level: 2 })).toBeVisible();

  api.feedback.items = [
    {
      id: '00000000-0000-4000-8000-0000000000a1',
      kind: 'problem',
      message: 'The receipt print cuts off the last line',
      page: '/collections/receipts',
      runtimeVersion: '1.0.0',
      hasScreenshot: true,
      user: { id: null, name: 'Salma Akter' },
      createdAt: '2026-12-13T05:00:00.000Z',
      status: 'sent',
      sentAt: '2026-12-13T05:10:00.000Z',
    },
  ];
  await page.reload();
  await ready(page);
  const row = page.getByRole('row', { name: /Salma Akter/ });
  await expect(row).toContainText('Something is not working');
  await expect(row).toContainText('Sent to Nexus support');
  await expectNoA11yViolations(page);
  await screenshot(page, 'en-feedback-sent');
  await row.getByRole('button', { name: 'Details of the feedback from Salma Akter' }).click();
  const sheet = page.getByRole('dialog', { name: 'Something is not working' });
  await expect(sheet).toContainText('/collections/receipts');
  await expect(sheet.getByRole('img', { name: 'Screenshot sent with the feedback' })).toBeVisible();
  await expectNoA11yViolations(page);

  signIn(api);
  await page.goto('/admin/feedback');
  await ready(page);
  await expect(heading(page)).toHaveText('You don’t have access to this');
});

test("what's new: once after an update, then on its page; Bangla", async ({
  page,
  api,
  context,
  baseURL,
}) => {
  signIn(api);
  // This device last saw an older release.
  await context.addCookies([
    { name: 'nexus_prefs', value: 'density=comfortable&sidebar=0&seen=0.9.0', url: baseURL ?? '' },
  ]);
  await page.goto('/');
  // The dialog is modal: the page behind it (and its company picker) is hidden until it closes.
  const dialog = page.getByRole('dialog', { name: "What's new in 1.0.0" });
  await expect(dialog).toBeVisible();
  await expectNoA11yViolations(page);
  await screenshot(page, 'en-whats-new-dialog');
  await dialog.getByRole('button', { name: 'Got it' }).click();
  await expect(dialog).toBeHidden();
  await ready(page);
  await page.reload();
  await ready(page);
  await expect(page.getByRole('dialog')).toHaveCount(0);

  await page.getByRole('button', { name: /^Account:/ }).click();
  await page.getByRole('link', { name: "What's new" }).click();
  await expect(page).toHaveURL(/\/whats-new$/);
  await expect(heading(page)).toHaveText("What's new");
  await expect(page.getByRole('heading', { name: 'Version 1.0.0', level: 2 })).toBeVisible();
  await expectNoA11yViolations(page);

  await context.addCookies([{ name: 'nexus_locale', value: 'bn', url: baseURL ?? '' }]);
  await page.reload();
  await ready(page);
  await expect(heading(page)).toHaveText('নতুন কী');
  await expect(page.getByRole('heading', { name: 'সংস্করণ 1.0.0', level: 2 })).toBeVisible();
  await screenshot(page, 'bn-whats-new');
  await page.setViewportSize({ width: 375, height: 800 });
  await page.reload();
  await ready(page);
  expect(await pageOverflowX(page)).toBeLessThanOrEqual(0);
});

test('a new device never gets old notes', async ({ page, api }) => {
  signIn(api);
  await page.goto('/');
  await ready(page);
  await expect(heading(page)).toBeVisible();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  const prefs = (await page.context().cookies()).find((c) => c.name === 'nexus_prefs');
  expect(decodeURIComponent(prefs?.value ?? '')).toContain('seen=1.0.0');
});

test('home: "Finish setting up" for whoever runs setup, until it is done', async ({
  page,
  api,
}) => {
  signIn(api, ['menu.admin.setup']);
  await page.goto('/');
  await ready(page);
  const card = page.getByTestId('setup-card');
  await expect(card.getByRole('heading', { name: 'Finish setting up', level: 2 })).toBeVisible();
  await expect(card).toContainText('4 of 10 required steps done');
  await expect(card).toContainText('Next: ');
  await expectNoA11yViolations(page);
  await screenshot(page, 'en-home-setup-card');
  await card.getByRole('link', { name: 'Open the setup checklist' }).click();
  await expect(page).toHaveURL(/\/admin\/setup$/);

  api.setup.completeAll();
  await page.goto('/');
  await ready(page);
  await expect(heading(page)).toBeVisible();
  await expect(page.getByTestId('setup-card')).toHaveCount(0);

  signIn(api);
  await page.reload();
  await ready(page);
  await expect(page.getByTestId('setup-card')).toHaveCount(0);
});
