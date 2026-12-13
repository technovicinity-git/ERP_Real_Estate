// Member portal (P5b-12, wireframe gh-member-portal): a member's home, installments with the
// ledger and their own receipt; another member's receipt id shows "not found"; contact details
// edited; the invitation link sets the password and opens the portal; Bangla at 320 px with no
// sideways scroll; the office invites a member from the member record. The API is mocked
// (e2e/mock-group-portal.ts); erp-api's group-housing-portal.test.ts covers the isolation.
import { ALL_MENU_PERMISSIONS, meFixture } from '../test/fixtures/me';
import { E2E_PASSWORD } from './mock-api';
import { MockGroupHousing } from './mock-group-housing';
import { memberMe, OTHER_RECEIPT, OWN_RECEIPT } from './mock-group-portal';
import {
  allowConsoleError,
  AUTH_ERROR_LOAD,
  expect,
  expectNoA11yViolations,
  NOT_FOUND_LOAD,
  pageOverflowX,
  screenshot,
  test,
} from './support';

test.use({ locale: 'en-US' });

test.describe('member portal', () => {
  test.beforeEach(({ api }) => {
    api.me = memberMe();
    api.groupHousing = new MockGroupHousing();
  });

  test('home, installments with the ledger, and the member’s own receipt', async ({ page }) => {
    await page.goto('/portal');
    await expect(page.getByRole('heading', { name: 'Hello, Rahim Uddin' })).toBeVisible();
    await expect(page.getByText('7 of 12 milestones').first()).toBeVisible();
    await expect(page.getByText('due in Dec 2026')).toBeVisible();
    await expectNoA11yViolations(page);
    await screenshot(page, 'portal-home');

    await page.getByRole('link', { name: 'Installments' }).first().click();
    await expect(page.getByRole('heading', { name: 'Installments' })).toBeVisible();
    await page.getByRole('button', { name: 'Ledger' }).click();
    await expect(page.getByText('RV-2026-00312')).toBeVisible();
    await expectNoA11yViolations(page);
    await page.getByRole('link', { name: 'Receipt' }).first().click();
    await expect(page).toHaveURL(new RegExp(`/portal/receipts/${OWN_RECEIPT}$`));
    await expect(page.getByRole('heading', { name: 'Money receipt' })).toBeVisible();
    await expect(page.getByText('DP-2026-00312')).toBeVisible();
    await expectNoA11yViolations(page);
    await screenshot(page, 'portal-receipt');
  });

  test('another member’s receipt by its id is simply not found', async ({ page }) => {
    allowConsoleError(page, NOT_FOUND_LOAD);
    await page.goto(`/portal/receipts/${OTHER_RECEIPT}`);
    await expect(page.getByText('Receipt not found')).toBeVisible();
    await expect(page.getByText('DP-')).toHaveCount(0);
  });

  test('the member edits their own phone number', async ({ page, api }) => {
    await page.goto('/portal/account');
    await expect(page.getByText('Bought 2 units of LND-0009', { exact: false })).toBeVisible();
    await page.getByLabel('Phone').fill('01811-123456');
    await page.getByRole('button', { name: 'Save' }).click();
    await expect(page.getByText('Saved')).toBeVisible();
    expect(api.groupHousing.portal.calls.at(-1)).toMatchObject({
      action: 'account',
      body: { phone: '01811-123456' },
    });
    await expectNoA11yViolations(page);
  });
});

test.describe('member portal in Bangla on a small phone', () => {
  test.use({ locale: 'bn-BD', viewport: { width: 320, height: 640 } });

  test('home reads in Bangla and never scrolls sideways', async ({ page, api }) => {
    api.me = memberMe();
    api.groupHousing = new MockGroupHousing();
    await page.goto('/portal');
    await expect(page.getByRole('heading', { name: /রহিম উদ্দিন/ })).toBeVisible();
    await expect(page.getByRole('link', { name: 'কিস্তি' })).toBeVisible();
    expect(await pageOverflowX(page)).toBeLessThanOrEqual(0);
    await expectNoA11yViolations(page);
    await screenshot(page, 'portal-home-bn');
  });
});

test.describe('portal invitation', () => {
  test.use({ signedIn: false });

  test('the link sets the password and opens the portal', async ({ page, api }) => {
    // Before the password is set there is no session: the shell's /auth/me answers 401.
    allowConsoleError(page, AUTH_ERROR_LOAD);
    api.groupHousing = new MockGroupHousing();
    await page.goto('/portal/invite?token=e2e-token-0123456789abcdef');
    await expect(page.getByRole('heading', { name: 'Welcome to the member portal' })).toBeVisible();
    await expectNoA11yViolations(page);
    await page.getByLabel('Password', { exact: true }).fill(E2E_PASSWORD);
    await page.getByLabel('Repeat the password').fill(E2E_PASSWORD);
    await page.getByRole('button', { name: 'Start ▸' }).click();
    await expect(page).toHaveURL(/\/portal$/);
    await expect(page.getByRole('heading', { name: 'Hello, Rahim Uddin' })).toBeVisible();
  });
});

test.describe('portal access from the office', () => {
  test('the member record invites the member and shows the link', async ({ page, api }) => {
    api.me = meFixture({
      permissions: [
        ...ALL_MENU_PERMISSIONS,
        'menu.gh.members',
        'gh.member.read',
        'gh.member.update',
      ],
    });
    api.groupHousing = new MockGroupHousing();
    const memberId = api.groupHousing.members[0]!.id;
    await page.goto(`/e/group_housing/member/${memberId}`);
    await expect(page.getByText('Not invited yet.')).toBeVisible();
    await page.getByRole('button', { name: 'Invite to the portal' }).click();
    await expect(page.getByText('Invitation sent to 01711-000333')).toBeVisible();
    await expect(page.getByText('/portal/invite?token=', { exact: false })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Send a new invitation' })).toBeVisible();
    expect(api.groupHousing.portal.calls.at(-1)).toMatchObject({ action: 'invite' });
  });
});
